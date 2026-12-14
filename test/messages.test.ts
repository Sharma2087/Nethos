// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Engine } from '../src/core/engine';
import type { Coordinator } from '../src/core/coord';
import type { Project, Session, Snapshot } from '../src/core/types';
import type { RecordContext, RecordMessage } from '../src/core/record/schema';
import { cleanMessage, messageLabel, pending, reduceMessages, type MessageEvent } from '../src/core/record/messages';

// Modules that read settings are loaded only after this override: no real record is read or written.
const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-messages-')));
process.env.NETHOS_DATA = DATA;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 15, 12);
const queued = (id: string, extra: Partial<RecordMessage> = {}): RecordMessage => ({ id, at: NOW, to: 'claude:thread01', text: 'Please check the parser.', status: 'queued', worktree: '/work/alpha', ...extra });
const event = (id: string, extra: Partial<RecordMessage> = {}): MessageEvent => {
  const { status: _status, deliveredAt: _at, deliveredBy: _by, ...m } = queued(id, extra);
  return { event: 'queued', ...m };
};

test('messages: plain text keeps paragraphs, strips controls, and caps characters and lines', () => {
  assert.deepEqual(cleanMessage('  first\r\nsecond\rthird\tword\u0000\u001b\u007f\u0085  '), { text: 'first\nsecond\nthird word' });
  const long = cleanMessage('x'.repeat(2500));
  assert.ok('text' in long && long.text.length === 2000);
  const lines = cleanMessage(Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join('\n'));
  assert.ok('text' in lines && lines.text.split('\n').length === 40 && lines.text.endsWith('line 40'));
  assert.deepEqual(cleanMessage('x'.repeat(1999) + '😀'), { text: 'x'.repeat(1999) }, 'a character cap never leaves half an emoji');
  assert.deepEqual(cleanMessage('one\u2028two\u2029three'), { text: 'one\ntwo\nthree' });
  for (const empty of ['', ' \r\n\u0000 ', null, 14, {}]) assert.ok('error' in cleanMessage(empty));
});

test('messages: the event reducer delivers or cancels once, ignores unknown ids, and expires only waiting messages', () => {
  const all = reduceMessages([
    event('delivered'),
    { event: 'delivered', id: 'delivered', at: NOW + 10, by: 'thread' },
    { event: 'cancelled', id: 'delivered', at: NOW + 20 },
    event('cancelled'),
    { event: 'cancelled', id: 'cancelled', at: NOW + 10 },
    { event: 'delivered', id: 'cancelled', at: NOW + 20, by: 'thread' },
    event('expired', { at: NOW - 7 * DAY - 1 }),
    event('boundary', { at: NOW - 7 * DAY }),
    event('checkout'),
    { event: 'delivered', id: 'checkout', at: NOW + 30, by: 'checkout' },
    { event: 'delivered', id: 'missing', at: NOW, by: 'thread' },
    event('delivered', { text: 'duplicate must not replace the original' }),
    null, { event: 'queued', id: 'broken', at: NOW },
  ], NOW);
  assert.deepEqual(all.map((m) => [m.id, m.status]), [['delivered', 'delivered'], ['cancelled', 'cancelled'], ['expired', 'expired'], ['boundary', 'queued'], ['checkout', 'delivered']]);
  assert.deepEqual([all[0].text, all[0].deliveredAt, all[0].deliveredBy], ['Please check the parser.', NOW + 10, 'thread']);
  assert.equal(all[4].deliveredBy, 'checkout');
  assert.equal(reduceMessages([event('old', { at: NOW - 8 * DAY }), { event: 'delivered', id: 'old', at: NOW - DAY, by: 'thread' }], NOW)[0].status, 'delivered');
});

test('messages: named delivery is exact; anonymous checkout delivery is only for Cursor', () => {
  const all = [queued('claude'), queued('codex', { to: 'codex:thread02' }), queued('cursor', { to: 'cursor:thread03' }), queued('other', { to: 'cursor:thread04', worktree: '/work/beta' }), queued('cancelled', { to: 'cursor:thread03', status: 'cancelled' })];
  assert.deepEqual(pending(all, { thread: 'claude:thread01', worktree: '/work/beta' }).map((m) => m.id), ['claude']);
  assert.deepEqual(pending(all, { thread: 'codex:thread02', worktree: '/work/alpha' }).map((m) => m.id), ['codex']);
  assert.deepEqual(pending(all, { worktree: '/work/alpha' }).map((m) => m.id), ['cursor']);
  assert.deepEqual(pending(all, { thread: 'claude:unseen01', worktree: '/work/alpha' }), []);
  assert.deepEqual(pending(all, { worktree: '/work/alph' }), []);
  assert.deepEqual(pending(all, {}), []);
});

