// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Project, Worktree, WorktreeOwner, WorktreeStatus } from './types';
import { HOME, git, pool } from './util';
import { changedCommitCache } from './commit-cache';
import { folderAccessDenied, folderPresence, markFolderBlocked, recordFolderAccess } from './folder-access';

/** Identity of the base used for branch comparisons in this snapshot. */
export const comparisonBase = (project: Project): string =>
  JSON.stringify([project.baseBranch, project.branches.find((b) => b.isBase)?.head]);

// A change to either feature tip invalidates pairwise conflicts and
// readiness even while the base stays fixed.
export const comparisonInputs = (project: Project): string =>
  JSON.stringify([comparisonBase(project), project.branches.map(b => [b.name, b.head, b.dirty, b.state === 'closed'])]);

/** Where a path sits in a git repository, found by walking up to the nearest `.git`. */
export interface RepoLocation {
  /** Top of the working tree (main checkout or linked worktree). */
  toplevel: string;
  /** Shared git dir; identical for every worktree of one repository. This is the project id. */
  commonDir: string;
}

const locCache = new Map<string, RepoLocation | null>();

function real(p: string): string | undefined {
  try {
    return realpathSync(p);
  } catch (error) {
    if (recordFolderAccess(error, p, 'realpath')) return;
    return p;
  }
}

/** Resolve a directory to its repository purely from the filesystem (no git process). */
export function locateRepo(dir: string): RepoLocation | undefined {
  if (locCache.has(dir)) return locCache.get(dir) ?? undefined;
  let cur = dir;
  let result: RepoLocation | undefined;
  const denied = (error: unknown, file: string, operation: 'read' | 'stat') => {
    if (!recordFolderAccess(error, file, operation)) return false;
    markFolderBlocked(dir);
    return true;
  };
  while (cur && cur !== path.dirname(cur)) {
    const dotgit = path.join(cur, '.git');
    let st;
    try {
      st = statSync(dotgit);
    } catch (error) {
      if (denied(error, dotgit, 'stat')) return;
      cur = path.dirname(cur);
      continue;
    }
    if (st.isDirectory()) {
      const toplevel = real(cur), commonDir = real(dotgit);
      if (!toplevel || !commonDir) { markFolderBlocked(dir); return; }
      result = { toplevel, commonDir };
    } else {
      // Linked worktree: ".git" is a file pointing at <common>/.git/worktrees/<name>.
      let m;
      try { m = readFileSync(dotgit, 'utf8').match(/gitdir:\s*(.+)/); }
      catch (error) {
        if (denied(error, dotgit, 'read')) return;
        break;
      }
      if (m) {
        const gitdir = path.resolve(cur, m[1].trim());
        let common = gitdir;
        try {
          common = path.resolve(gitdir, readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
        } catch (error) {
          if (denied(error, path.join(gitdir, 'commondir'), 'read')) return;
          /* submodule or odd layout: treat gitdir as its own repo */
        }
        const toplevel = real(cur), commonDir = real(common);
        if (!toplevel || !commonDir) { markFolderBlocked(dir); return; }
        result = { toplevel, commonDir };
      }
    }
    break;
  }
  if (!folderAccessDenied(dir)) locCache.set(dir, result ?? null);
  return result;
}

export function clearLocateCache(): void {
  locCache.clear();
}

/** Judge who made a worktree from where it lives. */
export function worktreeOwner(p: string, isMain: boolean): WorktreeOwner {
  if (isMain) return 'main';
  if (p.includes('/.claude/worktrees/')) return 'claude';
  if (p.includes('/.codex/worktrees/')) return 'codex';
  if (p.includes('/.cursor/worktrees/')) return 'cursor';
  if (/^\/(private\/)?(tmp|var\/folders)\//.test(p) || p.includes('/scratchpad/') || p.startsWith(path.join(HOME, '.claude') + '/')) return 'scratch';
  return 'manual';
}

export async function listWorktrees(root: string): Promise<Worktree[]> {
  const res = await git(root, ['worktree', 'list', '--porcelain']);
  if (res.code !== 0) return [];
  const out: Worktree[] = [];
  let cur: Partial<Worktree> | null = null;
  const flush = () => {
    if (cur?.path) {
      const p = cur.path;
      const isMain = out.length === 0;
      out.push({
        path: p,
        head: cur.head ?? '',
        branch: cur.branch,
        detached: !cur.branch,
        isMain,
        owner: worktreeOwner(p, isMain),
        exists: folderPresence(p) !== 'missing',
      });
    }
    cur = null;
  };
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      flush();
      cur = { path: line.slice(9) };
    } else if (cur && line.startsWith('HEAD ')) cur.head = line.slice(5);
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === '') flush();
  }
  flush();
  return out;
}

