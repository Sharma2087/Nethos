// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project } from '../types';
import { git, pool } from '../util';
import { CI_PROVIDERS, judgeCommit, explainCiError, readCiToken, type CiRun, type CiTarget, type RunStatus } from './ci';
import { ciTargets, healthRoutes } from './routes';
import { baseHealth } from './index';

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
}

const FINAL = new Set<RunStatus>(['success', 'failed']);

export { judgeCommit } from './ci';

/** Splits a branch's failures into the ones base shares and the new ones. */
export function compareFailures(failing: string[], base: string[]): { sameAsBase: string[]; newHere: string[] } {
  const b = new Set(base);
  return { sameAsBase: failing.filter((f) => b.has(f)), newHere: failing.filter((f) => !b.has(f)) };
}

/** Finished commits never change, so their results are kept; running ones are asked again after a minute. */
const cache = new Map<string, { at: number; value: Omit<BranchCi, 'branch' | 'pushed'>; settled: boolean }>();

async function failuresOf(p: (typeof CI_PROVIDERS)[number], t: CiTarget, runs: CiRun[], token?: string) {
  const jobs = await Promise.all(runs.map((r) => p.failedJobs(t, r, token).catch(() => [] as string[])));
  const tests = p.failedTests ? await Promise.all(runs.map((r) => p.failedTests!(t, r, token).catch(() => [] as string[]))) : [];
  // A partial read must never establish that every failure also exists on base.
  return {
    jobs: [...new Set(jobs.flat())],
    complete: jobs.every((list) => list.length > 0),
    tests: tests.every((list) => list.length > 0) ? [...new Set(tests.flat())] : [],
  };
}

export async function branchCi(project: Project, branches: string[]): Promise<BranchCi[]> {
  const root = project.root;
  // A base-branch connector is never permission to probe other tips with a token.
  const targets = ciTargets(project).filter(t=>healthRoutes.route(project,t).via==='direct');
  if(!targets.length)return [];
  const health = await baseHealth(project).catch(() => undefined);
  const heads = new Map(project.branches.map((b) => [b.name, b.head]));
  const out: BranchCi[] = [];
  // Only share base details within this check so permission changes can be retried.
  const baseFailures = new Map<string, ReturnType<typeof failuresOf>>();
  /** A target that turned the first branch away (no token, no access) turns the rest away too: ask once. */
  const refused = new Map<string, string>();
  await pool(branches.slice(0, 30), 4, async (branch) => {
    const sha = heads.get(branch);
    if (!sha) return;
    // Pushed: some CI remote has this exact commit on the branch.
    let pushed = false;
    for (const t of targets) {
      const remote = (await git(root, ['rev-parse', '--verify', '-q', `refs/remotes/${t.remote}/${branch}`])).stdout.trim();
      if (remote === sha) pushed = true;
    }
    for (const t of targets) {
      const p = CI_PROVIDERS.find((x) => x.id === t.provider)!;
      const ci = health?.ci.find((c) => c.target.host === t.host && c.target.project === t.project);
      const targetKey = t.host + '/' + t.project;
      const key = JSON.stringify([project.id, healthRoutes.version(project), targetKey, branch, sha, project.baseBranch, health?.head?.sha, ci?.verdict, ci?.current.map(r => r.id)]);
      const hit = cache.get(key);
      // A settled result (every run on the tip finished) holds for half an hour, since a re-run can
      // change it; anything else (running, or an older commit's run standing in) for a minute.
      if (!ci?.error && hit && Date.now() - hit.at < (hit.settled ? 30 * 60_000 : 60_000)) {
        out.push({ branch, pushed, ...hit.value });
        continue;
      }
      const { token } = await readCiToken(t);
      const row: BranchCi = { branch, sha, pushed, label: p.label, verdict: 'none', failing: [], sameAsBase: [], newHere: [], unit: 'jobs' };
      const no = refused.get(targetKey);
      if (no) {
        out.push({ ...row, verdict: 'unknown', error: no });
        continue;
      }
      try {
        let runs = await p.runsForSha(t, sha, token);
        if (!runs.length) {
          // Nothing for the tip yet: show the branch's last run, marked as older.
          const older = (await p.runs(t, branch, token)).filter((r) => FINAL.has(r.status));
          if (older.length) {
            runs = older.filter((r) => r.sha === older[0].sha);
            row.stale = true;
          }
        }
        const { verdict, decisive } = judgeCommit(t.provider, runs);
        row.verdict = verdict;
        row.url = decisive[0]?.url ?? runs[0]?.url;
        row.at = runs[0]?.at;
        if (verdict === 'failing') {
          const failures = await failuresOf(p, t, decisive, token);
          const baseRed = ci?.current.filter((r) => r.status === 'failed') ?? [];
          let baseRead = baseFailures.get(targetKey);
          if (!baseRead) {
            baseRead = failuresOf(p, t, baseRed, token);
            baseFailures.set(targetKey, baseRead);
          }
          const base = await baseRead;
          const useTests = failures.tests.length > 0 && (!baseRed.length || base.tests.length > 0);
          row.unit = useTests ? 'tests' : 'jobs';
          row.failing = useTests ? failures.tests : failures.jobs;
          if (!failures.complete || !base.complete || ci?.error || !ci?.connected) {
            row.comparisonIssue = 'Couldn’t compare failures. Check run and job read access for both branches.';
          } else {
            Object.assign(row, compareFailures(row.failing, useTests ? base.tests : base.jobs));
          }
        }
        const { branch: _b, pushed: _p, ...value } = row;
        if (cache.size > 2000) cache.clear();
        const settled = !row.stale && runs.length > 0 && runs.every((r) => FINAL.has(r.status));
        if (!row.comparisonIssue) cache.set(key, { at: Date.now(), value, settled });
      } catch (e) {
        row.verdict = 'unknown';
        row.error = explainCiError(e, !!token, t.provider);
        if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) refused.set(targetKey, row.error);
      }
      out.push(row);
    }
  });
  const order = new Map(branches.map((b, i) => [b, i]));
  return out.sort((a, b) => (order.get(a.branch) ?? 0) - (order.get(b.branch) ?? 0));
}
