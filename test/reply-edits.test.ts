// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ReplyEdits, REPLY_EDIT_TTL } from '../src/core/coord/reply-edits';
import { createThreadDraftStore } from '../ui/src/threadDrafts';
import type { Snapshot } from '../src/core/types';

test('editing a question is exclusive per thread, expires and honors only its current owner', () => {
  let now = 1;
  const events: string[] = [];
  const edits = new ReplyEdits(
    (id) => events.push(id),
    () => now,
  );
  const key = edits.view('thread', 'question')!.key;
  const a = { window: randomUUID(), key },
    b = { window: randomUUID(), key };
  edits.claim('thread', 'question', a);
  assert.equal(edits.view('thread', 'question', a.window)?.owner, 'you');
  assert.equal(edits.view('thread', 'question', b.window)?.owner, 'other');
  assert.equal(edits.view('sibling', 'question')?.owner, 'free');
  edits.release('thread', b);
  assert.throws(() => edits.claim('thread', 'question', b), /another/i);
  now += REPLY_EDIT_TTL - 1;
  edits.claim('thread', 'question', a);
  assert.deepEqual(events, ['thread'], 'renewal does not broadcast');
  now += 2;
  assert.throws(() => edits.claim('thread', 'question', b));
  now += REPLY_EDIT_TTL;
  edits.claim('thread', 'question', b);
  edits.release('thread', a);
  assert.equal(edits.view('thread', 'question', a.window)?.owner, 'other');
  edits.release('thread', b);
  assert.equal(edits.view('thread', 'question', a.window)?.owner, 'free');
});

test('submission keeps the exact question reserved through lookup and invalidates competing stale drafts', () => {
  const edits = new ReplyEdits(() => {});
  const owner = randomUUID();
  const a = { window: owner, key: edits.view('t', 'q')!.key };
  const first = edits.delivery('t', a);
  first.check('q');
  assert.throws(() => edits.delivery('t', a).check('q'));
  assert.throws(() => edits.delivery('t').check('q'));
  edits.release('t', a);
  first.check('q');
  first.finish(true);
  assert.throws(() => edits.claim('t', 'q', a), /changed/);
  const nextKey = edits.view('t', 'q')!.key;
  const next = edits.delivery('t', { window: owner, key: nextKey });
  next.check('q');
  assert.throws(() => next.check('new question'), /changed/);
  assert.throws(() => edits.delivery('t').check('new question'), /another/i, 'the new turn cannot overlap an unsettled action');
  next.finish(false);
  assert.equal(edits.view('t', 'new question', owner)?.owner, 'free');
  const general = edits.delivery('idle');
  general.check(undefined);
  assert.throws(() => edits.delivery('idle').check(undefined), /another/i);
  general.finish(true);
});

test('editing a stale draft retains its original question until explicit rebind or discard', () => {
  const store = createThreadDraftStore();
  store.text('t', 'Keep old names', 'question-a');
  store.text('t', 'Keep old names for now', 'question-b');
  assert.equal(store.get('t').replyKey, 'question-a');
  store.bindQuestion('t', 'question-b');
  assert.equal(store.get('t').text, 'Keep old names for now');
  assert.equal(store.get('t').replyKey, 'question-b');
  store.text('t', '', 'question-b');
  assert.equal(store.get('t').replyKey, undefined);
  store.text('t', 'An independent message');
  store.text('t', 'An independent message with an edit', 'new-question');
  assert.equal(store.get('t').replyKey, null, 'a question arriving while typing must not re-address a freeform message');
});

