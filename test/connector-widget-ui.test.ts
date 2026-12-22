// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WidgetInventory, WidgetSourceTool } from '../src/core/widget-sources/providers';
import type { WidgetSpec } from '../src/core/widgets/types';
import { repositoryInputs } from '../ui/src/views/widgetSourceForm';
import { filterServices, widgetServices } from '../ui/src/views/widgetToolGroups';
import { argumentFields, asksForTool, missingTaskSource, readArguments, requestedHost, savedWidgetPreference, scalarArguments, snapshotLimit, snapshotValue, sourceFilter, statusLines, suggestedPath, suggestedStatuses, suggestedTool, toolRef, withSavedFields } from '../ui/src/views/widgetSourceForm';

const tool: WidgetSourceTool = { provider: 'codex', server: 'apps', tool: 'bugx_list_tasks', fingerprint: 'a'.repeat(64), callable: true, description: '', inputSchema: {} };
const other = { ...tool, tool: 'gmail_list_messages', fingerprint: 'b'.repeat(64) };
const place = { id: 'harbor', name: 'Harbor' };
const spec: WidgetSpec = { id: 'widget-harbor-bugx', kind: 'connector', title: 'Harbor tasks', ask: 'Track finished tasks from BugX', place: place.id,
  projects: [place.id], createdAt: 1, refreshMin: 0, connector: { tool: toolRef(tool), args: { project: 'HBR' }, rowsPath: 'items', idPath: 'id',
    statusPath: 'state', openValues: ['open'], doneValues: ['closed'], scopeArgPath: 'project', scopeValue: 'HBR' } };

test('request routing and suggestions respect named connections, runnable tools and previous identities', () => {
  assert.equal(asksForTool('Show finished tasks from RocketDesk'), true);
  assert.equal(asksForTool('Track open tasks from my connected tool'), true);
  assert.equal(asksForTool('Chart open tickets by feature'), false);
  assert.equal(asksForTool('Show open tickets from Jira'), false);
  assert.equal(asksForTool('Count tasks from yesterday'), false);
  assert.equal(asksForTool('Chart issues using my connected Jira'), true);
  assert.equal(requestedHost('Track tasks through Claude Code'), 'claude');
  assert.equal(requestedHost('Use the Cursor MCP tool'), 'cursor');
  assert.equal(sourceFilter([tool, other], 'Track Gmail tasks'), 'Gmail');
  assert.deepEqual(suggestedTool([tool, other], 'Track BugX tasks'), tool);
  assert.equal(suggestedTool([tool, { ...tool, tool: 'bugx_search_tasks' }], 'Track BugX tasks'), undefined);
  assert.equal(suggestedTool([tool], 'Track tasks'), undefined);
  assert.equal(suggestedTool([{ ...tool, callable: false }], 'Track BugX tasks'), undefined);
  assert.equal(suggestedTool([tool], 'Track BugX tasks', { ...tool, fingerprint: 'old' }), undefined);
});

