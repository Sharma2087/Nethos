// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project } from '../types';
import { DATA_DIR } from '../settings';

/**
 * How far along a project is, day by day: tickets done against tickets in scope, for every feature and
 * for Now + Next. Done is rebuilt for past days from the dates tickets were finished. Scope is not: that
 * would mean replaying every ledger's git history, so it is recorded from the first day Nethos sees
 * the project, and a day without a record has no scope rather than a guessed one.
 */

/** [done, in scope] tickets. */
export type Count = [number, number];

export interface DayRecord {
  all: Count;
  planned: Count;
  features: Record<string, Count>;
}

export interface HistoryFile {
  version: 1;
  /** Keyed YYYY-MM-DD, local time. */
  days: Record<string, DayRecord>;
}

export interface ProgressPoint {
  /** Local midnight. */
  day: number;
  /** A recorded count, or a reconstruction for today's scope from complete, dated evidence. */
  done?: number;
  /** Recorded that day; missing before Nethos started recording. */
  scope?: number;
}

export interface Progress {
  all: ProgressPoint[];
  planned: ProgressPoint[];
  /** During an incomplete source read, only a previously recorded snapshot is available. */
  incomplete?: { last?: { day: string; all: Count; planned: Count } };
  /** First day with a recorded scope. */
  since?: number;
}

const KEEP_DAYS = 400;
const historyPath = (p: Project) => path.join(DATA_DIR, 'history', `${p.slug}.json`);

export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function readHistory(p: Project): HistoryFile {
  try {
    const raw = JSON.parse(readFileSync(historyPath(p), 'utf8'));
    return { version: 1, days: raw?.days && typeof raw.days === 'object' ? raw.days : {} };
  } catch {
    return { version: 1, days: {} };
  }
}

/** Record today's counts; the file is rewritten only when they changed. */
export function recordDay(p: Project, now: number, rec: DayRecord): HistoryFile {
  const h = readHistory(p);
  const key = dayKey(now);
  if (JSON.stringify(h.days[key]) === JSON.stringify(rec)) return h;
  h.days[key] = rec;
  const keys = Object.keys(h.days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete h.days[k];
  mkdirSync(path.dirname(historyPath(p)), { recursive: true });
  writeFileSync(historyPath(p), JSON.stringify(h));
  return h;
}

/**
 * Observations keep the scope and count that were actually seen that day, including later reopenings
 * and lane changes. Before observations began, dates can reconstruct today's cohort back to its first
 * known completion. An undated completion makes historical totals for that cohort indeterminate.
 */
export function series(days: number[], doneNow: number, doneAts: number[], countsOf: (rec: DayRecord) => Count, h: HistoryFile): ProgressPoint[] {
  const firstSnapshot = firstRecorded(h);
  const fullyDated = doneNow > 0 && doneAts.length === doneNow;
  const firstCompletion = doneAts.reduce((first, at) => Math.min(first, at), Infinity);
  return days.map((day) => {
    const rec = h.days[dayKey(day)];
    if (rec) {
      const [done, scope] = countsOf(rec);
      return { day, done, scope };
    }
    if (!fullyDated || (firstSnapshot !== undefined && day >= firstSnapshot)) return { day };
    const end = new Date(day);
    end.setDate(end.getDate() + 1);
    if (end.getTime() <= firstCompletion) return { day };
    return { day, done: doneAts.filter(at => at < end.getTime()).length };
  });
}

export function firstRecorded(h: HistoryFile): number | undefined {
  const [first] = Object.keys(h.days).sort();
  if (!first) return;
  const [y, m, d] = first.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}
