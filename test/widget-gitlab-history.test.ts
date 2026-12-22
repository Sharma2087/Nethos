// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeGitLabCheck } from '../src/core/health/connector';
import { codexOptions, healthRoutes, type Access } from '../src/core/health/routes';
import { gitLabToolReader } from '../src/core/landing/mcp';
import type { Get } from '../src/core/landing/requests';
import { codexGitLabRead } from '../src/core/landing/source';
import type { Project } from '../src/core/types';
import { gitLabHistoryEvents, gitLabSources, readGitLabHistory } from '../src/core/widget-sources/gitlab-history';
import { gitLabIdentityPrompt, parseGitLabIntent, validateGitLabFilter,
  type GitLabFilter, type GitLabSource } from '../src/core/widget-sources/gitlab-intent';

const target = { provider: 'gitlab', host: 'gitlab.com', project: 'harbor/widgets', remote: 'origin' };
const repository = target.host + '/' + target.project;
const origin = 'https://' + repository;
const source: GitLabSource = { id: '1'.repeat(64), repository, via: 'direct', available: true, preferred: true };
const meta = { id: 5, web_url: origin, path_with_namespace: target.project };
const filter: GitLabFilter = { service: 'gitlab', event: 'created', days: 7, compare: true, author: 'alex' };
const mine: GitLabFilter = { service: 'gitlab', event: 'created', days: 7, compare: true, mine: true };
const signal = new AbortController().signal;
const start = Date.parse('2026-11-01T00:00:00Z');
const created = '2026-11-01T01:00:00+01:00';
const merged = '2026-11-11T00:00:00Z';
const mr = { iid: 1, state: 'opened', target_project_id: meta.id, author: { username: 'Alex' }, created_at: created };
const direct = (rows: unknown[], id = meta.id): Get => async <T>(endpoint: string) =>
  (endpoint ? rows : { ...meta, id }) as T;
const tool = (name: string, fields: Record<string, unknown>) => ({
  server: 'codex_apps', tool: 'gitlab.' + name, fingerprint: name, origin: '',
  schema: { type: 'object', properties: fields },
});

test('MR widgets use only this project’s explicit GitLab sources, preserving primary and unavailable choices', async t => {
  const project = {
    id: 'harbor', root: '/fixture/harbor',
    remotes: [{ name: 'origin', url: origin }, { name: 'fork', url: 'git@gitlab.com:alex/widgets.git' },
      { name: 'mirror', url: 'https://github.com/harbor/widgets' }],
  } as Project;
  const saved: Access[] = [{ via: 'direct', id: 'direct', implicit: true }, { via: 'local', id: 'local' }];
  t.mock.method(healthRoutes, 'route', (_: Project, repo: typeof target) => saved[repo.remote === 'origin' ? 0 : 1]);
  const unavailable = gitLabSources(project);
  assert.equal(unavailable.length, 2);
  assert.ok(unavailable.every(s => !s.available && !s.preferred && s.reason));
  await assert.rejects(readGitLabHistory(project, unavailable[0].id, filter, start, undefined, signal));
  saved[0] = { via: 'codex', id: '2'.repeat(64) };
  const [only] = gitLabSources(project);
  assert.ok(only.preferred && only.available);
  assert.equal(only.repository, repository);
  assert.notEqual(only.id, gitLabSources({ ...project, root: '/fixture/moved' })[0].id);
  saved[1] = { via: 'claude', id: '3'.repeat(64) };
  assert.ok(gitLabSources(project).every(s => !s.preferred));
  saved[1].primary = true;
  assert.equal(gitLabSources(project).find(s => s.preferred)?.via, 'claude');
  saved[0] = { via: 'codex', id: '4'.repeat(64) };
  assert.notEqual(gitLabSources(project)[0].id, only.id);
  await assert.rejects(readGitLabHistory(project, only.id, filter, start, undefined, signal));
});