export interface BranchRef {
  name: string;
  head: string;
  tree?: string;
  committedAt: number;
  upstream?: string;
  track?: string;
}

export async function listBranches(root: string, requireRead = false): Promise<BranchRef[]> {
  const res = await git(root, [
    '--no-replace-objects','for-each-ref',
    '--format=%(refname:lstrip=2)%00%(objectname)%00%(committerdate:unix)%00%(upstream:short)%00%(upstream:track)%00%(tree)',
    'refs/heads',
  ]);
  if (res.code !== 0) {
    if (requireRead) throw new Error('Could not read the project’s local Git branches. Check the repository folder and try again.');
    return [];
  }
  return res.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [name, head, ts, upstream, track, tree] = l.split('\0');
      return { name, head, tree, committedAt: Number(ts) * 1000, upstream: upstream || undefined, track: track || undefined };
    });
}

export async function listRemotes(root: string): Promise<{ name: string; url: string }[]> {
  const res = await git(root, ['remote', '-v']);
  const seen = new Map<string, string>();
  for (const l of res.stdout.split('\n')) {
    const m = l.match(/^(\S+)\s+(\S+)\s+\(fetch\)/);
    if (m) seen.set(m[1], m[2]);
  }
  return [...seen].map(([name, url]) => ({ name, url }));
}

/**
 * Guess the integration branch: the remote default when available locally, then a conventional
 * integration branch, then the main checkout. Projects can override this in settings.
 */
export async function detectBaseBranch(root: string, mainBranch: string | undefined, branches: BranchRef[]): Promise<string> {
  const names = new Set(branches.map((b) => b.name));
  if (!names.size) return '';
  const res = await git(root, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  const remoteHead = res.stdout.trim().replace(/^refs\/remotes\/origin\//, '');
  if (remoteHead && names.has(remoteHead)) return remoteHead;
  for (const n of ['main', 'master', 'develop', 'trunk']) if (names.has(n)) return n;
  if (mainBranch && names.has(mainBranch)) return mainBranch;
  return branches[0].name;
}

interface CommitCounts { ahead: number; behind: number; matchingPatches?: number }
const abCache = new Map<string, CommitCounts>();

/** Reachability includes every parent of an integration merge. Patch matches are advisory only.
 * Two different patches can share an author, timestamp and subject. None of those proves inclusion. */
export async function aheadBehind(root: string, baseSha: string, headSha: string): Promise<CommitCounts | undefined> {
  if (!baseSha || !headSha) return;
  if (baseSha === headSha) return { ahead: 0, behind: 0 };
  const key = JSON.stringify([root,baseSha,headSha]);
  const hit = abCache.get(key);
  if (hit) return hit;
  const range = baseSha + '...' + headSha;
  const counts = async (...options: string[]) => {
    const result = await git(root, ['--no-replace-objects','rev-list','--count',...options,range]);
    return result.code === 0 ? result.stdout.trim().match(/^(\d+)\s+(\d+)$/) : undefined;
  };
  const raw = await counts('--left-right');
  if (!raw) return;
  const value: CommitCounts = { ahead:Number(raw[2]), behind:Number(raw[1]) };
  if (value.ahead && value.behind) {
    const patches = await counts('--right-only','--no-merges','--cherry-mark');
    if (patches && Number(patches[2]) > 0) value.matchingPatches = Number(patches[2]);
  }
  if (abCache.size >= 8000) abCache.clear();
  abCache.set(key, value);
  return value;
}

const statusCache = new Map<string, WorktreeStatus>();

export async function worktreeStatus(p: string, maxAgeMs = 0): Promise<WorktreeStatus | undefined> {
  const hit = statusCache.get(p);
  if (hit && Date.now() - hit.checkedAt < maxAgeMs) return hit;
  const res = await git(p, ['status', '--porcelain=v2', '--branch'], 15_000);
  if (res.code !== 0) return maxAgeMs > 0 ? hit : undefined;
  const s: WorktreeStatus = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0, checkedAt: Date.now() };
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('# branch.upstream ')) s.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/);
      if (m) {
        s.aheadUpstream = Number(m[1]);
        s.behindUpstream = Number(m[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4);
      if (xy[0] !== '.') s.staged++;
      if (xy[1] !== '.') s.unstaged++;
    } else if (line.startsWith('u ')) s.conflicted++;
    else if (line.startsWith('? ')) s.untracked++;
  }
  statusCache.set(p, s);
  return s;
}

export async function statusMany(paths: string[], maxAgeMs: number): Promise<Map<string, WorktreeStatus>> {
  const out = new Map<string, WorktreeStatus>();
  await pool(paths, 6, async (p) => {
    const s = await worktreeStatus(p, maxAgeMs);
    if (s) out.set(p, s);
  });
  return out;
}

