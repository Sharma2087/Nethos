// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Engine } from '../src/core/engine';
import type { Project, Session, Snapshot, Turn } from '../src/core/types';
import type { WorkView } from '../src/core/work';

// All state and all source overrides are scratch-only. No real source reader or agent runs.
const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-coord-messages-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_CLAUDE_HOME = path.join(DATA, 'claude');
process.env.NETHOS_CODEX_HOME = path.join(DATA, 'codex');
process.env.NETHOS_CURSOR_DB = path.join(DATA, 'cursor', 'state.vscdb');
process.env.NETHOS_CURSOR_PROJECTS = path.join(DATA, 'cursor');

let serial = 0;
async function fixture() {
  const [{ Coordinator }, { WorkRecord }, { claudeSource }] = await Promise.all([import('../src/core/coord'), import('../src/core/record'), import('../src/core/sources/claude')]);
  const now = Date.now();
  const slug = `coord-mail-${++serial}`;
  const root = path.join(DATA, slug);
  mkdirSync(root);
  const session: Session = { id: `claude:coordmail${serial}`, nativeId: `coordmail${serial}`, tool: 'claude', kind: 'main', title: 'Scratch cache question', cwd: root, worktreePath: root, branch: 'main', updatedAt: now, projectId: slug, live: true };
  const project: Project = { id: slug, slug, name: slug, root, commonDir: '', baseBranch: 'main', remotes: [], worktrees: [{ path: root, head: 'a'.repeat(40), branch: 'main', detached: false, isMain: true, owner: 'scratch', exists: true }], branches: [], sessionIds: [session.id], signals: [], lastActivityAt: now };
  const snapshot = { projects: [project], sessions: [session], sources: [], generatedAt: now } as unknown as Snapshot;
  const engine = { snapshot, current: async () => snapshot, work: async () => undefined, settings: { coord: { lookbackDays: 7, send: false, autoDraft: false, draftsPerHour: 0 } } } as unknown as Engine;
  let turn: Turn = { open: false, endedAt: now - 1000, lastAsk: 'Make the cache faster.', lastAskAt: now - 2000, reply: 'An in-memory map or a file on disk.\n\nWhich one do you want?' };
  const priorTurn = claudeSource.turn;
  const priorExcerpt = claudeSource.excerpt;
  claudeSource.turn = async () => turn;
  claudeSource.excerpt = async () => '';
  const restore = () => { claudeSource.turn = priorTurn; claudeSource.excerpt = priorExcerpt; };
  const coord = new Coordinator(engine);
  const record = new WorkRecord(engine, coord);
  coord.record = record;
  return { now, root, session, project, snapshot, engine, coord, record, Coordinator, WorkRecord, restore, setTurn: (next: Turn) => { turn = next; session.updatedAt++; } };
}

test('a live tool approval has one recipient even without a readable transcript and disappears when inactive', async t => {
  const f = await fixture();
  t.after(f.restore);
  const { cursorSource } = await import('../src/core/sources/cursor');
  const prior = cursorSource.turn;
  t.after(() => { cursorSource.turn = prior; });
  cursorSource.turn = async () => undefined;
  f.session.tool = 'cursor';
  f.session.id = 'cursor:' + f.session.nativeId;
  f.project.sessionIds = [f.session.id];
  f.session.waiting = 'an approval in Cursor';
  await f.coord.observe(f.snapshot, f.project);
  const view = await f.coord.view(f.project.id);
  const open = view.items.filter(i => i.status === 'open');
  assert.equal(open.length, 1);
  assert.equal(open[0].threadId, f.session.id);
  assert.equal(open[0].question, f.session.waiting);
  assert.equal(view.threads[0].item, open[0].id);
  f.session.live = false;
  await f.coord.observe(f.snapshot, f.project);
  assert.equal((await f.coord.view(f.project.id)).items.some(i => i.status === 'open'), false);
});

