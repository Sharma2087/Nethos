// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Project, Session, Worktree, WorktreeOwner } from './types';
import { listWorktrees, statusMany, uncommittedFiles } from './git';
import { localHeads, commitId } from './landing/git';
import { DAY, HOUR, git, pool } from './util';

/**
 * Checkouts that can go, and checkouts holding work nobody is on. Nethos only lists them, with the
 * git command to copy; it never removes anything. Every check leans the safe way: a checkout counts as
 * clean and landed only when git says so now, and as quiet only when nothing in it moved for a while.
 */

export interface CleanupItem {
  path: string;
  owner: WorktreeOwner;
  branch?: string;
  /** Last commit, checkout or file change in this checkout, or the last thread there. */
  touchedAt: number;
  /** Why it's listed, in a few words. */
  why: string;
  /** Uncommitted files, by kind, and the first few. */
  dirty?: { staged: number; unstaged: number; untracked: number; conflicted: number; files: string[] };
  /** The thread that made it, when its path says so (agent scratch checkouts). */
  madeBy?: string;
  command?: string;
}

export interface CleanupView {
  remove: CleanupItem[];
  forgotten: CleanupItem[];
  missing: CleanupItem[];
  /** One command that drops git's records of every missing checkout. */
  prune?: string;
  /** Checkouts skipped because a thread is on them or they changed recently. */
  inUse: number;
  checked: number;
  checkedAt: number;
}

/** Quiet this long before a landed, clean checkout is offered for removal. */
const REMOVE_AFTER = DAY;
/** Uncommitted work this old with nobody on it is called forgotten. */
const FORGOTTEN_AFTER = 3 * DAY;

export const shellQuote = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`;

function mtime(p: string): number {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * When HEAD last moved in this checkout: its reflog gets a line on every commit, checkout, reset and
 * rebase. A checkout made from an old commit is new, and this says so where the commit date wouldn't.
 */
function headMovedAt(w: Worktree): number {
  try {
    const m = readFileSync(path.join(w.path, '.git'), 'utf8').match(/^gitdir:\s*(.+)$/m);
    if (!m) return 0;
    const admin = path.resolve(w.path, m[1].trim());
    return mtime(path.join(admin, 'logs', 'HEAD')) || mtime(admin);
  } catch {
    return 0;
  }
}

/** Scratch checkouts live in a thread's scratchpad, whose path carries that thread's id. */
function scratchThread(p: string, byUuid: Map<string, Session>): Session | undefined {
  for (const m of p.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)) {
    const s = byUuid.get(m[0]);
    if (s) return s;
  }
}

export async function cleanup(project: Project, sessions: Session[], now = Date.now()): Promise<CleanupView> {
  const root = project.root;
  const base = project.branches.find(b=>b.isBase);
  const baseSha = base?.head ?? '';
  const branchOf = new Map(project.branches.map((b) => [b.name, b]));
  const byUuid = new Map(sessions.map((s) => [s.id.slice(s.id.indexOf(':') + 1), s]));
  const view: CleanupView = { remove: [], forgotten: [], missing: [], inUse: 0, checked: 0, checkedAt: now };

  const trees = project.worktrees.filter((w) => !w.isMain);
  for (const w of trees.filter((w) => !w.exists)) {
    view.missing.push({ path: w.path, owner: w.owner, branch: w.branch, touchedAt: 0, why: 'folder is gone; git still lists it' });
  }
  if (view.missing.length) view.prune = `git -C ${shellQuote(root)} worktree prune`;

  const present = trees.filter((w) => w.exists);
  const statuses = await statusMany(present.map((w) => w.path), 0);
  await pool(present, 6, async (w) => {
    const st = statuses.get(w.path);
    if (!st) return;
    view.checked++;
    const here = sessions.filter((s) => s.worktreePath === w.path || s.cwd === w.path);
    const maker = w.owner === 'scratch' ? scratchThread(w.path, byUuid) : undefined;
    const threads = maker ? [...here, maker] : here;
    const n = st.staged + st.unstaged + st.untracked + st.conflicted;
    let touchedAt = Math.max(headMovedAt(w), ...threads.map((s) => s.updatedAt));
    let files: string[] = [];
    if (n) {
      files = await uncommittedFiles(w.path, 25);
      // `?? dir/` stats the folder, whose time moves when an entry in it is added or removed.
      for (const f of files) touchedAt = Math.max(touchedAt, mtime(path.join(w.path, f.slice(3).replace(/^"|"$/g, '').split(' -> ').pop()!)));
    }
    const b = w.branch ? branchOf.get(w.branch) : undefined;
    const live = b?.state === 'working' || b?.needsYou || b?.openTools?.length || threads.some((s) =>
      s.live || s.status?.status === 'needs-you' || s.status?.status === 'open-idle' || now - s.updatedAt < HOUR);
    const quiet = now - touchedAt;
    if (live || quiet < REMOVE_AFTER) {
      view.inUse++;
      return;
    }
    const item: CleanupItem = { path: w.path, owner: w.owner, branch: w.branch, touchedAt, why: '', madeBy: maker?.title };
    if (n) {
      if (quiet < FORGOTTEN_AFTER) return;
      item.dirty = { staged: st.staged, unstaged: st.unstaged, untracked: st.untracked, conflicted: st.conflicted, files: files.slice(0, 5).map((f) => f.slice(3)) };
      item.why = st.conflicted ? 'stopped mid-merge' : b?.state === 'merged' ? 'branch merged, files left behind' : 'uncommitted work';
      view.forgotten.push(item);
      return;
    }
    // Clean. It can go when everything it holds is on base: removing it never touches the branch,
    // but a checkout with no branch would take its own commits with it.
    if (!base || w.branch === base.name || !commitId.test(baseSha) || !commitId.test(w.head) ||
        (b && b.head !== w.head) || project.mergePriority?.branch === w.branch && !!w.branch) return;
    if ((await git(root,['--no-replace-objects','merge-base','--is-ancestor',w.head,baseSha])).code !== 0) return;
    item.why = 'All commits in ' + base.name + (b?.inclusion?.carrier ? ' via ' + b.inclusion.carrier : '');
    item.command = `git -C ${shellQuote(root)} worktree remove ${shellQuote(w.path)}`;
    view.remove.push(item);
  });

  if (view.remove.length && base) {
    const [refs, current] = await Promise.all([localHeads(project), listWorktrees(root)]);
    view.remove = view.remove.filter(item => {
      const checked = present.find(w=>w.path === item.path);
      return refs.get(base.name) === baseSha && current.some(w=>w.exists && !w.isMain && w.path === item.path &&
        w.branch === item.branch && w.head === checked?.head && (!w.branch || refs.get(w.branch) === w.head));
    });
  }
  const oldest = (a: CleanupItem, b: CleanupItem) => a.touchedAt - b.touchedAt;
  view.remove.sort(oldest);
  view.forgotten.sort(oldest);
  return view;
}
