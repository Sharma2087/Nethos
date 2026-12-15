// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { statSync } from 'node:fs';
import path from 'node:path';
import type { Project } from '../types';
import { aheadBehind } from '../git';
import { git } from '../util';
import { CI_PROVIDERS, judgeCommit, explainCiError, readCiToken, type CiRun, type CiTarget } from './ci';

/** Is the base branch healthy? CI first; git tells the rest. */

export interface CiStatus {
  target: CiTarget;
  label: string;
  tokenHelp: string;
  connected: boolean;
  tokenSource?: 'env' | 'keychain';
  error?: string;
  runs: CiRun[];
  /** Decisive runs for the exact local base revision. */
  current: CiRun[];
  verdict: 'healthy' | 'failing' | 'running' | 'unknown';
  lastGreenAt?: number;
  /** When the current red streak began. */
  failingSince?: number;
  failedJobs: string[];
}

export interface CommitRef {
  sha: string;
  at: number;
  subject: string;
  author?: string;
}

export interface BaseHealth {
  branch: string;
  head?: CommitRef;
  verdict: 'healthy' | 'failing' | 'running' | 'unknown';
  summary: string;
  ci: CiStatus[];
  /** Local base vs each remote's copy of it. */
  sync: { remote: string; ahead: number; behind: number }[];
  fetchedAt?: number;
  checkout?: { path: string; branch?: string; dirty: number };
  landings: CommitRef[];
  reverts: CommitRef[];
  /** Commits pushed straight onto base (not through a merge) in 7 days. */
  direct7: number;
  checkedAt: number;
}

export function judgeRuns(provider: string, runs: CiRun[]): Pick<CiStatus, 'current' | 'verdict' | 'lastGreenAt' | 'failingSince'> {
  const lastGreenAt = runs.find((r) => r.status === 'success')?.at;
  const {verdict:status,decisive:current} = judgeCommit(provider,runs);
  const failing = status === 'failing';
  let failingSince: number | undefined;
  if (failing) {
    // Oldest failure in the unbroken run of failures up to now.
    for (const r of runs) {
      if (r.status === 'success') break;
      if (r.status === 'failed') failingSince = r.at;
    }
  }
  const verdict = status==='passing' ? 'healthy' : status==='none' ? 'unknown' : status;
  return { current, verdict, lastGreenAt, failingSince };
}

interface HealthEntry {
  inputs: string;
  result?: BaseHealth;
  pending?: Promise<BaseHealth>;
}

const cache = new Map<string, HealthEntry>();
const inputsFor = (project: Project) => JSON.stringify([
  project.root, project.baseBranch, project.branches.find((b) => b.isBase)?.head, project.remotes,
]);

function withCheckout(health: BaseHealth, project: Project): BaseHealth {
  const main = project.worktrees.find((w) => w.isMain);
  const checkout = main && { path: main.path, branch: main.branch, dirty: main.status ? main.status.staged + main.status.unstaged + main.status.untracked : 0 };
  return { ...health, checkout };
}

/** The last health check, if one ran in the past hour; never starts one. */
export const knownHealth = (project: Project): BaseHealth | undefined => {
  const hit = cache.get(project.id);
  return hit?.result && hit.inputs === inputsFor(project) && Date.now() - hit.result.checkedAt < 60 * 60_000
    ? withCheckout(hit.result, project) : undefined;
};

export async function baseHealth(project: Project, force = false): Promise<BaseHealth> {
  const inputs = inputsFor(project);
  const hit = cache.get(project.id);
  const same = hit?.inputs === inputs ? hit : undefined;
  if (!force && same?.pending) return withCheckout(await same.pending, project);
  if (!force && same?.result && Date.now() - same.result.checkedAt < 90_000) return withCheckout(same.result, project);

  // Only the latest request owns this project's cache slot. Slow reads complete for their own callers.
  const pending = collectHealth(project);
  const entry: HealthEntry = { inputs, result: same?.result, pending };
  cache.set(project.id, entry);
  try {
    entry.result = await pending;
    return withCheckout(entry.result, project);
  } finally {
    entry.pending = undefined;
  }
}