test('created counts include all states, while merge counts use the merge instant even for older requests', async () => {
  const rows = [mr, { ...mr, iid: 2, state: 'closed' }, { ...mr, iid: 3, state: 'merged',
    created_at: '2025-11-01T00:00:00Z', merged_at: merged, updated_at: created },
    { ...mr, iid: 4, author: { username: 'Alexandra' } }];
  const first = await gitLabHistoryEvents(direct(rows), source, filter, start, undefined, signal);
  assert.deepEqual(first.events, [{ id: '1', at: start }, { id: '2', at: start }]);
  const all = await gitLabHistoryEvents(direct(rows), source, { ...filter, author: undefined }, start, undefined, signal);
  assert.equal(all.events.length, 3);
  const next = await gitLabHistoryEvents(direct(rows), source, { ...filter, event: 'merged' }, start, first.pin, signal);
  assert.deepEqual(next.events, [{ id: '3', at: Date.parse(merged) }]);
  assert.equal(next.complete, true);
  await assert.rejects(gitLabHistoryEvents(direct(rows, 6), source, filter, start, first.pin, signal));
  for (const invalid of [[mr, mr], [{ ...mr, author: { name: 'Alex' } }], [{ ...mr, target_project_id: 9 }],
    [{ ...mr, web_url: 'https://gitlab.com/fork/widgets/-/merge_requests/1' }],
    [{ ...mr, created_at: '2026-02-30T00:00:00Z' }], [{ ...mr, created_at: undefined, updated_at: merged }]]) {
    await assert.rejects(gitLabHistoryEvents(direct(invalid), source, filter, start, undefined, signal));
  }
  await assert.rejects(gitLabHistoryEvents(direct([{ ...mr, state: 'merged', updated_at: merged }]),
    source, { ...filter, event: 'merged' }, start, undefined, signal));
});

test('direct comparison narrows reads to the rolling window and reports the page limit', async () => {
  for (const event of ['created', 'merged'] as const) {
    let page = 0;
    const get: Get = async <T>(endpoint: string) => {
      if (!endpoint) return meta as T;
      const [path, params] = endpoint.split('?');
      const query = new URLSearchParams(params);
      assert.equal(path, '/merge_requests');
      assert.equal(query.get('state'), 'all');
      assert.equal(query.get('scope'), 'all');
      assert.equal(query.get('author_username'), 'alex');
      assert.equal(query.get(event === 'merged' ? 'updated_after' : 'created_after'), new Date(start - 1).toISOString());
      assert.equal(query.get('page'), String(++page));
      return Array.from({ length: 100 }, (_, i) => ({ ...mr, iid: 100 * page + i, state: 'merged', merged_at: merged })) as T;
    };
    const result = await gitLabHistoryEvents(get, source, { ...filter, event }, start, undefined, signal);
    assert.equal(page, 10);
    assert.equal(result.events.length, 1000);
    assert.equal(result.complete, false);
  }
  const stop = new AbortController();
  const get: Get = async <T>(endpoint: string) => {
    assert.equal(endpoint, '');
    stop.abort();
    return meta as T;
  };
  await assert.rejects(gitLabHistoryEvents(get, source, filter, start, undefined, stop.signal), { name: 'AbortError' });
});

test('GitLab MCP history stays on one project, pages Codex and uses a single Claude list read', async () => {
  for (const via of ['codex', 'claude'] as const) {
    let lists = 0;
    const get = gitLabToolReader(target, async (op, args) => {
      assert.equal(args.project_id, target.project);
      if (op === 'get_project') return meta;
      assert.equal(op, 'list_merge_requests');
      assert.equal(args.state, 'all');
      if (via === 'claude') assert.deepEqual(args, { project_id: target.project, state: 'all', first: 100 });
      assert.equal(args.after, lists ? 'cursor' : undefined);
      lists++;
      const row = { iid: String(lists), state: 'merged', author: mr.author, webUrl: origin + '/-/merge_requests/' + lists,
        createdAt: created, mergedAt: merged, title: 'Private title' };
      return { mergeRequests: { nodes: [row], pageInfo: { hasNextPage: lists === 1, endCursor: 'cursor' } } };
    }, via === 'codex');
    const data = await gitLabHistoryEvents(get, { ...source, via }, filter, start, undefined, signal);
    assert.equal(lists, via === 'codex' ? 2 : 1);
    assert.equal(data.complete, via === 'codex');
    assert.deepEqual(data.events, Array.from({ length: lists }, (_, i) => ({ id: String(i + 1), at: start })));
  }
  const wrong = gitLabToolReader(target, async op => op === 'get_project' ? meta : [{ ...mr, target_project_id: 6 }]);
  await assert.rejects(gitLabHistoryEvents(wrong, { ...source, via: 'codex' }, filter, start, undefined, signal));
});

