// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { LoopDecision, LoopView } from './preview';

export interface ReviewWindow {
  since: number;
  changedThreads: string[];
  endedAt?: number;
  finalRows?: LoopDecision[];
}

export interface LoopSummary {
  since: number;
  through: number;
  changed: number;
  needsYou: number;
  ready: number;
  watching: number;
  endedAt?: number;
  lastObservedAt?: number;
}

export function reviewGroup(row: LoopDecision): 'needs' | 'ready' | 'watching' {
  if (row.label === 'Ready for review') return 'ready';
  return row.state === 'watching' ? 'watching' : 'needs';
}

export function loopReport(view: LoopView, now: number) {
  const reviewRows = view.policy.preview ? view.rows : (view.window?.finalRows ?? []);
  const groups = reviewRows.map(reviewGroup);
  const ready = groups.filter((group) => group === 'ready').length;
  const watching = groups.filter((group) => group === 'watching').length;
  const observed = reviewRows.flatMap((r) => (r.observedAt === undefined ? [] : [r.observedAt]));
  const summary: LoopSummary = {
    since: view.window?.since ?? view.history.at(-1)?.at ?? now,
    through: view.window?.endedAt ?? now,
    endedAt: view.window?.endedAt,
    changed: view.window?.changedThreads.length ?? 0,
    ready,
    watching,
    needsYou: reviewRows.length - ready - watching,
    lastObservedAt: observed.length ? Math.max(...observed) : undefined,
  };
  return { summary, reviewRows };
}
