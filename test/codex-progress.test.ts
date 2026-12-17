// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Engine } from '../src/core/engine';
import type { Session, Snapshot } from '../src/core/types';
import type { ThreadDetail } from '../src/core/coord/types';
import { codexConversation, readCodexConversation } from '../src/core/sources/codex';
import { codexFeedback } from '../ui/src/codexDisplay';
import { codexInputHash, recordedReply, previousThreadMessages } from '../ui/src/threadMessaging';

const now = Date.now() - 1000;
const event = (type:string, offset:number, fields = {}) => ({
  type:'event_msg', timestamp:new Date(now + offset).toISOString(), payload:{type,...fields},
});
const item = (type:string, offset:number, fields = {}) => ({
  type:'response_item', timestamp:new Date(now + offset).toISOString(), payload:{type,...fields},
});
const ask = (text:string, at:number) => item('message',at,{role:'user',content:[{type:'input_text',text}]});
const pending = {kind:'codex' as const, started:now, text:'Check the build', revision:3};
const record = (row:unknown) => JSON.stringify(row) + '\n';

test('the open reader follows the same rollout through a full turn while the project scan stays unchanged',async t=>{
  const root = mkdtempSync(path.join(tmpdir(),'nt-progress-'));
  process.env.NETHOS_DATA = root;
  const { Coordinator } = await import('../src/core/coord');
  const transcriptPath = path.join(root,'rollout.jsonl');
  const updatedAt = now - 7*3600_000;
  const s:Session = {tool:'codex',kind:'main',nativeId:'relay',id:'codex:relay',title:'Build',
    projectId:'fixture',updatedAt,transcriptPath,cwd:root,live:true,
    status:{status:'handed-back',seenAt:now,since:updatedAt,reason:'Turn ended',sources:[],strength:'single'}};
  const project = {id:'fixture',name:'Fixture',slug:'fixture',root,branches:[],sessionIds:[s.id],worktrees:[],remotes:[]};
  const snapshot = {sessions:[s],projects:[project],generatedAt:now,sources:[]} as unknown as Snapshot;
  const refresh = t.mock.fn(async()=>snapshot);
  const engine = {snapshot,settings:{coord:{send:false,lookbackDays:7}},current:async()=>snapshot,refresh} as unknown as Engine;
  const coord = new Coordinator(engine);
  const get = () => coord.thread(s.id);
  const add = (row:unknown) => appendFileSync(transcriptPath,record(row));
  writeFileSync(transcriptPath,record(ask('Prior',-10000))+record(event('task_complete',-9000,{last_agent_message:'Old reply'})));
  assert.equal((await get()).reply,'Old reply');
  const version = await coord.checkAvailability(s.id);
  assert.equal(await coord.checkAvailability(s.id),version);
  const submission = {...pending,codexHash:await codexInputHash(pending.text)};
  assert.equal(codexFeedback(await get(),now,submission)?.label,'Waiting for pickup');
  add(ask(pending.text,5));
  assert.notEqual(await coord.checkAvailability(s.id),version);
  const received = await get();
  assert.equal(received.reply,undefined);
  assert.equal(received.replyAt,undefined);
  assert.equal(received.session.updatedAt,updatedAt);
  assert.equal(recordedReply(received,submission),true);
  assert.equal(previousThreadMessages(received).at(-1)?.codexHash,submission.codexHash);
  assert.equal(codexFeedback(received,now+10)?.label,'Received');
  add(event('task_started',15,{turn_id:'turn2'}));
  add(item('function_call',25,{name:'exec_command',call_id:'command',arguments:'command-fixture-secret'}));
  const working = await get();
  assert.equal(working.phase,'working');
  assert.equal(working.reply,undefined);
  assert.equal(codexFeedback(working,now+30)?.inline,'Running a command');
  assert.ok(!JSON.stringify(working).includes('command-fixture-secret'));
  add(item('function_call_output',40,{call_id:'command',output:'private'}));
  assert.equal(codexFeedback(await get(),now+45)?.inline,'Working');
  add(event('task_complete',50,{turn_id:'turn2',last_agent_message:'Build passed.'}));
  const done = await get();
  assert.equal(done.phase,'finished');
  assert.equal(done.reply,'Build passed.');
  assert.equal(done.replyAt,now+50);
  assert.equal(codexFeedback(done,now+55)?.label,'Finished turn');
  writeFileSync(transcriptPath,record({type:'session_meta',payload:{id:'different'}})+record(ask('Unrelated',60)));
  const offline = await get();
  assert.equal(codexFeedback(offline,now+65)?.label,'Reconnecting');
  assert.equal(offline.lastAsk,undefined);
  assert.equal(offline.deliver.codexQueue,undefined);
  writeFileSync(transcriptPath,record({type:'session_meta',payload:{id:'relay'}})+record(ask('Restored',70)));
  assert.equal(codexFeedback(await get(),now+75)?.label,'Received');
  assert.equal(refresh.mock.callCount(),0);
  assert.equal(s.status?.status,'handed-back');
});