test('Codex narrows each MR read with supported date and author fields, then validates rows locally', async () => {
  const since = new Date(start - 1).toISOString();
  const project = { baseBranch: 'main' } as Project;
  for (const [event, fields, expected] of [
    ['created', { created_after: {}, author_username: {} }, { created_after: since, author_username: 'alex' }],
    ['merged', { mergedAfter: {}, updatedAfter: {}, authorUsername: {} }, { mergedAfter: since, authorUsername: 'alex' }],
    ['merged', { created_after: {}, updated_after: {}, author_username: {type:'integer'} }, { updated_after: since }],
    ['created', {}, {}],
  ] as const) {
    const tools = [tool('get_project', {project_id:{}}), tool('list_merge_requests', { project_id:{}, state: {}, first: {}, ...fields })];
    const route = codexOptions(target, project.baseBranch, tools)[0].option;
    let lists = 0;
    const read = codexGitLabRead(project, target, route, tools, async (selected, args) => {
      if (selected === tools[0]) return meta;
      lists++;
      assert.deepEqual(args, { project_id: target.project, state: 'all', first: 100, ...expected });
      const row = { ...mr, state: 'merged', merged_at: merged };
      const old = new Date(start - 1).toISOString();
      return [row, { ...row, iid: 2, author: {username:'else'} }, { ...row, iid: 3, merged_at: old, created_at: old }];
    });
    const result = await gitLabHistoryEvents(gitLabToolReader(target, read, true), { ...source, via:'codex' },
      { ...filter, event }, start, undefined, signal);
    assert.equal(lists, 1);
    assert.deepEqual(result.events, [{ id: '1', at: event === 'merged' ? Date.parse(merged) : start }]);
  }
});

test('a cancelled Codex read cannot start another history page', async () => {
  const stop = new AbortController();
  let lists = 0;
  const get = gitLabToolReader(target, async op => {
    if (op === 'get_project') return meta;
    lists++;
    stop.abort();
    return { nodes: [mr], pageInfo: { hasNextPage: true, endCursor: 'next' } };
  }, true);
  await assert.rejects(gitLabHistoryEvents(get, { ...source, via:'codex' }, filter, start, undefined, stop.signal),
    { name: 'AbortError' });
  assert.equal(lists, 1);
});

test('my requests bind the verified account, never a guessed username or an unfiltered result', async () => {
  assert.deepEqual(parseGitLabIntent('Compare my GitLab MRs'), mine);
  assert.deepEqual(validateGitLabFilter(mine), mine);
  assert.throws(() => validateGitLabFilter({ ...mine, author: 'alex' }));
  assert.throws(() => validateGitLabFilter({ ...mine, mine: false } as unknown as GitLabFilter));
  const user = { id: 33, username: 'Alex' };
  let lists = 0;
  const read = (account: unknown, pin?: string) => {
    const get: Get = async <T>(endpoint: string) => {
      if (!endpoint) return meta as T;
      if (endpoint === '/user') return account as T;
      lists++;
      const query = new URLSearchParams(endpoint.split('?')[1]);
      assert.equal(query.get('author_id'), '33');
      assert.equal(query.has('author_username'), false);
      return [{ ...mr, author: user }, { ...mr, iid: 2, author: { id: 55, username: 'Else' } }] as T;
    };
    return gitLabHistoryEvents(get, source, mine, start, pin, signal);
  };
  const data = await read(user);
  assert.deepEqual(data.events, [{ id:'1', at:start }]);
  assert.equal((await read(user, data.pin)).pin, data.pin);
  await assert.rejects(read({ ...user, id: 66 }, data.pin));
  for (const invalid of [undefined, {username:'alex'}, {...user, bot:true}, {...user, id:0}, {...user, state:'blocked'}])
    await assert.rejects(read(invalid), { message:gitLabIdentityPrompt });
  assert.equal(lists, 2);
});

test('Claude can use the authenticated viewer alongside the verified project, with no identity turn', async () => {
  const user = { id: 'gid://gitlab/User/33', username: 'alex' };
  const calls: string[] = [];
  const read = (viewer?: unknown) => gitLabHistoryEvents(gitLabToolReader(target, async op => {
    if (op === 'get_current_user') return;
    calls.push(op);
    if (op === 'get_project') return { data:{ project:{ ...meta, owner:user, currentUser:user }, currentUser:viewer } };
    return [{ ...mr, author:user }, { ...mr, iid:2, author:{username:'else'} }];
  }), { ...source, via:'claude' }, mine, start, undefined, signal);
  for (const invalid of [undefined, { ...user, id:'gid://gitlab/Project/33' }])
    await assert.rejects(read(invalid), { message:gitLabIdentityPrompt });
  assert.deepEqual((await read(user)).events, [{id:'1', at:start}]);
  assert.deepEqual(calls, ['get_project','get_project','get_project','list_merge_requests']);
});

