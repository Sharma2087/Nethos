// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Session, Snapshot } from '../src/core/types';
import type { Engine } from '../src/core/engine';

const root = realpathSync(mkdtempSync(path.join(tmpdir(),'ci-')));
process.env.NETHOS_CLAUDE_HOME = root;
process.env.NETHOS_DATA = path.join(root,'data');
process.env.NETHOS_NO_SECRETS = '1';
const dir = path.join(root,'sessions');
mkdirSync(dir);
test.after(()=>rmSync(root,{recursive:true,force:true}));

async function fixture(t: TestContext) {
  const { ClaudeInbox } = await import('../src/core/coord/claude-inbox');
  const nativeId = randomUUID();
  const file = path.join(root,'test.sock');
  const cwd = root;
  const registry = path.join(dir,process.pid+'.json');
  const transcriptPath = path.join(root,nativeId+'.jsonl');
  const now = Date.now();
  const s:Session = {id:'claude:'+nativeId, nativeId, title:'Fixture', tool:'claude', live:true,
    kind:'main', projectId:'sample', cwd,updatedAt:now,transcriptPath,
    status:{status:'needs-you',reason:'question',strength:'single',seenAt:now,since:now,sources:[]}};
  const row = {pid:process.pid,sessionId:nativeId,messagingSocketPath:file,startedAt:now,peerProtocol:1,status:'idle',cwd};
  const save = (patch:Record<string,unknown>={})=>writeFileSync(registry,JSON.stringify({...row,...patch}),{mode:0o600});
  save();
  writeFileSync(transcriptPath,JSON.stringify({sessionId:nativeId,type:'assistant',message:{role:'assistant',content:'Which test?'},timestamp:new Date(now).toISOString()})+'\n');
  const messages:string[]=[];
  const server=createServer(conn=>{
    conn.setEncoding('utf8');
    let chunk='';
    conn.on('data',line=>{chunk+=line;});
    conn.on('end',()=>{if (chunk) messages.push(chunk);});
  });
  server.listen(file);
  await once(server,'listening');
  t.after(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));});
  const inbox=new ClaudeInbox(undefined,async(pid,endpoint)=>pid===process.pid && endpoint===file);
  return {s,messages,inbox,save,ClaudeInbox};
}

test('one native frame goes to one local session and ordinary edits survive',async t=>{
  const {s,inbox,messages,ClaudeInbox} = await fixture(t);
  const id=await inbox.target(s);
  assert.ok(id);
  // On macOS check the real ownership probe against this fixture's process alone.
  if (process.platform==='darwin') assert.equal(await new ClaudeInbox().target(s),id);
  const answer='Check "legacy"\nAlso run UI tests.';
  await inbox.send(s,id,answer,()=>{});
  await new Promise(r=>setTimeout(r,20));
  assert.deepEqual(messages,[JSON.stringify({type:'user',message:{role:'user',content:answer}})+'\n']);
});

test('stale destination, ambiguity, disabled protocol, approval and changed checkout all fail closed',async t=>{
  const {s,inbox,messages,save,ClaudeInbox} = await fixture(t);
  const id=await inbox.target(s);
  assert.ok(id);
  for (const patch of [{status:'busy'},{status:'waiting'},{waitingFor:'approval'},{peerProtocol:2},
      {cwd:dir},{sessionId:randomUUID()},{messagingSocketPath:s.transcriptPath},{pid:0}]) {
    save(patch);
    assert.equal(await inbox.target(s),undefined);
  }
  save({startedAt:Date.now()+5000});
  await assert.rejects(inbox.send(s,id,'No',()=>{}),/changed/);
  save();
  for (const patch of [{waiting:'permission'},{reportedBranch:'other',branch:'main'},{kind:'side' as const},{busy:true},{closed:true}])
    assert.equal(await inbox.target({...s,...patch}),undefined);
  const unreachable = new ClaudeInbox(undefined,async()=>false);
  assert.equal(await unreachable.target(s),undefined);
  await assert.rejects(inbox.send(s,id,'No',()=>{throw Error('different editor');}),/different editor/);
  const duplicate = path.join(dir,'duplicate.json');
  writeFileSync(duplicate,JSON.stringify({pid:process.pid,sessionId:s.nativeId}));
  try { assert.equal(await inbox.target(s),undefined); } finally { rmSync(duplicate); }
  assert.equal(messages.length,0);
});

