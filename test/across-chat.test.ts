// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAcrossChatStore, type AcrossStream } from '../ui/src/acrossChat';
import type { AgentEvent } from '../ui/src/api';

/** These streams are stand-ins: the store imports no browser runtime and makes no request itself. */
test('across chat keeps running after Home unsubscribes and preserves status, timing and usage', async () => {
  let clock = 100;
  const store = createAcrossChatStore(() => clock);
  let event!: (e: AgentEvent) => void;
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => { finish = resolve; });
  let body: any;
  const fake: AcrossStream = async (_path, next, emit) => { body = next; event = emit; await wait; };
  let notices = 0;
  const unsubscribe = store.subscribe(() => notices++);
  const run = store.send('  Inspect the two projects  ', { mode: 'deep', projects: ['alpha', 'beta'], provider: 'fake', model: 'model-a', effort: 'low' }, fake);
  assert.equal(store.getSnapshot().busy, true);
  assert.equal(notices, 1);
  unsubscribe(); // Leaving Home detaches a subscriber, not the active request.
  clock = 105;
  event({ type: 'status', text: 'Reading alpha · git log' });
  assert.equal(store.getSnapshot().turns[0].status, 'Reading alpha · git log');
  clock = 120;
  event({ type: 'text', text: 'Alpha changed. ' });
  event({ type: 'text', text: 'Beta is clean.' });
  event({ type: 'done', usage: { inputTokens: 10, outputTokens: 20, costUsd: 0 } });
  clock = 180;
  finish();
  assert.equal(await run, true);
  const restored = store.getSnapshot();
  assert.equal(store.getSnapshot(), restored, 'the React snapshot is stable until state changes');
  assert.equal(restored.busy, false);
  assert.deepEqual([restored.turns[0].a, restored.turns[0].pending, restored.turns[0].status, restored.turns[0].firstMs, restored.turns[0].ms], ['Alpha changed. Beta is clean.', false, undefined, 20, 80]);
  assert.deepEqual(restored.turns[0].usage, { inputTokens: 10, outputTokens: 20, costUsd: 0 });
  assert.deepEqual(body, { projectId: '~everywhere', question: 'Inspect the two projects', history: [], mode: 'deep', projects: ['alpha', 'beta'], provider: 'fake', model: 'model-a', effort: 'low' });
  assert.equal(notices, 1, 'no mounted subscriber is required for state to continue updating');
});

test('across chat sends Quick with only the chosen provider and carries its known provider into compatible all-project Deep', async () => {
  const store = createAcrossChatStore(() => 0);
  const requests: any[] = [];
  const fake: AcrossStream = async (_path, body, emit) => { requests.push(body); emit({ type: 'provider', id: 'fake' }); emit({ type: 'text', text: `Answer ${requests.length}` }); };
  await store.send('What shipped?', { mode: 'quick', projects: ['ignored'], provider: 'ignored', model: 'ignored', effort: 'ignored', contextWindow: 300_000 }, fake);
  assert.deepEqual(requests[0], { projectId: '~everywhere', question: 'What shipped?', history: [], mode: 'quick', provider: 'ignored' });
  await createAcrossChatStore(() => 0).send('What shipped?', { mode: 'quick' }, fake);
  assert.deepEqual(requests.pop(), { projectId: '~everywhere', question: 'What shipped?', history: [], mode: 'quick' });
  await store.send('What shipped?', { mode: 'deep', provider: 'fake', contextWindow: 500_000 }, fake);
  assert.equal(requests[1].contextWindow, 500_000);
  assert.deepEqual(requests[1].history, [{ role: 'user', text: 'What shipped?' }, { role: 'assistant', text: 'Answer 1' }]);
  assert.equal(requests[1].projects, undefined);
  assert.equal(store.getSnapshot().turns[0].provider, 'fake');
  const previous = store.getSnapshot();
  assert.equal(await store.send('Never broaden this', { mode: 'deep', projects: [] }, fake), false);
  assert.equal(await store.send(' ', { mode: 'quick' }, fake), false);
  assert.equal(store.getSnapshot(), previous);
  assert.equal(requests.length, 2, 'empty selected scope and empty questions make no request');
  store.markSaved(previous.turns[0].id);
  assert.equal(store.getSnapshot().turns[0].saved, true);
  store.clear();
  assert.deepEqual(store.getSnapshot(), { turns: [], busy: false });
});

test('across chat never carries broader scope or a different or unknown provider into narrowed Deep', async () => {
  const store = createAcrossChatStore(() => 0);
  const requests: any[] = [];
  const fake = (provider?: string): AcrossStream => async (_path, body, emit) => {
    requests.push(body);
    if (provider) emit({ type: 'provider', id: provider });
    emit({ type: 'text', text: `Answer ${requests.length}` });
  };
  await store.send('Private project alpha and beta', { mode: 'deep', projects: ['alpha', 'beta'], provider: 'same' }, fake('same'));
  await store.send('Only beta', { mode: 'deep', projects: ['beta'], provider: 'same' }, fake('same'));
  assert.deepEqual(requests[1].history, [], 'a prior broader scope cannot flow into the selected project');
  await store.send('Beta with a different provider', { mode: 'deep', projects: ['beta'], provider: 'other' }, fake('other'));
  assert.deepEqual(requests[2].history, [], 'switching providers does not implicitly share earlier turns');
  await store.send('Beta with its original provider', { mode: 'deep', projects: ['beta'], provider: 'same' }, fake('same'));
  assert.deepEqual(requests[3].history, [{ role: 'user', text: 'Only beta' }, { role: 'assistant', text: 'Answer 2' }]);

  const all = createAcrossChatStore(() => 0);
  await all.send('All-project Quick', { mode: 'quick' }, fake('same'));
  await all.send('Only beta after Quick', { mode: 'deep', projects: ['beta'], provider: 'same' }, fake('same'));
  assert.deepEqual(requests[5].history, [], 'an all-project Quick answer is not compatible with a narrowed selection');

  const unknown = createAcrossChatStore(() => 0);
  await unknown.send('Legacy turn without provider metadata', { mode: 'quick' }, fake());
  await unknown.send('Known provider', { mode: 'deep', provider: 'same' }, fake('same'));
  assert.deepEqual(requests[7].history, [], 'unknown provider history cannot be sent onward');
});

