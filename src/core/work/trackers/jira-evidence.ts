// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TicketStatus } from '../ledger';
import type { TrackerTicket } from './types';
import type { readFocus } from './focus';

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
export const time = (s?: string) => (s ? Date.parse(s) || undefined : undefined);
// Sprint history is an array. A ticket carried into the current sprint can
// also name many closed sprints. JQL decides membership even if the field
// is hidden or the server only returns a legacy string representation.
export function sprintMetadata(raw: unknown, focus: ReturnType<typeof readFocus>): TrackerTicket['jiraSprints'] {
  if (!focus.periods.length || !Array.isArray(raw)) return;
  const selected = new Map<string, NonNullable<TrackerTicket['jiraSprints']>[number]>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || !/^[1-9]\d{0,15}$/.test(String(entry.id))) continue;
    const id = String(entry.id);
    const value = String(entry.state ?? '').toLowerCase();
    const state = value === 'active' || value === 'future' || value === 'closed' ? value : 'unknown';
    if (focus.current ? state !== 'active' : !focus.periods.includes(id)) continue;
    const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 180) : '';
    const goal = typeof entry.goal === 'string' ? entry.goal.trim().slice(0, 1600) : '';
    selected.set(id, { id, state, name: name || 'Sprint ' + id, goal: goal || undefined,
      startAt: typeof entry.startDate === 'string' ? time(entry.startDate) : undefined,
      endAt: typeof entry.endDate === 'string' ? time(entry.endDate) : undefined });
  }
  if (selected.size) return [...selected.values()];
}

export function statusOf(f: Record<string, any>): TicketStatus {
  const cat: string = f.status?.statusCategory?.key ?? '';
  const name: string = f.status?.name ?? '';
  if (cat === 'done') return /\b(?:won['’]?t|will not (?:fix|do)|duplicate|cannot|declined|cancel\w*|obsolete|reject\w*|invalid)\b/i.test(`${f.resolution?.name ?? ''} ${name}`) ? 'dropped' : 'done';
  if (/\b(?:blocked|blocker|on hold|waiting)\b/i.test(name) && !/\b(?:not|no longer) blocked\b/i.test(name)) return 'blocked';
  if (cat === 'indeterminate') return /\b(?:review|qa|test\w*|verif\w*)\b/i.test(name) ? 'review' : 'active';
  return 'todo';
}

export function blockers(links: any[] | undefined, sides: Map<string, string>): string[] {
  const out = new Set<string>();
  for (const link of links ?? []) {
    const configured = sides.get(String(link.type?.id));
    for (const side of ['inward', 'outward']) {
      const key = link[side + 'Issue']?.key;
      const label = String(link.type?.[side] ?? '').trim();
      if (key && ISSUE_KEY.test(key) && (configured ? configured === side : /^(?:(?:is )?blocked by|depends on)$/i.test(label))) out.add(key);
    }
  }
  return [...out];
}
