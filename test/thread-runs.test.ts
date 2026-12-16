// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { LoopRuns } from '../src/core/loops/runs';
import { LoopBoard } from '../src/core/loops/board';
import { readings, type Reading } from '../src/core/loops/run-policy';
import type { Snapshot } from '../src/core/types';
import type { ThreadView } from '../src/core/coord/types';
import type { RunAction, RunDraft } from '../src/core/loops/run-types';

const question = 'Which header should the offline fixture use?';
const answer = 'Keep the legacy header in the fixture.';
const epoch = Date.UTC(2026,11,16);
function reading(id = 'codex:harbor', project='p',changes:Partial<ThreadView>={}):Reading {
  const thread = {id, branch:'topic', title:'Header', updatedAt:epoch, live:false, item:id+':item',
    tool:'codex', cwd:'/example', phase:'asked', reply:question, replyAt:epoch, waitsOn:[], ...changes} as ThreadView;
  const snap={sessions:[{id,branch:'topic',title:'Header',updatedAt:epoch,kind:'main',tool:'codex',cwd:'/example',
    projectId:project,status:{status:'needs-you',reason:'question',seenAt:epoch,sources:[{kind:'session-file',at:epoch}]}}],
    projects:[{id:project, name:project, sessionIds:[id], branches:[{name:'topic',exists:true,head:'a'.repeat(40),sessionIds:[id],worktrees:['/example']}]}],
    sources:[{tool:'codex',ok:true}]} as unknown as Snapshot;
  return readings(snap,project,[thread],epoch)[0];
}
type Start=Extract<RunAction,{action:'start'}>;
function fixture(t:TestContext) {
  const dir=mkdtempSync(path.join(os.tmpdir(),'loop-run-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'runs.json');
  let now=epoch;
  const rows=[reading()];
  const sent:string[]=[];
  let checks=0;
  const io:ConstructorParameters<typeof LoopRuns>[1]={
    now:()=>now, sending:()=>true,current:()=>rows,board:new LoopBoard(()=>now),
    ask:async()=>({output:JSON.stringify({verdict:'routine',reason:'Both fixtures use the same header.',question,suggestion:'Never send this.'})}),
    deliver:async(r,text,guard)=>{guard();sent.push(text);return 'queued';},
    tests:{stop(){},run:async job=>{
      checks++;
      return {project:job.project,thread:job.thread,head:job.head,run:'one',at:now,phase:'passed',detail:'Exited 0.',exitCode:0};
    }},
  };
  const runs=new LoopRuns(file,io);
  const action=(patch:Partial<RunDraft>={}):Start=>({action:'start',identities:rows.map(r=>r.member.identity),
    draft:{scope:'all',ids:rows.map(r=>r.member.id),goal:'Preserve the original API contract.',share:true,
      mode:'auto',minutes:10,reviewer:'codex',rules:[{question,answer}],...patch}});
  return {io,rows,runs,action,sent,file,checks:()=>checks,advance:()=>{now+=600_000;}};
}

test('freezes scope, rejects overlapping runs and keeps updates in one project',t=>{
  const {runs,rows,action,io}=fixture(t);
  const old=action();
  const other=reading('codex:other','q');
  rows.push(other);
  assert.throws(()=>runs.act(old),/scope/);
  old.draft.scope='project';
  old.draft.project='p';
  old.draft.mode='observe';
  const [log]=runs.act(old).runs;
  assert.equal(log.members.length,1);
  assert.throws(()=>runs.act(action()),/already/);
  assert.throws(()=>io.board.post('q',log.id,other.member.id,'wrong destination'));
  io.board.post('p',log.id,rows[0].member.id,'Done',true);
  assert.equal(runs.view().statuses.length,1);
  assert.ok(runs.act({action:'clean',id:log.id}).statuses.length===0);
  assert.ok(runs.view().runs[0].events.some(e=>e.title.includes('cleared')));
  runs.act({action:'pause',id:log.id});
  old.draft.scope='selected';
  old.identities=[other.member.identity];
  assert.throws(()=>runs.act(old),/scope/);
});

test('only the saved answer follows a successful check once, and a new transcript entry confirms delivery',async t=>{
  const {runs,rows,sent,action,checks}=fixture(t);
  runs.act(action({rules:[{question,answer,test:true}],test:{image:'demo@sha256:'+'a'.repeat(64),argv:['/test']}}));
  runs.tick();
  await runs.idle();
  assert.deepEqual(sent,[answer]);
  assert.equal(checks(),1);
  assert.equal(runs.view().runs[0].events[0].kind,'send');
  const r=rows[0];
  rows[0]={...r,issue:'Waiting for the new transcript.',awaitingReceipt:true};
  runs.tick();
  assert.equal(runs.view().runs[0].events[0].kind,'send');
  rows[0]={...r,turn:'follow-up',lastAsk:answer,lastAskAt:epoch-1,member:{...r.member,phase:'working',question:undefined}};
  runs.tick();
  assert.equal(runs.view().runs[0].events.some(e=>e.kind==='confirmed'),false);
  rows[0].lastAskAt=epoch+1;
  runs.tick();
  assert.equal(runs.view().runs[0].events[0].kind,'confirmed');
  rows[0]={...r,turn:'next-turn',lastAsk:answer,lastAskAt:epoch+1};
  runs.tick();
  await runs.idle();
  assert.equal(sent.length,1);
  assert.match(runs.view().runs[0].events[0].detail,/already tried/);
});

test('a set-aside question does not prompt another reminder or dispatch, and a new turn is still watched', async t => {
  const { rows, runs, sent, action } = fixture(t);
  rows[0] = reading(undefined, undefined, { requestClosed: true });
  runs.act(action());
  await runs.idle();
  assert.equal(runs.view().runs[0].events.some(e => e.kind === 'owner'), false);
  assert.deepEqual(sent, []);
  rows[0] = reading(undefined, undefined, { item: 'new-request' });
  runs.tick();
  await runs.idle();
  assert.deepEqual(sent, [answer]);
});

test('ambiguous answers, missing evidence, approval and an interrupted turn cannot dispatch',async t=>{
  const {rows,runs,sent,action}=fixture(t);
  rows.splice(0,1,...([{phase:'approval'},{phase:'stopped'},{waiting:'sign-in'},{awaitingReceipt:true},
    {replyAt:undefined},{reply:'Context\n\n'+question},{question:{text:question,options:['different']}},
    {waitsOn:[{id:'x',done:false,title:'blocked',remaining:1}]}] as Partial<ThreadView>[]).map((x,i)=>reading('codex:'+i,'p',x)));
  runs.act(action());
  await runs.idle();
  assert.equal(runs.view().runs[0].reviews,0);
  assert.deepEqual(sent,[]);
});

test('an owner verdict, failed check, uncertain send or lost consent never repeats',async t=>{
  for (const scenario of ['owner','changed','pause','expired','off','failed','uncertain','bad JSON','unmatched','assist','blanket']) {
    const {io,rows,runs,sent,action,advance,file}=fixture(t);
    const routine=io.ask;
    io.ask=async(...args)=>{
      if (scenario==='owner') return {output:JSON.stringify({question,verdict:'owner',reason:'Needs product input.'})};
      if (scenario==='bad JSON') return {output:'routine'};
      if (scenario==='changed') rows[0].input='changed';
      if (scenario==='expired') advance();
      if (scenario==='off') io.sending=()=>false;
      if (scenario==='pause') runs.act({action:'pause',id:runs.view().runs[0].id});
      return routine(...args);
    };
    const pass=io.tests.run;
    if (scenario==='failed') io.tests.run=async j=>({...await pass(j),phase:'failed',exitCode:1});
    let attempts=0;
    if (scenario==='uncertain') io.deliver=async()=>{attempts++; throw Error('Timeout');};
    const a=action({mode:scenario==='assist'?'assist':'auto', rules:[{question:scenario==='unmatched'?'Another question?':question,
      answer:scenario==='blanket'?'Yes':answer,test:scenario==='failed'}],test:{image:'demo@sha256:'+'b'.repeat(64),argv:['/test']}});
    runs.act(a);
    await runs.idle();
    runs.tick();
    assert.deepEqual(sent,[],scenario);
    if (scenario==='uncertain') {
      const reopened=new LoopRuns(file,io);
      assert.equal(reopened.view().runs[0].state,'paused');
      reopened.act(a);
      await reopened.idle();
      assert.equal(attempts,1);
    }
  }
});

test('one global run respects its model and delivery budgets',async t=>{
  const {rows,runs,action,sent}=fixture(t);
  for (let i=0;i<14;i++) rows.push(reading('codex:'+i,'p'+i));
  runs.act(action());
  await runs.idle();
  const [r]=runs.view().runs;
  assert.equal(r.reviews,12);
  assert.equal(r.sends,6);
  assert.equal(sent.length,6);
});
