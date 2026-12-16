// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { git } from './util';

/**
 * What landed on the base branch, and when.
 *
 * A branch with nothing base lacks counts as merged, but that alone doesn't say when it landed,
 * or whether it ever had work of its own: a thread's claude/… branch that never got a commit, or
 * was only fast-forwarded to base, has nothing base lacks either. This walks base's own history
 * for the window: each commit on its first-parent line, and everything each merge brought in, so
 * every branch head is matched to the base commit that took it in.
 */
export interface Landed {
  /** The branch as git names it, or as its merge commit named it if the branch was deleted since. */
  branch: string;
  /** When base got it: the merge commit's (or base commit's) committer time. */
  at: number;
  /** merge: a merge commit took it in. direct: base moved onto its commits (fast-forward). copy: rebased or cherry-picked, so `at` is its last commit, not the landing. */
  how: 'merge' | 'direct' | 'copy';
  /** The merge commit on base. */
  sha?: string;
  subject?: string;
  deleted?: boolean;
  inclusion?: { merge: string; carrier?: string; via?: string };
}

export interface BranchHead {
  name: string;
  head?: string;
  lastCommitAt?: number;
  ahead?: number;
  exists: boolean;
  isBase: boolean;
}

interface BaseLine {
  /** First-parent commits in the window, newest first; `from` is a merge's second parent. */
  line: { sha: string; at: number; from?: string; twoParents: boolean; subject: string }[];
  /** Commit → index in `line` of the base commit that took it in. */
  landing: Map<string, number>;
}

const lineCache = new Map<string, BaseLine>();

async function baseLine(root: string, baseSha: string, since: number): Promise<BaseLine> {
  const key = `${root}|${baseSha}|${Math.floor(since / 3_600_000)}`;
  const hit = lineCache.get(key);
  if (hit) return hit;
  const empty: BaseLine = { line: [], landing: new Map() };
  const log = await git(root, ['--no-replace-objects','log', '--first-parent', `--since=${Math.floor(since / 1000)}`, '--format=%H%x1f%ct%x1f%P%x1f%s%x1e', baseSha], 30_000);
  if (log.code !== 0) return empty;
  const rows = log.stdout
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => r.split('\x1f'));
  if (!rows.length) return empty;
  const line = rows.map(([sha, ct, parents, subject]) => ({ sha, at: Number(ct) * 1000, from: (parents ?? '').trim().split(' ')[1], twoParents: parents?.trim().split(' ').length === 2, subject: subject ?? '' }));
  // Every commit base gained in the window, with its parents.
  const cut = (rows[rows.length - 1][2] ?? '').trim().split(' ')[0];
  const list = await git(root, ['--no-replace-objects','rev-list', '--parents', baseSha, ...(cut ? [`^${cut}`] : [])], 30_000);
  if (list.code !== 0) return empty;
  const parents = new Map<string, string[]>();
  for (const l of list.stdout.split('\n')) {
    const [sha, ...ps] = l.trim().split(' ');
    if (sha) parents.set(sha, ps);
  }
  // Oldest first: each base commit takes in itself and whatever its other parents bring that is not yet in.
  const landing = new Map<string, number>();
  for (let i = line.length - 1; i >= 0; i--) {
    const c = line[i].sha;
    landing.set(c, i);
    const stack = (parents.get(c) ?? []).slice(1);
    while (stack.length) {
      const p = stack.pop()!;
      if (landing.has(p) || !parents.has(p)) continue;
      landing.set(p, i);
      stack.push(...parents.get(p)!);
    }
  }
  const value = { line, landing };
  if (lineCache.size > 16) lineCache.clear();
  lineCache.set(key, value);
  return value;
}

/** A branch's reflog: when it was made, and whether a commit of its own produced `head`. */
async function reflog(commonDir: string, name: string, head: string): Promise<{ createdAt: number; madeHead: boolean } | undefined> {
  let text: string;
  try {
    text = await fsp.readFile(path.join(commonDir, 'logs', 'refs', 'heads', ...name.split('/')), 'utf8');
  } catch {
    return undefined;
  }
  const lines = text.split('\n').filter(Boolean);
  if (!lines.length) return undefined;
  const parse = (l: string) => {
    const tab = l.indexOf('\t');
    const meta = (tab < 0 ? l : l.slice(0, tab)).split(' ');
    return { to: meta[1], at: Number(meta[meta.length - 2]) * 1000, msg: tab < 0 ? '' : l.slice(tab + 1) };
  };
  const first = parse(lines[0]);
  // A commit, merge, cherry-pick or rebase on the branch, not a fast-forward to someone else's commit.
  const madeHead = lines.map(parse).some((e) => e.to === head && !/^branch: Created|^reset:|^checkout:|Fast-forward/.test(e.msg));
  return { createdAt: first.at, madeHead };
}

/**
 * The branch a merge commit's subject names: git's own `Merge branch 'x'`, GitHub's `Merge pull
 * request #1 from o/x`, and hand-written ones like `land feature/x` or `… (claude/x) into base`.
 */