test('named task requests suggest one compatible collection and keep manual choices intact', () => {
  const item = (name: string) => ({ ...tool, server: 'codex_apps', tool: name });
  const issues = item('github.list_issues');
  const gitlab = item('mcp__codex_apps__gitlab__list_work_items');
  const details = item('github.get_issue');
  const catalog = [issues, gitlab, details, item('github.list_issue_comments'), item('github.list_pull_requests'),
    item('githubmirror.list_issues'), item('atlassian.searchJiraIssuesUsingJql')];
  for (const ask of ['Track my GitHub issues', 'Track GitLab issues', 'Count tasks in Notion', 'Jira tickets via Claude Code']) {
    assert.equal(asksForTool(ask), true);
  }
  for (const ask of ['Chart GitHub commits', 'Track GitHub issues in my local plan']) {
    assert.equal(asksForTool(ask), false);
  }
  const ask = 'Track my GitHub issues';
  assert.equal(suggestedTool(catalog, ask), issues);
  assert.equal(suggestedTool(catalog, ask, details), details);
  assert.equal(suggestedTool(catalog, 'GitLab issues'), gitlab);
  assert.equal(suggestedTool(catalog, 'Tickets via Jira'), catalog.at(-1));
  assert.equal(suggestedTool(catalog, 'Compare GitHub and GitLab issues'), undefined);
  assert.equal(suggestedTool([...catalog, item('github.search_issues')], ask), undefined);
  const search=item('github.search_issues');
  assert.equal(suggestedTool([...catalog,search], 'Track GitHub issues via Codex'), issues);
  assert.equal(suggestedTool([...catalog,{...search,server:'other'}], 'Track GitHub issues'), undefined);
  const check={via:'codex',state:'verified',target:{provider:'github',host:'github.com',project:'harbor/app',remote:'origin'}} as const;
  const scoped={...issues,inputSchema:{properties:{owner:{type:'string'},repo:{type:'string'}}}};
  assert.deepEqual(repositoryInputs(scoped,check),{owner:'harbor',repo:'app'});
  assert.deepEqual(repositoryInputs(scoped,{...check,state:'unavailable'}),{});
  assert.deepEqual(repositoryInputs({...scoped,tool:'gitlab.list_issues'},check),{});
  assert.equal(suggestedTool(catalog.slice(1), ask), undefined);
  assert.equal(suggestedTool([{ ...issues, fingerprint: '' }], ask), undefined);
  assert.equal(suggestedTool([{ ...issues, callable: false }], ask), undefined);
  const custom = item('rocketdesk.list_tickets');
  assert.equal(suggestedTool([...catalog, custom], 'Show tickets from RocketDesk'), custom);
  const inventory: WidgetInventory = { provider: 'codex', servers: ['codex_apps'], tools: [{ ...issues, callable: false }] };
  assert.equal(missingTaskSource(inventory, ask), 'GitHub');
  assert.equal(missingTaskSource({ ...inventory, complete: false }, ask), undefined);
  assert.equal(missingTaskSource({ ...inventory, tools: catalog }, ask), undefined);
});

test('saved task reads stay in the project when more than one account can serve the request', async () => {
  const issues = { ...tool, provider: 'hub' as const, server: 'Work', sourceServer: 'gitlab', tool: 'list_issues' };
  const detail = { ...issues, tool: 'get_issue', fingerprint: 'details' };
  const inventory: WidgetInventory = { provider: 'hub', tools: [issues, detail], servers: ['Work'] };
  const choices: WidgetInventory[] = [];
  const suggest = (ask: string) => savedWidgetPreference(place.id, ask, new AbortController().signal,
    async () => inventory, undefined, true, found => choices.push(found));
  assert.equal((await suggest('Track GitLab issues'))?.tool, issues);
  inventory.tools.push({ ...issues, server: 'Personal', fingerprint: 'personal' });
  assert.equal(await suggest('Track GitLab issues via Claude Code'), undefined);
  assert.equal(choices.length, 0);
  assert.equal(await suggest('Track GitLab issues'), undefined);
  assert.deepEqual(choices, [inventory]);
});

test('shared app servers group reads by service without losing native names, safety or search', () => {
  const item = (name: string, callable = true) => ({ ...tool, server: 'codex_apps', tool: name, callable });
  const issues = item('github.list_issues');
  const pull = item('mcp__codex_apps__github__get_pull_request');
  const write = item('github_actions_dispatch', false);
  const groups = widgetServices({ provider: 'codex', servers: ['codex_apps'], tools: [
    issues, pull, item('github_search_issues'), write, item('slack.slack_read_channel'), item('acme.list_items'),
  ] });
  assert.deepEqual(groups.map(g => g.label), ['Acme', 'GitHub', 'Slack']);
  const github = groups[1];
  assert.deepEqual(github.reads.map(r => r.label), ['Get pull request', 'List issues', 'Search issues']);
  assert.deepEqual(github.unavailable.map(r => r.tool), [write]);
  assert.equal(groups[2].reads[0].label, 'Read channel');
  assert.equal(filterServices(groups, 'GitHub pull request')[0].reads[0].tool, pull);
  assert.equal(filterServices(groups, 'github.list_issues')[0].reads[0].tool, issues);
  assert.deepEqual(filterServices(groups, 'dispatch')[0].reads, []);
  assert.equal(filterServices(groups, 'missing').length, 0);
  assert.equal(filterServices(groups, '   '), groups);
});

