// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThreadReviewCache, readReviewDays, saveReviewDays, threadReviewReminder } from '../ui/src/threadReviewState';
import type { ThreadReviewView } from '../src/core/coord/types';

const view = (projectId = 'a', days = 14): ThreadReviewView => ({ projectId, generatedAt: 2_000_000_000, days, scope: 'observed', scanWindowDays: 30, checked: 0, hidden: 0, recent: 0, truncated: 0, threads: [] });

test('review thresholds persist per project and storage failures keep the fourteen-day default usable', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  assert.equal(readReviewDays('a', storage), 14);
  assert.equal(saveReviewDays('a', 7, storage), 7);
  assert.equal(saveReviewDays('b', 30, storage), 30);
  assert.deepEqual([readReviewDays('a', storage), readReviewDays('b', storage)], [7, 30]);
  assert.equal(readReviewDays('a', { getItem: () => { throw new Error('Storage disabled'); } }), 14);
  assert.equal(saveReviewDays('a', 14, { setItem: () => { throw new Error('Storage disabled'); } }), 14);
  assert.equal(saveReviewDays('a', NaN, storage), 14);
});

test('board and review deduplicate requests, reuse cached observations and refresh after sixty seconds', async () => {
  let clock = 1000; let calls = 0; let resolve!: (value: ThreadReviewView) => void;
  const cache = createThreadReviewCache(() => clock);
  const fetch = async () => { calls++; return new Promise<ThreadReviewView>((done) => { resolve = done; }); };
  const board = cache.read('a', 14, fetch);
  const review = cache.read('a', 14, fetch);
  await Promise.resolve(); assert.equal(calls, 1);
  resolve(view());
  assert.equal(await board, await review);
  for (let i = 0; i < 20; i++) await cache.read('a', 14, fetch);
  assert.equal(calls, 1, 'frequent coordinator updates cannot create a fetch storm');
  clock += 60001;
  const refresh = cache.read('a', 14, async () => { calls++; return view(); });
  await refresh; assert.equal(calls, 2);
  await cache.read('b', 14, async () => { calls++; return view('b'); });
  assert.equal(calls, 3, 'project caches remain independent');
});

test('quiet failures cool down, explicit retry bypasses the cache and an older request cannot overwrite it', async () => {
  let calls = 0;
  const cache = createThreadReviewCache(() => 1000);
  const fail = async () => { calls++; throw new Error('Synthetic review unavailable'); };
  await assert.rejects(cache.read('a', 14, fail), /Synthetic/);
  await assert.rejects(cache.read('a', 14, fail), /Synthetic/);
  assert.equal(calls, 1);
  await cache.read('a', 14, async () => { calls++; return view(); }, true);
  assert.equal(calls, 2);
  let oldResolve!: (value: ThreadReviewView) => void;
  const old = cache.read('a', 14, () => new Promise((resolve) => { oldResolve = resolve; }), true);
  await Promise.resolve();
  const latest = { ...view(), generatedAt: 3_000_000_000 };
  await cache.read('a', 14, async () => latest, true);
  oldResolve(view()); await old;
  assert.equal(cache.peek('a', 14), latest);
});

test('passive counts use dated observed age only and never treat unknown or recent records as stale', () => {
  const review = view();
  const row = { id: 'claude:synthetic', tool: 'claude' as const, title: 'Synthetic thread', phase: 'unknown' as const, kind: 'unknown' as const, reasons: [], canHide: false };
  review.threads = [{ ...row, updatedAt: review.generatedAt - 15 * 86400000 }, { ...row, id: 'undated' }, { ...row, id: 'recent', updatedAt: review.generatedAt - 86400000 }];
  assert.equal(threadReviewReminder(review)?.count, 1);
  assert.match(threadReviewReminder(review)!.label, /14\+ days old/);
  assert.equal(threadReviewReminder({ ...review, threads: [{ ...row, id: 'unknown-only' }] }), undefined);
  assert.equal(threadReviewReminder({ ...review, threads: [] }), undefined);
  assert.match(threadReviewReminder({ ...review, truncated: 4 })!.label, /1\+ observed threads/);
});
