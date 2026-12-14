// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project } from '../types';
import { git, pool } from '../util';
import { CI_PROVIDERS, explainCiError, readCiToken, type CiRun, type CiTarget, type RunStatus } from './ci';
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
}

const FINAL = new Set<RunStatus>(['success', 'failed']);

/** One commit's runs to a verdict: GitHub runs one per workflow, GitLab one pipeline (the newest). */
export function judgeCommit(provider: string, runs: CiRun[]): { verdict: BranchCi['verdict']; decisive: CiRun[] } {
  if (!runs.length) return { verdict: 'none', decisive: [] };
  let latest: CiRun[];
  if (provider === 'github') {
    const seen = new Set<string>();
    latest = runs.filter((r) => !seen.has(r.name ?? '') && seen.add(r.name ?? ''));
  } else latest = [runs[0]];
  if (latest.some((r) => r.status === 'failed')) return { verdict: 'failing', decisive: latest.filter((r) => r.status === 'failed') };
  if (latest.some((r) => r.status === 'running' || r.status === 'pending')) return { verdict: 'running', decisive: latest };
  if (latest.some(r=>r.status==='success') && latest.every((r) => r.status === 'success' || r.status === 'skipped')) return { verdict: 'passing', decisive: latest };
  return { verdict: 'unknown', decisive: latest };
}

/** Splits a branch's failures into the ones base shares and the new ones. */
export function compareFailures(failing: string[], base: string[]): { sameAsBase: string[]; newHere: string[] } {
  const b = new Set(base);
  return { sameAsBase: failing.filter((f) => b.has(f)), newHere: failing.filter((f) => !b.has(f)) };
}

/** Finished commits never change, so their results are kept; running ones are asked again after a minute. */
const cache = new Map<string, { at: number; value: Omit<BranchCi, 'branch' | 'pushed'>; failures: { jobs: string[]; tests: string[] }; settled: boolean }>();
const baseFailures = new Map<string, { jobs: string[]; tests: string[] }>();

async function failuresOf(p: (typeof CI_PROVIDERS)[number], t: CiTarget, runs: CiRun[], token?: string) {
  const jobs = (await Promise.all(runs.map((r) => p.failedJobs(t, r, token).catch(() => [] as string[])))).flat();
  const tests = p.failedTests ? (await Promise.all(runs.map((r) => p.failedTests!(t, r, token).catch(() => [] as string[])))).flat() : [];
  return { jobs: [...new Set(jobs)], tests: [...new Set(tests)] };
}

export async function branchCi(project: Project, branches: string[]): Promise<BranchCi[]> {
  const root = project.root;
  const targets: CiTarget[] = [];
  for (const r of project.remotes) {
    for (const p of CI_PROVIDERS) {
      const t = p.target(r.name, r.url);
      if (t && !targets.some((x) => x.host === t.host && x.project === t.project)) targets.push(t);
    }
  }
  const health = await baseHealth(project).catch(() => undefined);
  const heads = new Map(project.branches.map((b) => [b.name, b.head]));
  const out: BranchCi[] = [];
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
      const key = `${t.host}/${t.project}@${sha}`;
      const hit = cache.get(key);
      // A settled result (every run on the tip finished) holds for half an hour, since a re-run can
      // change it; anything else (running, or an older commit's run standing in) for a minute.
      if (hit && Date.now() - hit.at < (hit.settled ? 30 * 60_000 : 60_000)) {
        out.push({ branch, pushed, ...hit.value });
        continue;
      }
      const { token } = await readCiToken(t);
      const row: BranchCi = { branch, sha, pushed, label: p.label, verdict: 'none', failing: [], sameAsBase: [], newHere: [], unit: 'jobs' };
      const no = refused.get(key.split('@')[0]);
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
        let failures = { jobs: [] as string[], tests: [] as string[] };
        if (verdict === 'failing') {
          failures = await failuresOf(p, t, decisive, token);
          // Base's failures to compare with: the same jobs or tests on base's latest finished run.
          const ci = health?.ci.find((c) => c.target.host === t.host && c.target.project === t.project);
          const baseRed = ci?.current.filter((r) => r.status === 'failed') ?? [];
          const bKey = `${t.host}/${t.project}:${baseRed.map((r) => r.id).join(',')}`;
          let base = baseFailures.get(bKey);
          if (!base) {
            base = baseRed.length ? await failuresOf(p, t, baseRed, token) : { jobs: [], tests: [] };
            baseFailures.set(bKey, base);
          }
          const useTests = failures.tests.length > 0;
          row.unit = useTests ? 'tests' : 'jobs';
          row.failing = useTests ? failures.tests : failures.jobs;
          Object.assign(row, compareFailures(row.failing, useTests ? base.tests : base.jobs));
        }
        const { branch: _b, pushed: _p, ...value } = row;
        if (cache.size > 2000) cache.clear();
        const settled = !row.stale && runs.length > 0 && runs.every((r) => FINAL.has(r.status));
        cache.set(key, { at: Date.now(), value, failures, settled });
      } catch (e) {
        row.verdict = 'unknown';
        row.error = explainCiError(e, !!token);
        if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) refused.set(key.split('@')[0], row.error);
      }
      out.push(row);
    }
  });
  const order = new Map(branches.map((b, i) => [b, i]));
  return out.sort((a, b) => (order.get(a.branch) ?? 0) - (order.get(b.branch) ?? 0));
}
