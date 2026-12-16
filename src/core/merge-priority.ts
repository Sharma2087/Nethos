// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { commitId, localHeads } from './landing/git';
import { mergeCommitCache } from './commit-cache';
import { branchByThread, commitStatus, type CommitStatus } from './commit-status';
import { DATA_DIR } from './settings';
import type { Branch, Project, Session, Snapshot } from './types';
import { git, pool } from './util';
import { conflicts, sandbox } from './work/integration';

export interface MergePriority {
  id: string;
  project: string;
  base: string;
  branch: string;
  head: string;
  thread: string;
  at: number;
}

export type PriorityChange =
  | { action: 'mark'; project: string; base: string; thread: string; branch: string; head: string }
  | { action: 'clear'; project: string; base: string; id: string };

const fileFor = (p: Project) => path.join(DATA_DIR, 'merge-priority',
  createHash('sha256').update(JSON.stringify([p.id, p.baseBranch])).digest('hex') + '.json');

export function priorityFor(p: Project): MergePriority | undefined {
  if (!p.commonDir || !p.baseBranch) return;
  try {
    const saved: MergePriority = JSON.parse(readFileSync(fileFor(p), 'utf8'));
    if (saved.project !== p.id || saved.base !== p.baseBranch || !saved.id || !saved.thread ||
      typeof saved.branch !== 'string' || !commitId.test(saved.head)) throw Error('Invalid merge priority.');
    return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function clear(p: Project, id: string) {
  if (!id || priorityFor(p)?.id !== id) throw Error('Merge order changed. Refresh before clearing it.');
  unlinkSync(fileFor(p));
}

/** Only release on positive ancestry evidence. A rename, closed thread or missing ref alone proves nothing. */
export async function reconcilePriority(p: Project) {
  const saved = priorityFor(p);
  if (!saved) return;
  const base = p.branches.find(b => b.isBase && b.name === saved.base)?.head;
  if (!base || !commitId.test(base)) return;
  const heads = await localHeads(p);
  if (heads.get(saved.base) !== base) return;
  const tip = heads.get(saved.branch);
  const included = async (head: string) => (await git(p.root, ['--no-replace-objects', 'merge-base', '--is-ancestor', head, base])).code === 0;
  if (!await included(saved.head) || (tip && tip !== saved.head && !await included(tip))) return;
  const current = await localHeads(p);
  if (current.get(saved.base) === base && current.get(saved.branch) === tip && priorityFor(p)?.id === saved.id) clear(p, saved.id);
}

export function mergeNotice(p: Project, branch?: string) {
  const first = priorityFor(p);
  if (!first) return;
  const target = JSON.stringify(first.branch) + ' into ' + JSON.stringify(first.base);
  return branch === first.branch
    ? 'Project merge order: ' + target + ' is first. Normal checks and approvals still apply. This is not permission to merge.'
    : 'Project merge order: ' + target + ' goes first. Continue your work. Do not merge into this base until the hold clears. Check my_context again before merging.';
}

export function heldFor(p: Project, branch: string) {
  const first = p.mergePriority;
  return first && branch !== first.branch && branch !== first.base ? 'Waiting for ' + first.branch + ' to merge into ' + first.base : undefined;
}

function usable(b: Branch) {
  return b.exists && !b.detached && !b.isBase && !['closed','merged'].includes(b.state) && !!b.head && commitId.test(b.head);
}

function branchOf(p: Project, s: Session) {
  const b = branchByThread(p)(s);
  if (!b?.head || !commitId.test(b.head) || (b.state === 'merged' && b.ahead !== 0)) return;
  return b;
}

export function threadScope(snap: Snapshot, project: string, thread: string) {
  const p = snap.projects.find(p => p.id === project);
  const matches = snap.sessions.filter(s => s.id === thread);
  if (!p || matches.length !== 1 || !p.sessionIds.includes(thread) || matches[0].projectId !== p.id) throw Error('Refresh the thread to verify its project.');
  return { project: p, branch: branchOf(p, matches[0]), session: matches[0] };
}

/** Called by the desktop only. Never accept a destination, arbitrary text or a repository path from a thread. */
export async function changePriority(snap: Snapshot, change: PriorityChange, current: () => Snapshot | undefined) {
  const p = snap.projects.find(p => p.id === change?.project);
  if (!p?.commonDir || !p.baseBranch || p.baseBranch !== change.base) throw Error('The base changed. Reopen this project.');
  if (change.action === 'clear') {
    clear(p, change.id);
    return;
  }
  if (change.action !== 'mark') throw Error('Unknown merge order action.');
  const { branch, session } = threadScope(snap, p.id, change.thread);
  if (!branch || branch.name !== change.branch || branch.head !== change.head || !branch.ahead || branch.ahead < 1) throw Error('Refresh to verify an unmerged branch for this thread.');
  const base = p.branches.find(b => b.isBase && b.name === p.baseBranch)?.head;
  if (!base || !commitId.test(base)) throw Error('Rescan to verify the base branch.');
  if (session.worktreePath) {
    const ref = await git(session.worktreePath, ['symbolic-ref', '--quiet', 'HEAD']);
    if (ref.code !== 0 || ref.stdout.trim() !== 'refs/heads/' + branch.name) throw Error('The checkout changed. Rescan this thread.');
  }
  const landed = await git(p.root, ['--no-replace-objects','merge-base','--is-ancestor', change.head, base]);
  const heads = await localHeads(p);
  if (heads.get(p.baseBranch) !== base || heads.get(branch.name) !== branch.head) throw Error('A branch moved. Rescan before marking it first.');
  if (landed.code !== 1) throw Error('Cannot verify that this branch still needs merging.');
  if (current() !== snap || branchOf(p, session) !== branch) throw Error('Project changed. Refresh and try again.');
  const value: MergePriority = { id: randomUUID(), project:p.id, base:p.baseBranch, branch:branch.name, head:change.head, thread:session.id, at:Date.now() };
  const file = fileFor(p);
  mkdirSync(path.dirname(file), { recursive:true, mode:0o700 });
  // Publish only the complete record and never replace a concurrent selection.
  const pending = file + '.' + value.id;
  try {
    writeFileSync(pending, JSON.stringify(value), { flag:'wx', mode:0o600 });
    linkSync(pending, file);
  }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw Error('Another branch is already first. Clear it before choosing a different one.');
    throw e;
  } finally { try { unlinkSync(pending); } catch { /* A failed write may not have created the file. */ } }
}

export interface ThreadComparison {
  project: string;
  root: string;
  base: string;
  branch: string;
  head: string;
  markable: boolean;
  commits: CommitStatus;
  priority?: MergePriority;
  checkedAt: number;
  peers: { branch: string; head: string; paths?: string[]; total?: number }[];
}

export function recentPeers(project: Project, branch: Branch, now: number) {
  return project.branches.filter(b => b.name !== branch.name && usable(b) && b.ahead !== 0 &&
    b.lastActivityAt <= now && now - b.lastActivityAt <= 2 * 86_400_000)
    .sort((a,b) => b.lastActivityAt - a.lastActivityAt || a.name.localeCompare(b.name));
}

/** Check every eligible peer, even without a cached overlap. Git can detect rename conflicts across different paths. */
export async function compareThread(snap: Snapshot, project: string, thread: string): Promise<ThreadComparison | undefined> {
  const {project:p, branch} = threadScope(snap, project, thread);
  if (!branch?.head) return;
  const head = branch.head;
  const commits = commitStatus(p,branch);
  const peers = commits.included ? [] : recentPeers(p, branch, Date.now());
  const before = await localHeads(p);
  const valid = (heads: Map<string,string>) => heads.get(branch.name) === head &&
    heads.has(p.baseBranch) && heads.get(p.baseBranch) === p.branches.find(b => b.isBase)?.head;
  if (!valid(before)) throw Error('A branch moved. Rescan to compare the latest commits.');
  const priority = priorityFor(p);
  const pairs = peers.map(peer => {
    const [a,b] = peer.name === priority?.branch ? [peer.head!,head] : [head,peer.head!];
    const matches = before.get(peer.name) === peer.head;
    return { peer, a, b, matches, cached:matches ? mergeCommitCache.get(a + ':' + b) : undefined };
  });
  const preview = pairs.some(pair => pair.matches && !pair.cached) ? await sandbox(p.commonDir, head) : undefined;
  try {
    const rows = await pool(pairs, 3, async ({peer,a,b,matches,cached}) => {
      const paths = cached ?? (preview && matches ? await conflicts(preview, a, b).catch(() => undefined) : undefined);
      return { branch:peer.name, head:peer.head!, paths:paths?.slice(0,60), total:paths?.length };
    });
    const after = await localHeads(p);
    if (!valid(after)) throw Error('A branch moved during comparison. Rescan to check it again.');
    if (priority?.id !== priorityFor(p)?.id) throw Error('Merge order changed. Check again.');
    return { project:p.id, root:p.root, base:p.baseBranch, branch:branch.name, head, checkedAt:Date.now(),
      commits, priority:commits.included ? undefined : priority, markable:(branch.ahead ?? 0) > 0,
      peers:rows.map(row => after.get(row.branch) === row.head ? row : { branch:row.branch, head:row.head }) };
  } finally { await preview?.done(); }
}
