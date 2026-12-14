// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { McpInSession, ThreadContextView } from '../../src/core/sources/threadContext';

/** Words for the thread drawer's context panel. Kept apart from the component so they can be tested. */

/** 950 → "950", 12_400 → "12.4K", 361_000 → "361K", 1_000_000 → "1M", 2_340_000 → "2.3M", 2_867_000_000 → "2.9B". */
export function tokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const unit = n >= 999_500_000 ? 'B' : n >= 999_500 ? 'M' : 'K';
  const v = n / (unit === 'B' ? 1_000_000_000 : unit === 'M' ? 1_000_000 : 1000);
  return `${v >= 100 || Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : (Math.round(v * 10) / 10).toFixed(1)}${unit}`;
}

/** How close the thread is to having earlier messages summarised. */
export function meterTone(percent: number | undefined): 'ok' | 'warn' | 'risk' {
  return percent === undefined || percent < 70 ? 'ok' : percent < 90 ? 'warn' : 'risk';
}

/** The one line that says how full the context is, or that the tool does not say. */
export function contextLine(c: Pick<ThreadContextView, 'used' | 'window' | 'percent'>): string | undefined {
  if (c.used !== undefined && c.window) return `${tokens(c.used)} of ${tokens(c.window)} · ${Math.round(c.percent ?? 0)}%`;
  if (c.used !== undefined) return `${tokens(c.used)} tokens in context`;
  if (c.percent !== undefined) return `${Math.round(c.percent)}% of its context window`;
  return undefined;
}

/** Where the window size comes from, when it is not simply what the tool wrote down. */
export function windowNote(c: Pick<ThreadContextView, 'windowFrom' | 'used' | 'runner'>): string | undefined {
  if (c.used === undefined) return undefined;
  if (c.windowFrom === 'model') return 'The window size is the one published for this model.';
  if (c.windowFrom === 'observed') return 'The window size is inferred: the thread already holds more than the usual 200K.';
  if (c.windowFrom === 'assumed') return `${c.runner.name} does not record the window size; the usual 200K is assumed.`;
  return undefined;
}

export function runsIn(r: ThreadContextView['runner']): string {
  return [r.name, r.app && r.app !== r.name ? r.app : '', r.version ? `version ${r.version}` : ''].filter(Boolean).join(' · ');
}

const STATE: Record<McpInSession['state'], string> = { listed: '', used: '', 'needs-sign-in': 'needs sign-in', failed: 'cannot connect', pending: 'still connecting' };

export function serverNote(m: McpInSession): string {
  return [m.tools ? `${m.tools} tool${m.tools === 1 ? '' : 's'}` : '', m.calls ? `called ${m.calls}×` : m.state === 'listed' ? 'not called yet' : '', STATE[m.state]].filter(Boolean).join(' · ');
}

/** Servers that are part of the session, for the header's count: one waiting on sign-in is not usable yet. */
export const usable = (list: McpInSession[]) => list.filter((m) => m.state === 'listed' || m.state === 'used');

/** A claude.ai connector is known to a session by an id: show its name when known, else a short form of the id. */
export function serverName(m: McpInSession): string {
  return m.label ?? (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(m.server) ? `connector ${m.server.slice(0, 8)}…` : m.server);
}

/** Servers the thread has called or that need something from you, then the ones it merely has tools from. */
export function splitServers(list: McpInSession[]): [McpInSession[], McpInSession[]] {
  const first = list.filter((m) => m.calls > 0 || (m.state !== 'listed' && m.state !== 'used'));
  return [first, list.filter((m) => !first.includes(m))];
}
