// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, AgentProvider, AskInput } from '../src/core/agent/types';
import type { Project, Session, Snapshot } from '../src/core/types';

test('thread Ask uses only the exact transcript for both modes at the window API', async (t) => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-thread-ask-test-'));
  process.env.HOME = scratch;
  process.env.TMPDIR = scratch;
  process.env.NETHOS_DATA = path.join(scratch, 'data');
  process.env.NETHOS_NO_SECRETS = '1';
  const { startServer } = await import('../src/server');
  const { Engine } = await import('../src/core/engine');
  const { Follower } = await import('../src/core/follow');
  const { ask, PROVIDERS } = await import('../src/core/agent');
  const { saveSettings, DEFAULT_SETTINGS } = await import('../src/core/settings');

  const selected = 'codex:selected';
  const sibling = 'codex:sibling';
  const side = 'codex:side';
  const empty = 'codex:empty';
  const other = 'codex:other';
  const project = (id: string, sessionIds: string[]): Project => ({ id, name: id, slug: id, root: path.join(scratch, id), commonDir: '', baseBranch: '', remotes: [], worktrees: [], branches: [], sessionIds, signals: [], lastActivityAt: 1 });
  const session = (id: string, projectId: string, kind: Session['kind'] = 'main'): Session => ({ id, projectId, tool: 'codex', nativeId: id.slice(6), kind, title: id, branch: 'same-branch', cwd: scratch, updatedAt: 1 });
  const snap: Snapshot = { generatedAt: 1, durationMs: 0, windowDays: 30, folders: [], unassigned: [], sources: [], projects: [project('alpha', [selected, sibling, side, empty]), project('beta', [other])], sessions: [session(selected, 'alpha'), session(sibling, 'alpha'), { ...session(side, 'alpha', 'side'), parentId: selected }, session(empty, 'alpha'), session(other, 'beta')] };
  const reads: string[] = [];
  t.mock.method(Engine.prototype, 'start', () => {});
  t.mock.method(Follower.prototype, 'start', () => {});
  t.mock.method(Engine.prototype, 'current', async () => snap);
  t.mock.method(Engine.prototype, 'work', async () => { assert.fail('Project work must stay outside a focused Ask.'); });
  t.mock.method(Engine.prototype, 'sessionExcerpt', async (id: string, maxChars: number) => {
    assert.equal(maxChars, 12_000);
    reads.push(id);
    if (id === selected) return `OMIT THIS PREFIX${'x'.repeat(12_000)}\nHuman: Keep API v1 compatible.`;
    if (id === side) return 'Assistant: Reviewed the retry path.';
    if (id === empty) return ' \n ';
    assert.fail(`Unexpected transcript ${id}`);
  });

  const calls: AskInput[] = [];
  const fixture: AgentProvider = {
    id: 'scratch-answer', label: 'Scratch answer', description: 'Fixture only', supportsThreadAsk: true,
    available: async () => ({ ok: true, detail: 'Fixture' }),
    async ask(input, emit, _signal, host) {
      calls.push(input);
      assert.match(await host.sessionExcerpt(sibling), /not available/i);
      assert.match(await host.branchDetail('same-branch'), /not available/i);
      assert.match(await host.searchSessions('API'), /not available/i);
      emit({ type: 'text', text: 'Fixture answer' });
      emit({ type: 'done' });
    },
  };
  const unsupported: AgentProvider = { ...fixture, id: 'codex-cli', supportsThreadAsk: false, ask: async () => { assert.fail('Used an unsupported provider for thread Ask.'); } };
  const original = PROVIDERS.splice(0, PROVIDERS.length, fixture, unsupported);
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  t.after(() => {
    server?.close();
    PROVIDERS.splice(0, PROVIDERS.length, ...original);
    rmSync(scratch, { recursive: true, force: true });
  });
  saveSettings({ ...DEFAULT_SETTINGS, refreshSeconds: 0, sources: { claude: false, codex: false, cursor: false }, agent: { ...DEFAULT_SETTINGS.agent, provider: fixture.id }, memory: { autoTidy: false } });

  const handle = server = await startServer({ port: 0, uiDir: scratch, token: 'scratch-window' });
  const address = `http://127.0.0.1:${handle.port}`;
  const { recordToken } = JSON.parse(readFileSync(path.join(scratch, 'data', 'run.json'), 'utf8'));
  const header = (token: string) => ({ 'x-nethos-token': token, 'content-type': 'application/json' });
  const get = (route: string, token = handle.token) => fetch(address + route, { headers: header(token) });
  const send = (body: unknown, token = handle.token) => fetch(`${address}/api/ask`, { method: 'POST', headers: header(token), body: JSON.stringify(body) });
  const events = async (body: unknown): Promise<AgentEvent[]> => (await (await send(body)).text()).trim().split('\n').map((line) => JSON.parse(line));
  const scoped = { projectId: 'alpha', threadId: selected, question: 'What did we agree?' };

  assert.equal((await get('/api/digest?project=alpha&threadId=')).status, 404);
  assert.equal((await get(`/api/digest?project=beta&threadId=${selected}`)).status, 404);
  assert.equal((await get(`/api/digest?project=alpha&threadId=${selected}`, recordToken)).status, 401);
  assert.equal((await send(scoped, recordToken)).status, 401);
  assert.deepEqual(reads, []);
  const { text } = await (await get(`/api/digest?project=alpha&threadId=${selected}`)).json();
  assert.match(text, /Keep API v1 compatible/);
  assert.doesNotMatch(text, /OMIT THIS PREFIX|codex:sibling|same-branch/);
  assert.ok(text.length < 12_150);

  const providers = (await (await get('/api/providers')).json()).providers;
  assert.deepEqual(providers.map((provider: { id: string; threadAsk: { ok: boolean } }) => [provider.id, provider.threadAsk.ok]), [[fixture.id, true], [unsupported.id, false]]);
  for (const bad of [{ ...scoped, projectId: 'beta' }, { ...scoped, threadId: 'codex:missing' }, { ...scoped, threadId: null }, { ...scoped, threadId: empty }, { ...scoped, provider: unsupported.id }, { ...scoped, branch: 'same-branch' }, { ...scoped, projects: ['alpha'] }]) {
    const result = await events(bad);
    assert.equal(result[0].type, 'error');
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(reads, [selected, empty]);

  const quickEvents = await events({ ...scoped, mode: 'quick', model: 'ignored', effort: 'high' });
  assert.deepEqual(quickEvents.map((event) => event.type), ['provider', 'text', 'done']);
  assert.equal(calls[0].context, text);
  assert.equal(calls[0].quick, true);
  assert.equal(calls[0].transcriptOnly, true);
  assert.equal(calls[0].model, 'haiku');
  assert.equal(calls[0].effort, 'low');

  await events({ ...scoped, threadId: side, mode: 'deep', model: 'chosen', effort: 'high', history: [{ role: 'user', text: 'Earlier question in the side chat.' }] });
  assert.match(calls[1].context, /Reviewed the retry path/);
  assert.doesNotMatch(calls[1].context, /Keep API v1|codex:selected|codex:sibling/);
  assert.equal(calls[1].quick, true, 'Deep can change effort without enabling tools.');
  assert.equal(calls[1].transcriptOnly, true);
  assert.equal(calls[1].model, 'chosen');
  assert.equal(calls[1].effort, 'high');
  assert.deepEqual(calls[1].history, [{ role: 'user', text: 'Earlier question in the side chat.' }]);
  assert.notEqual(calls[1].cwd, snap.projects[0].root);
  const workflow = {goal:'Keep the beta compatible',references:[{label:'Design',excerpt:'Preserve public headers'}]};
  await ask(handle.engine,{...scoped,loopRevision:2,mode:'deep'},()=>{},new AbortController().signal,{
    workflowReview: async (project,thread,revision) => {
      assert.deepEqual([project,thread,revision],['alpha',selected,2]);
      return JSON.stringify(workflow);
    }
  });
  assert.deepEqual(JSON.parse(calls[2].context),{transcript:text,workflow});
  assert.equal(calls[2].transcriptOnly,true);
  assert.equal(calls[2].quick,true);
  await assert.rejects(ask(handle.engine,{...scoped,loopRevision:2},()=>{},new AbortController().signal,{
    workflowReview:async () => { throw new Error('Workflow ended'); }
  }),/Workflow ended/);
  await assert.rejects(ask(handle.engine,{projectId:'alpha',question:'Review',loopRevision:2},()=>{},new AbortController().signal),/current thread workflow/);
  assert.equal(calls.length,3);

  handle.engine.settings.agent = { ...handle.engine.settings.agent, provider: unsupported.id, model: 'other-provider-model', effort: 'ultra' };
  const refreshed = (await (await get('/api/providers')).json()).providers;
  assert.deepEqual(refreshed.find((p: { id: string }) => p.id === fixture.id).defaults, {});
  assert.deepEqual(refreshed.find((p: { id: string }) => p.id === unsupported.id).defaults, { model: 'other-provider-model', effort: 'ultra' });
  await events({ ...scoped, mode: 'deep', provider: fixture.id });
  assert.equal(calls[3].model, undefined, 'Default leaves the chosen provider in control after switching');
  assert.equal(calls[3].effort, undefined);
  const evidence = { key: 'a'.repeat(64), dependencies: [], tickets: [], decisions: [{ question: 'Release?', answer: 'Hold for review.', at: 42 }] };
  await ask(handle.engine, { ...scoped, provider: fixture.id, evidenceKey: evidence.key }, () => {}, new AbortController().signal, {
    evidence: async (pid, tid, key) => {
      assert.deepEqual([pid, tid, key], ['alpha', selected, evidence.key]);
      return evidence;
    }
  });
  assert.deepEqual(JSON.parse(calls[4].context), { transcript: text, evidence });
  assert.equal(calls[4].transcriptOnly, true);
  assert.equal(calls[4].quick, true);
  await assert.rejects(ask(handle.engine, { ...scoped, provider: fixture.id, evidenceKey: evidence.key }, () => {}, new AbortController().signal, {
    evidence: async () => { throw new Error('Evidence changed'); }
  }), /changed/);
  assert.equal(calls.length, 5);

});

test('thread-scoped Claude arguments disable tools, settings hooks, and native session continuation', async () => {
  const { claudeAskArgs } = await import('../src/core/agent/cli');
  const args = claudeAskArgs({ system: 'Fixture', transcriptOnly: true, model: 'sonnet', effort: 'high' });
  for (const flag of ['--no-session-persistence', '--disable-slash-commands', '--restricted', '--strict-mcp-config']) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--disallowedTools') + 1], '*');
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { disableAllHooks: true, disableClaudeAiConnectors: true });
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  assert.ok(!args.some((arg) => ['--resume', '--continue', '--add-dir', '--allowedTools'].includes(arg)));
});