test('the first Home response includes the waiting question even when the project is only visible because of that question', async (t) => {
  const f = await fixture();
  t.after(f.restore);
  f.setTurn({ open: true, pending: { tool: 'AskUserQuestion', since: f.now,
    question: { text: 'Which one do you want?', options: ['Memory', 'Disk'] } } });
  const [{ home }, { Engine }, { Follower }] = await Promise.all([
    import('../src/core/home'), import('../src/core/engine'), import('../src/core/follow'),
  ]);
  f.engine.summaries = Engine.prototype.summaries;
  const follower = new Follower(f.engine);
  t.mock.method(follower, 'everywhere', async () => []);
  const requests = await Promise.all([home(f.engine, f.coord, follower), home(f.engine, f.coord, follower)]);
  for (const page of requests) {
    assert.equal(page.totals.waiting, 1);
    assert.deepEqual(page.projects.map(p => [p.id, p.waiting]), [[f.project.id, 1]]);
    assert.deepEqual(page.needs.map(item => item.projectId), [f.project.id]);
    assert.match(page.needs[0].snippet ?? '', /Which one do you want\?/);
  }
});

test('mailbox and coordinator: queue/delivery persist timeline events and wait for transcript evidence before logging decisions', async (t) => {
  const f = await fixture();
  t.after(f.restore);
  const { logCall } = await import('../src/core/record/store');
  await f.coord.observe(f.snapshot, f.project);
  assert.equal((await f.coord.view(f.project.id)).items[0].status, 'open');
  logCall({ at: f.now, what: 'context', via: 'mcp', thread: f.session.id, project: f.project.slug, mailboxProject: f.project.id, ok: true });
  logCall({ at: f.now + 1, what: 'ready', via: 'mcp', thread: f.session.id, project: f.project.slug, ok: false });
  let notices = 0;
  f.coord.on('changed', () => notices++);
  const answer = 'Use the file on disk.';
  const queued = await f.record.queueMessage(f.session.id, answer);
  const waiting = await f.coord.view(f.project.id);
  assert.equal(waiting.threads[0].queued, 1);
  assert.equal(waiting.threads[0].deliver?.best, 'queue', 'a later failed call does not erase the successful check-in');
  assert.equal(waiting.threads[0].deliver?.queue.seen, f.now);
  assert.equal(waiting.items[0].status, 'open');
  assert.deepEqual(waiting.decisions, [], 'queueing is no evidence that the thread received an answer');
  assert.equal(waiting.events.find((e) => e.kind === 'queued')?.threadId, f.session.id);

  assert.deepEqual((await f.record.inbox({ cwd: f.root, thread: f.session.id })).messages.map((m) => m.id), [queued.message.id]);
  const delivered = await f.coord.view(f.project.id);
  assert.equal(delivered.threads[0].queued, 0);
  assert.equal(delivered.threads[0].deliver?.queued[0].status, 'delivered');
  assert.deepEqual(delivered.decisions, [], 'delivery alone does not fabricate transcript evidence');
  assert.deepEqual(delivered.events.filter((e) => e.kind === 'queued' || e.kind === 'delivered').map((e) => e.kind), ['delivered', 'queued']);
  assert.equal(notices, 2, 'queue and delivery each update the window without waiting for a scan');

  const restarted = new f.Coordinator(f.engine);
  const reopenedRecord = new f.WorkRecord(f.engine, restarted);
  restarted.record = reopenedRecord;
  const reopened = await restarted.view(f.project.id);
  assert.deepEqual(reopened.events.filter((e) => e.kind === 'queued' || e.kind === 'delivered').map((e) => e.kind), ['delivered', 'queued'], 'timeline events survive reconstruction from scratch files');
  assert.equal((await reopenedRecord.messagesFor(f.session.id))[0].status, 'delivered');

  // The existing user-prompt evidence path still logs one answer, once the transcript reports it.
  f.setTurn({ open: true, lastAsk: answer, lastAskAt: f.now + 1, prior: { reply: 'Which one do you want?', at: f.now - 1000 }, pending: { tool: 'Read' } });
  await f.coord.observe(f.snapshot, f.project);
  const answered = await f.coord.view(f.project.id);
  assert.equal(answered.decisions.length, 1);
  assert.equal(answered.decisions[0].answer, answer);
  assert.equal(answered.decisions[0].source, undefined);
  assert.ok(!answered.events.some(e => e.text.startsWith('You answered')));
  assert.equal(answered.items[0].status, 'answered');
  await f.coord.observe(f.snapshot, f.project);
  assert.equal((await f.coord.view(f.project.id)).decisions.length, 1, 'the next scan does not log it again');
});

