// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent } from '../src/core/agent/types';
import type { Project, Snapshot } from '../src/core/types';

test('Deep Ask validates the current model before launching an isolated provider with its per-run window', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-ask-window-'));
  const projectDir = path.join(dir, 'project');
  const receipt = path.join(dir, 'calls.jsonl');
  const codex = path.join(dir, 'fake-codex');
  const claude = path.join(dir, 'fake-claude');
  const catalog = path.join(dir, 'models_cache.json');
  const account = path.join(dir, '.claude.json');
  mkdirSync(projectDir);
  writeFileSync(receipt, '');
  Object.assign(process.env, {
    HOME: dir, TMPDIR: dir, NETHOS_DATA: path.join(dir, 'data'), NETHOS_NO_SECRETS: '1',
    NETHOS_CODEX_HOME: dir, NETHOS_CLAUDE_HOME: dir, CLAUDE_CONFIG_DIR: dir,
  });
  for (const key of ['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_DISABLE_1M_CONTEXT', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT']) delete process.env[key];

  // Each stand-in returns locally and logs its command line without recording prompts.
  const standIn = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--help') {
  console.log('--autocompact <auto|tokens>  --effort <level> (low, medium, high)');
} else {
  fs.appendFileSync(${JSON.stringify(receipt)}, JSON.stringify(args) + '\\n');
  process.stdin.resume();
  process.stdin.on('end', () => {
    if (args[0] === 'exec') {
      console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Fixture answer'}}));
      console.log(JSON.stringify({type:'turn.completed'}));
    } else if (args[0] === '-p') {
      console.log(JSON.stringify({type:'result',result:'Fixture answer',is_error:false}));
    } else process.exitCode=1;
  });
}`;
  writeFileSync(codex, standIn, { mode: 0o700 });
  writeFileSync(claude, standIn, { mode: 0o700 });
  const writeCatalog = (max: number) => writeFileSync(catalog, JSON.stringify({
    models: [{slug:'fixture-agent',visibility:'list',context_window:200_000,max_context_window:max}],
  }));
  writeCatalog(500_000);
  const claudeId = 'claude-fable-5-1[1m]';
  writeFileSync(account, JSON.stringify({additionalModelOptionsCache:[{value:claudeId}]}));

  const { Engine } = await import('../src/core/engine');
  const { Follower } = await import('../src/core/follow');
  const { startServer } = await import('../src/server');
  const { DEFAULT_SETTINGS, saveSettings } = await import('../src/core/settings');
  saveSettings({ ...DEFAULT_SETTINGS, refreshSeconds: 0, sources: {claude:false,codex:false,cursor:false},
    memory: {autoTidy:false}, agent: {...DEFAULT_SETTINGS.agent, provider:'codex-cli', model:'fixture-agent', codexPath:codex, claudePath:claude} });
  const project: Project = {
    id:'sample', name:'Sample', slug:'sample', root:projectDir, commonDir:'', baseBranch:'',
    remotes:[], worktrees:[], branches:[], sessionIds:[], signals:[], lastActivityAt:0,
  };
  const snapshot: Snapshot = { projects:[project], sessions:[], generatedAt:1, durationMs:0, windowDays:30, folders:[], unassigned:[], sources:[] };
  const neighbor = { ...project, id:'neighbor', root:path.join(dir,'neighbor') };
  mkdirSync(neighbor.root);
  snapshot.projects.push(neighbor);
  t.mock.method(Engine.prototype, 'start', () => {});
  t.mock.method(Follower.prototype, 'start', () => {});
  t.mock.method(Engine.prototype, 'current', async () => snapshot);
  t.mock.method(Engine.prototype, 'work', async () => undefined);
  t.mock.method(Engine.prototype, 'health', async () => undefined);
  const server = await startServer({port:0, uiDir:dir, token:'fixture-window'});
  t.after(() => {server.close(); rmSync(dir, {recursive:true,force:true});});
  const calls = () => readFileSync(receipt,'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as string[]);
  const send = async (extra: Record<string,unknown> = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.port}/api/ask`, {
      method:'POST', headers:{'content-type':'application/json','x-nethos-token':server.token},
      body:JSON.stringify({projectId:'sample',question:'Summarize the fictional project.',mode:'deep',...extra}),
    });
    const events: AgentEvent[] = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
    return events;
  };
  const success = (events: AgentEvent[]) => assert.ok(events.some(e => e.type === 'text' && e.text === 'Fixture answer'), JSON.stringify(events));
  success(await send({contextWindow:400_000}));
  const [first] = calls();
  assert.equal(first[first.indexOf('-m')+1],'fixture-agent');
  assert.ok(first.includes('model_context_window=400000'));
  success(await send());
  assert.ok(calls()[1].every(arg => !arg.includes('model_context_window')));
  success(await send({provider:'claude-cli',model:claudeId,contextWindow:300_000}));
  const third = calls()[2];
  assert.equal(third[third.indexOf('--autocompact')+1],'300000');
  assert.equal(third[third.indexOf('--model')+1],claudeId);
  success(await send({provider:'claude-cli',model:claudeId}));
  assert.ok(!calls()[3].includes('--autocompact'));
  // A changed catalog wins over an option picked in an older window.
  writeCatalog(200_000);
  for (const extra of [
    {contextWindow:400_000}, {contextWindow:'200000'}, {contextWindow:0}, {contextWindow:-1}, {contextWindow:1.5}, {contextWindow:null},
    {mode:'quick',contextWindow:100_000}, {provider:'anthropic-api',contextWindow:100_000},
    {provider:'mistyped-provider',model:claudeId,contextWindow:100_000},
    {provider:'claude-cli',model:'opus',contextWindow:300_000}, {model:'unlisted-model',contextWindow:100_000},
  ]) {
    const result = await send(extra);
    assert.ok(result.some(e => e.type === 'error' && /context length/i.test(e.message)), JSON.stringify(result));
  }
  assert.equal(calls().length,4);

  const list = async (query: string) => fetch(`http://127.0.0.1:${server.port}/api/models${query}`, {
    headers: {'x-nethos-token':server.token},
  });
  const advertisedMax = async (query: string) => {
    const res = await list(query);
    assert.equal(res.status,200);
    const data = await res.json() as import('../src/core/models').ModelCatalog;
    return data.claude.models.find(item => item.id === claudeId)?.contextWindow?.maxTokens;
  };
  assert.equal(await advertisedMax(''),1_000_000);
  assert.equal(await advertisedMax('?project=sample'),1_000_000);
  assert.equal((await list('?project=arbitrary-path')).status,404);
  mkdirSync(path.join(projectDir,'.claude'));
  writeFileSync(path.join(projectDir,'.claude','settings.local.json'), JSON.stringify({env:{DISABLE_AUTO_COMPACT:'1'}}));
  assert.equal(await advertisedMax('?project=sample'),undefined);
  assert.equal(await advertisedMax('?project=neighbor'),1_000_000);
  assert.equal(await advertisedMax(''),1_000_000,'a scoped read never replaces the global catalog');
  const stale = await send({provider:'claude-cli',model:claudeId,contextWindow:500_000});
  assert.ok(stale.some(e => e.type === 'error' && /context length/i.test(e.message)));
  assert.equal(calls().length,4);

  // Thread and Home launch in fresh folders and do not inherit the source project's local file.
  const { ask } = await import('../src/core/agent');
  const { claudeCliProvider } = await import('../src/core/agent/cli');
  const threadId = 'claude:sample';
  snapshot.sessions.push({id:threadId,nativeId:'sample',tool:'claude',kind:'main',projectId:project.id,cwd:projectDir,title:'Fixture thread',updatedAt:1});
  project.sessionIds.push(threadId);
  t.mock.method(Engine.prototype, 'sessionExcerpt', async () => 'Fictional handoff notes');
  const scopedCalls: { model?: string; contextWindow?: number; transcriptOnly?: boolean; dirs?: unknown }[] = [];
  t.mock.method(claudeCliProvider, 'ask', async (input: typeof scopedCalls[number]) => { scopedCalls.push(input); });
  const options = { mode:'deep' as const, provider:'claude-cli', model:claudeId, contextWindow:500_000, question:'Read the fixture.' };
  await ask(server.engine, { ...options, projectId:project.id, threadId }, () => {}, new AbortController().signal);
  await ask(server.engine, { ...options, projectId:'~everywhere', projects:[project.id] }, () => {}, new AbortController().signal, {
    portfolio:async () => 'Fictional portfolio', visibleProjects:async () => [project.id],
  });
  assert.deepEqual(scopedCalls.map(input => [input.model,input.contextWindow,input.transcriptOnly,Array.isArray(input.dirs)]),
    [[claudeId,500_000,true,false],[claudeId,500_000,undefined,true]]);
});
