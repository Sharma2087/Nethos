// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Session, SourceHealth, Turn } from './types';
import { phaseOf } from './coord/phase';

/** Only a successful, enabled reader can establish that a scan found no threads. */
export function threadCoverage(sources: readonly Pick<SourceHealth, 'ok' | 'disabled'>[]) {
  if (sources.some(s => !s.disabled && s.ok)) return undefined;
  return sources.length && sources.every(s => s.disabled) ? 'off' : 'unavailable';
}

export const STATUS_LIMITS = {
  minimumScanMs: 20_000, recentWriteMs: 120_000, frozenBusyMs: 7_200_000, unseenMs: 600_000,
  missedScans: 2, scanMs: 90_000, disagreementScans: 2, unknownKinds: 20, unknownRecords: 10,
} as const;
export const STATUS_WORDS = {
  working: 'Working', 'needs-you': 'Needs you', 'self-waiting': 'Waiting on itself',
  'handed-back': 'Finished its turn', stopped: 'Stopped', 'open-idle': 'Open, idle', quiet: 'Quiet', unknown: "Can't tell",
} as const;
export type Status = keyof typeof STATUS_WORDS;
export interface ThreadStatus {
  status: Status;
  reason: string;
  since: number;
  sources: { kind: 'tool-state' | 'session-file' | 'hook' | 'git' | 'github'; at: number }[];
  seenAt: number;
  scanMs?: number;
  strength: 'confirmed' | 'single' | 'stale';
  disagreement?: { scans: number; at: number };
}
interface Reading {
  session: Session; turn?: Turn; now: number; lookbackMs: number; previous?: ThreadStatus;
  degraded?: readonly string[]; writeAt?: number;
}
export function threadStatus({ session: s, turn, now, lookbackMs, previous, degraded = [], writeAt = s.updatedAt }: Reading): ThreadStatus {
  const toolBusy = s.tool !== 'codex' && !!s.busy;
  const sources: ThreadStatus['sources'] = [];
  const result = (status: Status, reason: string, at?: number, strength: ThreadStatus['strength'] = 'single', seenAt = now): ThreadStatus => ({
    status, reason, strength, sources, seenAt,
    since: at ?? (previous?.status === status && (status === 'working' || previous.reason === reason) ? previous.since : now),
  });
  if (degraded.includes('unknown records')) return result('unknown', 'Unrecognized thread records');
  if (degraded.includes('turn') || degraded.includes('live state')) {
    return previous ? { ...previous, strength: 'stale' } : result('unknown', 'Reader could not read ' + degraded.join(', '));
  }
  if (s.live || toolBusy || s.meta?.unfinishedRun === true) sources.push({ kind: 'tool-state', at: now });
  if (turn) sources.push({ kind: 'session-file', at: writeAt });
  const phase = phaseOf(s.tool === 'codex' && s.busy ? { ...s, busy: false } : s, turn, now, lookbackMs);
  const waiting = s.live && s.waiting;
  if (phase === 'approval' || (phase === 'asked' && !turn?.interrupted)) {
    let reason = 'approval';
    if (phase === 'asked') reason = 'question';
    else if (/sign.in/i.test(waiting || '')) reason = 'sign-in';
    else if (turn?.pending?.plan || /plan/i.test(waiting || '')) reason = 'plan';
    return result('needs-you', reason, turn?.pending?.since ?? (phase === 'asked' ? turn?.endedAt : undefined),
      waiting && turn?.pending && reason !== 'sign-in' ? 'confirmed' : 'single');
  }
  if (!turn?.open && turn?.backgroundPending) return result('unknown','Background task has no recorded outcome');
  if ((toolBusy || s.meta?.unfinishedRun === true) && now - writeAt > STATUS_LIMITS.frozenBusyMs) return result('unknown', 'Tool busy; last file write ' + Math.floor((now - writeAt) / 60000) + ' min ago');
  const idleOpen = turn?.open && s.live && s.busy === false && s.tool !== 'codex';
  const conflict = (toolBusy && turn && !turn.open) || idleOpen;
  const conflictScans = conflict ? (previous?.disagreement?.scans ?? 0) + (previous?.disagreement?.at === now ? 0 : 1) : 0;
  let value: ThreadStatus;
  if (conflictScans > STATUS_LIMITS.disagreementScans) value = result('unknown', idleOpen ? 'Tool idle; turn still open' : 'Tool busy; turn ended');
  else if (turn?.interrupted || idleOpen || phase === 'stopped') value = result('stopped', idleOpen ? 'Tool idle with an open turn' : 'Turn interrupted', turn?.interrupted ? turn.endedAt : undefined);
  else if (toolBusy || (turn?.open && (phase === 'working' || (s.tool === 'codex' && s.live)))) {
    const confirmed = !!turn?.open && (s.tool === 'codex' ? !!s.live && now - writeAt <= STATUS_LIMITS.recentWriteMs : toolBusy);
    value = result('working', confirmed ? 'Open turn corroborated by tool state' : toolBusy ? 'Tool reports busy' : 'Open turn; last file write',
      turn?.startedAt ?? turn?.lastAskAt, confirmed ? 'confirmed' : 'single', toolBusy || confirmed ? now : Math.min(now, writeAt));
  } else if (turn && (turn.endedAt || turn.reply) && phase === 'finished') value = result('handed-back', 'Turn ended', turn.endedAt);
  else value = s.live ? result('open-idle', 'Tool has this thread open') : result('quiet', 'No recent turn');
  if (conflict) value.disagreement = { scans: conflictScans, at: now };
  return value;
}

export function workingAt(s: ThreadStatus | undefined, now: number): boolean {
  return s?.status === 'working' && now - s.seenAt < STATUS_LIMITS.unseenMs;
}
export function projectCounts(statuses: Iterable<ThreadStatus | undefined>, now = Date.now()) {
  const counts = { working: 0, needsYou: 0, selfWaiting: 0, handedBack: 0, stopped: 0, openIdle: 0 };
  for (const s of statuses) {
    if (!s) continue;
    switch (s.status) {
      case 'working': if (workingAt(s, now)) counts.working++; break;
      case 'needs-you': counts.needsYou++; break;
      case 'self-waiting': counts.selfWaiting++; break;
      case 'handed-back': counts.handedBack++; break;
      case 'stopped': counts.stopped++; break;
      case 'open-idle': counts.openIdle++; break;
    }
  }
  return counts;
}

export function freshStatus(s: ThreadStatus | undefined, now: number): boolean {
  return !!s && s.strength !== 'stale' && now - s.seenAt < (s.scanMs || STATUS_LIMITS.scanMs) * STATUS_LIMITS.missedScans;
}
export function statusWord(s: ThreadStatus | undefined, now: number): string {
  if (!s) return STATUS_WORDS.unknown;
  const age = Math.max(0, now - s.seenAt);
  if (age >= STATUS_LIMITS.unseenMs) return 'Not seen since ' + new Date(s.seenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const last = !freshStatus(s, now);
  if (s.status === 'working' && s.strength === 'single' && s.reason === 'Open turn; last file write' && age > STATUS_LIMITS.recentWriteMs)
    return 'Working · last write ' + Math.floor(age / 60000) + ' min ago';
  return STATUS_WORDS[s.status] + (last ? ' · last seen ' + Math.floor(age / 60000) + ' min ago' : '');
}

export function currentWorking(project: { counts: { working: number }; workingSeenAt?: number[] }, now: number): number {
  return project.workingSeenAt?.filter(at => now - at < STATUS_LIMITS.unseenMs).length ?? project.counts.working;
}