test('across chat reuses an explicit subset only inside its new scope and honors the actual reported provider', async () => {
  const store = createAcrossChatStore(() => 0);
  await store.send('Only beta', { mode: 'deep', projects: ['beta'], provider: 'requested' }, async (_path, _body, emit) => {
    emit({ type: 'provider', id: 'actual' }); emit({ type: 'text', text: 'Confirmed beta facts' });
  });
  let request: any;
  await store.send('Alpha and beta', { mode: 'deep', projects: ['alpha', 'beta'], provider: 'actual' }, async (_path, body, emit) => { request = body; emit({ type: 'text', text: 'Combined facts' }); });
  assert.deepEqual(request.history, [{ role: 'user', text: 'Only beta' }, { role: 'assistant', text: 'Confirmed beta facts' }]);
});

test('across chat stop aborts only its own request and late events cannot overwrite the next turn', async () => {
  let clock = 1;
  const store = createAcrossChatStore(() => clock);
  let event!: (e: AgentEvent) => void;
  let signal!: AbortSignal;
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => { finish = resolve; });
  const old = store.send('First question', { mode: 'deep' }, async (_path, _body, emit, sig) => { event = emit; signal = sig; await wait; });
  const pending = store.getSnapshot();
  store.clear();
  assert.equal(store.getSnapshot(), pending, 'clear cannot hide a running request');
  assert.equal(await store.send('Double click', { mode: 'quick' }, async () => { throw new Error('must not run'); }), false);
  event({ type: 'text', text: 'Partial answer' });
  clock = 5;
  store.stop();
  assert.equal(signal.aborted, true);
  assert.deepEqual([store.getSnapshot().busy, store.getSnapshot().turns[0].stopped, store.getSnapshot().turns[0].pending], [false, true, false]);
  let nextBody: any;
  await store.send('Next question', { mode: 'quick' }, async (_path, body, emit) => { nextBody = body; emit({ type: 'text', text: 'New complete answer' }); });
  event({ type: 'text', text: 'late text from the aborted request' });
  event({ type: 'status', text: 'late status' });
  finish();
  await old;
  assert.deepEqual(store.getSnapshot().turns.map((t) => t.a), ['Partial answer', 'New complete answer']);
  assert.deepEqual(nextBody.history, [], 'stopped partial answers are not fed back as completed evidence');
  assert.equal(store.getSnapshot().busy, false);
});

test('across chat reports failures without losing earlier answers and excludes failed turns from history', async () => {
  const store = createAcrossChatStore(() => 0);
  await store.send('Healthy', { mode: 'quick' }, async (_path, _body, emit) => { emit({ type: 'text', text: 'Confirmed answer' }); });
  await store.send('Failed', { mode: 'deep' }, async (_path, _body, emit) => { emit({ type: 'text', text: 'Incomplete' }); throw new Error('Provider unavailable'); });
  assert.equal(store.getSnapshot().turns[1].error, 'Provider unavailable');
  assert.equal(store.getSnapshot().turns[1].pending, false);
  let request: any;
  await store.send('Retry later', { mode: 'quick' }, async (_path, body, emit) => { request = body; emit({ type: 'text', text: 'Recovered' }); });
  assert.deepEqual(request.history, [{ role: 'user', text: 'Healthy' }, { role: 'assistant', text: 'Confirmed answer' }]);
});

test('Home Ask attaches a navigation source to the originating turn only', async () => {
  const store = createAcrossChatStore();
  const source = {ref:'home-thread-fixture', project:'Bay', projectId:'bay', threadId:'fictional-thread', title:'Review the adapter'};
  await store.send('What needs me?', {mode:'quick'}, async (_path, _body, emit) => {
    emit({type:'thread-source',source}); emit({type:'thread-source',source});
    emit({type:'text',text:'Review the adapter.'});
  });
  await store.send('Why?', {mode:'quick'}, async () => {});
  assert.deepEqual(store.getSnapshot().turns[0].sources,[source]);
  assert.equal(store.getSnapshot().turns[1].sources,undefined);
});

test('Home Ask folds optional context while preserving Markdown code examples', async () => {
  const {homeAnswerSections} = await import('../ui/src/homeAnswer');
  const answer = ['Example','~~~md','## More project context','~~~','The answer.'].join('\n');
  assert.deepEqual(homeAnswerSections(answer), {answer});
  assert.deepEqual(homeAnswerSections(answer+'\n\n## More project context\nOther work.'), {answer,context:'Other work.'});
});

test('a quoted thread fallback requires an exact unique source and skips existing links', async () => {
  const {quotedThreads} = await import('../ui/src/homeAnswer');
  const s = {ref:'t1',title:'Test payment routing',threadId:'t1',project:'Bay',projectId:'b'};
  assert.deepEqual(quotedThreads('See “Test payment routing”.',[s]),[s]);
  assert.deepEqual(quotedThreads('See “Test payment”.',[s]),[]);
  assert.deepEqual(quotedThreads('See “Test payment routing”.',[s,{...s,ref:'t2',threadId:'t2'}]),[]);
  assert.deepEqual(quotedThreads('See “Test payment routing”. [Open thread](#t1)',[s]),[]);
});
