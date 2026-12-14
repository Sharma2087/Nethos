// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ThreadView } from '../../src/core/coord/types';
import { enroll, type LoopView } from '../../src/core/loops/preview';
import type { Project } from '../../src/core/types';

/** A save receipt can precede an observation at the same policy revision. */
export function acceptWorkflowResponse<T extends LoopView>(current: T | undefined, incoming: T, source: 'save' | 'read'): T {
  if (current && current.policy.project === incoming.policy.project) {
    if (current.policy.revision > incoming.policy.revision) return current;
    if (source === 'save' && current.policy.revision === incoming.policy.revision) return current;
  }
  return incoming;
}

export function verifiedEvidenceBranch(project: Project, threads: ThreadView[], view: LoopView, id: string, head: string): string | undefined {
  if (!head || view.policy.project !== project.id || !view.policy.preview || !project.sessionIds.includes(id)) return;
  const saved = view.policy.threads.find(thread => thread.id === id);
  const observed = threads.find(thread => thread.id === id);
  if (!saved?.branch || !observed || observed.phase !== 'finished' || observed.waiting) return;
  const current = enroll(project, observed);
  if (saved.tool !== current.tool || saved.cwd !== current.cwd || saved.branch !== current.branch || saved.feature !== current.feature) return;
  const row = view.rows.find(item => item.id === id && item.tool === current.tool);
  if (row?.state !== 'finished' || row.label !== 'Ready for review' || row.evidenceHead !== head) return;
  const branch = project.branches.find(item => item.name === current.branch && item.sessionIds.includes(id));
  if (branch?.head === head && branch.evidence?.verdict === 'ready') return branch.name;
}
