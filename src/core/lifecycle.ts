// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { workingAt } from './status';
import { commitsIncluded, localTargetHead } from './commit-status';
import type { Branch, BranchState, Project, Session } from './types';
import type { Settings } from './settings';
import { applyThreadTracking, branchClosedAt, readTracking, type Tracking } from './tracking';
import { DAY, HOUR } from './util';

/** States that count as work still in flight. */
export const OPEN_STATES: BranchState[] = ['working', 'active', 'ready', 'stalled'];
export const isOpen = (b: Branch) => !b.isBase && OPEN_STATES.includes(b.state);
/**
 * Ready to merge on evidence: idle and clean by the lifecycle, and no check failed or went
 * unanswered. The scan computes readiness separately for this commit.
 */
export const isReady = (b: Pick<Branch, 'state' | 'evidence'>) => b.state === 'ready' && b.evidence?.verdict === 'ready';

function stateOf(b: Branch, mains: Session[], settings: Settings, now: number, targetHead?: string): BranchState {
  if (b.closedAt) return 'closed';
  if (!b.exists) return 'unavailable';
  if (mains.some((s) => workingAt(s.status, now))) return 'working';
  // Nothing base lacks and nothing uncommitted: merged (or never started).
  if (commitsIncluded(b, targetHead) && !b.dirty) return 'merged';
  const idle = now - b.lastActivityAt;
  if (idle > settings.work.stalledDays * DAY) return 'stalled';
  if (!b.openTools?.length && !b.needsYou && (b.ahead ?? 0) > 0 && !b.dirty && idle > settings.work.readyIdleHours * HOUR) return 'ready';
  return 'active';
}

/**
 * Decide each branch's state and which sessions are closed. Cheap, so it runs
 * again right after you close or reopen something, without a rescan.
 */
export function applyLifecycle(project: Project, sessions: Map<string, Session>, settings: Settings, now: number, t: Tracking = readTracking()): void {
  applyThreadTracking(project, sessions, t);
  const targetHead = localTargetHead(project);
  const status = new Map(project.worktrees.map((w) => [w.path, w.status]));
  for (const b of project.branches) {
    b.dirty = b.worktrees.reduce((n, p) => {
      const st = status.get(p);
      return n + (st ? st.staged + st.unstaged + st.untracked + st.conflicted : 0);
    }, 0);
    const mains = b.sessionIds.map(id => sessions.get(id)).filter((s): s is Session => !!s && s.kind === 'main' && !s.closed);
    const waits = mains.flatMap(s => s.status?.status === 'needs-you' ? [s.status.since] : []);
    b.needsYou = waits.length ? { count: waits.length, since: Math.min(...waits) } : undefined;
    b.openTools = [...new Set(mains.filter(s => s.live || s.status?.status === 'open-idle').map(s => s.tool))];
    const running = mains.flatMap(s => workingAt(s.status, now) ? [s.status!.seenAt] : []);
    b.workingSeenAt = running.length ? Math.max(...running) : undefined;
    b.handedBack = mains.some(s => s.status?.status === 'handed-back');
    if (b.isBase) {
      b.state = 'active';
      continue;
    }
    b.closedAt = branchClosedAt(t, project.id, b);
    b.state = stateOf(b, mains, settings, now, targetHead);
  }
}

export const STATE_LABEL: Record<BranchState, string> = {
  working: 'Working',
  active: 'In progress',
  ready: 'Ready to merge',
  stalled: 'Stalled',
  merged: 'In target',
  unavailable: 'Unavailable',
  closed: 'Closed',
};