export interface CommitLine {
  sha: string;
  at: number;
  author: string;
  subject: string;
}

export async function commitsBetween(root: string, base: string, head: string, limit = 20): Promise<CommitLine[]> {
  const range = base ? `${base}..${head}` : head;
  const res = await git(root, ['log', `--max-count=${limit}`, '--format=%h%x00%ct%x00%an%x00%s', range, '--']);
  return res.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha, ct, author, subject] = l.split('\0');
      return { sha, at: Number(ct) * 1000, author, subject };
    });
}

export async function diffStat(root: string, base: string, head: string): Promise<{ files: number; insertions: number; deletions: number; top: string[] }> {
  const res = await git(root, ['diff', '--numstat', `${base}...${head}`, '--'], 20_000);
  let files = 0;
  let insertions = 0;
  let deletions = 0;
  const rows: { file: string; n: number }[] = [];
  for (const l of res.stdout.split('\n')) {
    const m = l.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    files++;
    const a = m[1] === '-' ? 0 : Number(m[1]);
    const d = m[2] === '-' ? 0 : Number(m[2]);
    insertions += a;
    deletions += d;
    rows.push({ file: m[3], n: a + d });
  }
  rows.sort((x, y) => y.n - x.n);
  return { files, insertions, deletions, top: rows.slice(0, 12).map((r) => `${r.file} (${r.n})`) };
}

export async function uncommittedFiles(p: string, limit = 25): Promise<string[]> {
  const res = await git(p, ['status', '--porcelain=v1'], 15_000);
  return res.stdout.split('\n').filter(Boolean).slice(0, limit);
}

/**
 * Paths with uncommitted changes in a checkout (staged, unstaged or untracked), relative to its
 * root. An untracked folder is one entry ending in "/". Read with -z, so names with spaces or
 * quotes come back as they are.
 */
export async function uncommittedNames(p: string, limit = 200): Promise<string[]> {
  const res = await git(p, ['status', '--porcelain=v1', '-z'], 15_000);
  if (res.code !== 0) return [];
  const parts = res.stdout.split('\0');
  const out: string[] = [];
  for (let i = 0; i < parts.length && out.length < limit; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    out.push(e.slice(3));
    // A rename or a copy is followed by the path it came from.
    if (e[0] === 'R' || e[0] === 'C') i++;
  }
  return out;
}

/**
 * Read many objects (`<rev>:<path>` or shas) through one `git cat-file --batch`.
 * Returns blob sha and text per request; missing objects are left out.
 */
export function catFileBatch(root: string, names: string[]): Promise<Map<string, { sha: string; text: string }>> {
  return new Promise((resolve) => {
    const out = new Map<string, { sha: string; text: string }>();
    if (!names.length) return resolve(out);
    const child = spawn('git', ['-C', root, '--no-optional-locks', 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', () => resolve(out));
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      let pos = 0;
      for (const name of names) {
        const nl = buf.indexOf(10, pos);
        if (nl < 0) break;
        const header = buf.subarray(pos, nl).toString('utf8');
        pos = nl + 1;
        const m = header.match(/^([0-9a-f]{40}(?:[0-9a-f]{24})?) (\w+) (\d+)$/);
        if (!m) continue; // "<name> missing"
        const size = Number(m[3]);
        if (m[2] === 'blob') out.set(name, { sha: m[1], text: buf.subarray(pos, pos + size).toString('utf8') });
        pos += size + 1;
      }
      resolve(out);
    });
    child.stdin.end(names.join('\n') + '\n');
  });
}

/** Files a branch changes relative to where it left base. Cached by commit pair. */
export async function changedFiles(root: string, baseSha: string, headSha: string): Promise<string[]> {
  const key = `${baseSha}:${headSha}`;
  const hit = changedCommitCache.get(key);
  if (hit) return hit;
  const res = await git(root, ['diff', '--name-only', '-z', `${baseSha}...${headSha}`], 20_000);
  // Failed or timed-out git is unknown, not an immutable clean diff to keep between launches.
  if (res.code !== 0) return [];
  const files = res.stdout.split('\0').filter(Boolean);
  changedCommitCache.set(key, files);
  return files;
}

const commitSetCache = new Map<string, Set<string>>();

/** Commits on `head` that base doesn't have (capped). Cached by commit pair. */
export async function uniqueCommits(root: string, baseSha: string, headSha: string, cap = 3000): Promise<Set<string>> {
  const key = `${baseSha}:${headSha}`;
  const hit = commitSetCache.get(key);
  if (hit) return hit;
  const res = await git(root, ['rev-list', `--max-count=${cap}`, `${baseSha}..${headSha}`]);
  const set = new Set(res.stdout.split('\n').filter(Boolean));
  commitSetCache.set(key, set);
  return set;
}