test('messages: the label preserves the complete text separately from the rest of a briefing', async () => {
  const { renderContext } = await import('../src/cli/render');
  const text = 'Start here.\n' + 'z'.repeat(1988);
  const m = queued('full', { text });
  assert.match(messageLabel(m), /^Message from the person, left in Nethos on \d{4}-\d{2}-\d{2} \d{2}:\d{2} for this thread:\n/);
  assert.ok(messageLabel(m).endsWith(text));
  const context: RecordContext = { v: 1, at: NOW, cwd: '/work/alpha', project: { id: 'alpha', name: 'Alpha' }, branch: 'main', others: Array.from({ length: 40 }, (_, i) => ({ id: `codex:thread${i}`, tool: 'codex', kind: 'main', title: 'A very long title '.repeat(8), phase: 'working', updatedAt: NOW, live: true })), overlaps: [], landed: { count: 0, newest: [] }, decisions: [], notes: [], messages: [{ id: m.id, at: m.at, text: m.text }] };
  const rendered = renderContext(context);
  assert.ok(rendered.startsWith(messageLabel(m)) && rendered.includes(text), 'a long briefing never clips the message');
  assert.match(rendered, /briefing/i);
});

let serial = 0;
async function fixture() {
  const { WorkRecord } = await import('../src/core/record');
  const slug = `mail-${++serial}`;
  const root = path.join(DATA, slug);
  const otherRoot = path.join(DATA, `${slug}-other`);
  const sessions: Session[] = ['claude:thread01', 'codex:thread02', 'cursor:thread03', 'claude:closed01', 'cursor:foreign1'].map((id) => ({ id, tool: id.split(':')[0], nativeId: id.split(':')[1], kind: 'main', title: id, cwd: id.endsWith('foreign1') ? otherRoot : root, branch: 'main', updatedAt: NOW, projectId: id.endsWith('foreign1') ? `${slug}-other` : slug, ...(id.endsWith('closed01') ? { closed: true } : {}) }));
  const p = (id: string, where: string, ids: string[]): Project => ({ id, slug: id, name: id, root: where, commonDir: '', baseBranch: 'main', remotes: [], worktrees: [{ path: where, head: 'a'.repeat(40), branch: 'main', detached: false, isMain: true, owner: 'scratch', exists: true }], branches: [], sessionIds: ids, signals: [], lastActivityAt: NOW });
  const project = p(slug, root, sessions.filter((s) => s.cwd === root).map((s) => s.id));
  const other = p(`${slug}-other`, otherRoot, ['cursor:foreign1']);
  const snapshot = { projects: [project, other], sessions, sources: [], generatedAt: NOW } as unknown as Snapshot;
  const engine = { current: async () => snapshot } as unknown as Engine;
  const coord = { threadViews: async () => [] } as unknown as Coordinator;
  return { record: new WorkRecord(engine, coord), project, other, sessions, root, otherRoot };
}

test('messages: queue validation, concurrent five-message limit, cancellation and recipient isolation use scratch data', async () => {
  const { record } = await fixture();
  await assert.rejects(record.queueMessage('claude:missing1', 'Hello'), /no longer tracked/);
  await assert.rejects(record.queueMessage('claude:closed01', 'Hello'), /closed/);
  await assert.rejects(record.queueMessage('claude:thread01', '\n '), /Write a message/);
  const outcomes = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => record.queueMessage('claude:thread01', `Message ${i}`)));
  assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 5);
  const refused = outcomes.find((o) => o.status === 'rejected') as PromiseRejectedResult;
  assert.equal(refused.reason.message, 'Five messages are already waiting for this thread.');
  const first = (await record.messagesFor('claude:thread01'))[0];
  assert.equal(first.worktree?.startsWith(DATA), true);
  assert.equal(first.branch, 'main');
  await assert.rejects(record.cancelMessage('codex:thread02', first.id), /no longer here/);
  await record.cancelMessage('claude:thread01', first.id);
  await record.cancelMessage('claude:thread01', first.id);
  assert.equal((await record.messagesFor('claude:thread01')).find((m) => m.id === first.id)?.status, 'cancelled');
  await record.queueMessage('claude:thread01', 'A replacement fits after cancellation.');
});

test('messages: context and inbox deliver once, persist state, and never deliver a cancelled message', async () => {
  const { record, root } = await fixture();
  const queued = await record.queueMessage('claude:thread01', 'First line\nSecond line');
  const cancelled = await record.queueMessage('claude:thread01', 'Do not deliver this.');
  await record.cancelMessage('claude:thread01', cancelled.message.id);
  const context = await record.context({ cwd: root, thread: 'claude:thread01' });
  assert.deepEqual(context.messages, [{ id: queued.message.id, at: queued.message.at, text: 'First line\nSecond line' }]);
  const next = await record.inbox({ cwd: root, thread: 'claude:thread01' });
  assert.equal(next.thread, 'claude:thread01', 'a named check-in counts even with an empty mailbox');
  assert.deepEqual(next.messages, []);
  const history = await record.messagesFor('claude:thread01');
  assert.deepEqual(history.find((m) => m.id === queued.message.id)?.deliveredBy, 'thread');
  assert.equal(history.find((m) => m.id === cancelled.message.id)?.status, 'cancelled');
  await record.queueMessage('codex:thread02', 'Codex gets its own message.');
  assert.equal((await record.inbox({ cwd: root, thread: 'codex:thread02' })).messages[0].text, 'Codex gets its own message.');
  assert.deepEqual((await record.context({ cwd: root, thread: 'codex:thread02' })).messages, []);
});