test('mailbox and coordinator: waiting counts include messages older than the ten-entry drawer history', async (t) => {
  const f = await fixture();
  t.after(f.restore);
  const { appendRecord } = await import('../src/core/record/store');
  appendRecord(f.project.slug, 'messages', { event: 'queued', id: 'old-waiting', at: f.now - 60_000, to: f.session.id, text: 'An older message still waiting.', worktree: f.root, branch: 'main' });
  for (let i = 0; i < 11; i++) {
    const message = await f.record.queueMessage(f.session.id, `Cancelled message ${i}`);
    await f.record.cancelMessage(f.session.id, message.message.id);
  }
  const view = await f.coord.view(f.project.id);
  assert.equal(view.threads[0].deliver?.queued.length, 10, 'drawer history remains capped');
  assert.ok(view.threads[0].deliver?.queued.every((m) => m.status === 'cancelled'));
  assert.equal(view.threads[0].queued, 1, 'the count uses the complete mailbox, not the drawer history');
  assert.deepEqual((await f.record.inbox({ cwd: f.root, thread: f.session.id })).messages.map((m) => m.id), ['old-waiting']);
  assert.equal((await f.coord.threadViews(f.project.id))[0].queued, 0, 'delivery updates counts without a new scan');
});

test('mailbox cancellation refreshes the window count without inventing a timeline event', async (t) => {
  const f = await fixture();
  t.after(f.restore);
  await f.coord.observe(f.snapshot, f.project);
  const message = await f.record.queueMessage(f.session.id, 'Cancel before pickup.');
  let updates = 0;
  f.coord.on('changed', () => updates++);
  await f.record.cancelMessage(f.session.id, message.message.id);
  assert.equal(updates, 1);
  const view = await f.coord.view(f.project.id);
  assert.equal(view.threads[0].queued, 0);
  assert.equal(view.threads[0].deliver?.queued[0].status, 'cancelled');
  assert.equal(view.events.filter((e) => e.kind === 'queued' || e.kind === 'delivered').length, 1, 'only the original queued event is recorded');
  assert.deepEqual((await f.record.inbox({ cwd: f.root, thread: f.session.id })).messages, []);
});

