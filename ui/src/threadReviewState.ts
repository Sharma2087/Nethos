// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ThreadReview, ThreadReviewView } from '../../src/core/coord/types';
import type { ThreadTrackingChange } from '../../src/core/types';

const DEFAULT_DAYS = 14;
const TTL = 60_000;
type StorageRead = Pick<Storage, 'getItem'>;
type StorageWrite = Pick<Storage, 'setItem'>;
const key = (project: string) => `nethos-thread-review-days:${project}`;
const cleanDays = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n >= 1 && n <= 3650 ? Math.round(n) : DEFAULT_DAYS; };

export function readReviewDays(project: string, storage?: StorageRead): number {
  try { return cleanDays((storage ?? localStorage).getItem(key(project))); } catch { return DEFAULT_DAYS; }
}

export function saveReviewDays(project: string, value: number, storage?: StorageWrite): number {
  const days = cleanDays(value);
  try { (storage ?? localStorage).setItem(key(project), String(days)); } catch { /* The filter still works in memory. */ }
  return days;
}

/** Only observed, dated records count toward the passive age reminder. Unknown dates stay in Review. */
export function threadReviewReminder(review: ThreadReviewView): { count: number; label: string } | undefined {
  const count = review.threads.filter((thread) => thread.updatedAt !== undefined && Number.isFinite(thread.updatedAt) && review.generatedAt - thread.updatedAt >= review.days * 86_400_000).length;
  if (!count) return;
  return { count, label: `${count}${review.truncated ? '+' : ''} observed thread${count === 1 && !review.truncated ? '' : 's'} with activity records ${review.days}+ days old` };
}

/** Repeat the eligibility check after confirmation. Never apply a stop to another conversation with the same name or ID. */
export function stopFromReview(project: string, selected: ThreadReview, fresh: ThreadReviewView): ThreadTrackingChange {
  const matches = fresh.threads.filter(row => row.id === selected.id);
  const current = matches[0];
  if (fresh.projectId !== project || matches.length !== 1 || !selected.trackingIdentity || !selected.updatedAt ||
      current.trackingIdentity !== selected.trackingIdentity || current.updatedAt !== selected.updatedAt ||
      current.tool !== selected.tool || current.kind !== selected.kind || current.phase !== selected.phase ||
      current.kind === 'protected') throw new Error('The thread changed. Refresh before stopping tracking.');
  return { project, id: selected.id, identity: selected.trackingIdentity, updatedAt: selected.updatedAt, expected: 'auto', action: 'stop' };
}

/** Board reminders and Review share a request. Errors also cool down until explicit retry or TTL. */
export function createThreadReviewCache(now: () => number = Date.now) {
  interface Entry { value?: ThreadReviewView; error?: unknown; checkedAt?: number; running?: Promise<ThreadReviewView>; serial: number }
  const entries = new Map<string, Entry>();
  const id = (project: string, days: number) => `${project}\0${days}`;
  return {
    invalidate(project: string) {
      for (const key of entries.keys()) if (key.startsWith(project + '\0')) entries.delete(key);
    },
    peek(project: string, days: number) { return entries.get(id(project, days))?.value; },
    read(project: string, days: number, fetch: (project: string, days: number) => Promise<ThreadReviewView>, force = false): Promise<ThreadReviewView> {
      const cacheKey = id(project, days);
      const entry = entries.get(cacheKey) ?? { serial: 0 };
      entries.set(cacheKey, entry);
      if (!force) {
        if (entry.running) return entry.running;
        if (entry.checkedAt !== undefined && now() - entry.checkedAt < TTL) {
          if (entry.error !== undefined) return Promise.reject(entry.error);
          if (entry.value) return Promise.resolve(entry.value);
        }
      }
      const serial = ++entry.serial;
      const running = Promise.resolve().then(() => fetch(project, days)).then((value) => {
        if (entry.serial === serial) { entry.value = value; entry.error = undefined; entry.checkedAt = now(); }
        return value;
      }, (error) => {
        if (entry.serial === serial) { entry.error = error; entry.checkedAt = now(); }
        throw error;
      }).finally(() => { if (entry.serial === serial) entry.running = undefined; });
      entry.running = running;
      if (entries.size > 64) for (const [oldKey, old] of entries) { if (oldKey !== cacheKey && !old.running) { entries.delete(oldKey); break; } }
      return running;
    },
  };
}

export const threadReviewCache = createThreadReviewCache();
