// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProjectChatStore, phaseForStatus, phaseLabel, projectChat, threadChat, type AskStream } from '../ui/src/projectChat';
import { askDefaultLabels, changedModel, contextPickProblem, effortLabel, parseAskPicks } from '../ui/src/askChoices';
import { ModelPicker } from '../ui/src/ModelPicker';
import type { AgentEvent, ToolModels } from '../ui/src/api';

const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; };
const done: AskStream = async (_path, _body, emit) => { emit({ type: 'text', text: 'Confirmed answer' }); emit({ type: 'done', usage: { outputTokens: 3, costUsd: 0 } }); };
const options = { provider: 'fixture', mode: 'deep' as const, branch: 'feature/example', model: 'model-a', effort: 'high' };

test('project Ask persists progress and Stop without subscribers, with project and turn identity', async () => {
  let clock = 100;
  const store = createProjectChatStore('alpha', () => clock);
  const finish = deferred();
  let event!: (event: AgentEvent) => void;
  let body: unknown;
  let notices = 0;
  const off = store.subscribe(() => notices++);
  const running = store.send('  Inspect alpha  ', options, async (_path, request, emit) => { body = request; event = emit; await finish.promise; });
  assert.equal(store.getSnapshot().turns[0].phase, 'preparing');
  assert.equal(store.getSnapshot().busy, true);
  off();
  clock = 120; event({ type: 'status', text: 'Asking Claude…' });
  assert.equal(store.getSnapshot().turns[0].phase, 'waiting');
  clock = 140; event({ type: 'status', text: 'Bash git log --oneline' });
  assert.equal(store.getSnapshot().turns[0].phase, 'reading');
  clock = 180; event({ type: 'text', text: 'Alpha changed.' });
  assert.equal(store.getSnapshot().turns[0].phase, 'writing');
  event({ type: 'done', usage: { outputTokens: 8, costUsd: 0 } });
  clock = 220; finish.resolve(); await running;
  const state = store.getSnapshot();
  assert.equal(store.getSnapshot(), state, 'snapshots are stable between events');
  assert.deepEqual([state.busy, state.turns[0].phase, state.turns[0].pending, state.turns[0].firstMs, state.turns[0].ms], [false, 'complete', false, 80, 120]);
  assert.deepEqual(state.turns[0].usage, { outputTokens: 8, costUsd: 0 });
  assert.equal(notices, 1, 'navigation removes the listener, not the request');
  assert.deepEqual(body, { projectId: 'alpha', question: 'Inspect alpha', provider: 'fixture', branch: 'feature/example', history: [], mode: 'deep', model: 'model-a', effort: 'high' });
  assert.equal(projectChat('synthetic-a'), projectChat('synthetic-a'));
  assert.notEqual(projectChat('synthetic-a'), projectChat('synthetic-b'));
});

test('project Ask runs are isolated by project and cannot be double submitted', async () => {
  const alpha = createProjectChatStore('alpha');
  const beta = createProjectChatStore('beta');
  const finish = deferred();
  let emitAlpha!: (event: AgentEvent) => void;
  const pending = alpha.send('Alpha?', options, async (_path, _body, emit) => { emitAlpha = emit; await finish.promise; });
  const snapshot = alpha.getSnapshot();
  assert.equal(await alpha.send('Double click', options, done), false);
  assert.equal(alpha.getSnapshot(), snapshot);
  alpha.clear(); assert.equal(alpha.getSnapshot(), snapshot, 'clear cannot hide a pending request');
  await beta.send('Beta?', options, done);
  assert.equal(beta.getSnapshot().turns[0].a, 'Confirmed answer');
  emitAlpha({ type: 'text', text: 'Alpha only' }); emitAlpha({ type: 'done' }); finish.resolve(); await pending;
  assert.equal(alpha.getSnapshot().turns[0].a, 'Alpha only');
  assert.equal(beta.getSnapshot().turns[0].a, 'Confirmed answer');
  assert.equal(await alpha.send('Empty provider', { ...options, provider: '' }, done), false);
  assert.equal(await alpha.send(' ', options, done), false);
});