test('window-only editing protects queue, send and handover; a stale window keeps its draft', async (t) => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-reply-edits-'));
  const dir = path.join(scratch, 'data');
  mkdirSync(dir);
  process.env.NETHOS_DATA = dir;
  process.env.NETHOS_NO_SECRETS = '1';
  const { startServer } = await import('../src/server');
  const { Engine } = await import('../src/core/engine');
  const { Coordinator } = await import('../src/core/coord');
  const { Follower } = await import('../src/core/follow');
  const { saveSettings, DEFAULT_SETTINGS } = await import('../src/core/settings');
  const id = 'codex:sample',
    project = { id: 'harbor', slug: 'harbor', root: scratch, name: 'Harbor', sessionIds: [id], branches: [], worktrees: [] };
  const session = { id, projectId: 'harbor', nativeId: 'sample', tool: 'codex', cwd: scratch, updatedAt: 1 };
  const snapshot = { projects: [project], sessions: [session], sources: [] } as unknown as Snapshot;
  let question = 'one';
  t.mock.method(Engine.prototype, 'start', () => {});
  t.mock.method(Engine.prototype, 'current', async () => snapshot);
  t.mock.method(Follower.prototype, 'start', () => {});
  t.mock.method(Coordinator.prototype, 'thread', async () => ({ session, deliver: { send: { ok:true } } }));
  const calls:string[] = [];
  t.mock.method(Coordinator.prototype, 'message', async (thread: string, _text:string, _choice:unknown, check: (snapshot:Snapshot) => void) => {
    check(snapshot);
    calls.push(thread);
  });
  t.mock.method(Coordinator.prototype, 'editingQuestion', (_: Snapshot, thread: string) => (thread === id ? question : undefined));
  t.mock.method(Coordinator.prototype, 'recipientForItem', async () => id);
  saveSettings({ ...DEFAULT_SETTINGS, refreshSeconds: 0, sources: { claude: false, codex: false, cursor: false }, memory: { autoTidy: false } });
  const server = await startServer({ port: 0, uiDir: scratch });
  t.after(() => {
    server.close();
    rmSync(scratch, { recursive: true, force: true });
  });
  const recordToken = JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8')).recordToken;
  const base = 'http://127.0.0.1:' + server.port + '/api/';
  const left = randomUUID(),
    right = randomUUID();
  const call = (route: string, window: string, body?: unknown, token = server.token) =>
    fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-nethos-token': token, 'x-nethos-window': window, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const read = async (w: string) => (await (await call('thread?id=' + id, w)).json()).replyEdit;
  const first = await read(left);
  const a = { key: first.key, window: left },
    b = { key: first.key, window: right };
  const claim = { thread: id, action: 'claim', editor: a };
  assert.equal((await call('thread/reply-edit', left, claim, recordToken)).status, 401);
  assert.equal((await call('record/thread/reply-edit', left, claim, recordToken)).status, 404);
  assert.equal((await call('thread/reply-edit', left, claim)).status, 200);
  assert.equal((await read(right)).owner, 'other');
  assert.equal((await call('thread/reply-edit', right, { ...claim, editor: b })).status, 409);
  assert.equal((await call('thread/codex-queue',left,{thread:id, text:'Example'},recordToken)).status,401);
  for (const route of ['thread/queue', 'thread/codex-queue', 'thread/message', 'coord/send?project=harbor', 'coord/resolve?project=harbor']) {
    const res = await call(route, right, { thread: id, item: 'current', action: 'handed', text: 'Example', answer: 'Example', editor: b });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /another/i);
  }
  const saved = await call('thread/queue', left, { thread: id, text: 'Keep the old names', editor: a });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).message.status, 'queued');
  assert.equal((await call('thread/reply-edit', right, { ...claim, editor: b })).status, 409);
  const current = await read(right);
  assert.notEqual(current.key, b.key);
  question = 'new observation';
  assert.equal((await call('thread/queue', right, { thread: id, text: 'Late answer', editor: { key: current.key, window: right } })).status, 400);
  const detail = await (await call('thread?id=' + id, left)).json();
  assert.ok(detail.deliver.sendTarget);
  const send = { thread:id, text:'Only once', editor: {key:detail.replyEdit.key,window:left}, attempt:randomUUID(), target:detail.deliver.sendTarget };
  const stale = { ...send, attempt:randomUUID(), target:'another version' };
  assert.equal((await call('thread/message',left,stale)).status,400);
  assert.deepEqual(calls,[]);
  assert.equal((await call('thread/message',left,send)).status,200);
  const replay = await call('thread/message',left,send);
  assert.equal(replay.status,400);
  assert.match((await replay.json()).error,/already submitted/i);
  assert.deepEqual(calls,[id]);
});

test('one POST replay cannot launch a second CLI, even when receipt delivery failed', async () => {
  const { ReplyAttempts } = await import('../src/core/coord/reply-edits');
  const attempts = new ReplyAttempts();
  const key = randomUUID();
  let calls = 0;
  const post = () => attempts.once(key, async () => { calls++; return 'accepted'; });
  const first = post();
  await assert.rejects(post(), /already submitted/i);
  assert.equal(await first,'accepted');
  await assert.rejects(post(), /already submitted/i);
  const lost = randomUUID();
  await assert.rejects(attempts.once(lost, async () => { calls++; throw Error('timeout'); }), /timeout/);
  await assert.rejects(attempts.once(lost,async () => calls++), /already submitted/i);
  assert.equal(calls,2);
});