test('friendly connection and action names preserve distinct providers, routes and duplicate reads', () => {
  const servers = ['claude.ai gitlab', 'plugin:gitlab:gitlab', 'plugin:design:google_calendar', 'My tracker'];
  const claude = widgetServices({ provider: 'claude', servers, tools: [] });
  assert.equal(claude.length, servers.length);
  assert.equal(filterServices(claude, 'Google Calendar')[0].server, servers[2]);
  assert.equal(filterServices(claude, 'GitLab plugin')[0].server, servers[1]);
  assert.equal(filterServices(claude, 'GitLab Claude.ai')[0].server, servers[0]);
  assert.ok(claude.every(g => !g.reads.length));
  const twins = [tool, { ...tool, tool: 'bugx.list_tasks' }];
  const [bugx] = widgetServices({ provider: 'codex', servers: ['apps'], tools: twins });
  assert.equal(new Set(bugx.reads.map(r => r.label)).size, 2);
  const grants = ['Harbor', 'Grove'].map(server => ({ ...tool, server, provider: 'hub' as const, service: 'gmail' as const, fingerprint: server }));
  const [gmail] = widgetServices({ provider: 'hub', servers: grants.map(g => g.server), tools: grants });
  assert.deepEqual(gmail.reads.map(r => r.tool.fingerprint), ['Grove', 'Harbor']);
});

test('a new widget suggests only the requested service from the current project’s saved grants', async () => {
  const gmail = { ...other, provider: 'hub' as const, server: 'Work', tool: 'inbox_metadata', description: 'Gmail · Jira team · Manual refresh only' };
  const gitlab = { ...tool, provider: 'hub' as const, server: 'Builds', tool: 'gitlab_list_work_items' };
  const inventory: WidgetInventory = { provider: 'hub', tools: [gmail, gitlab], servers: ['Work', 'Builds'] };
  const signal = new AbortController().signal;
  const calls: string[] = [];
  const list = async (project: string, provider: 'hub', received: AbortSignal) => {
    assert.equal(received, signal);
    calls.push(project + '/' + provider);
    return project === place.id ? inventory : { ...inventory, tools: [] };
  };
  const suggest = (ask: string, project = place.id) => savedWidgetPreference(project, ask, signal, list);
  for (const ask of ['Gmail via Claude Code', 'Gmail in Codex', 'Gmail under Cursor', 'Tools hub for Gmail', 'direct Gmail',
    'Gmail and GitLab tasks', 'List my tasks', 'Track tasks from RocketDesk', 'Track GitLabMirror']) {
    assert.equal(await suggest(ask), undefined);
  }
  assert.deepEqual(calls, []);
  assert.equal((await suggest('Count unread Gmail messages'))?.tool, gmail);
  assert.equal((await suggest('Open tasks from GitLab'))?.tool, gitlab);
  assert.equal(await suggest('Open tasks from GitLab', 'another'), undefined);
  assert.equal(await suggest('Show Jira issues'), undefined);
  assert.deepEqual(calls, ['harbor/hub', 'harbor/hub', 'another/hub', 'harbor/hub']);
});

test('ambiguous, unavailable or late widget preferences never replace a manual choice', async () => {
  const hub = { ...tool, provider: 'hub' as const, tool: 'searchJiraIssues' };
  const inventory: WidgetInventory = { provider: 'hub', tools: [hub], servers: ['apps'] };
  const controller = new AbortController();
  const suggest = (list: () => Promise<WidgetInventory>) => savedWidgetPreference(place.id, 'Jira tasks', controller.signal, list);
  assert.equal(await suggest(async () => ({ ...inventory, tools: [hub, { ...hub, fingerprint: 'other' }] })), undefined);
  assert.equal(await suggest(async () => ({ ...inventory, tools: [{ ...hub, callable: false }] })), undefined);
  assert.equal(await suggest(async () => ({ ...inventory, provider: 'codex' })), undefined);
  assert.equal((await suggest(async () => inventory))?.tool, hub);
  const pending = suggest(async () => inventory);
  controller.abort();
  assert.equal(await pending, undefined);
});