export function mergedName(subject: string): string | undefined {
  const m =
    /^Merge (?:remote-tracking )?branch ['"]([^'"]+)['"]/.exec(subject) ??
    /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(subject) ??
    /^Merge (?!branch\b|pull\b|remote-tracking\b)([\w.-]+(?:\/[\w.-]+)*) into\b/.exec(subject) ??
    /\bland(?:s|ed|ing)? ([\w.-]+\/[\w./-]*\w)/.exec(subject) ??
    /\(([\w.-]+\/[\w./-]*\w)\)/.exec(subject);
  return m?.[1];
}

const reflogCache = new Map<string, Promise<{ createdAt: number; madeHead: boolean } | undefined>>();

/**
 * Branches that landed on base since `since`, newest first, and branches whose head is only a
 * commit base already had (made and never committed to, or fast-forwarded to base).
 */
export async function landedOnBase(
  root: string,
  commonDir: string,
  base: string,
  baseSha: string,
  branches: BranchHead[],
  since: number,
  /** The remote copies of base (origin/main, gitlab/main_stable): work often lands there first. Looked up when not given. */
  remoteTips?: string[],
): Promise<{ landed: Landed[]; noCommits: Set<string> }> {
  const landed: Landed[] = [];
  const noCommits = new Set<string>();
  if (!baseSha) return { landed, noCommits };
  if (!remoteTips) {
    const refs = await git(root, ['for-each-ref', '--format=%(objectname)', `refs/remotes/*/${base}`]);
    remoteTips = refs.code === 0 ? [...new Set(refs.stdout.split('\n').map((l) => l.trim()).filter(Boolean))] : [];
  }
  const [local, ...remotes] = await Promise.all([baseSha, ...remoteTips.filter((t) => t && t !== baseSha)].map((tip) => baseLine(root, tip, since)));
  const lines = [local, ...remotes];
  const onLine = (sha: string) => lines.some((l) => l.line[l.landing.get(sha) ?? -1]?.sha === sha);
  /** Where a commit first landed: the earliest base commit, on any line, that took it in. */
  const firstLanding = (sha: string) => {
    let best: { c: BaseLine['line'][number]; direct: boolean } | undefined;
    for (const l of lines) {
      const i = l.landing.get(sha);
      if (i === undefined) continue;
      const c = l.line[i];
      if (!best || c.at < best.c.at) best = { c, direct: c.sha === sha };
    }
    return best;
  };
  const used = new Set<string>();
  const names = new Set(branches.filter((b) => b.exists).map((b) => b.name));

  await Promise.all(
    branches.map(async (b) => {
      if (!b.exists || b.isBase || !b.head || b.ahead !== 0) return;
      const key = `${commonDir}|${b.name}|${b.head}`;
      if (!reflogCache.has(key)) {
        if (reflogCache.size > 4000) reflogCache.clear();
        reflogCache.set(key, reflog(commonDir, b.name, b.head));
      }
      const rl = await reflogCache.get(key)!;
      // Head is a base commit: work of its own only if the branch made it (else it was cut from or synced to base).
      // Head elsewhere: nothing of its own if the branch was made after its head was committed.
      const onBase = onLine(b.head);
      if (onBase && !rl) return;
      const none = !!rl && !rl.madeHead && (onBase || (b.lastCommitAt !== undefined && b.lastCommitAt < rl.createdAt));
      if (none) return void noCommits.add(b.name);
      // Only what local base has counts: that is what ahead/behind and merged measure against.
      // A missing row can also mean an old landing or an incomplete history read.
      const entry = local.line[local.landing.get(b.head) ?? -1];
      if (!entry) return;
      const via = entry.twoParents && entry.from !== b.head ? entry.from : undefined;
      const carriers = via ? branches.filter(x => x.exists && !x.isBase && x.head === via) : [];
      const inclusion = entry.sha === b.head ? undefined : {
        merge:entry.sha, via, carrier:carriers.length === 1 ? carriers[0].name : undefined,
      };
      const f = firstLanding(b.head)!;
      used.add(f.c.sha);
      landed.push({ branch: b.name, at: f.c.at, inclusion, how: f.direct ? 'direct' : 'merge', ...(f.direct ? {} : { sha: f.c.sha, subject: f.c.subject }) });
    }),
  );

  // Merges of branches deleted since, named by their merge commit. Syncs between local and remote base are not landings.
  const seen = new Set<string>();
  // A merge of something a base line already had (remote base into local, or back) is a sync.
  const sync = (m: BaseLine['line'][number]) =>
    lines.some((l) => {
      const c = l.line[l.landing.get(m.from!) ?? -1];
      return !!c && c.sha !== m.sha && c.at <= m.at;
    });
  for (const l of lines) {
    for (const c of l.line) {
      if (!c.from || seen.has(c.sha)) continue;
      seen.add(c.sha);
      if (used.has(c.sha) || !local.landing.has(c.sha) || sync(c)) continue;
      const name = mergedName(c.subject);
      if (name && (name === base || name.endsWith(`/${base}`) || names.has(name))) continue;
      if (!name && new RegExp(`\\b(sync|take|takes)\\b[^]*\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(c.subject)) continue;
      landed.push({ branch: name ?? '', at: c.at, how: 'merge', sha: c.sha, subject: c.subject, deleted: true });
    }
  }
  landed.sort((a, b) => b.at - a.at || a.branch.localeCompare(b.branch));
  return { landed, noCommits };
}
