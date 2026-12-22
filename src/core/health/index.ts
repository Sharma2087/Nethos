// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { ciTargets, healthRoutes, type Access } from './routes';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { Project } from '../types';
import { targetHistory, type TargetHistory, type HistoryEntry } from './history';
import { OVERVIEW_DAYS, historyStart } from './history-window';
import { aheadBehind } from '../git';
import { git } from '../util';
import { CI_PROVIDERS, judgeCommit, explainCiError, readCiToken, type CiRun, type CiTarget } from './ci';

/** Is the base branch healthy? CI first; git tells the rest. */

export interface CiStatus {
  target: CiTarget;
  access?: Access;
  readAt?: number;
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
  jobDetailsUnavailable?: boolean;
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
  history?: TargetHistory;
  /** Last seven calendar days in the same scope as history. */
  landings: HistoryEntry[];
  reverts: CommitRef[];
  /** Local non-merge commits on the first-parent line, past seven days. */
  direct7?: number;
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
function lastFetch(project: Project) {
  try { return statSync(path.join(project.commonDir, 'FETCH_HEAD')).mtimeMs; }
  catch { return undefined; }
}

const inputsFor = (project: Project) => JSON.stringify([
  healthRoutes.version(project),project.root, project.baseBranch, project.branches.find((b) => b.isBase)?.head,
  project.branches.find((b) => b.isBase)?.upstream, project.remotes, lastFetch(project), historyStart(Date.now(), 1),
]);

function withCheckout(health: BaseHealth, project: Project): BaseHealth {
  const main = project.worktrees.find((w) => w.isMain);
  const checkout = main && { path: main.path, branch: main.branch, dirty: main.status ? main.status.staged + main.status.unstaged + main.status.untracked : 0 };
  return { ...health, checkout };
}

/** The last health check, if one ran in the past hour; never starts one. */
export const knownHealth = (project: Project): BaseHealth | undefined => {
  const hit = cache.get(project.id);
  if (hit?.result?.ci.some(c=>c.readAt && Date.now()-c.readAt>=15*60_000))return undefined;
  return hit?.result && hit.inputs === inputsFor(project) && Date.now() - hit.result.checkedAt < 60 * 60_000
    ? withCheckout(hit.result, project) : undefined;
};

/** Show the saved connection without contacting any provider or checking other repositories. */
export function repositoryStatus(project: Project, target: CiTarget): CiStatus {
  const access = healthRoutes.route(project, target);
  const cached = knownHealth(project)?.ci.find(c => c.target.provider === target.provider &&
    c.target.host === target.host && c.target.project === target.project && c.access?.id === access.id);
  if (cached) return cached;
  const provider = CI_PROVIDERS.find(p => p.id === target.provider)!;
  const sha = project.branches.find(b => b.name === project.baseBranch)?.head ?? '';
  const snapshot = healthRoutes.snapshot(project, target, access, sha);
  return {
    target, access, label: provider.label, tokenHelp: provider.tokenHelp,
    connected: !!snapshot?.runs, error: snapshot?.error, readAt: snapshot?.at,
    runs: snapshot?.runs ?? [], failedJobs: [],
    ...judgeRuns(target.provider, snapshot?.runs?.filter(r => r.sha === sha) ?? []),
  };
}

/** Passive reads can reuse a connector snapshot, never start an agent turn.
 * Recheck access between remote operations in case the user just switched it. */
export async function readBaseCi(project: Project, t: CiTarget, baseSha: string): Promise<CiStatus> {
  const p = CI_PROVIDERS.find(x => x.id === t.provider)!;
  const access = healthRoutes.route(project, t);
  const version = healthRoutes.version(project);
  const current = () => healthRoutes.version(project) === version && healthRoutes.route(project, t).via === 'direct';
  const s: CiStatus = { target: t, label: p.label, tokenHelp: p.tokenHelp, connected: false, access, runs: [], current: [], verdict: 'unknown', failedJobs: [] };
  if (access.via === 'local') return s;
  // Keep Direct credentials out of passive discovery. The connection editor can check them on demand.
  if (access.implicit && (t.provider === 'gitlab' || t.provider === 'github')) return s;
  // Keep every remote visible, but a saved source (including Local only)
  // suppresses implicit API reads on other repositories at this provider.
  if (access.implicit && ciTargets(project).some(other =>
      other.provider === t.provider && !healthRoutes.route(project, other).implicit)) return s;
  if (access.via !== 'direct') {
    const snap = healthRoutes.snapshot(project, t, access, baseSha);
    s.readAt = snap?.at;
    s.error = snap?.error;
    if (snap?.runs) {
      s.connected = true;
      s.runs = snap.runs;
      Object.assign(s, judgeRuns(t.provider, s.runs.filter(r => r.sha === baseSha)));
    }
    return s;
  }
  const {token, source} = await readCiToken(t);
  if (!current()) return repositoryStatus(project, t);
  s.tokenSource = source;
  try {
    s.runs = await p.runs(t, project.baseBranch, token);
    if (!current()) return repositoryStatus(project, t);
    s.connected = true;
    Object.assign(s, judgeRuns(t.provider, s.runs.filter(r => !!baseSha && r.sha === baseSha)));
    const failed = s.current.filter(r => r.status === 'failed');
    if (failed.length) {
      const jobs = await Promise.allSettled(failed.map(r => p.failedJobs(t, r, token)));
      s.failedJobs = jobs.flatMap(job => job.status === 'fulfilled' ? job.value : []);
      if (jobs.some(job => job.status === 'rejected')) s.jobDetailsUnavailable = true;
    }
  } catch (e) {
    s.error = explainCiError(e, !!token, t.provider);
  }
  return current() ? s : repositoryStatus(project, t);
}

export async function baseHealth(project: Project, force = false): Promise<BaseHealth> {
  const inputs = inputsFor(project);
  const hit = cache.get(project.id);
  const same = hit?.inputs === inputs ? hit : undefined;
  if (!force && same?.pending) return withCheckout(await same.pending, project);
  if (!force && same?.result && !same.result.ci.some(c=>c.readAt && Date.now()-c.readAt>=15*60_000) && Date.now() - same.result.checkedAt < 90_000) return withCheckout(same.result, project);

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

  const headRes = await git(root, ['--no-replace-objects', 'log', '-1', fmt, ref, '--']);
  const head = headRes.code === 0 ? rows(headRes.stdout)[0] : undefined;
  const revision = head?.sha ?? ref;
  const now = Date.now();
  const overviewStart = historyStart(now, OVERVIEW_DAYS);
  const fetchedAt = lastFetch(project);
  // Pin one revision per remote for both the sync comparison and the history.
  const remotes = await Promise.all(project.remotes.map(async r => {
    const res = await git(root, ['--no-replace-objects', 'rev-parse', '--verify', '-q', `refs/remotes/${r.name}/${base}^{commit}`]);
    return { ...r, head: res.code === 0 ? res.stdout.trim() : undefined };
  }));
  const upstream = project.branches.find(b => b.isBase)?.upstream;
  const [history, revertRes, directRes, comparisons] = await Promise.all([
    targetHistory(root, base, head?.sha, upstream, remotes, now),
    git(root, ['log', '--since=14.days', '-i', '--grep=^revert', fmt, revision, '--']),
    git(root, ['rev-list', '--count', '--first-parent', '--no-merges', '--since=7.days', revision, '--']),
    Promise.all(remotes.map(async r => {
      const ab = r.head && head ? await aheadBehind(root, r.head, head.sha) : undefined;
      return ab && { remote: r.name, ahead: ab.ahead, behind: ab.behind };
    })),
  ]);
  const sync = comparisons.filter(c => c !== undefined);
  const baseSha = head?.sha ?? '';
  // CI, one target per remote host/project.
  const targets = ciTargets(project);
  const version=healthRoutes.version(project);
  const checked = await Promise.all(targets.map(t => readBaseCi(project, t, baseSha)));
  const ci = version===healthRoutes.version(project) ? checked : targets.map(t=>repositoryStatus(project,t));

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
            : `Local history for ${base}`;

  return {
    branch: base,
    head,
    verdict,
    summary,
    ci,
    sync,
    fetchedAt,
    history,
    landings: history.entries.filter(c => c.at >= overviewStart),
    reverts: rows(revertRes.stdout).filter(c => /^revert(?:\(.*?\))?[!: ]/i.test(c.subject)),
    direct7: directRes.code === 0 && /^\d+$/.test(directRes.stdout.trim()) ? Number(directRes.stdout.trim()) : undefined,
    checkedAt: Date.now(),
  };
}