test('task setup honors service defaults and only identifies custom servers from exact project grants',async()=>{
  const hub={...tool,provider:'hub' as const,sourceServer:'rocketdesk.company.example',server:'Customer support',fingerprint:'abcd'};
  const saved={...hub,service:'jira' as const,fingerprint:'jira1'};
  const inventory:WidgetInventory={provider:'hub',tools:[hub,saved,{...saved,fingerprint:'jira2'}],servers:[]};
  const picks:string[]=[];
  const suggest=(ask:string)=>savedWidgetPreference(place.id,ask,new AbortController().signal,async()=>inventory,
    (host,service)=>picks.push(host+'-'+service),true);
  assert.equal((await suggest('Open tasks from RocketDesk'))?.tool,hub);
  assert.equal(await suggest('Open tasks from Rocket'),undefined);
  assert.equal(await suggest('Jira tasks'),undefined);
  inventory.defaults={jira:'jira1'};
  assert.equal((await suggest('Jira tasks'))?.tool,saved);
  inventory.defaults={jira:'codex'};
  assert.equal(await suggest('Jira tasks'),undefined);
  assert.deepEqual(picks,['codex-jira']);
  inventory.defaults={jira:'missing'};
  await assert.rejects(suggest('Jira tasks'));
});

test('tool form preserves typed inputs and exposes eligible scoping fields', () => {
  const fields = argumentFields({ required: ['project'], properties: { project: { type: 'string' }, limit: { type: 'integer' }, includeClosed: { type: 'boolean' }, filter: { type: 'object' } } });
  assert.deepEqual({ ...readArguments(fields, { project: 'HBR', includeClosed: 'false', limit: '0', filter: '{"teamId":15}' }) }, {
    project: 'HBR', includeClosed: false, limit: 0, filter: { teamId: 15 },
  });
  assert.throws(() => readArguments(fields, { limit: '3' }), /project/);
  assert.throws(() => readArguments(fields, { project: 'HBR', limit: '3.7' }), /integer/);
  const gmail = argumentFields({ properties: { labelIds: { type: 'array', items: {type:'string'} }, q: {anyOf:[{type:'string'}, {type:'null'}]} } });
  assert.deepEqual({ ...readArguments(gmail, {labelIds:'HARBOR\nTEAM',q:'label:harbor'}) }, {labelIds:['HARBOR','TEAM'],q:'label:harbor'});
  assert.deepEqual(scalarArguments({ page: 1, project: 0, filter: { teamId: 15 }, labelIds: ['Label_Harbor'] }), [
    { path: 'project', value: '0' }, { path: 'filter.teamId', value: '15' }, { path: 'labelIds', value: 'Label_Harbor' },
  ]);
  assert.equal(suggestedPath([{ path: 'id', kind: 'text', suggested: 'id' }, { path: 'key', kind: 'text', suggested: 'id' }], 'id'), '');
  assert.deepEqual(suggestedStatuses({ path: 'labels', kind: 'labels', values: ['unread', 'inbox', 'read'] }), { open: '', done: '' });
  assert.deepEqual(suggestedStatuses({ path: 'task.is_closed', kind: 'boolean' }), { open: 'false', done: 'true' });
  assert.deepEqual(suggestedStatuses({ path: 'status', kind: 'text', values: ['done', 'open', 'in progress'] }), { open: 'open\nin progress', done: 'done' });
  assert.deepEqual(statusLines('  In progress \n\n Open\nOpen'), ['In progress', 'Open']);
});

test('project connector widgets retain last success on read failure and make provider and destination visible', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { WidgetMaker } = await import('../ui/src/views/WidgetMaker');
  const { WidgetBody } = await import('../ui/src/views/Widget');
  const data = { kind: 'series' as const, chart: 'bars' as const, axis: 'category' as const, x: ['Open', 'Finished'], series: [{ key: 'tasks', label: 'Tasks', slot: 0, values: [0, 0] }], total: 0, unit: 'tasks' };
  const result = {spec, data, at: 10000, attemptedAt: 99999};
  const html = renderToStaticMarkup(createElement(WidgetBody, { r: { ...result, error: 'Reconnect BugX.' }, nav: { project() {}, thread() {} } }));
  assert.match(html, /last successful read/);
  assert.match(html, /Reconnect BugX/);
  assert.match(html, /Finished: 0 tasks/);
  assert.doesNotMatch(html, /Nothing in this window/);
  const props = { library: [], libraryChanged() {}, metrics: [], projects: [place], refresh: [0,5,15,60], close() {}, saved() {}, notify() {} };
  assert.match(renderToStaticMarkup(createElement(WidgetMaker, { ...props, place })), /Use a connected tool/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(WidgetMaker, props)), /Use a connected tool/);
  const form = renderToStaticMarkup(createElement(WidgetMaker, { ...props, place, start: {result} }));
  assert.match(form, /Edit task mapping/);
  assert.match(form, /bugx_list_tasks/);
  assert.match(form, /HBR/);
  assert.doesNotMatch(form, /every 5 min|Refine this widget/);
  assert.doesNotMatch(form, /disabled="">Save changes/);
});