test('project Ask stop is immediate and late events cannot alter a later running turn', async () => {
  const store = createProjectChatStore('alpha', () => 10);
  const oldFinish = deferred(); const nextFinish = deferred();
  let oldEvent!: (event: AgentEvent) => void; let nextEvent!: (event: AgentEvent) => void;
  let signal!: AbortSignal; let saved = 0; let nextBody: any;
  const old = store.send('Old?', options, async (_path, _body, emit, sig) => { oldEvent = emit; signal = sig; await oldFinish.promise; }, () => saved++);
  oldEvent({ type: 'text', text: 'Partial' }); store.stop();
  assert.equal(signal.aborted, true);
  assert.deepEqual([store.getSnapshot().busy, store.getSnapshot().turns[0].phase, store.getSnapshot().turns[0].stopped], [false, 'stopped', true]);
  const next = store.send('New?', options, async (_path, body, emit) => { nextBody = body; nextEvent = emit; await nextFinish.promise; });
  oldEvent({ type: 'text', text: 'late words' }); oldEvent({ type: 'saved', path: 'ignored' }); oldEvent({ type: 'done' });
  oldFinish.resolve(); await old;
  assert.equal(store.getSnapshot().busy, true, 'old finally cannot complete the new run');
  assert.deepEqual(store.getSnapshot().turns.map((t) => t.a), ['Partial', '']);
  assert.deepEqual(nextBody.history, [], 'a stopped partial answer is not future context');
  assert.equal(saved, 0, 'late saved events cannot notify another run');
  nextEvent({ type: 'text', text: 'New complete answer' }); nextEvent({ type: 'done' }); nextFinish.resolve(); await next;
  assert.equal(store.getSnapshot().turns[1].phase, 'complete');
});

test('project Ask distinguishes disconnect, provider error and successful completion', async () => {
  const store = createProjectChatStore('alpha');
  await store.send('Good?', options, done);
  await store.send('Disconnected?', options, async (_path, _body, emit) => { emit({ type: 'text', text: 'Incomplete answer' }); });
  assert.match(store.getSnapshot().turns[1].error ?? '', /before the provider confirmed completion/);
  assert.equal(store.getSnapshot().turns[1].phase, 'failed');
  await store.send('Provider failed?', options, async (_path, _body, emit) => { emit({ type: 'error', message: 'Signed out' }); emit({ type: 'done' }); });
  assert.equal(store.getSnapshot().turns[2].error, 'Signed out');
  await store.send('Network failed?', options, async () => { throw new Error('Network disconnected'); });
  assert.equal(store.getSnapshot().turns[3].phase, 'failed');
  let request: any;
  await store.send('Retry?', options, async (_path, body, emit) => { request = body; emit({ type: 'text', text: 'Recovered' }); emit({ type: 'done' }); });
  assert.deepEqual(request.history, [{ role: 'user', text: 'Good?' }, { role: 'assistant', text: 'Confirmed answer' }]);
  store.markSaved(1); assert.equal(store.getSnapshot().turns[0].saved, true);
  store.clear(); assert.deepEqual(store.getSnapshot(), { turns: [], busy: false });
});

test('project Ask preserves request meanings for Quick, Deep, notes and narrower history', async () => {
  const store = createProjectChatStore('alpha');
  const requests: { path: string; body: any }[] = [];
  const stream: AskStream = async (path, body, emit) => { requests.push({ path, body }); emit({ type: 'text', text: 'Answer' }); emit({ type: 'done' }); };
  await store.send('Quick?', { ...options, mode: 'quick', contextWindow: 500_000 }, stream);
  assert.equal('contextWindow' in requests[0].body, false);
  assert.equal('model' in requests[0].body, false); assert.equal('effort' in requests[0].body, false);
  await store.send('Other branch?', { ...options, branch: 'other', contextWindow: 400_000 }, stream);
  assert.equal(requests[1].body.contextWindow, 400_000);
  assert.deepEqual(requests[1].body.history, []);
  await store.send('Other provider?', { ...options, provider: 'other' }, stream);
  assert.deepEqual(requests[2].body.history, []);
  let saved = 0;
  await store.send('Update notes', { ...options, kind: 'memory', contextWindow: 400_000 }, async (path, body, emit) => { requests.push({ path, body }); emit({ type: 'done' }); emit({ type: 'saved', path: 'synthetic' }); }, () => saved++);
  assert.deepEqual(requests[3], { path: '/api/memory/refresh', body: { projectId: 'alpha', provider: 'fixture' } });
  assert.equal(store.getSnapshot().turns[3].notesSaved, true); assert.equal(saved, 1);
  assert.equal(store.getSnapshot().turns[3].phase, 'complete');
});

