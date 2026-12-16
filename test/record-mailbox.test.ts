// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Coordinator } from '../src/core/coord';
import type { Engine } from '../src/core/engine';
import type { MessageEvent } from '../src/core/record/messages';

const recipient = 'claude:thread01';
const now = Date.now();
const queued = (id: string, at: number): MessageEvent => ({ event: 'queued', id, at, to: recipient, text: id });

// In-memory event log lets a check-in win between the initial read and cancel append.
async function mailbox(t: TestContext, events: MessageEvent[], beforeAppend?: () => void) {
  process.env.NETHOS_DATA = path.join(tmpdir(), 'nethos-mailbox-fixture-' + process.pid);
  process.env.NETHOS_NO_SECRETS = '1';
  const { WorkRecord } = await import('../src/core/record');
  const { recordFile } = await import('../src/core/record/store');
  const file = recordFile('sample', 'messages');
  const fs = createRequire(__filename)('node:fs') as typeof import('node:fs');
  t.mock.method(fs, 'existsSync', (p: string) => p === file);
  t.mock.method(fs, 'readFileSync', (p: string) => {
    assert.equal(p, file);
    return events.map(event => JSON.stringify(event)).join('\n');
  });
  t.mock.method(fs, 'mkdirSync', (p: string) => assert.equal(p, path.dirname(file)));
  t.mock.method(fs, 'appendFileSync', (p: string, data: string) => {
    assert.equal(p, file);
    beforeAppend?.();
    events.push(JSON.parse(data));
  });
  const project = { id: 'sample', slug: 'sample', name: 'Sample', sessionIds: [recipient] };
  const engine = { current: async () => ({ projects: [project], sessions: [{ id: recipient }] }) } as unknown as Engine;
  return new WorkRecord(engine, { mailboxChanged() {} } as unknown as Coordinator);
}

test('all waiting messages stay visible in both capped histories after newer cancellations', async t => {
  const events = [queued('first', now - 2000), queued('second', now - 1000)];
  for (let i = 0; i < 11; i++) {
    const id = 'past-' + i;
    events.push(queued(id, now - 100 + i), { event: 'cancelled', id, at: now });
  }
  const record = await mailbox(t, events);
  const drawer = await record.messagesFor(recipient);
  assert.equal(drawer.length, 10);
  assert.deepEqual(drawer.slice(0, 3).map(m => m.id), ['second', 'first', 'past-10']);
  assert.deepEqual((await record.projectMessages('sample')).slice(0, 10), drawer);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await record.cancelMessage(recipient, 'first');
    assert.equal(result.ok, true);
    assert.equal(result.status, 'cancelled');
  }
  assert.equal(events.filter(e => e.id === 'first' && e.event === 'cancelled').length, 1);
});

test('cancellation reports pickup or expiry and never claims to have withdrawn those messages', async t => {
  const events = [queued('picked-up', now), queued('old', now - 8 * 86_400_000)];
  const record = await mailbox(t, events, () => {
    events.push({ event: 'delivered', id: 'picked-up', at: now, by: 'thread' });
  });
  for (const [id, status] of [['picked-up', 'delivered'], ['picked-up', 'delivered'], ['old', 'expired']]) {
    const result = await record.cancelMessage(recipient, id);
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
  }
  assert.equal(events.length, 4, 'already terminal messages do not append more events');
});