test('long and formatted prompts match the exact original text and time, even with a later follow-up', async()=>{
  const text = '<code>check</code>' + 'x'.repeat(12000);
  const codexHash = await codexInputHash(text);
  assert.ok(codexHash);
  const request = {...pending,text,codexHash};
  const rows = [ask(text,-1),ask('check'+'x'.repeat(12000),1)];
  const detail = () => ({messages:codexConversation(rows,true).messages.map(m=>({...m,text:m.text.slice(0,8000)}))});
  assert.equal(recordedReply(detail(),request),false);
  rows.push(ask(text,2),ask('Another request',3));
  assert.equal(recordedReply(detail(),request),true);
});

test('task start before input, duplicate user events, injected context, other turns and hidden reasoning',()=>{
  const events = [event('task_started',0,{turn_id:'A'}), ask('<environment_context>data</environment_context>',1),
    ask('Build',2), event('user_message',3,{message:'Build'}), item('reasoning',5,{content:'excluded'}),
    event('task_complete',7,{turn_id:'B',last_agent_message:'unrelated'})];
  const state = codexConversation(events);
  assert.deepEqual(state.progress,{state:'working',at:now+2});
  assert.deepEqual(state.messages,[{who:'you',text:'Build',at:now+2}]);
  const aborted = codexConversation([...events,event('turn_aborted',8,{turn_id:'A'})]);
  assert.equal(aborted.progress?.state,'interrupted');
  const next = codexConversation([...events,ask('Next',11)]);
  assert.equal(next.progress?.state,'received','an older start cannot confirm work on a second message');
  assert.equal(codexConversation([event('user_message',2,{message:'Separate'})]).progress?.state,'received');
});

test('while another turn runs, loss of contact, delays and approval never imply pickup',()=>{
  const d = {session:{tool:'codex'},phase:'working',codexProgress:{state:'working',at:now-1000}} as ThreadDetail;
  const current = codexFeedback(d,now,pending);
  assert.equal(current?.label,'Waiting for pickup');
  assert.equal(current?.inline,'Earlier turn in progress');
  assert.equal(codexFeedback(d,now+90_000,pending)?.pickup,'Still waiting for pickup');
  assert.equal(codexFeedback(d,now,undefined,true)?.label,'Reconnecting');
  assert.equal(codexFeedback(d,now+130_000)?.label,'Status unconfirmed');
  assert.equal(codexFeedback({...d,phase:'approval'},now),undefined);
  assert.equal(codexFeedback({...d,codexProgress:{state:'failed',at:now}},now)?.label,'Turn failed');
  assert.equal(codexFeedback({...d,codexProgress:{state:'interrupted',at:now}},now)?.label,'Interrupted');
  assert.equal(codexFeedback({...d,session:{...d.session,tool:'claude'}},now),undefined);
});

test('a mismatched session and partial writes cannot acknowledge a reply', async()=>{
  const root = mkdtempSync(path.join(tmpdir(),'nt-writes-'));
  const transcriptPath = path.join(root,'conversation.jsonl');
  const session = {nativeId:'example',transcriptPath} as Session;
  const row = record(ask('Check',1));
  writeFileSync(transcriptPath,record({type:'session_meta',payload:{id:'other'}})+row);
  assert.equal(await readCodexConversation(session,true),undefined);
  writeFileSync(transcriptPath,record({type:'session_meta',payload:{id:'example'}})+row.slice(0,-4));
  assert.equal((await readCodexConversation(session,true))?.messages.length,0);
  appendFileSync(transcriptPath,row.slice(-4));
  assert.equal((await readCodexConversation(session,true))?.progress?.state,'received');
});

test('a tool call in a long turn can confirm activity without exposing its inputs or internal notes',()=>{
  const hidden = item('message',1,{role:'assistant',channel:'analysis',content:[{type:'output_text',text:'hidden'}]});
  const step = item('custom_tool_call',2,{name:'apply_patch',input:'excluded'});
  const conversation = codexConversation([hidden,step]);
  assert.deepEqual(conversation.messages,[]);
  assert.deepEqual(conversation.progress,{state:'working',activity:'editing',at:now+2});
  assert.equal(codexConversation([item('function_call_output',3)]).progress,undefined);
});