test('Thread Ask sends only an explicit thread scope and keeps follow-ups separate from the project and other threads', async () => {
  const project = projectChat('scoped-thread-fixture');
  const alpha = threadChat('scoped-thread-fixture', 'claude:alpha');
  const beta = threadChat('scoped-thread-fixture', 'claude:beta');
  assert.equal(threadChat('scoped-thread-fixture', 'claude:alpha'), alpha);
  assert.notEqual(threadChat('other-thread-fixture', 'claude:alpha'), alpha);
  assert.notEqual(project, alpha);
  await project.send('Project-only question', options, done);
  await beta.send('Beta-only question', options, done);
  const requests: { path: string; body: unknown }[] = [];
  const send: AskStream = async (path, body, emit) => {
    requests.push({ path, body }); emit({ type: 'text', text: 'Alpha answer' }); emit({ type: 'done' });
  };
  await alpha.send('Latest question?', { ...options, mode: 'quick' }, send);
  await alpha.send('Follow up?', options, send);
  assert.equal(await alpha.send('Write project notes', { ...options, kind: 'memory' }, send), false);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], { path: '/api/ask', body: { projectId: 'scoped-thread-fixture', threadId: 'claude:alpha', question: 'Latest question?', provider: 'fixture', mode: 'quick', history: [] } });
  assert.deepEqual(requests[1].body, { projectId: 'scoped-thread-fixture', threadId: 'claude:alpha', question: 'Follow up?', provider: 'fixture', mode: 'deep', model: 'model-a', effort: 'high', history: [{ role: 'user', text: 'Latest question?' }, { role: 'assistant', text: 'Alpha answer' }] });
  assert.equal(alpha.getSnapshot().turns[1].branch, undefined);
  assert.equal(phaseLabel('reading', 'Reading transcript', 'thread'), 'Checking thread context');
});

test('Ask phases describe reported evidence, and saved picks reject malformed storage', () => {
  assert.equal(phaseLabel('preparing'), 'Preparing context');
  assert.equal(phaseForStatus('Asking Codex…'), 'waiting');
  assert.equal(phaseLabel(phaseForStatus('Read file.ts'), 'Read file.ts'), 'Reading project files');
  assert.equal(phaseLabel(phaseForStatus('git log'), 'git log'), 'Reading project history');
  assert.equal(phaseLabel('writing'), 'Writing answer');
  for (const raw of [null, 'null', 'false', '[]', 'bad json', '"string"']) assert.deepEqual(parseAskPicks(raw), {});
  assert.deepEqual(parseAskPicks('{"good":{"model":"m","effort":"high"},"bad":{"model":4},"other":null}'), { good: { model: 'm', effort: 'high' } });
});

const catalog: ToolModels = { tool: 'codex', source: 'Synthetic catalog', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], models: [{ id: 'big', label: 'Big', from: 'catalog', efforts: ['low', 'high', 'max'], defaultEffort: 'high' }, { id: 'small', label: 'Small', from: 'catalog', efforts: ['low', 'medium'], defaultEffort: 'medium' }] };

test('the model menu keeps exact selections, distinguishes duplicate labels, and leaves saved aliases intact', () => {
  const claude: ToolModels = { tool: 'claude', source: 'Fixture', efforts: [], models: [
    { id: 'opus', label: 'Opus', note: 'the latest one', from: 'alias', efforts: [] },
    { id: 'claude-a-1', label: 'A 1', from: 'account', efforts: [] },
    { id: 'claude-a-1-20260101', label: 'A 1', from: 'threads', efforts: [] },
  ] };
  const render = (model: string) => renderToStaticMarkup(createElement(ModelPicker, {
    catalog: claude, model, effort: '', keep: askDefaultLabels(claude), onChange: () => {},
  }));
  const choices = render('');
  assert.doesNotMatch(choices, /value="opus"|the latest one|greatest|thread count/);
  assert.match(choices, /A 1 · claude-a-1-20260101/);
  assert.match(choices, /A 1 · claude-a-1</);
  assert.match(render('opus'), /label="Saved choice"><option value="opus" selected="">opus</);
  assert.equal(askDefaultLabels(claude, {model: 'opus'}).model, 'Saved default');
  assert.equal(askDefaultLabels(claude).model, 'Provider default');
});

