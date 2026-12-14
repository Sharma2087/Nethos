// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CheckReceipts, transitionCheck } from '../src/core/loops/check-receipts';

test('a disconnected scratch check preserves only attributable evidence and never restores an answer handle', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-check-ledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledger = new CheckReceipts(dir);
  const recording = ledger.begin('harbor/path', 'codex');
  recording.identify('0.166.0');
  const q = transitionCheck(recording.initial, 'question', 'Waiting for a choice', 'secret-reply-handle');
  q.output = 'Temporary assistant output';
  recording.save(q);
  const restored = new CheckReceipts(dir);
  const waiting = restored.view('harbor/path')!;
  assert.equal(waiting.phase, 'failed');
  assert.equal(waiting.request, undefined);
  assert.equal(waiting.evidence.questionAt, q.at);
  assert.equal(waiting.evidence.reservedAt, undefined);
  assert.equal(waiting.version, '0.166.0');
  assert.equal(restored.view('another'), null);
  const attempted = transitionCheck(q, 'submitted', 'Reserved');
  recording.save(attempted);
  assert.equal(restored.view('harbor/path')?.phase, 'unconfirmed');
  const closed = transitionCheck(attempted, 'resolved', 'Closed');
  recording.save(closed);
  const afterClose = restored.view('harbor/path')!;
  assert.equal(afterClose.phase, 'unconfirmed');
  assert.match(afterClose.detail, /final turn result/i);
  assert.equal(afterClose.evidence.closedAt, closed.at);
  assert.equal(afterClose.evidence.matchedAt, undefined);
  const finished = transitionCheck(closed, 'finished', 'Finished');
  recording.save(finished);
  assert.equal(restored.view('harbor/path')?.phase, 'finished');
  const folder = path.join(dir, readdirSync(dir)[0]);
  const raw = readFileSync(path.join(folder, readdirSync(folder)[0]), 'utf8');
  assert.ok(!raw.includes('secret-reply-handle') && !raw.includes('Temporary assistant output'));
});

test('recent checks stay bounded and isolated across projects, runs and restart', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-check-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const receipts = new CheckReceipts(dir);
  const starts: string[] = [];
  for (let i = 0; i < 11; i++) {
    const r = receipts.begin('harbor', i % 2 ? 'codex' : 'claude');
    starts.push(r.initial.run);
    r.save(transitionCheck(r.initial, 'failed', 'The CLI could not start.'));
  }
  const atlas = receipts.begin('atlas', 'cursor');
  assert.throws(() => atlas.save({ ...atlas.initial, run: starts[0] }));
  const restored = new CheckReceipts(dir);
  const harbor = restored.view('harbor')!;
  assert.deepEqual([harbor.run, ...harbor.previous.map((c) => c.run)], starts.slice(-8).reverse());
  assert.ok(!JSON.stringify(harbor).includes(atlas.initial.run));
  assert.equal(restored.view('atlas')?.run, atlas.initial.run);
  assert.equal(restored.view('atlas')?.previous.length, 0);
});
