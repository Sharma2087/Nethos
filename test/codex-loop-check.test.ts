// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexCheck, CHECK_OPTIONS, CHECK_QUESTION, type CheckView } from '../src/core/loops/codex-check';

function setup(onRecord: (v: CheckView) => void = () => {}) {
  const writes: any[] = [],
    history: CheckView[] = [];
  const check = new CodexCheck(
    '/scratch',
    (f) => writes.push(f),
    (v) => {
      onRecord(v);
      history.push(v);
    },
    () => {},
  );
  check.start();
  check.receive({ id: 1, result: { userAgent: 'stub' } });
  check.receive({
    id: 2,
    result: {
      model: 'test',
      cwd: '/scratch',
      thread: { id: 'thread-1', cwd: '/scratch', ephemeral: true },
      approvalPolicy: 'never',
      sandbox: { type: 'readOnly' },
    },
  });
  const started = { method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1' } } };
  const opened = { id: 3, result: { turn: { id: 'turn-1' } } };
  const params = {
    threadId: 'thread-1',
    turnId: 'turn-1',
    itemId: 'item-1',
    isBlocking: true,
    questions: [{ id: 'header', header: 'Header', question: CHECK_QUESTION, options: CHECK_OPTIONS.map((label) => ({ label, description: label })) }],
  };
  const ask = { id: 'req-1', method: 'item/tool/requestUserInput', params };
  const resolved = { method: 'serverRequest/resolved', params: { threadId: 'thread-1', requestId: 'req-1' } };
  return { check, writes, history, started, opened, ask, resolved };
}
test('one supervised response stays bound to the original blocking request and has separate receipts', () => {
  const { check, writes, history, started, opened, ask, resolved } = setup();
  check.receive(started);
  check.receive(ask);
  check.receive(opened);
  assert.equal(check.view.phase, 'question');
  const request = check.view.request!;
  assert.throws(() => check.answer(check.run, 'stale', 'Legacy'));
  assert.throws(() => check.answer('other', request, 'Legacy'));
  check.answer(check.run, request, 'Legacy');
  assert.equal(check.view.phase, 'submitted');
  assert.deepEqual(writes.at(-1), { id: 'req-1', result: { answers: { header: { answers: ['Legacy'] } } } });
  assert.throws(() => check.answer(check.run, request, 'Legacy'));
  check.receive(resolved);
  check.receive({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });
  assert.equal(check.view.phase, 'finished');
  assert.deepEqual(
    history.slice(-3).map((h) => h.phase),
    ['submitted', 'resolved', 'finished'],
  );
});
test('human first, foreign turn, permission, secret and unsupported request all keep delivery at zero', () => {
  for (const variant of ['human', 'early resolution', 'foreign', 'permission', 'secret', 'changed', 'other', 'nonblocking']) {
    const { check, writes, ask, opened, started, resolved } = setup();
    check.receive(opened);
    check.receive(started);
    if (variant === 'early resolution') check.receive(resolved);
    if (variant === 'foreign') ask.params.turnId = 'other';
    if (variant === 'permission') ask.method = 'item/commandExecution/requestApproval';
    if (variant === 'secret') Object.assign(ask.params.questions[0], { isSecret: true });
    if (variant === 'other') Object.assign(ask.params.questions[0], { isOther: true });
    if (variant === 'changed') ask.params.questions[0].question = 'Should I install a plugin?';
    if (variant === 'nonblocking') ask.params.isBlocking = false;
    check.receive(ask);
    const key = check.view.request;
    if (variant === 'human') check.receive(resolved);
    assert.throws(() => check.answer(check.run, key!, 'Legacy'));
    assert.equal(writes.filter((f) => f.result).length, 0, variant);
  }
});
test('disconnect after the durable reservation never replays the answer', () => {
  const { check, writes, ask, started, opened } = setup();
  check.receive(opened);
  check.receive(started);
  check.receive(ask);
  const key = check.view.request!;
  check.answer(check.run, key, 'New');
  check.close('Disconnected');
  check.receive(ask);
  assert.equal(check.view.phase, 'unconfirmed');
  assert.throws(() => check.answer(check.run, key, 'New'));
  assert.equal(writes.filter((f) => f.result).length, 1);
});

test('Codex persists the reservation before any answer can be delivered', () => {
  const { check, writes, ask, started, opened } = setup((v) => {
    if (v.phase === 'submitted') throw new Error('disk full');
  });
  check.receive(opened);
  check.receive(started);
  check.receive(ask);
  const key = check.view.request!;
  assert.throws(() => check.answer(check.run, key, 'New'), /receipt/);
  assert.equal(check.view.phase, 'failed');
  assert.throws(() => check.answer(check.run, key, 'Legacy'));
  assert.equal(writes.filter((f) => f.result).length, 0);
});
test('Codex turn success after a native human answer is not a Nethos delivery receipt', () => {
  const { check, writes, ask, started, opened, resolved } = setup();
  for (const frame of [opened, started, ask, resolved]) check.receive(frame);
  check.receive({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } });
  assert.equal(check.view.phase, 'failed');
  assert.equal(writes.filter((f) => f.result).length, 0);
});
