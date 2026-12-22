// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project } from '../types';
import { git, pool } from '../util';
import { CI_PROVIDERS, judgeCommit, explainCiError, readCiToken, type CiRun, type CiTarget, type RunStatus } from './ci';
import { ciTargets, healthRoutes, type Access } from './routes';
import { knownHealth, readBaseCi } from './index';
import { connectionLabels, preferredRepository } from '../repository-choice';

/**
 * CI on branches that haven't merged: the pipeline for each branch's tip commit, and which of its
 * failures base has too (not this branch's doing) versus the ones only this branch has.
 */

export interface BranchCi {
  branch: string;
  sha: string;
  /** The remote has this commit; false when there are local commits nobody pushed. */
  pushed: boolean;
  label?: string;
  /** Identifies the repository when two remotes use the same provider. */
  address?: string;
  verdict: 'passing' | 'failing' | 'running' | 'none' | 'unknown';
  url?: string;
  at?: number;
  /** The run is for an older commit, because the tip has none yet. */
  stale?: boolean;
  /** Failing jobs, or failing tests where the forge keeps test reports. */
  failing: string[];
  /** Of those, the ones failing on base too. */
  sameAsBase: string[];
  /** Failing here, not on base. */
  newHere: string[];
  /** What was compared: jobs, or tests from test reports. */
  unit: 'jobs' | 'tests';
  error?: string;
  /** A failed run was visible, but comparison with base lacked details. */
  comparisonIssue?: string;
  /** Time of the last explicit agent check for this exact tip. */
  checkedAt?: number;
}

const FINAL = new Set<RunStatus>(['success', 'failed']);

export { judgeCommit } from './ci';

/** Splits a branch's failures into the ones base shares and the new ones. */
export function compareFailures(failing: string[], base: string[]): { sameAsBase: string[]; newHere: string[] } {
  const b = new Set(base);
  return { sameAsBase: failing.filter((f) => b.has(f)), newHere: failing.filter((f) => !b.has(f)) };
}

/** Settled runs can be retried by the host. Keep a shorter cache for work in progress. */
const cache = new Map<string, { at: number; baseRun: string; value: Omit<BranchCi, 'branch' | 'pushed'>; settled: boolean }>();

async function failuresOf(p: (typeof CI_PROVIDERS)[number], t: CiTarget, runs: CiRun[], current:()=>boolean, token?: string) {
  if (!current()) return;
  const jobs = await Promise.all(runs.map((r) => p.failedJobs(t, r, token).catch(() => [] as string[])));
  if (!current()) return;
  const tests = p.failedTests ? await Promise.all(runs.map((r) => p.failedTests!(t, r, token).catch(() => [] as string[]))) : [];
  // A partial read must never establish that every failure also exists on base.
  return {
    jobs: [...new Set(jobs.flat())],
    complete: jobs.every((list) => list.length > 0),
    tests: tests.every((list) => list.length > 0) ? [...new Set(tests.flat())] : [],
  };
}

/** A preferred agent connection is not permission to probe a different Direct
 * remote. Keep each provider's explicit choice, including the no-agent case. */
export function branchTargets(project:Project) {
  const rows=ciTargets(project).map(target=>({target,access:healthRoutes.route(project,target)}));
  return rows.filter(row=>{
    if (row.access.via==='local') return false;
    const peers=rows.filter(r=>r.target.provider===row.target.provider);
    const preferred=preferredRepository(peers, r=>r.access);
    return preferred ? row===preferred : !row.access.implicit || !peers.some(r=>!r.access.implicit);
  });
}

export function directBranchAccess(target: CiTarget, access: Access) {
  return access.via === 'direct' && !(['gitlab','github'].includes(target.provider) && access.implicit);
}

export function directBranchTargets(project:Project) {
  return branchTargets(project).filter(r=>directBranchAccess(r.target,r.access)).map(r=>r.target);
}

export const ciTargetKey = (t: CiTarget) => JSON.stringify([t.provider,t.host,t.project,t.remote]);
export type VerifiedTips = Map<string, Map<string, string>>;

