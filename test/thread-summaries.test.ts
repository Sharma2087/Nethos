// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ThreadSummaries } from '../src/core/thread-summaries';

const input = { project: 'harbor', id: 'sample:1', provider: 'demo', model: 'quick', request: 'Review client behavior', reply: 'One client still uses the old route.' };

test('one summary per exchange across simultaneous views, rescans and restarts', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'thread-lines-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let calls = 0;
  const generate = async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 12));
    return 'Check mobile\n before rollout.';
  };
  const cache = new ThreadSummaries(dir);
  const results = await Promise.all(Array.from({length: 8}, () => cache.get(input, generate)));
  assert.deepEqual([...new Set(results)], ['Check mobile before rollout.']);
  const next = new ThreadSummaries(dir);
  assert.equal(await next.get(input, generate), results[0]);
  assert.equal(calls, 1);
  await next.get({...input, reply: 'Mobile passed.'}, generate);
  assert.equal(calls, 2);
  const names = await readdir(dir);
  assert.equal(names.length, 1);
  const record = JSON.parse(await readFile(path.join(dir, names[0]), 'utf8'));
  assert.deepEqual(Object.keys(record).sort(), ['line', 'version']);
  await next.get({...input, model: 'faster'}, generate);
  await next.get({...input, project: 'other'}, generate);
  await next.get({...input, id: 'sample:2'}, generate);
  assert.equal(calls, 5);
});

test('cancelled, failed and empty reads cannot poison a later summary', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'thread-lines-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cache = new ThreadSummaries(dir);
  const fail = async (): Promise<string> => { throw new Error('unavailable'); };
  assert.equal(await cache.get(input, fail, () => false), '');
  assert.equal(await cache.get({...input, request: '', reply: ''}, fail), '');
  await assert.rejects(cache.get(input, fail), /unavailable/);
  assert.equal(await cache.get(input, async () => 'x'.repeat(500)), '');
  assert.equal(await cache.get(input, async () => 'Ready for review.'), 'Ready for review.');
});