test('a secondary checkout’s same-named branch neither suppresses its thread nor lends it primary evidence', async (t) => {
  const f = await fixture();
  t.after(f.restore);
  const branch = 'feature/cache';
  f.session.branch = branch;
  const primary = { ...f.session, id: 'claude:primary-cache', cwd: path.join(f.root, 'primary'), live: false };
  f.snapshot.sessions.push(primary);
  f.project.sessionIds.push(primary.id);
  const head = '9'.repeat(40);
  f.project.branches.push({
    name: branch, head, isBase: false, worktrees: [primary.cwd], sessionIds: [primary.id], tools: ['claude'],
    lastActivityAt: f.now, activity: 'active', features: [], exists: true, state: 'merged', dirty: 0,
  });
  f.engine.work = async () => ({ features: [{ id: 'F-1', title: 'Primary cache plan', branches: [branch], dependsOn: [], counts: { remaining: 2 }, status: 'active' }] } as unknown as WorkView);
  await f.coord.observe(f.snapshot, f.project);
  const waiting = await f.coord.view(f.project.id);
  assert.deepEqual(waiting.threads.map(({ id, feature }) => ({ id, feature })), [{ id: f.session.id, feature: undefined }]);
  assert.equal(waiting.items[0].status, 'open');
  assert.equal((await f.coord.thread(f.session.id)).verifiedBranch, undefined, 'the drawer cannot link to the other checkout’s branch');
  assert.equal((await f.coord.thread(primary.id)).verifiedBranch, branch);

  f.setTurn({ open: true, lastAsk: 'Use the scratch file.', lastAskAt: f.now + 1, prior: { reply: 'Which one do you want?', at: f.now - 1000 }, pending: { tool: 'Read' } });
  await f.coord.observe(f.snapshot, f.project);
  const [decision] = (await f.coord.view(f.project.id)).decisions;
  assert.equal(decision.threadId, f.session.id);
  assert.equal(decision.head, undefined);
  assert.equal(decision.feature, undefined);
  assert.equal(decision.branch, undefined);
});

test('handling an approval does not turn a later shell command into a decision', async t => {
  const f = await fixture();
  t.after(f.restore);
  f.session.waiting = 'a permission prompt';
  f.setTurn({open:true, pending:{tool:'Shell',since:f.now-1000}});
  await f.coord.observe(f.snapshot,f.project);
  delete f.session.waiting;
  f.session.updatedAt = f.now+2000;
  f.setTurn({open:false,lastAsk:'cd /fixtures/example/unrelated',lastAskAt:f.now+1000,endedAt:f.now+2000,reply:'Done.'});
  await f.coord.observe(f.snapshot,f.project);
  const view = await f.coord.view(f.project.id);
  assert.equal(view.decisions.length,0);
  assert.ok(view.events.some(e => e.kind === 'approval-handled' && e.text.includes('Approval prompt closed in Claude Code')));
  assert.ok(view.events.every(e => !e.text.includes('You handled')));
  assert.ok(view.events.every(e => !e.text.includes('unrelated')));
});

test('a direct Claude reply refreshes live state, stays in its checkout and waits for transcript confirmation', async t => {
  const f = await fixture();
  t.after(f.restore);
  const { saveSettings, DEFAULT_SETTINGS } = await import('../src/core/settings');
  const bin = path.join(f.root,'fake-claude'), log = path.join(f.root,'request.json');
  writeFileSync(bin, '#!' + process.execPath + '\n' + `
    const fs = require('node:fs');
    fs.writeFileSync('request.json', JSON.stringify([process.argv.slice(2),fs.readFileSync(0,'utf8')]));`, {mode:0o700});
  saveSettings({...DEFAULT_SETTINGS,agent:{...DEFAULT_SETTINGS.agent,claudePath:bin}});
  t.after(()=>saveSettings(DEFAULT_SETTINGS));
  const nativeId = 'eeb056c7-3024-403a-a701-139ee0310949';
  Object.assign(f.session, {id:'claude:'+nativeId,nativeId,live:false});
  f.project.sessionIds = [f.session.id];
  f.engine.settings.coord.send = true;
  await f.coord.observe(f.snapshot,f.project);
  const answer = 'Use the memory cache.';
  f.engine.refresh = async () => ({...f.snapshot, sessions:[{...f.session,live:true}]});
  await assert.rejects(f.coord.message(f.session.id,answer),/already open|open in Claude/);
  f.engine.refresh = async () => f.snapshot;
  await f.coord.message(f.session.id,answer);
  assert.deepEqual(JSON.parse(readFileSync(log,'utf8')),[['-p','--resume',nativeId],answer]);
  const requested = await f.coord.view(f.project.id);
  assert.equal(requested.decisions.length,0);
  assert.equal(requested.items[0].status,'handed');
  assert.ok(requested.items[0].requestedAt);
  f.setTurn({open:true,lastAsk:answer,lastAskAt:Date.now()+1});
  await f.coord.observe(f.snapshot,f.project);
  const confirmed = await f.coord.view(f.project.id);
  assert.equal(confirmed.items[0].status,'sent');
  assert.deepEqual(confirmed.decisions.map(d=>d.answer),[answer]);
});