test('Claude can read self once only when the same server advertised it during project verification', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'gitlab-claude-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const bin = path.join(root,'fixture');
  const log = path.join(root,'calls');
  const self = 'mcp__gitlab__get_current_user';
  const project = 'mcp__gitlab__get_project';
  const list = 'mcp__gitlab__list_merge_requests';
  writeFileSync(bin, [
    '#!/usr/bin/env node',
    'const fs=require("node:fs"), argv=process.argv.slice(2);',
    'const name=argv.find(a=>a.startsWith("--allowedTools=")).split("=")[1];',
    'fs.appendFileSync("calls", name+"\\n");',
    'const tool=name.split("__")[2];',
    'const input=tool==="get_current_user"?{}:{project_id:"harbor/widgets",...(tool==="get_project"?{}:{first:100,state:"all"})};',
    'const command=JSON.parse(argv.find(a=>a.startsWith("--settings=")).slice(11)).hooks.PreToolUse[0].hooks[0].command;',
    'const check=args=>require("node:child_process").spawnSync(command,{shell:true,input:JSON.stringify({tool_name:name,tool_input:args})}).status;',
    'if(tool==="get_current_user" && (check({...input,extra:true})!==2 || check(input)!==0 || check(input)!==2)) process.exit(1);',
    'const data={get_project:'+JSON.stringify(meta)+',get_current_user:{id:33,username:"alex"},list_merge_requests:'+JSON.stringify([mr])+'};',
    'const emit=e=>console.log(JSON.stringify({session_id:"turn",...e}));',
    'emit({type:"system",subtype:"init",...JSON.parse(fs.readFileSync("init","utf8"))});',
    'emit({type:"assistant",message:{content:[{type:"tool_use",id:"one",name,input}]}});',
    'emit({type:"user",message:{content:[{type:"tool_result",tool_use_id:"one",content:JSON.stringify(data[tool])}]}});',
  ].join('\n'), {mode:0o700});
  const read = async (tools:string[], session_id='turn') => {
    writeFileSync(log, '');
    writeFileSync(path.join(root,'init'), JSON.stringify({cwd:root,tools,session_id}));
    const call = claudeGitLabCheck(root, 'gitlab', true, bin);
    assert.equal(await call('get_current_user',{}),undefined);
    const result = await gitLabHistoryEvents(gitLabToolReader(target, call), {...source,via:'claude'}, mine, start, undefined, signal);
    assert.equal(await call('get_current_user',{}),undefined);
    return result;
  };
  for (const bad of [[project], [project,'mcp__other__get_current_user'], [project,self,self]]) {
    await assert.rejects(read(bad), {message:gitLabIdentityPrompt});
    assert.equal(readFileSync(log,'utf8').trim(),project);
  }
  await assert.rejects(read([project,self],'different'), {message:gitLabIdentityPrompt});
  assert.equal(readFileSync(log,'utf8').trim(),project);
  assert.deepEqual((await read([project,self,list])).events,[{id:'1',at:start}]);
  assert.deepEqual(readFileSync(log,'utf8').trim().split('\n'),[project,self,list]);
});

test('Codex self lookup requires a single, matching, no-input tool on the selected GitLab server', async () => {
  const project = { baseBranch:'main' } as Project;
  const tools = [tool('get_project', {project_id:{}}),
    tool('list_merge_requests', {project_id:{}, state:{}, first:{}, author_id:{}, author_username:{}})];
  const route = codexOptions(target, project.baseBranch, tools)[0].option;
  const self = tool('get_current_user', {});
  const calls: string[] = [];
  const read = (extra: typeof self[]) => {
    const adapter = codexGitLabRead(project, target, route, [...tools,...extra], async (selected,args) => {
      calls.push(selected.tool);
      if (selected === tools[0]) return meta;
      if (selected === self) {
        assert.deepEqual(args,{});
        return {id:33,username:'alex'};
      }
      assert.equal(args.author_id,33);
      assert.equal(args.author_username,undefined);
      return [mr];
    });
    return gitLabHistoryEvents(gitLabToolReader(target, adapter, true), { ...source, via:'codex' },
      mine, start, undefined, signal);
  };
  const incompatible = { ...self, schema:{ ...self.schema, required:['project_id'] } };
  for (const invalid of [[], [self,self], [incompatible], [{...self,server:'else'}], [{...self, origin:'https://else.invalid'}]]) {
    calls.length = 0;
    await assert.rejects(read(invalid), {message:gitLabIdentityPrompt});
    assert.deepEqual(calls,['gitlab.get_project']);
  }
  calls.length = 0;
  assert.deepEqual((await read([self])).events,[{id:'1',at:start}]);
  assert.deepEqual(calls,['gitlab.get_project','gitlab.get_current_user','gitlab.list_merge_requests']);
});
