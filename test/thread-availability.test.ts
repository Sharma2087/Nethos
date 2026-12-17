// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { armReply, waitingAction, watchReply, type Availability } from '../ui/src/threadAvailability';

const now = 1_800_000_000_000;
const waiting: Availability = {
  id: 'claude:session', target: 'exchange', question: 'question', revision: 3, route: 'wait', blocked: false,
};

test('only an explicit wait with a verified recipient can be armed', () => {
  for (const patch of [{ blocked: true }, { id: '' }, { target: undefined }, { target: ' ' },
    { route: 'send' }, { route: 'claude' }, { route: 'manual' }, { route: 'queue' }, { route: 'native' }]) {
    assert.equal(armReply({ ...waiting, ...patch }, now), undefined);
  }
  const state = { ...waiting };
  const armed = armReply(state, now)!;
  state.revision++;
  assert.equal(armed.revision, waiting.revision);
  assert.equal(armed.until, now + 300_000);
});

test('recovery only permits direct delivery of the unchanged draft before expiry', () => {
  const armed = armReply(waiting, now)!;
  assert.equal(waitingAction(armed, waiting, now + 1000), 'wait');
  for (const route of ['send', 'claude']) {
    const ready = { ...waiting, route };
    assert.equal(waitingAction(armed, ready, armed.until - 1), 'send');
    assert.equal(waitingAction(armed, ready, armed.until), 'expired');
    assert.equal(waitingAction(armed, ready, now + 3_600_000), 'expired');
    assert.equal(waitingAction(armed, ready, now - 1), 'expired');
  }
  for (const route of ['queue', 'codex', 'native', 'enable', 'manual', 'unknown']) {
    assert.equal(waitingAction(armed, { ...waiting, route }, now), 'cancel');
  }
});

test('an edit, changed recipient, new question or lost eligibility cancels the wait', () => {
  const armed = armReply(waiting, now)!;
  for (const route of ['wait', 'send', 'claude']) {
    for (const patch of [{ id: 'claude:other' }, { target: 'new-exchange' }, { target: undefined },
      { question: undefined }, { question: 'another' }, { revision: 4 }, { blocked: true }]) {
      assert.equal(waitingAction(armed, { ...waiting, route, ...patch }, now), 'cancel');
    }
  }
  const unprompted = armReply({ ...waiting, question: undefined }, now)!;
  assert.equal(waitingAction(unprompted, { ...waiting, route: 'send' }, now), 'cancel');
});

function browser(t: TestContext) {
  const scheduled = new Map<number, () => void>();
  let next = 0;
  const window = Object.assign(new EventTarget(), {
    setTimeout(callback: () => void, ms: number) {
      assert.equal(ms, 5000);
      scheduled.set(++next, callback);
      return next;
    },
    clearTimeout(id: number) { scheduled.delete(id); },
  });
  const document = Object.assign(new EventTarget(), { hidden: false });
  for (const [name, value] of Object.entries({ window, document })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  return {
    scheduled,
    focus() { window.dispatchEvent(new Event('focus')); },
    hide(hidden: boolean) { document.hidden = hidden; document.dispatchEvent(new Event('visibilitychange')); },
    tick() {
      assert.equal(scheduled.size, 1);
      const [callback] = scheduled.values();
      scheduled.clear();
      callback();
    },
  };
}

test('the reader watches only while visible, recovers after failed reads and coalesces focus events', async t => {
  const b = browser(t);
  b.hide(true);
  let checks = 0;
  const stop = watchReply(async () => { if (++checks === 1) throw Error('offline'); }, 5000);
  t.after(stop);
  b.focus();
  assert.equal(checks, 0);
  b.hide(false);
  b.focus();
  await settle();
  assert.equal(checks, 1);
  b.tick();
  await settle();
  assert.equal(checks, 2);
  b.focus();
  assert.equal(b.scheduled.size, 0);
  await settle();
  assert.equal(checks, 3);
  b.hide(true);
  assert.equal(b.scheduled.size, 0);
  b.hide(false);
  await settle();
  assert.equal(checks, 4);
  stop();
  b.focus();
  b.hide(false);
  assert.equal(b.scheduled.size, 0);
  assert.equal(checks, 4);
});

test('a slow check never overlaps a second one or schedules work after unmount', async t => {
  const b = browser(t);
  let checks = 0;
  let finish!: () => void;
  const stop = watchReply(() => {
    checks++;
    return new Promise<void>(resolve => { finish = resolve; });
  }, 5000);
  t.after(stop);
  assert.equal(checks, 1);
  b.focus();
  b.focus();
  await settle();
  assert.equal(checks, 1);
  assert.equal(b.scheduled.size, 0);
  stop();
  finish();
  await settle();
  assert.equal(b.scheduled.size, 0);
});
