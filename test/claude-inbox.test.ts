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

async function coordinatorFixture(t:TestContext) {
  const setup = await fixture(t);
  const {s,inbox} = setup;
  const {Coordinator} = await import('../src/core/coord');
  const project={id:'sample',slug:s.nativeId,name:'Test',root,branches:[],sessionIds:[s.id],worktrees:[],remotes:[],
    commonDir:'',baseBranch:'main',signals:[],lastActivityAt:s.updatedAt};
  const snapshot={sessions:[s],projects:[project],generatedAt:Date.now(),sources:[]} as unknown as Snapshot;
  const refresh=t.mock.fn(async()=>snapshot);
  const engine={snapshot,settings:{coord:{send:true,lookbackDays:5,autoDraft:false}},current:async()=>snapshot,
    rescan:async()=>snapshot,work:async()=>undefined,refresh} as unknown as Engine;
  return {...setup,coord:new Coordinator(engine,inbox),engine,refresh,project,snapshot};
}

test('coordinator rechecks the thread, keeps the conversation open and waits for matching transcript evidence',async t=>{
  const {s,coord,messages,save,engine,refresh} = await coordinatorFixture(t);
  const {claudeSource}=await import('../src/core/sources/claude');
  const previous = claudeSource.turn;
  claudeSource.turn = async()=>({open:false,reply:'Which test?',endedAt:s.updatedAt});
  t.after(()=>{claudeSource.turn=previous;});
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

test('Claude inbox progress follows the open conversation ahead of the project scan and releases the next question',async t=>{
  const {s,coord,project,snapshot,refresh,messages}=await coordinatorFixture(t);
  const {confirmedRequest}=await import('../src/core/coord/request-state');
  const transcript=s.transcriptPath!;
  const add=(at:number,type:string,content:unknown,extra={})=>appendFileSync(transcript,JSON.stringify({
    sessionId:s.nativeId,timestamp:new Date(at).toISOString(),type,message:{role:type,content},...extra,
  })+'\n');
  const get=()=>coord.thread(s.id);
  const current=async()=>{
    const {threads,items}=await coord.view(project.id);
    const thread=threads.find(row=>row.id===s.id)!;
    return {thread,needsYou:confirmedRequest(thread,Date.now(),items.find(row=>row.id===thread.item))};
  };
  const before=s.updatedAt;
  writeFileSync(transcript,'');
  add(before-120_000,'user','Check the cache.');
  add(before-100,'assistant',[
    {type:'text',text:'The test suites are ready.'},
    {type:'tool_use',id:'wrap',name:'mcp__ccd_turn__wrap_up',input:{ask:'Which suite?',actions:[{label:'Cache'},{label:'UI'}]}},
  ]);
  add(before,'system',[],{subtype:'turn_duration'});
  await coord.observe(snapshot,project);
  assert.equal((await current()).needsYou,true);
  const original=await get();
  assert.equal(original.question?.text,'Which suite?');
  const {sendTarget,claudeInbox}=original.deliver;
  assert.ok(sendTarget && claudeInbox);
  const attempt=randomUUID(), answer='Run the cache suite.';
  const changed=t.mock.fn();
  coord.on('changed',changed);
  await coord.messageClaude(s.id,sendTarget,claudeInbox,answer,attempt,()=>{});
  assert.ok(changed.mock.calls.some(call=>call.arguments[0]===project.id));
  assert.equal((await get()).claudeDelivery?.state,'submitted');
  const submitted=await current();
  assert.equal(submitted.thread.awaitingReceipt,true);
  assert.equal(submitted.thread.claudeDelivery?.state,'submitted');
  assert.equal(submitted.needsYou,false);
  const version=await coord.checkAvailability(s.id);
  assert.equal(await coord.checkAvailability(s.id),version);
  const at=Date.now()+1;
  t.mock.method(Date,'now',()=>at+100);
  add(at,'user','<cross-session-message from="Nethos">'+answer+'</cross-session-message>',{isMeta:true});
  assert.notEqual(await coord.checkAvailability(s.id),version);
  const received=await get();
  assert.deepEqual(received.deliver.claudeReceipt,{attempt,recorded:true});
  assert.equal(received.claudeProgress?.state,'received');
  assert.equal(received.claudeProgress?.at,at);
  assert.deepEqual(received.messages.filter(m=>m.who==='you' && m.text===answer),[{who:'you',text:answer,at}]);
  assert.equal(received.question,undefined);
  add(at+1,'assistant',[
    {type:'thinking',thinking:'private-thinking'},
    {type:'tool_use',name:'Bash',id:'test',input:{command:'private-command'}},
  ]);
  const working=await get();
  assert.equal(working.phase,'working');
  assert.equal(working.claudeProgress?.activity,'command');
  assert.equal(working.item,undefined);
  assert.doesNotMatch(JSON.stringify(working),/private-thinking|private-command/);
  add(at+2,'user',[{type:'tool_result',tool_use_id:'test',content:'private-output'}]);
  add(at+3,'assistant',[{type:'text',text:'All cache tests passed.'}]);
  add(at+4,'system',[],{subtype:'turn_duration'});
  const done=await get();
  assert.equal(done.phase,'finished');
  assert.equal(done.claudeProgress?.state,'completed');
  assert.equal(done.reply,'All cache tests passed.');
  assert.equal(done.question,undefined);
  assert.doesNotMatch(JSON.stringify(done),/private-output/);
  assert.equal(s.updatedAt,before);
  assert.equal(refresh.mock.callCount(),0);
  add(at+5,'assistant',[{type:'tool_use',id:'next',name:'AskUserQuestion',input:{
    questions:[{question:'Which report format?',options:[{label:'Text'},{label:'JSON'}]}],
  }}]);
  const next=await get();
  assert.equal(next.phase,'asked');
  assert.equal(next.question?.text,'Which report format?');
  assert.notEqual(next.item?.id,original.item?.id);
  assert.equal(next.deliver.claudeInbox,undefined);
  await assert.rejects(coord.messageClaude(s.id,sendTarget,claudeInbox,'JSON',randomUUID(),()=>{}),/open question/);
  s.updatedAt=at+5;
  await coord.observe(snapshot,project);
  const updated=await current();
  assert.equal(updated.needsYou,true);
  assert.ok(!updated.thread.awaitingReceipt && !updated.thread.claudeDelivery);
  assert.equal(messages.length,1);
});

test('busy alone never acknowledges a send, but a late exact receipt can confirm it after the scan advances',async t=>{
  const {s,coord,project,snapshot}=await coordinatorFixture(t);
  await coord.observe(snapshot,project);
  const {sendTarget,claudeInbox}=(await coord.thread(s.id)).deliver;
  assert.ok(sendTarget && claudeInbox);
  const attempt=randomUUID();
  await coord.messageClaude(s.id,sendTarget,claudeInbox,'Use cache.',attempt,()=>{});
  let now=Date.now()+95_000;
  t.mock.method(Date,'now',()=>now);
  s.busy=true;
  s.status={...s.status!,seenAt:now,status:'working'};
  const busy=await coord.thread(s.id);
  assert.equal(busy.claudeDelivery?.state,'active');
  assert.deepEqual(busy.deliver.claudeReceipt,{attempt,recorded:false});
  s.updatedAt=++now;
  appendFileSync(s.transcriptPath!,JSON.stringify({type:'user',sessionId:s.nativeId,
    timestamp:new Date(now).toISOString(),message:{role:'user',content:'Use cache.'}})+'\n');
  const late=await coord.thread(s.id);
  assert.deepEqual(late.deliver.claudeReceipt,{attempt,recorded:true});
  assert.equal(late.claudeProgress?.state,'received');
  s.status.seenAt=++now;
  assert.equal((await coord.thread(s.id)).claudeProgress?.state,'working');
  s.cwd+='/different';
  assert.equal((await coord.thread(s.id)).deliver.claudeReceipt,undefined);
});

test('an expired Claude write never hides a question indefinitely when scans stop',async t=>{
  const {s,coord,project,snapshot}=await coordinatorFixture(t);
  await coord.observe(snapshot,project);
  const {sendTarget,claudeInbox}=(await coord.thread(s.id)).deliver;
  assert.ok(claudeInbox && sendTarget);
  await coord.messageClaude(s.id,sendTarget,claudeInbox,'Cache',randomUUID(),()=>{});
  const current=()=>coord.threadsEverywhere().get(project.id)![0];
  assert.equal(current().claudeDelivery?.state,'submitted');
  const later=Date.now()+11*60_000;
  t.mock.method(Date,'now',()=>later);
  assert.equal(current().claudeDelivery,undefined);
  assert.equal(current().awaitingReceipt,undefined);
  assert.equal((await coord.view(project.id)).threads[0].claudeDelivery,undefined);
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
