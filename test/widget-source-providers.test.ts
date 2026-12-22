// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { discoverWidgetTools, callWidgetTool, codexInventory, readWidgetTaskCounts } from '../src/core/widget-sources/providers';
import { CodexSourceError } from '../src/core/widget-sources/provider-rpc';

const schema = { type: 'object', properties: { project: { type: 'string' }, limit: { type: 'integer', maximum: 40 } }, required: ['project'] };
const task = { name: 'list_tasks', description: 'Project tasks', inputSchema: schema, annotations: { readOnlyHint: true } };
function server(tools: object = { list_tasks: task }) { return { name: 'bugx', runtimeStatus: 'connected', tools, toolsError: null }; }

function fixture(t: TestContext) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'widget-tool-fixture-')));
  const bin = path.join(dir, 'host');
  const file = path.join(dir, 'scenario.json');
  const log = path.join(dir, 'calls.ndjson');
  writeFileSync(log, '');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('node:fs');
const scenario = JSON.parse(fs.readFileSync('scenario.json', 'utf8'));
const record = x => fs.appendFileSync('calls.ndjson',JSON.stringify(x)+'\\n');
const args = process.argv.slice(2);
record({args});
if (args[0] === 'mcp') { console.log(scenario.cli[args.join(' ')] || ''); process.exit(0); }
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const f=JSON.parse(line); record(f);
  if(f.id===undefined) return;
  const send = x => console.log(JSON.stringify(x));
  if (scenario.hang===f.method) return;
  if (scenario.ask===f.method) return send({id:'unrelated',method:'mcpServer/elicitation/request',params:{}});
  if (scenario.fail===f.method) return send({id:f.id,error:{code:scenario.errorCode ?? -32000,message:'Private server diagnostics redacted'}});
  if (scenario.oldProtocol && f.method==='configRequirements/read') return send({id:f.id,error:{code:-32601,message:'Method not found'}});
  const p = f.params;
  let result;
  switch(f.method) {
  case 'initialize': result={};break;
  case 'configRequirements/read': result=scenario.requirementsResult ?? {requirements:scenario.requirements ?? null};break;
  case 'thread/start': result={thread:{id:'scratch-1',ephemeral:!scenario.persist,cwd:p.cwd},cwd:p.cwd,
    approvalPolicy:scenario.policyEcho ?? p.approvalPolicy,sandbox:scenario.sandbox ?? {type:'readOnly'},
    ...(p.approvalsReviewer && !scenario.omitReviewer ? {approvalsReviewer:scenario.reviewerEcho ?? p.approvalsReviewer} : {})};break;
  case 'mcpServerStatus/list': result=scenario.pages?.[p.cursor||'first']||{data:scenario.servers,nextCursor:null};break;
  case 'mcpServer/tool/call': result=scenario.toolPages?.[p.arguments.cursor || 'first'] || scenario.result;break;
  default: return send({id:f.id,error:{message:'Unknown call'}});
  }
  send({id:f.id,result});
});`, { mode: 0o700 });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const set = (details: object = {}) => writeFileSync(file, JSON.stringify({
    servers: [server()], result: { structuredContent: { tasks: [{ id: '1', status: 'done' }] }, content: [] }, ...details,
  }));
  set();
  return { dir, bin, set, log: () => readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)),
    discover: (signal?: AbortSignal) => discoverWidgetTools('codex', dir, signal, bin) };
}

test('widget tool uses its own ephemeral connection and calls exactly the reviewed native read', async t => {
  const f = fixture(t);
  const catalog = await f.discover();
  assert.deepEqual(catalog.servers, ['bugx']);
  assert.equal(catalog.tools[0].callable, true);
  assert.match(catalog.tools[0].fingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(await callWidgetTool(catalog.tools[0], { project:'Q' }, f.dir, undefined, f.bin), {tasks:[{id:'1',status:'done'}]});
  const frames = f.log().filter(x => x.method);
  assert.deepEqual(frames.map(f => f.method), ['initialize','initialized','configRequirements/read','thread/start','mcpServerStatus/list',
    'initialize','initialized','configRequirements/read','thread/start','mcpServerStatus/list','mcpServer/tool/call']);
  assert.deepEqual(frames.at(-1).params, { threadId:'scratch-1',server:'bugx',tool:'list_tasks',arguments:{project:'Q'} });
  assert.deepEqual(frames[3].params, {cwd:f.dir,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'});
});

test('changed identity, authentication, unsafe tools and malformed filters are refused before execution', async t => {
  const f = fixture(t);
  const ref = (await f.discover()).tools[0];
  const read = (args: Record<string, unknown> = {project:'A'}) => callWidgetTool(ref, args, f.dir, undefined, f.bin);
  await assert.rejects(read({project:3}), /filters/i);
  await assert.rejects(read({project:'A',limit:41}), /filters/i);
  await assert.rejects(read({project:'A',unknown:'x'}), /filters/i);
  f.set({servers:[{ ...server(), runtimeStatus:'authenticationRequired' }]});
  await assert.rejects(read(), /connection/i);
  f.set({servers:[{...server(),httpOrigin:'https://different.example'}]});
  await assert.rejects(read(), /changed/i);
  for (const annotated of [{ ...task, annotations:{} }, { ...task, annotations:{readOnlyHint:true,destructiveHint:true} },
    { ...task, inputSchema:{type:'object',properties:{password:{type:'string'}}} }]) {
    f.set({servers:[server({list_tasks:annotated})]});
    assert.equal((await f.discover()).tools[0].callable, false);
    await assert.rejects(read());
  }
  f.set({servers:[server({ send_tasks:{...task,name:'send_tasks'},get_url:{...task,name:'get_url'} })]});
  assert.deepEqual((await f.discover()).tools.map(t => t.callable), [false,false]);
  assert.equal(f.log().filter(x=>x.method==='mcpServer/tool/call').length,0);
});

test('structured content and single JSON text are supported; host errors, prose, repeated cursors, approval and persistent threads fail closed', async t => {
  const f = fixture(t);
  const ref = (await f.discover()).tools[0];
  const read = () => callWidgetTool(ref, {project:'A'}, f.dir, undefined, f.bin);
  f.set({result:{content:[{type:'text',text:'[{"id":3}]'}]}});
  assert.deepEqual(await read(), [{id:3}]);
  for (const scenario of [
    {result:{content:[{type:'text',text:'I found two tasks.'}]}},
    {result:{isError:true,content:[{type:'text',text:'private result'}]}},
    {fail:'mcpServer/tool/call'}, {ask:'mcpServerStatus/list'}, {persist:true},
    {pages:{first:{data:[],nextCursor:'same'},same:{data:[],nextCursor:'same'}}},
  ]) {
    f.set(scenario);
    await assert.rejects(read(), (e:Error) => !/private/i.test(e.message) || e.message.includes('private, read-only source session'));
  }
  f.set({hang:'mcpServerStatus/list'});
  await assert.rejects(f.discover(AbortSignal.timeout(180)), /cancelled|timed out/i);
});

test('catalog-only hosts never accept a widget read or disclose connector targets', async t => {
  const f = fixture(t);
  f.set({cli:{'mcp list':'gmail: https://private.example/secret - ✔ Connected'}});
  const claude = await discoverWidgetTools('claude',f.dir,undefined,f.bin);
  assert.deepEqual(claude.servers,['gmail']);
  assert.equal(JSON.stringify(claude).includes('private.example'),false);
  f.set({cli:{'mcp list':"BugX Team: ready (your team's MCP allowlist for local agents)\nother: disabled",'mcp list-tools BugX Team':'Tools for BugX Team (1):\n- list_tasks (project)'}});
  const cursor = await discoverWidgetTools('cursor',f.dir,undefined,f.bin);
  assert.deepEqual(cursor.servers,['BugX Team','other']);
  assert.equal(cursor.tools[0].tool,'list_tasks');
  assert.equal(cursor.tools[0].callable,false);
  const before = f.log().length;
  await assert.rejects(callWidgetTool(cursor.tools[0],{},f.dir,undefined,f.bin),/cannot return verified/);
  assert.equal(f.log().length,before);
});


test('host discovery follows catalog pages and preserves the identities of namespaced tools', async t => {
  const f = fixture(t);
  const key = 'mcp__codex_apps__bugx__list_tasks';
  const declared = { ...task, name:key };
  f.set({pages:{first:{data:[{...server({}),name:'other'}],nextCursor:'next'},
    next:{data:[server({[key]:declared})],nextCursor:null}}});
  const ref = (await f.discover()).tools[0];
  assert.equal(ref.callable,true);
  assert.equal(ref.tool,key);
  const equivalent = { type:'object', required:['project'], properties:{limit:{maximum:40,type:'integer'},project:{type:'string'}} };
  f.set({servers:[server({[key]:{...declared,inputSchema:equivalent}})]});
  await callWidgetTool(ref,{project:'skiff'},f.dir,undefined,f.bin);
  assert.equal(f.log().at(-1).params.tool,key);
});


test('a task refresh reads every result page on one verified connection with only the cursor changed', async t => {
  const f = fixture(t);
  const inputSchema = { ...schema, properties: { ...schema.properties, cursor: { type:'string' } } };
  const servers = [server({ list_tasks:{ ...task, inputSchema } })];
  const toolPages = {
    first:{ structuredContent:{ items:[{id:'1',project:'Harbor',state:'Open'},{id:'1G',project:'Grove',state:'Open'}], nextCursor:'page-2' } },
    'page-2':{ structuredContent:{ items:[{id:'2',project:'Harbor',state:'Done'},{id:'3',project:'Harbor',state:'Open'}], nextCursor:null, complete:true } },
  };
  f.set({servers,toolPages});
  const ref = (await f.discover()).tools[0];
  const binding = { tool:ref, args:{project:'Harbor',limit:20}, rowsPath:'items', idPath:'id', statusPath:'state',
    scopePath:'project', scopeValue:'Harbor', openValues:['Open'], doneValues:['Done'] };
  const start = f.log().length;
  const counts = await readWidgetTaskCounts(binding, f.dir, undefined, f.bin);
  assert.deepEqual([counts.open,counts.done,counts.total],[2,1,3]);
  const frames = f.log().slice(start).filter(f => f.method);
  assert.deepEqual(frames.map(f => f.method), ['initialize','initialized','configRequirements/read','thread/start','mcpServerStatus/list','mcpServer/tool/call','mcpServer/tool/call']);
  assert.deepEqual(frames.slice(-2).map(f => f.params),[
    {threadId:'scratch-1',server:'bugx',tool:'list_tasks',arguments:{project:'Harbor',limit:20}},
    {threadId:'scratch-1',server:'bugx',tool:'list_tasks',arguments:{project:'Harbor',limit:20,cursor:'page-2'}},
  ]);
  assert.deepEqual(binding.args,{project:'Harbor',limit:20});
  const strict = { ...inputSchema, properties: { ...inputSchema.properties, cursor:{ type:'string',maxLength:3 } } };
  f.set({servers:[server({list_tasks:{ ...task,inputSchema:strict }})],toolPages});
  const changed = (await f.discover()).tools[0];
  const before = f.log().length;
  await assert.rejects(readWidgetTaskCounts({...binding,tool:changed}, f.dir, undefined, f.bin), /filter/);
  assert.equal(f.log().slice(before).filter(f => f.method === 'mcpServer/tool/call').length,1);
});

test('unsupported Slack descriptors never block eligible tools, even on refresh', async t => {
  const f = fixture(t);
  let deep: object = {};
  for (let n = 0; n < 32; n++) deep = { inner: deep };
  const edit = { name:'slack.slack_edit_message', annotations:{readOnlyHint:false}, inputSchema:deep };
  const read = { ...task, name:'slack.slack_read_channel' };
  const invalid = { ...task, name:'slack.slack_read_list', outputSchema:deep };
  const mail = { ...task, name:'gmail.list_messages' };
  for (const order of [[edit, read, invalid, mail], [mail, invalid, read, edit]]) {
    f.set({ servers:[server(Object.fromEntries(order.map(v => [v.name,v])))] });
    const {tools} = await f.discover();
    assert.deepEqual(tools.filter(x => x.callable).map(x => x.tool).sort(),[mail.name,read.name]);
    assert.ok(tools.filter(x => !x.callable).every(x => !x.fingerprint));
    await callWidgetTool(tools.find(x=>x.tool===read.name)!,{project:'Q'},f.dir,undefined,f.bin);
  }
  assert.ok(f.log().filter(x=>x.method==='mcpServer/tool/call').every(x=>x.params.tool===read.name));
});

test('Health uses the read-only Actions list method through the ephemeral Codex connection',async t=>{
  const {withCodexChecks}=await import('../src/core/widget-sources/providers');
  const {codexOptions}=await import('../src/core/health/routes');
  const f=fixture(t);
  const target={provider:'github',host:'github.com',project:'team/app',remote:'origin'};
  const str={type:'string'};
  const schema={type:'object',properties:{owner:str,repo:str,method:str,workflow_runs_filter:{type:'object',properties:{branch:str}}}};
  const name='actions_list';
  const entry={name,inputSchema:schema,annotations:{readOnlyHint:true}};
  const setup=(annotations:object)=>f.set({servers:[{name:'github',runtimeStatus:'connected',httpOrigin:'https://api.githubcopilot.com',tools:{
    actions_list:{...entry,annotations},actions_run_trigger:{...entry,name:'actions_run_trigger'}}}],result:{structuredContent:{workflow_runs:[]}}});
  setup(entry.annotations);
  await withCodexChecks(f.dir,async(tools,read)=>{
    assert.equal(tools.length,1);
    const [choice]=codexOptions(target,'release',tools);
    await assert.rejects(read(choice.tool,{...choice.args,method:'retry_run'}));
    assert.deepEqual(await read(choice.tool,choice.args),{workflow_runs:[]});
  },f.bin);
  setup({readOnlyHint:true,destructiveHint:true});
  await withCodexChecks(f.dir,async tools=>assert.equal(tools.length,0),f.bin);
  const calls=f.log().filter(x=>x.method==='mcpServer/tool/call');
  assert.equal(calls.length,1);
  assert.equal(calls[0].params.arguments.method,'list_workflow_runs');
});

test('Health discovers the GitHub app push read and keeps only the HTTP status from a rejected query', async t=>{
  const {withCodexChecks,CheckReadError}=await import('../src/core/widget-sources/providers');
  const {codexOptions}=await import('../src/core/health/routes');
  const f=fixture(t);
  const target={provider:'github',host:'github.com',project:'team/app',remote:'origin'};
  const str={type:'string'};
  const schema={type:'object',properties:{repo_full_name:str,commit_sha:str,event:str},required:['repo_full_name','commit_sha']};
  const name='github.fetch_commit_workflow_runs';
  const entry={name,inputSchema:schema,annotations:{readOnlyHint:true,destructiveHint:false}};
  const write='github.rerun_failed_workflow_run_jobs';
  f.set({servers:[{name:'codex_apps',runtimeStatus:'connected',tools:{[name]:entry,[write]:{...entry,name:write}}}],
    result:{isError:true,structuredContent:{error:'private details',error_data:{status:'404'}}}});
  await withCodexChecks(f.dir,async(tools,read)=>{
    assert.deepEqual(tools.map(x=>x.tool),[name]);
    const [choice]=codexOptions(target,'release',tools,'a'.repeat(40));
    await assert.rejects(read(choice.tool,choice.args), (e:unknown)=>e instanceof CheckReadError && e.status===404 && !e.message.includes('private'));
  },f.bin);
  assert.deepEqual(f.log().filter(x=>x.method==='mcpServer/tool/call').map(x=>x.params.arguments),
    [{repo_full_name:'team/app',commit_sha:'a'.repeat(40),event:'push'}]);
});

test('managed requirements select a permitted policy while every source thread stays private and read-only', async t => {
  const f = fixture(t);
  for (const [allowed, expected] of [
    [['untrusted', 'on-request', 'never'], 'never'],
    [['untrusted', 'on-request'], 'on-request'],
    [['untrusted'], 'untrusted'],
  ] as const) {
    f.set({requirements:{allowedApprovalPolicies:allowed,allowedSandboxModes:['read-only','workspace-write']}});
    assert.equal((await f.discover()).tools[0].callable,true);
    const start = f.log().filter(frame => frame.method === 'thread/start').at(-1).params;
    assert.deepEqual(start,{cwd:f.dir,ephemeral:true,approvalPolicy:expected,sandbox:'read-only',
      ...(expected === 'never' ? {} : {approvalsReviewer:'user'})});
  }
  f.set({requirements:{allowedApprovalPolicies:['on-request']},omitReviewer:true});
  assert.equal((await f.discover()).tools[0].callable,true);
  assert.equal(f.log().filter(frame => frame.method === 'thread/start').at(-1).params.approvalsReviewer,'user');
  assert.equal(f.log().some(frame => frame.method === 'mcpServer/tool/call'),false);
});

test('only an unsupported requirements method permits the older never-policy path', async t => {
  const f = fixture(t);
  f.set({oldProtocol:true});
  assert.equal((await f.discover()).tools[0].callable,true);
  const starts = () => f.log().filter(frame => frame.method === 'thread/start').length;
  const before = starts();
  for (const scenario of [
    {fail:'configRequirements/read',errorCode:-32000},
    {requirementsResult:{}},
    {requirements:{allowedApprovalPolicies:[]}},
    {requirements:{allowedApprovalPolicies:['unknown']}},
    {requirements:{allowedSandboxModes:['workspace-write']}},
    {requirements:{allowLocal:false}},
  ]) {
    f.set(scenario);
    await assert.rejects(f.discover(), error => error instanceof CodexSourceError &&
      ['rejected','protocol','policy'].includes(error.kind) && !/Private server diagnostics/.test(error.message));
    assert.equal(starts(),before);
  }
});

test('managed policies never accept host approvals, widened sandboxes or automatic reviewers', async t => {
  const f = fixture(t);
  const requirements = {allowedApprovalPolicies:['on-request']};
  for (const change of [
    {reviewerEcho:'auto_review'}, {policyEcho:'never'}, {sandbox:{type:'workspaceWrite'}},
    {sandbox:{type:'readOnly',networkAccess:true}}, {sandbox:{type:'readOnly',networkAccess:'enabled'}},
    {ask:'mcpServerStatus/list'},
  ]) {
    f.set({requirements,...change});
    await assert.rejects(f.discover(), error => error instanceof CodexSourceError && ['policy','approval'].includes(error.kind));
  }
  assert.equal(f.log().some(frame => frame.result || frame.method === 'mcpServer/tool/call'),false);
});

test('slow MCP startup is awaited on one thread beyond the former 2.5-second cutoff', async () => {
  let elapsed = 0, requests = 0;
  const inventory = await codexInventory(async (method, params) => {
    assert.equal(method,'mcpServerStatus/list');assert.equal(params.threadId,'private-fixture');requests++;
    return {data:[{...server(),runtimeStatus:elapsed < 4000 ? 'starting' : 'connected'}]};
  },'private-fixture',new AbortController().signal,undefined,undefined,{
    now:()=>elapsed,pause:async ms=>{elapsed+=ms;},
  });
  assert.equal(elapsed,4000);assert.equal(requests,5);
  assert.equal(inventory.complete,true);assert.equal(inventory.tools[0].callable,true);
});

test('a startup deadline returns explicit partial state with readable tools retained, and cancellation stops polling', async () => {
  let elapsed = 0;
  const inventory = await codexInventory(async () => ({data:[server(),{name:'slow',runtimeStatus:'starting',tools:{}}]}),
    'private-fixture',new AbortController().signal,undefined,undefined,{now:()=>elapsed,pause:async ms=>{elapsed+=ms;}});
  assert.equal(elapsed,20_000);assert.equal(inventory.complete,false);
  assert.equal(inventory.tools[0].callable,true);assert.match(inventory.message!,/starting/);
  const controller = new AbortController();let requests = 0;
  await assert.rejects(codexInventory(async () => {requests++;return {data:[{name:'slow',runtimeStatus:'starting'}]};},
    'private-fixture',controller.signal,undefined,undefined,{now:()=>0,pause:async()=>{controller.abort();}}),
    error=>error instanceof CodexSourceError && error.kind==='timeout');
  assert.equal(requests,1);
});

test('incomplete catalogs share an in-flight lookup but never hide a later recovered connection in cache', async () => {
  const {readCatalog} = await import('../src/core/follow/connected');
  let finish: (inventory: import('../src/core/widget-sources/providers').WidgetInventory) => void = () => {};
  let calls = 0;
  const root = '/fixture/incomplete-catalog';
  const discover = async () => {
    calls++;
    if (calls === 1) return new Promise<import('../src/core/widget-sources/providers').WidgetInventory>(resolve=>{finish=resolve;});
    return {provider:'codex' as const,servers:['codex_apps'],complete:true,tools:[{provider:'codex' as const,server:'codex_apps',tool:'slack.slack_read_channel',
      fingerprint:'fixture',description:'',inputSchema:{},callable:true}]};
  };
  const first = readCatalog(root,false,discover), shared = readCatalog(root,false,discover);
  assert.equal(first,shared);assert.equal(calls,1);
  finish({provider:'codex',servers:['codex_apps'],tools:[],complete:false,message:'Still starting'});
  assert.equal((await first).complete,false);
  const recovered = readCatalog(root,false,discover);
  assert.deepEqual((await recovered).services,['slack']);assert.equal(calls,2);
  assert.equal(readCatalog(root,false,discover),recovered);
});
