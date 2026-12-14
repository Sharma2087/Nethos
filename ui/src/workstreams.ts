// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { workingAt } from './format';
import type { Branch, CoordView, FeatureView, MergeItem, Project, ThreadView, TmuxPane, WorkView } from './api';

export interface WorkstreamBranch {
  branch: Branch;
  threads: ThreadView[];
  mergeRank?: number;
  review?: { label: string; detail?: string; tone: 'ok' | 'warn' | 'risk' };
}

export interface Workstream {
  feature?: FeatureView;
  branches: WorkstreamBranch[];
  threads: ThreadView[];
}

export type WorkstreamFocus = 'all' | 'attention' | 'working' | 'merge';

/** A few file names and a count: a branch can conflict in dozens of files, and the row is one line. */
export function fileList(files: string[], shown = 3): string {
  const names = files.slice(0, shown).map((f) => f.split('/').pop() ?? f).join(', ');
  return files.length > shown ? `${files.length} files: ${names}, and ${files.length - shown} more` : `${files.length === 1 ? '1 file' : `${files.length} files`}: ${names}`;
}

function reviewFor(branch: Branch, merge?: MergeItem, conflicted?: boolean): WorkstreamBranch['review'] {
  if (branch.isBase || branch.state === 'closed' || branch.state === 'merged') return;
  if (!branch.exists) return { label: 'Branch missing', tone: 'warn' };
  const check = merge?.check;
  if (check?.base.length) return { label: 'Conflicts with base', detail: fileList(check.base), tone: 'risk' };
  if (check?.inOrder?.length || conflicted) return { label: 'Conflicts in this order', detail: check?.inOrder?.length ? fileList(check.inOrder) : undefined, tone: 'risk' };
  if (branch.dirty) return { label: 'Uncommitted changes', detail: `${branch.dirty} changed files in the checkout`, tone: 'warn' };
  if (merge?.after.length) return { label: 'Waiting on a branch', detail: merge.after.join(', '), tone: 'warn' };
  if (check?.pairs.length) return { label: 'Conflicts with another candidate', detail: check.pairs.map((pair) => pair.branch).join(', '), tone: 'warn' };
  const evidence = branch.evidence ?? merge?.evidence;
  if (branch.state === 'ready') {
    if (evidence?.verdict === 'ready') return { label: 'Ready to merge', detail: evidence.summary, tone: 'ok' };
    if (evidence?.verdict === 'not-ready') return { label: 'Blocked from merge', detail: evidence.summary, tone: 'risk' };
    return { label: 'Merge readiness unverified', detail: evidence?.summary, tone: 'warn' };
  }
  if (branch.state === 'stalled') return { label: 'Stalled', tone: 'warn' };
}

export const waitsForYou = (thread: ThreadView) => thread.status ? thread.status.status === 'needs-you' : thread.phase === 'approval' || thread.phase === 'asked';

/** Combine only recorded branch membership with the plan. Agent-reported names can belong to another repo. */
export function workstreams(project: Project, coord: Pick<CoordView, 'threads'>, work?: Pick<WorkView, 'features' | 'merge'>): Workstream[] {
  const projectThreads = new Set(project.sessionIds);
  const knownThreads = new Map<string, ThreadView>();
  for (const thread of coord.threads) {
    if (projectThreads.has(thread.id) && (thread.status ? thread.status.status !== 'quiet' || thread.queued : thread.phase !== 'quiet' || thread.queued)) knownThreads.set(thread.id, thread);
  }
  const branchesByThread = new Map<string, Set<Branch>>();
  for (const branch of project.branches) {
    for (const id of branch.sessionIds) {
      if (!knownThreads.has(id)) continue;
      const mapped = branchesByThread.get(id) ?? new Set<Branch>();
      mapped.add(branch);
      branchesByThread.set(id, mapped);
    }
  }
  const threadsByBranch = new Map<Branch, ThreadView[]>();
  const unassigned: ThreadView[] = [];
  for (const thread of knownThreads.values()) {
    const matches = branchesByThread.get(thread.id);
    const branch = matches?.size === 1 ? matches.values().next().value : undefined;
    if (!branch) {
      unassigned.push(thread);
      continue;
    }
    const threads = threadsByBranch.get(branch) ?? [];
    threads.push(thread);
    threadsByBranch.set(branch, threads);
  }
  const merge = new Map<string, MergeItem>();
  const ranks = new Map<string, number>();
  const conflicts = new Set(work?.merge.integration?.conflicted);
  work?.merge.ready.forEach((item, index) => {
    ranks.set(item.branch, index + 1);
    merge.set(item.branch, item);
  });
  for (const item of [...(work?.merge.inProgress ?? []), ...(work?.merge.stalled ?? [])]) {
    if (!merge.has(item.branch)) merge.set(item.branch, item);
  }
  const groups = (work?.features ?? []).map<Workstream & { feature: FeatureView }>((feature) => ({ feature, branches: [], threads: [] }));
  const byBranch = new Map<string, Workstream | null>();
  for (const group of groups) {
    for (const name of group.feature.branches) {
      const mapped = byBranch.get(name);
      byBranch.set(name, mapped === undefined || mapped === group ? group : null);
    }
  }
  const unplanned: Workstream = { branches: [], threads: unassigned };
  for (const branch of project.branches) {
    const threads = threadsByBranch.get(branch) ?? [];
    if (!threads.length && (branch.isBase || branch.state === 'closed' || branch.state === 'merged' || !branch.exists)) continue;
    const snapshot = merge.get(branch.name);
    const current = snapshot && snapshot.lastActivityAt >= branch.lastActivityAt && snapshot.state === branch.state && snapshot.ahead === branch.ahead && snapshot.behind === branch.behind;
    const rank = current ? ranks.get(branch.name) : undefined;
    const row = { branch, threads, mergeRank: rank, review: reviewFor(branch, current ? snapshot : undefined, rank !== undefined && conflicts.has(branch.name)) };
    (byBranch.get(branch.name) ?? unplanned).branches.push(row);
  }
  for (const group of [...groups, unplanned]) {
    group.branches.sort((a, b) => {
      const attention = Number(b.threads.some(waitsForYou)) - Number(a.threads.some(waitsForYou));
      return attention || (a.mergeRank ?? Infinity) - (b.mergeRank ?? Infinity) || b.branch.lastActivityAt - a.branch.lastActivityAt;
    });
  }
  const visible: Workstream[] = groups.filter(({ branches, feature }) => branches.length || (feature.lane === 'now' || feature.lane === 'next') && feature.status !== 'done');
  if (unplanned.branches.length || unassigned.length) visible.push(unplanned);
  return visible;
}