test('coordinator rechecks the thread, keeps the conversation open and waits for matching transcript evidence',async t=>{
  const {s,inbox,messages,save} = await fixture(t);
  const {Coordinator} = await import('../src/core/coord');
  const {claudeSource}=await import('../src/core/sources/claude');
  const previous = claudeSource.turn;
  claudeSource.turn = async()=>({open:false,reply:'Which test?',endedAt:s.updatedAt});
  t.after(()=>{claudeSource.turn=previous;});
  const project={id:'sample',slug:'sample',name:'Test',root,branches:[],sessionIds:[s.id],worktrees:[],remotes:[]};
  const snapshot={sessions:[s],projects:[project],generatedAt:Date.now(),sources:[]} as unknown as Snapshot;
  const refresh=t.mock.fn(async()=>snapshot);
  const engine={snapshot,settings:{coord:{send:true,lookbackDays:5}},current:async()=>snapshot,rescan:async()=>snapshot,refresh} as unknown as Engine;
  const coord=new Coordinator(engine,inbox);
  await coord.checkClaude(s.id);
  assert.equal(refresh.mock.callCount(),0);
  const {deliver}=await coord.thread(s.id);
  const {sendTarget,claudeInbox}=deliver;
  assert.ok(claudeInbox && sendTarget && !deliver.send.ok);
  const attempt=randomUUID();
  const dispatch=()=>coord.messageClaude(s.id,sendTarget,claudeInbox,'User answer',attempt,()=>{});
  engine.settings.coord.send=false;
  await assert.rejects(dispatch(),/Review/);
  engine.settings.coord.send=true;
  await dispatch();
  await assert.rejects(dispatch(),/Already submitted/);
  assert.deepEqual((await coord.thread(s.id)).deliver.claudeReceipt,{attempt,recorded:false});
  appendFileSync(s.transcriptPath!,JSON.stringify({type:'user',sessionId:s.nativeId,message:{role:'user',content:'User answer'},timestamp:new Date().toISOString()})+'\n');
  assert.deepEqual((await coord.thread(s.id)).deliver.claudeReceipt,{attempt,recorded:true});
  assert.equal(messages.length,1);
  save({status:'waiting'});
  await coord.checkClaude(s.id);
  assert.equal(refresh.mock.callCount(),1);
});

test('window API discovers a restarted Claude inbox, rejects a stale handle, and never repeats a POST', {skip:process.platform!=='darwin'},async t=>{
  const {s,save,messages} = await fixture(t);
  const {startServer} = await import('../src/server');
  const {Engine} = await import('../src/core/engine');
  const {Follower} = await import('../src/core/follow');
  const {saveSettings,DEFAULT_SETTINGS} = await import('../src/core/settings');
  saveSettings({...DEFAULT_SETTINGS,refreshSeconds:0,coord:{...DEFAULT_SETTINGS.coord,send:true,autoDraft:false},
    sources:{claude:false,codex:false,cursor:false},memory:{autoTidy:false}});
  const project={id:'sample',slug:'sample',name:'Test',root,branches:[],sessionIds:[s.id],worktrees:[],remotes:[]};
  const snapshot={sessions:[s],projects:[project],generatedAt:Date.now(),sources:[]} as unknown as Snapshot;
  t.mock.method(Engine.prototype,'start',()=>{});
  t.mock.method(Follower.prototype,'start',()=>{});
  t.mock.method(Engine.prototype,'current',async()=>snapshot);
  t.mock.method(Engine.prototype,'rescan',async function(this:Engine){return this.snapshot=snapshot;});
  const server=await startServer({port:0,uiDir:root});
  t.after(()=>server.close());
  const window=randomUUID();
  const request=(endpoint:string,body?:unknown,token=server.token)=>fetch('http://127.0.0.1:'+server.port+'/api/thread'+endpoint,{
    headers:{'x-nethos-token':token,'x-nethos-window':window,'content-type':'application/json'},
    method:body?'POST':'GET',body:body ? JSON.stringify(body):undefined,
  });
  const query='?id='+encodeURIComponent(s.id);
  const current=async()=> (await (await request(query)).json()).deliver;
  const availability=async()=> (await (await request('/availability'+query)).json()).version;
  const before=await current();
  assert.ok(before.claudeInbox && before.sendTarget);
  const version=await availability();
  save({startedAt:s.updatedAt+500});
  assert.notEqual(await availability(),version);
  const body={thread:s.id,target:before.sendTarget,inbox:before.claudeInbox,text:'Sample only',attempt:randomUUID()};
  assert.equal((await request('/claude-inbox',body,'wrong')).status,401);
  assert.equal((await request('/claude-inbox',body)).status,409);
  assert.equal(messages.length,0);
  const after=await current();
  assert.equal(after.sendTarget,before.sendTarget);
  const submit={...body,attempt:randomUUID(),inbox:after.claudeInbox};
  const result=await request('/claude-inbox',submit);
  assert.deepEqual(await result.json(),{submitted:true});
  assert.equal((await request('/claude-inbox',submit)).status,409);
  assert.equal(messages.length,1);
  assert.deepEqual((await current()).claudeReceipt,{attempt:submit.attempt,recorded:false});
});
