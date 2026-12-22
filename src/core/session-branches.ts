// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project, Session } from './types';

export interface BranchEvidence {
  branch?: string;
  reportedBranch?: string;
  checkoutBranch?: string;
}

// Session.branch can fall back to the transcript or a previous scan. Only a
// named HEAD at the session's own worktree establishes the checkout.
export function sessionBranches(project: Project | undefined, session: Session): BranchEvidence {
  const checkout = session.worktreePath ? project?.worktrees?.find(w =>
    w.path === session.worktreePath && w.exists && !w.detached) : undefined;
  return {
    branch: session.branch,
    ...(session.reportedBranch && { reportedBranch: session.reportedBranch }),
    ...(checkout?.branch && { checkoutBranch: checkout.branch }),
  };
}