test('thread navigation keeps direct children, branch history and exact parent membership separate from sibling projects', async t => {
  const f = await fixture();
  t.after(f.restore);
  const child: Session = {...f.session, id:'claude:fork', nativeId:'fork', parentId:f.session.id, branches:['main','billing'],branchFrom:{billing:'main'}};
  f.snapshot.sessions.push(child,{...child,id:'claude:wrong',projectId:'other'},{...child,id:'claude:hidden',closed:true},
    {...child,id:'codex:other',tool:'codex'},{...child,id:'claude:log',kind:'subagent',parentId:child.id});
  f.project.branches.push({name:'billing',sessionIds:[child.id]} as Project['branches'][number]);
  const parent = await f.coord.thread(f.session.id);
  assert.deepEqual(parent.side.map(x=>[x.id,x.branch]),[[child.id,'billing']]);
  const view = await f.coord.thread(child.id);
  assert.equal(view.parent?.id,f.session.id);
  assert.deepEqual(view.side.map(x=>x.id),['claude:log']);
  assert.deepEqual(view.branchHistory?.map(x=>[x.name,x.from,x.available]),[['main',undefined,false],['billing','main',true]]);
});

test('a custom parent answer is returned only at that thread’s check-in, never by a lane on the same checkout', async t => {
  const f = await fixture();
  t.after(f.restore);
  const parent = f.session.id;
  const lanes = ['one','two','three'].map(name => ({...f.session, id:'claude:lane-'+name, nativeId:'lane-'+name,
    parentId:parent, meta:{desktopSpawn:true}}));
  f.snapshot.sessions.push(...lanes);
  f.project.sessionIds.push(...lanes.map(s=>s.id));
  await f.coord.observe(f.snapshot,f.project);
  assert.deepEqual((await f.coord.thread(parent)).side.map(s=>s.id).sort(), lanes.map(s=>s.id).sort());
  const answer = 'Something different. Please keep the cache for one release.';
  await f.record.queueMessage(parent, answer);
  for (const lane of lanes) {
    assert.equal((await f.coord.thread(lane.id)).parent?.id,parent);
    assert.equal((await f.record.inbox({cwd:f.root,thread:lane.id})).messages.length,0);
  }
  const pickup = await f.record.inbox({cwd:f.root,thread:parent});
  assert.deepEqual(pickup.messages.map(m=>m.text),[answer]);
  assert.equal((await f.record.inbox({cwd:f.root,thread:parent})).messages.length,0);
});

test('stopping tracking removes an open request from active queues without resolving it or changing the source', async t => {
  const f = await fixture();
  t.after(f.restore);
  const read = () => f.coord.view(f.project.id);
  await f.coord.observe(f.snapshot,f.project);
  const [request] = (await read()).items;
  assert.equal(request.status,'open');
  f.session.closed = true;
  assert.equal((await f.coord.waitingEverywhere(f.snapshot))[0].items.length,0);
  assert.equal(f.coord.threadsEverywhere().get(f.project.id)?.length,0);
  await f.coord.observe(f.snapshot,f.project);
  assert.equal((await read()).items.length,0);
  assert.equal(request.status,'open');
  f.session.closed = undefined;
  await f.coord.observe(f.snapshot,f.project);
  const after = await read();
  assert.deepEqual(after.items.map(i=>[i.id,i.status]),[[request.id,'open']]);
  assert.equal(after.decisions.length,0);
  assert.equal(after.events.filter(e=>e.kind==='answered' || e.kind==='sent').length,0);
});