test('source requests send only the intended binding, placement and proof of review', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { api } = await import('../ui/src/api');
  const requests: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    requests.push([path, init.method, JSON.parse(String(init.body))]);
    return new Response('{}', {status: 200});
  });
  await api.widgetTools(place.id, 'codex');
  await api.widgetTools(place.id, 'claude', undefined, true);
  await api.widgetSample(place.id, toolRef(tool), { project: 'HBR' });
  await api.widgetSave(spec, undefined, null, 'reviewed');
  await api.widgetSnapshotSample(place.id, [{id:1}]);
  await api.widgetSnapshotPreview(spec, [{id:1}]);
  assert.deepEqual(requests, [
    ['/api/widgets/tools', 'POST', { place: place.id, provider: 'codex' }],
    ['/api/widgets/tools', 'POST', { place: place.id, provider: 'claude', refresh: true }],
    ['/api/widgets/sample', 'POST', { place: place.id, tool: toolRef(tool), args: { project: 'HBR' } }],
    ['/api/widgets/save', 'POST', { spec, expected: null, receipt: 'reviewed' }],
    ['/api/widgets/snapshot-fields', 'POST', { place: place.id, payload: [{id:1}] }],
    ['/api/widgets/snapshot-preview', 'POST', { spec, payload: [{id:1}] }],
  ]);
});

test('manual imports validate the local file and open the same-project import editor on update', async t => {
  assert.throws(() => snapshotValue('invalid'), /valid JSON/);
  assert.throws(() => snapshotValue('"text"'), /records/);
  assert.throws(() => snapshotValue('é'.repeat(snapshotLimit / 2 + 1)), /256 KiB/);
  assert.deepEqual(snapshotValue('{"items":[]}'), { items: [] });
  const empty = { collections: [{path:'items', fields:[]}, {path:'other', fields:[]}] };
  assert.equal(withSavedFields(empty), empty);
  assert.deepEqual(withSavedFields(empty, spec.connector).collections.map(c => c.fields.map(f => f.path)), [['id','state'],[]]);
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { WidgetMaker } = await import('../ui/src/views/WidgetMaker');
  const { WidgetHead } = await import('../ui/src/views/Widget');
  const snap = { ...spec, connector: { ...spec.connector!, mode: 'snapshot' as const, tool: { ...toolRef(tool), provider: 'claude' as const, fingerprint: 'user-import' }, args: {}, scopePath: 'project', scopeArgPath: undefined } };
  const r = { spec: snap, at: 123, data: { kind: 'stat' as const, label: 'Tasks', value: '4' } };
  const head = renderToStaticMarkup(createElement(WidgetHead, { r, toggleTable() {}, refresh() {}, edit() {}, notify() {} }));
  assert.match(head, /Import update/);
  assert.doesNotMatch(head, />Refresh</);
  const props = { library: [], libraryChanged() {}, metrics: [], projects: [place], place, refresh: [0,15,60], close() {}, saved() {}, notify() {} };
  const edit = renderToStaticMarkup(createElement(WidgetMaker, { ...props, start: {result:r} }));
  assert.match(edit, /Manual snapshot/);
  assert.doesNotMatch(edit, /every hour/);
  const update = renderToStaticMarkup(createElement(WidgetMaker, { ...props, start: {result:r, importUpdate:true} }));
  assert.match(update, /Import a task snapshot/);
  assert.match(update, /bugx_list_tasks/);
  assert.match(update, /Paste JSON instead/);
  assert.match(update, /disabled="">Save changes/);
  assert.doesNotMatch(update, /Find tools/);
});
