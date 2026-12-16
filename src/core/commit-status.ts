// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Branch, Project, Session } from './types';

/** Do not attach an old branch's result to a different checkout or a duplicated conversation. */
export function branchByThread(project?: Project) {
  const linked = new Map<string,Branch | undefined>();
  const trees = new Map(project?.worktrees?.map(w=>[w.path,w]));
  for (const b of project?.branches ?? []) {
    for (const id of b.sessionIds ?? []) linked.set(id,linked.has(id) ? undefined : b);
  }
  return (s: Session) => {
    const b = linked.get(s.id);
    const w = s.worktreePath && trees.get(s.worktreePath);
    if (!project?.commonDir || !project.baseBranch || project.id !== s.projectId || s.closed ||
        !b?.exists || b.detached || b.isBase || b.state === 'closed' || !b.head ||
        s.branch !== b.name || (s.reportedBranch && s.reportedBranch !== b.name) ||
        (s.worktreePath && (!w || !w.exists || w.detached || w.owner === 'scratch' || w.branch !== b.name))) return;
    return b;
  };
}

export interface CommitStatus {
  kind: 'merged' | 'contained' | 'empty' | 'ahead' | 'matching' | 'unknown';
  label: string;
  detail: string;
  head?: string;
  target: string;
  targetHead?: string;
  included: boolean;
  dirty: number;
  inUse: boolean;
  via?: string;
  merge?: string;
}

export function localTargetHead(project: Project) {
  return project.branches.find(b => b.isBase && b.exists && b.name === project.baseBranch)?.head;
}

/** Ahead is an exact reachability count. Matching file contents alone prove no ancestry. */
export function commitsIncluded(b: Branch, targetHead?: string) {
  return !!(targetHead && b.exists && b.head && !b.isBase && b.ahead === 0);
}

/** Git history and thread activity are independent. An agent can keep working after a merge. */
export function commitStatus(project: Project, b: Branch): CommitStatus {
  const target = project.baseBranch;
  const targetHead = localTargetHead(project);
  const facts = {head:b.head, target, targetHead, included:false, dirty:b.dirty,
    inUse:!!(b.state === 'working' || b.needsYou || b.openTools?.length)};
  if (!b.exists || !b.head) {
    return {...facts, kind:'unknown', label:'Local branch unavailable', detail:'Rescan to check whether the branch exists locally.'};
  }
  if (!targetHead || b.ahead === undefined || !Number.isSafeInteger(b.ahead) || b.ahead < 0 || b.isBase) {
    return {...facts, kind:'unknown', label:'Comparison unavailable', detail:'Rescan to check the local branch and target.'};
  }
  if (b.ahead > 0) {
    const n = b.ahead;
    if (b.sameTree) return {...facts, kind:'matching', label:'Files match ' + target,
      detail:'Both tips have identical tracked files. ' + n + (n === 1 ? ' commit is' : ' commits are') +
        ' outside the target history. This can happen after a squash.'};
    const matching = b.matchingPatches;
    const outside = n + (n === 1 ? ' commit outside ' : ' commits outside ') + target;
    if (matching) return {...facts, kind:'matching',
      label:matching + (matching === 1 ? ' patch matches ' : ' patches match ') + target,
      detail:outside + '. Compare the changes before merging. Matching patches can come from cherry-picks.'};
    return {...facts, kind:'ahead', label:outside, detail:'Compared with the local target by commit ID.'};
  }
  const merge = b.inclusion?.merge;
  const via = b.inclusion?.carrier ?? b.inclusion?.via?.slice(0,8);
  const empty = !!b.noCommits && !merge;
  return {...facts, included:true, merge, via,
    kind:empty ? 'empty' : merge ? 'merged' : 'contained',
    label:empty ? 'No separate commits' : (merge ? 'Merged into ' : 'All commits in ') + target,
    detail:empty ? 'This tip is already in ' + target + '.' :
      'The target history contains this tip and all its parents. Later edits or reverts can change the files.'};
}
