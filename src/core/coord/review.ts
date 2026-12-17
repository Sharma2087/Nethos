// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project, Session, Turn } from '../types';
import { threadReferenceIdentity } from '../project-links';
import type { Phase, ThreadReview, ThreadReviewView } from './types';
import { phaseOf } from './phase';

const DAY = 86_400_000;
const LIMIT = 500;

export function reviewDays(value: unknown): number {
  const days = Number(value);
  return Number.isFinite(days) && days > 0 ? Math.min(3650, Math.max(1, Math.round(days))) : 14;
}

/** Current git facts only: lifecycle 'merged', a deleted branch or age alone are insufficient. */
function landing(project: Project, session: Session): Pick<ThreadReview, 'kind' | 'reasons'> {
  if (!project.commonDir) return { kind: 'unknown', reasons: ['No git repository is recorded for this project.'] };
  const names = [...new Set([session.branch, session.reportedBranch, ...(session.branches ?? [])].filter((name): name is string => !!name))];
  if (!names.length) return { kind: 'unknown', reasons: ['No branch is recorded for this thread.'] };
  const branches = names.map((name) => project.branches.find((branch) => branch.name === name));
  if (branches.some((branch) => !branch || !branch.exists)) return { kind: 'unknown', reasons: ['A recorded branch is missing. A deleted branch does not prove its work landed.'] };
  if (branches.some((branch) => branch!.isBase)) return { kind: 'unknown', reasons: ['This thread records work on the base branch; a separate landing cannot be established.'] };
  if (branches.some((branch) => branch!.dirty > 0 || (branch!.ahead !== undefined && branch!.ahead > 0))) return { kind: 'unmerged', reasons: ['A recorded branch has uncommitted work or commits outside the base branch.'] };
  if (branches.some((branch) => !branch!.head || branch!.ahead !== 0 || branch!.noCommits)) return { kind: 'unknown', reasons: ['Git has not established that this branch had changes of its own and that all of them landed.'] };
  for (const branch of branches) {
    if (!(project.landed ?? []).some((entry) => entry.branch === branch!.name && ['merge', 'direct', 'copy'].includes(entry.how))) return { kind: 'unknown', reasons: ['No positive landing record is available for a recorded branch in this scan window.'] };
    const checkouts = project.worktrees.filter((tree) => branch!.worktrees.includes(tree.path));
    if (branch!.worktrees.some((folder) => !checkouts.some((tree) => tree.path === folder)) || checkouts.some((tree) => !tree.exists || !tree.status)) return { kind: 'unknown', reasons: ['A recorded checkout could not be checked for uncommitted work.'] };
    if (checkouts.some((tree) => tree.status!.staged + tree.status!.unstaged + tree.status!.untracked + tree.status!.conflicted > 0)) return { kind: 'unmerged', reasons: ['A recorded checkout still has uncommitted or conflicted files.'] };
  }
  return { kind: 'merged', reasons: ['Git records a landing for every recorded branch, no commits outside base and no uncommitted work in its recorded checkouts.', 'This describes the current branches; it does not prove every task in the thread is complete.'] };
}

export interface ReviewEvidence {
  turn?: Turn;
  phase?: Phase;
  waiting: boolean;
  queued: number;
  sourceUnknown?: boolean;
  mailboxUnknown?: boolean;
}

export function reviewThread(project: Project, session: Session, evidence: ReviewEvidence, now: number): ThreadReview {
  const updatedAt = Number.isFinite(session.updatedAt) && session.updatedAt > 0 ? session.updatedAt : undefined;
  const phase: ThreadReview['phase'] = evidence.turn ? phaseOf(session, evidence.turn, now, Infinity) : evidence.phase && evidence.phase !== 'quiet' ? evidence.phase : 'unknown';
  const row: Omit<ThreadReview, 'kind' | 'reasons'> = { id: session.id, tool: session.tool, title: session.title, branch: session.branch, updatedAt, phase, canHide: false };
  if (session.live || session.busy || session.activity === 'live' || session.activity === 'active' || phase === 'working') return { ...row, kind: 'protected', reasons: ['The thread is open or reports active work. Inspect it in its tool before changing its tracking.'] };
  if (session.waiting || evidence.waiting || phase === 'asked' || phase === 'approval' || evidence.turn?.pending) return { ...row, kind: 'protected', reasons: ['A question, approval or pending action is recorded. Inactivity does not resolve it.'] };
  if (evidence.queued > 0) return { ...row, kind: 'protected', reasons: [`${evidence.queued} message${evidence.queued === 1 ? ' is' : 's are'} still queued for this thread.`] };
  // A manual stop concerns this conversation alone. It says nothing about whether its branch landed.
  if (updatedAt && !evidence.sourceUnknown && !evidence.mailboxUnknown && session.projectId === project.id &&
      session.kind === 'main' && !session.closed && !session.tracking) row.trackingIdentity = threadReferenceIdentity(session, project);
  if (!updatedAt || evidence.sourceUnknown || evidence.mailboxUnknown || phase === 'unknown') return { ...row, kind: 'unknown', reasons: [!updatedAt ? 'Last activity is unknown.' : evidence.sourceUnknown ? 'The source could not be read reliably.' : evidence.mailboxUnknown ? 'Queued-message status could not be read.' : 'Its last turn has not been checked. Open the thread to inspect it, then refresh this review.'] };
  const git = landing(project, session);
  return { ...row, ...git, canHide: git.kind === 'merged' && (phase === 'finished' || phase === 'stopped') };
}

/** Pure projection over one observed project: no transcript, git, agent or filesystem calls. */
export function threadReview(project: Project, sessions: Session[], evidence: Map<string, ReviewEvidence>, requested: unknown, now = Date.now(), scanWindowDays?: number): ThreadReviewView {
  const days = reviewDays(requested);
  const ids = new Set(project.sessionIds);
  const all = sessions.filter((session) => ids.has(session.id) && session.kind === 'main' && session.tracking !== 'kept');
  const hidden = all.filter((session) => session.closed).length;
  const tracked = all.filter((session) => !session.closed);
  const candidates = tracked.filter((session) => !Number.isFinite(session.updatedAt) || session.updatedAt <= 0 || now - session.updatedAt >= days * DAY)
    .sort((a, b) => (Number.isFinite(a.updatedAt) ? a.updatedAt : 0) - (Number.isFinite(b.updatedAt) ? b.updatedAt : 0) || a.id.localeCompare(b.id));
  return { projectId: project.id, generatedAt: now, days, scope: 'observed', ...(scanWindowDays !== undefined && Number.isFinite(scanWindowDays) && scanWindowDays > 0 ? { scanWindowDays } : {}), checked: all.length, hidden, recent: tracked.length - candidates.length, truncated: Math.max(0, candidates.length - LIMIT),
    threads: candidates.slice(0, LIMIT).map((session) => reviewThread(project, session, evidence.get(session.id) ?? { waiting: false, queued: 0 }, now)),
  };
}
