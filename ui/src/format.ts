// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { freshStatus, statusWord, STATUS_LIMITS, type ThreadStatus } from '../../src/core/status';
export { workingAt } from '../../src/core/status';

export function statusChip(s: ThreadStatus | undefined, now: number) {
  const word = statusWord(s, now);
  const age = s ? Math.max(0, now - s.seenAt) : Infinity;
  const fresh = freshStatus(s, now);
  const kind = age >= STATUS_LIMITS.unseenMs ? 'unknown' : s?.status ?? 'unknown';
  const full = s?.strength === 'confirmed' && fresh;
  const clock = s && (kind === 'working' || kind === 'needs-you') && fresh ? ago(s.since, now) : '';
  const source = s?.sources.map(x => (x.kind === 'tool-state' ? 'Tool state' : 'Session file') + ' at ' + new Date(x.at).toLocaleTimeString()).join(' · ');
  const detail = s && kind === 'needs-you' ? ' · ' + s.reason : '';
  return { word: word + detail, kind, full, clock, pulse: full && kind === 'working',
    title: s ? [s.reason, source, s.strength, 'Observed ' + new Date(s.seenAt).toLocaleString()].filter(Boolean).join(' · ') : 'No observation yet' };
}

export function ago(ms: number | undefined, now = Date.now()): string {
  if (!ms) return '—';
  const d = Math.max(0, now - ms);
  if (d < 60_000) return 'now';
  if (d < 3_600_000) return `${Math.round(d / 60_000)}m`;
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)}h`;
  if (d < 30 * 86_400_000) return `${Math.round(d / 86_400_000)}d`;
  // Always a length of time: callers write "{ago(x)} ago", and a date there read "Jun 14 ago".
  if (d < 70 * 86_400_000) return `${Math.round(d / (7 * 86_400_000))}w`;
  if (d < 365 * 86_400_000) return `${Math.round(d / (30.44 * 86_400_000))}mo`;
  return `${Math.round(d / (365.25 * 86_400_000))}y`;
}

/** "5m ago", or "just now". */
export function since(ms: number | undefined, now = Date.now()): string {
  const a = ago(ms, now);
  return a === 'now' ? 'just now' : a === '—' ? a : `${a} ago`;
}

export function tildify(p: string, home?: string): string {
  const h = home ?? p.match(/^\/Users\/[^/]+/)?.[0];
  return h && p.startsWith(h) ? '~' + p.slice(h.length) : p;
}

/** Short label for a checkout path: the last two meaningful segments. */
export function shortPath(p: string): string {
  const parts = tildify(p).split('/').filter(Boolean);
  return parts.slice(-2).join('/');
}

/** Which work to show: everything still open, one open state, or what's finished. */
export type Show = 'open' | 'working' | 'ready' | 'stalled' | 'done';

export const SHOWS: { id: Show; label: string; hint: string }[] = [
  { id: 'open', label: 'Open', hint: 'Everything not merged or closed' },
  { id: 'working', label: 'Working', hint: 'A thread is in the middle of a turn' },
  { id: 'ready', label: 'Idle', hint: 'Clean, has commits, nobody on it for a while. Each says whether the evidence backs merging it.' },
  { id: 'stalled', label: 'Stalled', hint: 'Unmerged work, nothing happening for days' },
  { id: 'done', label: 'Done', hint: 'Merged or closed here; hidden everywhere else' },
];

export const STATE_LABEL: Record<string, string> = {
  working: 'Working',
  active: 'In progress',
  ready: 'Ready to merge',
  stalled: 'Stalled',
  merged: 'In target',
  unavailable: 'Unavailable',
  closed: 'Closed',
};

export const OPEN_STATES = ['working', 'active', 'ready', 'stalled'];

type Evidence = { verdict: string; summary: string };

/** Ready to merge on evidence: idle and clean, and no check failed or went unanswered. Until the evidence is in, idle and clean stands. */
export const isReady = (b: { state: string; evidence?: Evidence }) => b.state === 'ready' && b.evidence?.verdict === 'ready';

/** What a branch's state reads as. An idle branch the evidence does not back is not called ready. */
export function stateText(state: string, evidence?: Evidence): { label: string; cls: string; title?: string } {
  if (state === 'ready' && !evidence) return { label: 'In progress', cls: 'active', title: 'Merge readiness has not been checked.' };
  if (state === 'ready' && evidence && evidence.verdict !== 'ready') {
    return { label: evidence.verdict === 'unverified' ? 'Idle, not verified' : 'Idle, not ready', cls: evidence.verdict === 'unverified' ? 'unverified' : 'notready', title: evidence.summary };
  }
  return { label: STATE_LABEL[state] ?? state, cls: state, title: state === 'ready' && evidence ? 'Its thread finished, CI passes, it merges into base cleanly, nothing is uncommitted, and no work in progress collides with it.' : undefined };
}

export function days(n: number | undefined): string {
  if (n === undefined) return '—';
  if (n <= 1) return n === 0 ? 'done' : '1 day';
  if (n < 14) return `${n} days`;
  if (n < 60) return `${Math.round(n / 7)} weeks`;
  return `${Math.round(n / 30)} months`;
}

export function dateIn(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function compact(n: number): string {
  return n >= 10_000 ? `${(n / 1000).toFixed(0)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}