test('messages: anonymous delivery uses the checkout only for Cursor and never crosses projects', async () => {
  const { record, root, otherRoot } = await fixture();
  const cursor = await record.queueMessage('cursor:thread03', 'Cursor in this checkout only.');
  await record.queueMessage('claude:thread01', 'Claude must name itself.');
  await record.queueMessage('codex:thread02', 'Codex must name itself.');
  await record.queueMessage('cursor:foreign1', 'Another project only.');
  const wrongProject = await record.inbox({ cwd: root, thread: 'cursor:foreign1' });
  assert.equal(wrongProject.thread, undefined);
  assert.deepEqual(wrongProject.messages, [], 'a rejected named caller cannot fall through to anonymous delivery');
  assert.deepEqual((await record.inbox({ cwd: root, thread: 'invalid id' })).messages, []);
  const anonymous = await record.inbox({ cwd: path.join(root, 'src') });
  assert.equal(anonymous.thread, undefined, 'checkout pickup cannot confirm a specific thread');
  assert.deepEqual(anonymous.messages.map((m) => m.id), [cursor.message.id]);
  assert.equal((await record.messagesFor('cursor:thread03'))[0].deliveredBy, 'checkout');
  assert.equal((await record.messagesFor('claude:thread01'))[0].status, 'queued');
  assert.equal((await record.messagesFor('codex:thread02'))[0].status, 'queued');
  assert.equal((await record.messagesFor('cursor:foreign1'))[0].status, 'queued');
  assert.equal((await record.inbox({ cwd: otherRoot })).messages[0].text, 'Another project only.');
});

test('messages: a failed briefing leaves the message waiting', async () => {
  const { record, root, project } = await fixture();
  await record.queueMessage('claude:thread01', 'Keep this if computing the briefing fails.');
  project.commonDir = path.join(root, '.git');
  (record as unknown as { compute: () => Promise<never> }).compute = async () => { throw new Error('Collision lookup failed.'); };
  await assert.rejects(record.context({ cwd: root, thread: 'claude:thread01' }), /Collision lookup failed/);
  assert.equal((await record.messagesFor('claude:thread01'))[0].status, 'queued');
  assert.equal((await record.inbox({ cwd: root, thread: 'claude:thread01' })).messages.length, 1, 'inbox is independent of collision computation');
});

test('messages: a delivery-marker write failure returns every built message, including those already marked', async () => {
  const { record, root, project } = await fixture();
  const first = await record.queueMessage('claude:thread01', 'First message must still reach the caller.');
  const second = await record.queueMessage('claude:thread01', 'Second message may be repeated after a write fails.');
  const fs = createRequire(path.join(process.cwd(), 'package.json'))('node:fs') as typeof import('node:fs');
  const append = fs.appendFileSync;
  const error = console.error;
  const messagesFile = path.join(DATA, 'record', project.slug, 'messages.jsonl');
  let marking = 0;
  let reported = false;
  // Let one real scratch append succeed, then simulate the disk refusing the next append. This
  // catches the partial-success case: failing the entire answer would lose the first message.
  fs.appendFileSync = ((file, contents, options) => {
    if (String(file) === messagesFile && JSON.parse(String(contents)).event === 'delivered' && ++marking === 2) throw Object.assign(new Error('Scratch disk write refused.'), { code: 'EACCES' });
    return append(file, contents, options);
  }) as typeof append;
  console.error = (...args: unknown[]) => { reported = String(args[0]).includes('could not be marked'); };
  let answer: RecordContext;
  try {
    answer = await record.context({ cwd: root, thread: 'claude:thread01' });
  } finally {
    fs.appendFileSync = append;
    console.error = error;
  }
  assert.deepEqual(answer.messages.map((m) => m.id), [first.message.id, second.message.id]);
  assert.equal(reported, true);
  const history = await record.messagesFor('claude:thread01');
  assert.equal(history.find((m) => m.id === first.message.id)?.status, 'delivered');
  assert.equal(history.find((m) => m.id === second.message.id)?.status, 'queued');
  assert.deepEqual((await record.inbox({ cwd: root, thread: 'claude:thread01' })).messages.map((m) => m.id), [second.message.id]);
});