test('the configured default displays its provider name and limits reasoning effort without pinning the model', () => {
  const defaults = askDefaultLabels(catalog, {model: 'small'});
  const result = renderToStaticMarkup(createElement(ModelPicker, {catalog, model: '', effort: '', keep: defaults, onChange: () => {}}));
  assert.match(result, /Default · Small/);
  assert.doesNotMatch(result, /value="max"/);
  assert.deepEqual(changedModel(catalog, '', 'max', undefined, defaults.modelId), {model: '', effort: 'medium', reset: true});
});
test('native effort choices preserve provider values and explain incompatible model resets', () => {
  assert.deepEqual(changedModel(catalog, 'small', 'max'), { model: 'small', effort: 'medium', reset: true });
  assert.deepEqual(changedModel(catalog, 'big', '', 'max'), { model: 'big', effort: '', reset: false });
  assert.deepEqual(changedModel(catalog, 'small', '', 'max'), { model: 'small', effort: 'medium', reset: true });
  assert.deepEqual(changedModel(catalog, 'small', 'low'), { model: 'small', effort: 'low', reset: false });
  assert.deepEqual([effortLabel('xhigh'), effortLabel('max'), effortLabel('ultra')], ['Extra high', 'Maximum', 'Ultra']);
  const markup = renderToStaticMarkup(createElement(ModelPicker, { catalog, model: 'big', effort: 'max', onChange: () => {}, keep: { model: 'Its own', effort: 'its own (max)', effortId: 'max' } }));
  assert.equal((markup.match(/<select/g) ?? []).length, 2);
  assert.match(markup, /Keep thread effort \(Maximum\)/);
  assert.match(markup, /value="max" selected="">Maximum/);
  assert.doesNotMatch(markup, /class="seg/);
  assert.doesNotMatch(markup, /value="xhigh"/);
});


test('optional Ask window is restored per provider and checked against the current listing before submission', () => {
  const saved = {model: 'small', effort: 'low', contextWindow: 300_000};
  const restored = parseAskPicks(JSON.stringify({
    'codex-cli': saved, 'claude-cli': {model: 'previous', effort: '', contextWindow: '400000'},
  }));
  assert.deepEqual(restored, {'codex-cli': saved, 'claude-cli': {model: 'previous', effort: ''}});
  const known = {...catalog, models: catalog.models.map(m => ({...m, contextWindow: {maxTokens: 400_000}}))};
  assert.equal(contextPickProblem(saved, known), undefined);
  assert.ok(contextPickProblem(saved, catalog));
  assert.ok(contextPickProblem(saved));
  assert.ok(contextPickProblem({...saved, contextWindow: 500_000}, known));
  assert.equal(contextPickProblem({...saved, contextWindow: undefined}), undefined);
});

test('merge order is attached to one project question, never a thread, pin or later history', async () => {
  const snapshot = { label: '3 branches → main', text: 'Synthetic details about !422' };
  const request = { ...options, branch: undefined, snapshot };
  const project = createProjectChatStore('sample');
  const messages: {question: string; history: {text:string}[]}[] = [];
  const capture:AskStream = async (path, payload, emit, signal) => {
    messages.push(payload as typeof messages[number]);
    await done(path, payload, emit, signal);
  };
  await project.send('What next?',request,capture);
  assert.match(messages[0].question, /!422/);
  assert.equal(project.getSnapshot().turns[0].q,'What next?');
  assert.equal(project.getSnapshot().turns[0].planLabel,snapshot.label);
  await project.send('Second question',{ ...options, branch:undefined },capture);
  assert.equal(messages[1].history[0].text,'What next?');
  await project.send('Branch question',{ ...options, snapshot },capture);
  await createProjectChatStore('sample', Date.now, 'fixture').send('Thread question',request,capture);
  assert.deepEqual(messages.slice(2).map(m=>m.question),['Branch question','Thread question']);
});