async function collectHealth(project: Project): Promise<BaseHealth> {
  const root = project.root;
  const base = project.baseBranch;
  const ref = `refs/heads/${base}`;
  const fmt = '--format=%H%x1f%ct%x1f%an%x1f%s%x1e';
  const rows = (s: string): CommitRef[] =>
    s
      .split('\x1e')
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => {
        const [sha, ct, author, subject] = r.split('\x1f');
        return { sha, at: Number(ct) * 1000, author, subject };
      });

  const headRes = await git(root, ['log', '-1', fmt, ref, '--']);
  const head = rows(headRes.stdout)[0];
  const revision = head?.sha ?? ref;
  const [landRes, revertRes, directRes] = await Promise.all([
    git(root, ['log', '--first-parent', '--merges', '--since=7.days', fmt, revision, '--']),
    git(root, ['log', '--since=14.days', '-i', '--grep=revert', fmt, revision, '--']),
    git(root, ['rev-list', '--count', '--first-parent', '--no-merges', '--since=7.days', revision, '--']),
  ]);

  // Local base vs each remote's copy.
  const baseSha = head?.sha ?? '';
  const sync: BaseHealth['sync'] = [];
  for (const r of project.remotes) {
    const res = await git(root, ['rev-parse', '--verify', '-q', `refs/remotes/${r.name}/${base}`]);
    const sha = res.stdout.trim();
    if (!sha || !baseSha) continue;
    const ab = await aheadBehind(root, sha, baseSha);
    if (ab) sync.push({ remote: r.name, ahead: ab.ahead, behind: ab.behind });
  }
  let fetchedAt: number | undefined;
  try {
    fetchedAt = statSync(path.join(project.commonDir, 'FETCH_HEAD')).mtimeMs;
  } catch {
    /* never fetched */
  }
  // CI, one target per remote host/project.
  const targets: CiTarget[] = [];
  for (const r of project.remotes) {
    for (const p of CI_PROVIDERS) {
      const t = p.target(r.name, r.url);
      if (t && !targets.some((x) => x.host === t.host && x.project === t.project)) targets.push(t);
    }
  }
  const ci = await Promise.all(
    targets.map(async (t): Promise<CiStatus> => {
      const p = CI_PROVIDERS.find((x) => x.id === t.provider)!;
      const { token, source } = await readCiToken(t);
      const s: CiStatus = { target: t, label: p.label, tokenHelp: p.tokenHelp, connected: false, tokenSource: source, runs: [], current: [], verdict: 'unknown', failedJobs: [] };
      try {
        s.runs = await p.runs(t, base, token);
        s.connected = true;
        Object.assign(s, judgeRuns(t.provider, s.runs.filter(r => !!baseSha && r.sha === baseSha)));
        const failed = s.current.filter((r) => r.status === 'failed');
        if (failed.length) s.failedJobs = (await Promise.all(failed.map((r) => p.failedJobs(t, r, token).catch(() => [] as string[])))).flat();
      } catch (e) {
        s.error = explainCiError(e, !!token);
      }
      return s;
    }),
  );

  const live = ci.filter((c) => c.connected && c.verdict !== 'unknown');
  const verdict: BaseHealth['verdict'] = live.some((c) => c.verdict === 'failing')
    ? 'failing'
    : live.some((c) => c.verdict === 'running')
      ? 'running'
      : live.some((c) => c.verdict === 'healthy')
        ? 'healthy'
        : 'unknown';
  const red = live.find((c) => c.verdict === 'failing');
  const summary =
    verdict === 'failing'
      ? `${red!.label} is failing on ${base}${red!.failedJobs.length ? `: ${red!.failedJobs.slice(0, 3).join(', ')}` : ''}`
      : verdict === 'healthy'
        ? `${live.filter(c=>c.verdict==='healthy').map(c => c.label).join(' and ')} green on ${base}`
        : verdict === 'running'
          ? `Pipeline on ${base} is still running`
          : ci.some(c=>c.connected)
            ? `No conclusive pipeline for this revision of ${base}`
            : ci.length ? 'Remote checks are optional. Local history is available.'
             : `No CI found for ${base}'s remotes`;

  return {
    branch: base,
    head,
    verdict,
    summary,
    ci,
    sync,
    fetchedAt,
    landings: rows(landRes.stdout),
    reverts: rows(revertRes.stdout).filter((c) => /^revert\b|^revert\(|\brevert[s]? /i.test(c.subject)),
    direct7: Number(directRes.stdout.trim()) || 0,
    checkedAt: Date.now(),
  };
}