export function filterWorkstreams(groups: Workstream[], focus: WorkstreamFocus, tool: string, query: string): Workstream[] {
  const search = query.trim().toLowerCase();
  const textMatches = (text?: string) => !!text && text.toLowerCase().includes(search);
  const threadFocus = (thread: ThreadView) => (!tool || thread.tool === tool) && (focus === 'all' || focus === 'merge' || (focus === 'working' ? (thread.status ? workingAt(thread.status, Date.now()) : thread.phase === 'working') : waitsForYou(thread)));
  const threadMatches = (thread: ThreadView) => [thread.title, thread.tool, thread.branch, thread.cwd].some(textMatches);
  return groups.flatMap((group) => {
    const feature = group.feature;
    const featureMatch = !!feature && ([feature.key, feature.title].some(textMatches) || feature.tickets.some((ticket) => textMatches(ticket.id)));
    const branches = group.branches.flatMap((row) => {
      if (focus === 'merge' && !row.mergeRank) return [];
      const nameMatch = !search || featureMatch || textMatches(row.branch.name) || row.branch.worktrees.some(textMatches);
      const threads = row.threads.filter((thread) => threadFocus(thread) && (nameMatch || threadMatches(thread)));
      const branchOnly = !tool && (focus === 'all' || focus === 'merge') && nameMatch;
      return threads.length || branchOnly ? [{ ...row, threads }] : [];
    });
    const threads = focus === 'merge' ? [] : group.threads.filter((thread) => threadFocus(thread) && (!search || threadMatches(thread)));
    const emptyFeature = !!feature && focus === 'all' && !tool && (!search || featureMatch) && !group.branches.length;
    return branches.length || threads.length || emptyFeature ? [{ ...group, branches, threads }] : [];
  });
}

function checkoutPath(value: string): string | undefined {
  if (!value.startsWith('/') || value.includes('\0')) return;
  const parts = value.split('/');
  // '..' can have a different meaning in the presence of symlinks.
  if (parts.includes('..')) return;
  return '/' + parts.filter((part) => part && part !== '.').join('/');
}

export function matchCheckoutPanes(project: Project, panes: TmuxPane[]) {
  if (!panes.length) return [];
  const byPath = new Map<string, { path: string; branch?: Branch; panes: TmuxPane[] }>();
  const branches = new Map<string, Set<Branch>>();
  for (const branch of project.branches) {
    for (const checkout of branch.worktrees) {
      const path = checkoutPath(checkout);
      if (!path) continue;
      const entries = branches.get(path) ?? new Set<Branch>();
      entries.add(branch);
      branches.set(path, entries);
    }
  }
  for (const tree of project.worktrees) {
    const path = checkoutPath(tree.path);
    if (!tree.exists || !path) continue;
    const matches = branches.get(path);
    byPath.set(path, { path: tree.path, branch: matches?.size === 1 ? matches.values().next().value : undefined, panes: [] });
  }
  const seen = new Set<string>();
  for (const pane of panes) {
    const match = byPath.get(checkoutPath(pane.path) ?? '');
    if (!match || seen.has(pane.id)) continue;
    seen.add(pane.id);
    match.panes.push(pane);
  }
  return [...byPath.values()].filter((entry) => entry.panes.length);
}
