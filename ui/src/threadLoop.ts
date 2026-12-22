// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RunMember } from '../../src/core/loops/run-types';
import type { ThreadDetail } from '../../src/core/coord/types';

export type LoopTarget = {
  thread:string; branch?:string; identity?:string; updatedAt?:number;
  suggestionProvider?:ThreadDetail['suggestionProvider'];
};
export type LoopPicker = 'thread' | 'branch' | 'branches' | 'selected';

/** A branch is a shortcut for selecting the threads in this scan. Never send a
 * branch pattern to the runner or subscribe future threads to a saved answer. */
export function loopBranches(candidates: RunMember[]) {
  const groups = new Map<string, RunMember[]>();
  for (const member of candidates) {
    if (!member.branch) continue;
    const key = JSON.stringify([member.project,member.branch]);
    const rows = groups.get(key);
    if (rows) rows.push(member);
    else groups.set(key,[member]);
  }
  return [...groups].map(([key,members])=>({key,members,branch:members[0].branch,project:members[0].projectName}))
    .sort((a,b)=>a.project.localeCompare(b.project) || a.branch.localeCompare(b.branch));
}

export function loopRecipients(candidates: RunMember[], target: LoopTarget, entireBranch = false) {
  const current = candidates.find(m=>m.id===target.thread);
  if (!current || (target.branch !== undefined && target.branch !== current.branch)) return [];
  if (!entireBranch) return [current];
  if (!target.branch) return [];
  return candidates.filter(m=>m.project===current.project && m.branch===target.branch);
}