export async function branchCi(project: Project, branches: string[], verified?:VerifiedTips, refresh = false): Promise<BranchCi[]> {
  const root = project.root;
  const version=healthRoutes.version(project);
  const selected = branchTargets(project).filter(({target})=>!verified || verified.has(ciTargetKey(target)));
  if (!selected.length) return [];
  const targets = selected.filter(r=>directBranchAccess(r.target,r.access)).map(r=>r.target);
  const health = knownHealth(project);
  const baseSha = project.branches.find(b=>b.name===project.baseBranch)?.head || health?.head?.sha;
  // knownHealth can be an hour old. Only reuse the exact base revision inside
  // Health's normal refresh window. Older results need a fresh comparison.
  const recent = health && health.head?.sha === baseSha && Date.now() - health.checkedAt < 90_000 ? health : undefined;
  const bases = new Map<string,ReturnType<typeof readBaseCi>>();
  const tokens = new Map<string,ReturnType<typeof readCiToken>>();
  const heads = new Map(project.branches.map((b) => [b.name, b.head]));
  const out: BranchCi[] = [];
  // Looking at a plan or a branch never starts a Claude or Codex turn.
  for (const {target,access} of selected) {
    if ((access.via !== 'claude' && access.via !== 'codex') || access.noPipelines) continue;
    for (const branch of branches.slice(0,30)) {
      const sha = heads.get(branch);
      if (!sha || (verified && verified.get(ciTargetKey(target))?.get(branch) !== sha)) continue;
      const hit = healthRoutes.branchSnapshot(project, target, branch, sha, access.id);
      if (!hit) continue;
      const provider = CI_PROVIDERS.find(p=>p.id===target.provider)!;
      out.push({ branch, sha, label: provider.label + ' via ' + connectionLabels[access.via],
        address: target.host + '/' + target.project, checkedAt: hit.at, pushed: true, verdict: hit.verdict,
        url: hit.url, failing: [], newHere: [], sameAsBase: [], unit: 'jobs',
        comparisonIssue: hit.verdict === 'failing' ? 'This connection can’t compare failures with the base.' : undefined });
    }
  }
  if (!targets.length) return out;
  // Only share base details within this check so permission changes can be retried.
  const baseFailures = new Map<string, ReturnType<typeof failuresOf>>();
  /** A target that turned the first branch away (no token, no access) turns the rest away too: ask once. */
  const refused = new Map<string, string>();
  await pool(branches.slice(0, 30), 4, async (branch) => {
    const sha = heads.get(branch);
    if (!sha) return;
    for (const t of targets) {
      const current=()=>healthRoutes.version(project)===version && directBranchAccess(t,healthRoutes.route(project,t));
      if (!current()) continue;
      const remote = verified ? verified.get(ciTargetKey(t))?.get(branch)
        : (await git(root, ['rev-parse', '--verify', '-q', `refs/remotes/${t.remote}/${branch}`])).stdout.trim();
      if (!current() || (verified && remote!==sha)) continue;
      const pushed = remote===sha;
      const p = CI_PROVIDERS.find((x) => x.id === t.provider)!;
      const row: BranchCi = { branch, sha, pushed, label: p.label, address: t.host + '/' + t.project, verdict: 'none', failing: [], sameAsBase: [], newHere: [], unit: 'jobs' };
      // Never send an unpublished branch name or its SHA to another repository.
      if (!remote) { out.push(row); continue; }
      const ci = recent?.ci.find((c) => c.access?.via==='direct' && ciTargetKey(c.target) === ciTargetKey(t));
      const targetKey = t.host + '/' + t.project;
      // One slot per revision. A previous pass must not reappear when base Health expires.
      const key = JSON.stringify([project.id, root, version, targetKey, branch, sha, remote, project.baseBranch, baseSha]);
      const baseRun = JSON.stringify([ci?.verdict, ci?.current.map(r => [r.id,r.status,r.at])]);
      const hit = cache.get(key);
      // A settled result (every run on the tip finished) holds for half an hour, since a re-run can
      // change it; anything else (running, or an older commit's run standing in) for a minute.
      if (!refresh && !ci?.error && hit && hit.baseRun === baseRun && Date.now() - hit.at < (hit.settled ? 30 * 60_000 : 60_000)) {
        out.push({ branch, pushed, ...hit.value });
        continue;
      }
      cache.delete(key);
      const no = refused.get(targetKey);
      if (no) {
        out.push({ ...row, verdict: 'unknown', error: no });
        continue;
      }
      if (!tokens.has(targetKey)) tokens.set(targetKey,readCiToken(t));
      let token: string | undefined;
      try {
        token = (await tokens.get(targetKey)!).token;
        if (!current()) continue;
        let runs = pushed ? (await p.runsForSha(t, sha, token)).filter(r=>r.sha===sha) : [];
        if (!current()) continue;
        if (!runs.length) {
          // Nothing for the tip yet: show the branch's last run, marked as older.
          const history = await p.runs(t, branch, token);
          if (!current()) continue;
          // A run may appear between requests. Include pending workflows too.
          const exact = pushed ? history.filter(r => r.sha === sha) : [];
          const older = history.find(r => r.sha !== sha && FINAL.has(r.status));
          if (exact.length) runs = exact;
          else if (older) {
            runs = history.filter(r => r.sha === older.sha);
            row.stale = true;
          }
        }
        const { verdict, decisive } = judgeCommit(t.provider, runs);
        row.verdict = verdict;
        row.url = decisive[0]?.url ?? runs[0]?.url;
        row.at = runs[0]?.at;
        if (verdict === 'failing' && !row.stale) {
          const failures = await failuresOf(p, t, decisive, current, token);
          if (!failures || !current()) continue;
          if ((!ci || refresh) && baseSha && !bases.has(targetKey)) bases.set(targetKey,readBaseCi(project,t,baseSha));
          const baseCi = !refresh && ci ? ci : await bases.get(targetKey);
          const baseRed = baseCi?.current.filter((r) => r.status === 'failed') ?? [];
          let baseRead = baseFailures.get(targetKey);
          if (!baseRead) {
            baseRead = failuresOf(p, t, baseRed, current, token);
            baseFailures.set(targetKey, baseRead);
          }
          const base = await baseRead;
          if (!base || !current()) continue;
          // A failed job (for example lint) may have no test report at all.
          const extraJobs = baseRed.length && compareFailures(failures.jobs,base.jobs).newHere.length;
          const useTests = !extraJobs && failures.tests.length > 0 && (!baseRed.length || base.tests.length > 0);
          row.unit = useTests ? 'tests' : 'jobs';
          row.failing = useTests ? failures.tests : failures.jobs;
          if (baseCi?.error || (baseCi && !baseCi.connected) || !failures.complete || !base.complete) {
            row.comparisonIssue = 'Couldn’t compare failures. Check run and job read access for both branches.';
          } else if (baseCi?.verdict === 'running') {
            row.comparisonIssue = 'Base CI is still running.';
          } else if (!baseSha || !baseCi?.current.length || baseCi.verdict === 'unknown' || baseCi.current.some(r => r.sha !== baseSha)) {
            row.comparisonIssue = 'No conclusive CI result for the current base commit.';
          } else {
            Object.assign(row, compareFailures(row.failing, useTests ? base.tests : base.jobs));
          }
        }
        if (!current()) continue;
        const { branch: _b, pushed: _p, ...value } = row;
        if (cache.size > 2000) cache.clear();
        const settled = !row.stale && runs.length > 0 && runs.every((r) => FINAL.has(r.status));
        // A base read made during this request has no run identity in the cache
        // key. A later rerun on that same commit can change the comparison.
        if (!row.comparisonIssue && (verdict !== 'failing' || (ci && !refresh))) cache.set(key, { at: Date.now(), baseRun, value, settled });
      } catch (e) {
        row.verdict = 'unknown';
        row.error = explainCiError(e, !!token, t.provider);
        if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) refused.set(targetKey, row.error);
      }
      out.push(row);
    }
  });
  if (healthRoutes.version(project)!==version || targets.some(t=>!directBranchAccess(t,healthRoutes.route(project,t)))) return [];
  const order = new Map(branches.map((b, i) => [b, i]));
  return out.sort((a, b) => (order.get(a.branch) ?? 0) - (order.get(b.branch) ?? 0));
}
