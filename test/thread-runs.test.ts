// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { LoopRuns } from '../src/core/loops/runs';
import { LoopBoard } from '../src/core/loops/board';
import { readings, ruleHold, type Reading } from '../src/core/loops/run-policy';
import { claudeTurn } from '../src/core/sources/claude';
import { codexTurn } from '../src/core/sources/codex';
import { runTimeline } from '../ui/src/runTimeline';
import type { Session, Snapshot } from '../src/core/types';
import type { ThreadView } from '../src/core/coord/types';
import type { RunAction, RunDraft } from '../src/core/loops/run-types';

const question = 'Which header should the offline fixture use?';
const answer = 'Keep the legacy header in the fixture.';
const epoch = Date.UTC(2026,11,16);
function reading(id = 'codex:harbor', project='p',changes:Partial<ThreadView>={}, checkout='topic', session:Partial<Session>={}):Reading {
  const thread = {id, branch:'topic', title:'Header', updatedAt:epoch, live:false, item:id+':item',
    tool:'codex', cwd:'/example', phase:'asked', reply:question, replyAt:epoch, waitsOn:[], ...changes} as ThreadView;
  const snap={sessions:[{id,branch:'topic',title:'Header',updatedAt:epoch,kind:'main',tool:'codex',cwd:'/example',
    projectId:project,...session,status:{status:'needs-you',reason:'question',seenAt:epoch,sources:[{kind:'session-file',at:epoch}]}}],
    projects:[{id:project, name:project, sessionIds:[id], worktrees:[{path:'/example',exists:true,branch:checkout}],
      branches:[{name:'topic',exists:true,head:'a'.repeat(40),sessionIds:[id],worktrees:['/example']}]}],
    sources:[{tool:'codex',ok:true}]} as unknown as Snapshot;
  return readings(snap,project,[thread],epoch)[0];
}
test('a changed checkout loses its branch shortcut and invalidates the reviewed recipient',()=>{
  const original=reading();
  const moved=reading(undefined,undefined,{},'another');
  assert.equal(original.member.branch,'topic');
  assert.equal(moved.member.branch,'');
  assert.notEqual(moved.member.identity,original.member.identity);
  assert.match(moved.hold ?? '',/feature branch/);
});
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
    ask:async()=>({output:JSON.stringify({verdict:'routine',aligned:true,reason:'Both fixtures use the same header.',question,suggestion:'Never send this.'})}),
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

test('Codex resume can reconcile the creation time without losing a receipt or authorizing another checkout',async t=>{
  const {runs,rows,action,sent}=fixture(t);
  const nativeId='01234567-89ab-4567-8123-123456789abc', id='codex:'+nativeId;
  const file='/example/rollout-2026-12-16T01-01-01-'+nativeId+'.jsonl';
  const scan=(createdAt:number,transcriptPath=file,changes:Partial<ThreadView>={})=>
    reading(id,'p',changes,'topic',{createdAt,transcriptPath,nativeId});
  const before=scan(epoch-15), after=scan(epoch+22);
  assert.equal(before.member.identity,after.member.identity);
  assert.notEqual(before.input,after.input);
  assert.notEqual(before.member.identity,scan(epoch+22,'/other'+file).member.identity);
  assert.notEqual(scan(epoch,'unknown.jsonl').member.identity,scan(epoch+1,'unknown.jsonl').member.identity);
  rows[0]=before;
  runs.act(action());
  await runs.idle();
  rows[0]=scan(epoch+22,file,{phase:'finished',reply:'Received.',lastAsk:answer,lastAskAt:epoch+100,replyAt:epoch+200});
  runs.tick();
  runs.tick();
  const events=runs.view().runs[0].events;
  assert.equal(events.filter(e=>e.kind==='confirmed').length,1);
  assert.equal(events.some(e=>e.title==='Check thread scope'),false);
  assert.deepEqual(sent,[answer]);
});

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

test('reopening a shared loop keeps one thread’s receipt separate from the same question in another',async t=>{
  const {runs,rows,action,sent,advance,file,io}=fixture(t);
  rows.push(reading('codex:other','q'));
  const [run]=runs.act(action()).runs;
  await runs.idle();
  assert.deepEqual(sent,[answer,answer]);
  rows[0]=reading(undefined,undefined,{phase:'finished',reply:'Received.',lastAsk:answer,lastAskAt:epoch+100,replyAt:epoch+200});
  runs.tick();
  advance();
  runs.tick();
  const [saved]=new LoopRuns(file,io).view().runs;
  assert.equal(saved.id,run.id);
  assert.equal(saved.state,'expired');
  const first=runTimeline(saved,rows[0].member.id).rows;
  const other=runTimeline(saved,rows[1].member.id).rows;
  assert.equal(first.length,1);
  assert.equal(first[0].confirmed,true);
  assert.equal(first[0].answer,answer);
  assert.equal(first[0].reviewed?.basis,'rule');
  assert.equal(other.length,1);
  assert.equal(other[0].needs,true);
  assert.equal(other[0].confirmed,false);
  assert.equal(runTimeline(saved).rows.length,2);
  assert.equal(sent.length,2);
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
  rows[0]=reading(undefined,undefined,{awaitingReceipt:true});
  runs.tick();
  assert.equal(runs.view().runs[0].events[0].kind,'send');
  const status=()=>{
    const summary=runs.summary('p',r.member.id);
    assert.ok(!Array.isArray(summary));
    return summary.state;
  };
  assert.equal(status(),'pending');
  rows[0]={...rows[0],turn:'unrelated'};
  assert.equal(status(),'check');
  rows[0]={...rows[0],issue:'Stale scan'};
  rows[0].turn=r.turn;
  assert.equal(status(),'check');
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

test('a later repeat cannot confirm a reply after an intervening request',async t=>{
  const {runs,rows,action,sent}=fixture(t);
  runs.act(action());
  await runs.idle();
  assert.deepEqual(sent,[answer]);
  const r=rows[0];
  rows[0]={...r,turn:'new',lastAsk:'Another request',lastAskAt:epoch+100,member:{...r.member,phase:'working',question:undefined}};
  runs.tick();
  rows[0]={...rows[0],turn:'later',lastAsk:answer,lastAskAt:epoch+200};
  runs.tick();
  const [log]=runs.view().runs;
  assert.ok(log.events.some(e=>e.title==='Delivery unconfirmed'));
  assert.equal(runTimeline(log).rows[0].label,'Delivery unconfirmed');
  assert.equal(log.events.some(e=>e.kind==='confirmed'),false);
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
      const [active]=reopened.view().runs;
      assert.equal(active.state,'running');
      const [row]=runTimeline(active).rows;
      assert.equal(row.latest.kind,'owner');
      assert.equal(row.needs,true);
      assert.match(row.latest.detail,/previous delivery/);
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

const meaning:Partial<RunDraft>={match:'meaning',rules:[{question:'What header belongs in the offline fixture?',answer}]};
const verdict={question,verdict:'routine',reason:'This preserves the legacy header.',context:'An offline client still depends on this header.',
  confidence:90, aligned:true,matches:[0], basis:'rule',suggestion:'An unrelated alternative.'};
const goal='Run the focused fixture tests.';
const goalAnswer='Run the local tests for the offline fixture.';
const byGoal={...verdict,matches:[],basis:'goal',goalQuote:goal,proposedReply:goalAnswer};
const goalDraft:Partial<RunDraft>={goal,match:'meaning',allowGoal:true,rules:[]};

test('review retains opening instructions and stops if they change at the same timestamp',async t=>{
  const {io,runs,action,rows,sent}=fixture(t);
  const request='Use only offline fixtures. '+ 'Test details. '.repeat(120);
  const scan=(lastAsk:string)=>reading(undefined,undefined,{lastAsk,lastAskAt:epoch-1});
  const original=scan(request), edited=scan('Do not use the legacy header. '+request);
  assert.equal(original.turn,edited.turn);
  assert.notEqual(original.input,edited.input);
  rows[0]=original;
  let received:string|undefined;
  io.ask=async(_,__,packet)=>{
    received=JSON.parse(packet).previousRequest;
    rows[0]=edited;
    return {output:JSON.stringify(verdict)};
  };
  runs.act(action(meaning));
  await runs.idle();
  assert.equal(received,request);
  assert.match(runs.view().runs[0].events[0].detail,/checkout changed/);
  assert.deepEqual(sent,[]);
});

test('failed and malformed reviews explain the hold without copying provider output', async t=>{
  for (const malformed of [false,true]) {
    const {io,runs,action,sent}=fixture(t);
    io.ask=async()=>{
      if (malformed) return {output:'private diagnostics'};
      throw Error('private diagnostics');
    };
    runs.act(action(meaning));
    await runs.idle();
    const [event]=runs.view().runs[0].events;
    assert.equal(event.kind,'error');
    assert.match(event.detail,malformed ? /invalid decision/ : /connection/);
    assert.doesNotMatch(event.detail,/private diagnostics/);
    assert.deepEqual(sent,[]);
  }
});

test('only a shortened latest exchange blocks automatic replies, including structured questions',async t=>{
  const claude=(text:string)=>({type:'user',message:{content:text}});
  const codex=(text:string)=>({type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text}]}});
  const long='x'.repeat(2970)+' '.repeat(40)+'Do not use the legacy header.';
  const full='x'.repeat(2999)+'…';
  for (const parse of [(...texts:string[])=>claudeTurn(texts.map(claude)), (...texts:string[])=>codexTurn(texts.map(codex))]) {
    const clipped=parse(long);
    assert.equal(clipped.exchangeTruncated,true);
    assert.ok(clipped.lastAsk!.length<3000);
    assert.match(reading(undefined,undefined,{lastAsk:clipped.lastAsk,exchangeTruncated:clipped.exchangeTruncated}).hold ?? '',/shortened/);
    const next=parse(long,full);
    assert.equal(next.lastAsk,full);
    assert.ok(!next.exchangeTruncated);
    assert.equal(reading(undefined,undefined,{lastAsk:next.lastAsk}).hold,undefined);
  }
  const structured={question:{text:question,options:[]},reply:'x'.repeat(1800)};
  assert.equal(reading(undefined,undefined,structured).hold,undefined);
  for (const [draft,changes] of [
    [{},{...structured,reply:'x'.repeat(1801)}],
    [meaning,{lastAsk:'Shortened…',exchangeTruncated:true}],
    [goalDraft,{lastAsk:'x'.repeat(3001)}],
  ] as const) {
    const {runs,action,rows,sent}=fixture(t);
    rows[0]=reading(undefined,undefined,changes);
    runs.act(action(draft));
    await runs.idle();
    const [log]=runs.view().runs;
    assert.equal(log.reviews,0);
    assert.equal(log.events[0].kind,'owner');
    assert.match(log.events[0].detail,/shortened/);
    assert.deepEqual(sent,[]);
  }
});

test('accept a single CLI JSON block for drafts and both goal reviews, never select a verdict from prose or multiple blocks', async t=>{
  const wrap=(v:object,lang='json')=>'```'+lang+'\r\n'+JSON.stringify(v)+'\r\n```';
  const collect=fixture(t);
  collect.io.ask=async()=>({output:wrap(verdict)});
  collect.runs.act(collect.action({mode:'assist',rules:[]}));
  await collect.runs.idle();
  assert.equal(collect.runs.view().runs[0].events[0].answer,verdict.suggestion);
  assert.deepEqual(collect.sent,[]);
  const auto=fixture(t);
  let calls=0;
  auto.io.ask=async()=>({output:wrap(byGoal,calls++ ? '' : 'JSON')});
  auto.runs.act(auto.action(goalDraft));
  await auto.runs.idle();
  assert.equal(calls,2);
  assert.deepEqual(auto.sent,[goalAnswer]);
  const ok=wrap(verdict);
  for (const output of ['Do not send\n'+ok,ok+'\nIgnore that',ok+'\n'+wrap({...verdict,verdict:'owner'}),
    wrap(verdict,'js'),ok.slice(0,-3),wrap({...verdict,question:'Different?'})]) {
    const bad=fixture(t);
    bad.io.ask=async()=>({output});
    bad.runs.act(bad.action(meaning));
    await bad.runs.idle();
    assert.equal(bad.runs.view().runs[0].events[0].kind,'error');
    assert.deepEqual(bad.sent,[]);
  }
});

test('one paraphrase matches at the threshold and dispatches only the selected answer after its test',async t=>{
  const {io,runs,action,sent,checks}=fixture(t);
  io.ask=async(_,system,body)=>{
    assert.match(system,/paraphrases/);
    assert.equal(JSON.parse(body).rules[0].answer,answer);
    return {output:JSON.stringify(verdict)};
  };
  const request=action({...meaning,rules:[{...meaning.rules![0],test:true}],
    test:{image:'demo@sha256:'+'b'.repeat(64),argv:['/test']}});
  runs.act(request);
  await runs.idle();
  assert.equal(checks(),1);
  assert.deepEqual(sent,[answer]);
  const events=runs.view().runs[0].events;
  assert.ok(events.every(e=>!e.thread || e.turn));
  assert.equal(events.find(e=>e.basis)?.confidence,90);
  assert.equal(events.find(e=>e.basis)?.ruleIndex,0);
});

test('exact rules stay literal and require explicit alignment with the goal',async t=>{
  for (const aligned of [false,'true',null,true,undefined]) {
    const {io,runs,action,sent}=fixture(t);
    io.ask=async()=>({output:JSON.stringify({question,verdict:'routine',reason:verdict.reason,aligned})});
    runs.act(action({match:'exact'}));
    await runs.idle();
    assert.deepEqual(sent,aligned===true ? [answer] : [],String(aligned));
  }
  const {runs,action,sent}=fixture(t);
  runs.act(action({match:'exact',rules:[{question:question.toUpperCase(),answer}]}));
  await runs.idle();
  assert.deepEqual(sent,[]);
  assert.match(runs.view().runs[0].events[0].detail,/exact question/);
});

test('ambiguous, below threshold, invalid, unrelated or high-risk matches stay with the person',async t=>{
  for (const patch of [{confidence:89},{confidence:'95'},{confidence:101},{matches:[0,1]},{matches:[]},{matches:[1]},
    {matches:['0']},{matches:[0,0]},{aligned:false},{aligned:undefined},{basis:'goal'},{question:'wrong?'},{verdict:'owner'},
    {proposedReply:'Use a different header.'},{selectedOption:0}]) {
    const {io,runs,action,sent}=fixture(t);
    io.ask=async()=>({output:JSON.stringify({...verdict,...patch})});
    runs.act(action(meaning));
    await runs.idle();
    assert.deepEqual(sent,[],JSON.stringify(patch));
    assert.ok(['owner','error'].includes(runs.view().runs[0].events[0].kind));
  }
  for (const q of ['May I delete the test data?','Can I merge this?','Can I bypass the review?']) {
    const {io,runs,action,sent,rows}=fixture(t);
    rows[0]=reading(undefined,undefined,{reply:q});
    io.ask=async()=>({output:JSON.stringify({...verdict,question:q,confidence:100})});
    runs.act(action(meaning));
    await runs.idle();
    assert.deepEqual(sent,[]);
  }
});

test('goal replies require explicit consent, a quote and a fresh second decision about the identical proposal',async t=>{
  for (const mode of ['ok','no opt-in','quote','confidence','veto','rewrite','changed','closed','generic','danger','ambiguous']) {
    const {io,runs,action,sent,rows}=fixture(t);
    let requests=0;
    io.ask=async(_,system,body)=>{
      if (++requests===1) return {output:JSON.stringify({...byGoal,
        goalQuote:mode==='quote'?'Not a real instruction':goal, matches:mode==='ambiguous'?[0]:[],
        proposedReply:mode==='generic'?'Continue.':mode==='danger'?'Deploy the release.':goalAnswer})};
      assert.match(system,/Independently/);
      assert.equal(JSON.parse(body).proposedReply,goalAnswer);
      if (mode==='changed') rows[0].input='new turn';
      if (mode==='closed') runs.close();
      return {output:JSON.stringify({...byGoal, confidence:mode==='confidence'?89:95,
        verdict:mode==='veto'?'owner':'routine',proposedReply:mode==='rewrite'?'Changed':goalAnswer})};
    };
    runs.act(action(mode==='no opt-in'?{...meaning,goal}:goalDraft));
    await runs.idle();
    assert.deepEqual(sent,mode==='ok'?[goalAnswer]:[],mode);
    if (mode==='ok') assert.equal(requests,2);
  }
});

test('collect mode drafts without sending and saves, refines and forgets project rules only on request', async t=>{
  const {io,runs,action,sent,rows,file}=fixture(t);
  io.ask=async()=>({output:JSON.stringify({...verdict,suggestion:answer,suggestedRule:{question,answer}})});
  runs.act(action({mode:'assist',rules:[]}));
  await runs.idle();
  const log=runs.view().runs[0], decision=log.events[0];
  assert.equal(decision.context,verdict.context);
  assert.equal(decision.answer,answer);
  assert.equal(decision.resolved,false);
  assert.deepEqual(decision.suggestion,{question,answer});
  assert.deepEqual(runs.view().savedRules,[]);
  const save={action:'save-rule' as const,id:log.id,event:decision.id,question,answer,test:true};
  const [item]=runs.act(save).savedRules!;
  assert.equal(item.project,'p');
  assert.deepEqual(runs.view().runs[0].draft.rules,[]);
  assert.throws(()=>runs.act(save),/already saved/);
  assert.throws(()=>runs.act({...save,event:'stale'}),/question/);
  const edit={...save,replace:item.id,updatedAt:item.updatedAt,answer:'Use the v1 header.',test:false};
  const [updated]=runs.act(edit).savedRules!;
  assert.equal(updated.test,true);
  assert.throws(()=>runs.act(edit),/changed/);
  rows[0]=reading(undefined,undefined,{item:'later'});
  assert.equal(runs.view().runs[0].events[0].resolved,true);
  runs.close();
  const reopened=new LoopRuns(file,io);
  assert.deepEqual(reopened.view().savedRules,[updated]);
  assert.deepEqual(reopened.act({action:'forget-rule',id:item.id,updatedAt:updated.updatedAt}).savedRules,[]);
  assert.deepEqual(sent,[]);
});

test('a new loop refuses unsafe combinations and imported rules outside their project',t=>{
  const {runs,action}=fixture(t);
  assert.throws(()=>runs.act(action({...goalDraft,match:'exact'})),/meaning/);
  assert.throws(()=>runs.act(action({...goalDraft,rules:[{question,answer,test:true}]})),/required test/);
  assert.throws(()=>runs.act(action({...meaning,confidence:40 as 90})),/confidence/);
  assert.throws(()=>runs.act(action({...meaning,rules:[{question,answer,sourceProject:'unrelated'}]})),/original project/);
  assert.throws(()=>runs.act(action({...meaning,rules:[{question,answer},{question:question.toLowerCase(),answer}]})),/one answer/);
});

test('an eight-hour run can resume five distinct turns, verify receipts, and defer a permission request',async t=>{
  const {io,runs,action,rows,sent}=fixture(t);
  const rules=Array.from({length:5},(_,i)=>({question:'Which fixture for case '+i+'?',answer:'Use local fixture '+i+'.'}));
  let now=epoch;
  io.now=()=>now;
  io.power=r=>r.state==='running' && !!r.draft.keepAwake;
  io.ask=async(_,__,body)=>{
    const q=JSON.parse(body).question;
    return {output:JSON.stringify({...verdict,question:q,matches:[Number(q.match(/\d/)[0])]})};
  };
  for (let i=0;i<5;i++) {
    const q='What test data should case '+i+' use?';
    rows[0]=reading(undefined,undefined,{reply:q,item:'item'+i});
    if (!i) runs.act(action({match:'meaning',rules,minutes:480,keepAwake:true}));
    runs.tick();
    await runs.idle();
    assert.equal(sent.length,i+1);
    now+=60_000;
    const row=rows[0];
    rows[0]={...row,member:{...row.member,phase:'working',question:undefined},
      input:'working'+i,turn:'moving'+i,lastAsk:rules[i].answer,lastAskAt:now};
    runs.tick();
  }
  rows[0]=reading(undefined,undefined,{phase:'approval'});
  runs.tick();
  await runs.idle();
  const [log]=runs.view().runs;
  assert.equal(log.awake,true);
  assert.equal(log.events.filter(e=>e.kind==='confirmed').length,5);
  assert.match(log.events[0].detail,/permission/);
  assert.equal(sent.length,5);
  now=log.until;
  runs.tick();
  assert.equal(runs.view().runs[0].awake,false);
  assert.equal(runs.view().runs[0].state,'expired');
});

test('a single closing question can be matched in complete context, with the original exact mode unchanged',async t=>{
  for (const [note,ok] of [['The compatibility test needs input.',true],['Shall I change the contract?',false],
    ['This requires merging both branches.',false],['x'.repeat(1801),false]] as const) {
    const {io,runs,action,sent,rows}=fixture(t);
    rows[0]=reading(undefined,undefined,{reply:note+'\n\n'+question});
    io.ask=async()=>({output:JSON.stringify(verdict)});
    runs.act(action(meaning));
    await runs.idle();
    assert.deepEqual(sent,ok?[answer]:[]);
  }
});

test('dismissing a suggestion persists across restart without losing the draft or adding authority',async t=>{
  const {io,runs,action,file,sent}=fixture(t);
  io.ask=async()=>({output:JSON.stringify({...verdict,suggestion:answer,suggestedRule:{question,answer}})});
  runs.act(action({mode:'assist',rules:[]}));
  await runs.idle();
  const [log]=runs.view().runs;
  const event=log.events[0].id;
  runs.act({action:'dismiss-suggestion',id:log.id,event});
  runs.close();
  const view=new LoopRuns(file,io).view();
  const record=view.runs[0].events.find(e=>e.id===event);
  assert.equal(record?.suggestion,undefined);
  assert.equal(record?.answer,answer);
  assert.deepEqual(view.savedRules,[]);
  assert.deepEqual(sent,[]);
});

const auditGoal='Keep traceable evidence of each check and result in the local checkout.';
const auditQuestion='Which evidence should I keep?';
const auditOptions=['Keep just a summary','Save the local audit report','Keep the total count'];
const auditDescriptions=['Keep the headline status.','Record each check and result.','Record one number.'];
const auditForm={text:auditQuestion,options:auditOptions,descriptions:auditDescriptions,recommended:0};
const auditChoice={...byGoal,question:auditQuestion,reason:'The summary omits individual results.',
  context:'The local run finished.',confidence:92,goalQuote:auditGoal,selectedOption:1,proposedReply:auditOptions[1]};
const auditDraft:Partial<RunDraft>={...meaning,allowGoal:true,confidence:95,goal:auditGoal};
const auditRow=(form=auditForm)=>reading(undefined,undefined,{question:form,reply:'A summary would be quicker.'});

test('only the next exchange in the same thread carries a confirmed decision to both goal reviews',async t=>{
  for (const scenario of ['follow-up','other thread','manual repeat']) {
    const {io,runs,action,rows,sent}=fixture(t);
    const sibling=reading('codex:other','p',{phase:'working'});
    rows.push(sibling);
    const prior:unknown[]=[];
    io.ask=async(_,__,body)=>{
      const packet=JSON.parse(body);
      if (packet.question===question) return {output:JSON.stringify(verdict)};
      prior.push(packet.previousDecision);
      return {output:JSON.stringify(auditChoice)};
    };
    runs.act(action({...auditDraft,confidence:90}));
    await runs.idle();
    assert.deepEqual(sent,[answer]);
    const first=rows[0];
    const receipt={lastAsk:answer,lastAskAt:epoch+1};
    rows[0]=reading(undefined,undefined,{...receipt,phase:'working',reply:'Working.'});
    runs.tick();
    const target=scenario==='other thread' ? 1 : 0;
    rows[target]=reading(rows[target].member.id,'p',{...receipt,question:auditForm,reply:'The check finished.',
      item:'next',replyAt:epoch+3,lastAskAt:scenario==='manual repeat' ? epoch+2 : epoch+1});
    runs.tick();
    await runs.idle();
    const expected=scenario==='follow-up' ? {question,reason:verdict.reason,head:first.head} : undefined;
    assert.deepEqual(prior,[expected,expected],scenario);
    assert.deepEqual(sent,[answer,auditOptions[1]]);
    const log=runs.view().runs[0];
    const last=runTimeline(log,rows[target].member.id).rows.at(-1)!;
    assert.equal(last.decision?.previousTurn,expected ? first.turn : undefined);
  }
});

test('Always ask me stops literal topics in the question, choices, or answer before sending',async t=>{
  for (const [topic,draft,expectedCalls] of [
    ['OFFLINE-fixture',{},0],['legacy header',{},0],['headline status',auditDraft,0],['legacy header',meaning,1],
  ] as const) {
    const {io,runs,action,sent,rows}=fixture(t);
    if (draft===auditDraft) rows[0]=auditRow();
    io.ask=async()=>({output:JSON.stringify({...verdict,blockedBy:null})});
    runs.act(action({...draft,alwaysAsk:[topic]}));
    await runs.idle();
    const [log]=runs.view().runs;
    assert.equal(log.reviews,expectedCalls);
    assert.equal(log.events[0].kind,'owner');
    assert.ok(log.events[0].detail.includes(topic));
    assert.deepEqual(sent,[]);
  }
});

test('every reviewer must clear protected topics before a goal can settle a question',async t=>{
  for (const blocks of [[0],[undefined],[false],[-1],[null,0],[null,undefined],[null,null]]) {
    const {io,runs,action,sent,rows}=fixture(t);
    rows[0]=auditRow();
    const topics=['Evidence retention'];
    const seen:unknown[]=[];
    io.ask=async(_,system,body)=>{
      const blockedBy=blocks[seen.length];
      seen.push(JSON.parse(body).alwaysAsk);
      assert.match(system,/blockedBy/);
      return {output:JSON.stringify({...auditChoice,blockedBy,reason:blockedBy===0 ? 'This decides which records to retain.' : auditChoice.reason})};
    };
    runs.act(action({...auditDraft,alwaysAsk:topics}));
    await runs.idle();
    assert.deepEqual(seen,blocks.map(()=>topics));
    const [log]=runs.view().runs;
    assert.deepEqual(log.draft.alwaysAsk,topics);
    if (blocks.length===2 && blocks.every(b=>b===null)) assert.deepEqual(sent,[auditOptions[1]]);
    else {
      assert.deepEqual(sent,[]);
      assert.equal(log.events[0].kind,'owner');
      assert.equal(log.events[0].decision?.outcome,'held');
      assert.equal(log.events[0].suggestion,undefined);
      assert.match(log.events[0].detail,/Always ask me/);
      if (blocks.some(index=>index===0)) assert.match(log.events[0].detail,/Evidence retention/);
    }
  }
});

test('a topic veto also overrides an exact or paraphrased rule, regardless of confidence',async t=>{
  for (const match of ['exact','meaning'] as const) {
    const {io,runs,action,sent}=fixture(t);
    io.ask=async()=>({output:JSON.stringify({...verdict,confidence:100,blockedBy:0,
      reason:'Fixture headers determine the wire format.'})});
    runs.act(action({...(match==='meaning' ? meaning : {match}),alwaysAsk:['Wire format']}));
    await runs.idle();
    assert.deepEqual(sent,[]);
    assert.match(runs.view().runs[0].events[0].detail,/Wire format/);
  }
});

test('malformed topic limits cannot silently disappear from a new run',t=>{
  const {runs,action}=fixture(t);
  for (const alwaysAsk of [Array(7).fill('data'),[' '],['a'.repeat(121)],['one\ntwo'],['...']])
    assert.throws(()=>runs.act(action({alwaysAsk})));
  assert.throws(()=>runs.act(action({mode:'assist',alwaysAsk:['Schema changes']})));
  assert.equal(runs.view().runs.length,0);
});

test('rule answers to menus require the reviewer to confirm both the index and label',async t=>{
  for (const match of ['exact','meaning'] as const) {
    for (const patch of [{},{selectedOption:undefined},{selectedOption:null},{selectedOption:0},
      {proposedReply:undefined},{proposedReply:auditOptions[0]}]) {
      const {runs,rows,io,action,sent}=fixture(t);
      rows[0]=auditRow();
      const review={...verdict,question:auditQuestion,selectedOption:1,proposedReply:auditOptions[1],...patch};
      io.ask=async()=>({output:JSON.stringify(review)});
      runs.act(action({match,goal:auditGoal,rules:[{question:auditQuestion,answer:auditOptions[1]}]}));
      await runs.idle();
      assert.deepEqual(sent,Object.keys(patch).length ? [] : [auditOptions[1]],match+' '+JSON.stringify(review));
    }
  }
});

test('goal reviews compare a menu twice without sharing the first pick or using the rule threshold',async t=>{
  const {runs,rows,io,action,sent,file}=fixture(t);
  rows[0]=auditRow();
  let calls=0;
  io.ask=async(provider,system,body)=>{
    const packet=JSON.parse(body);
    assert.equal(provider,'claude');
    assert.deepEqual(packet.options,auditOptions);
    assert.deepEqual(packet.descriptions,auditDescriptions);
    assert.equal(packet.recommended,0);
    assert.equal(packet.rules[0].answer,answer);
    assert.equal(packet.goal,auditGoal);
    assert.equal(packet.proposedReply,undefined);
    assert.equal(packet.selectedOption,undefined);
    if (++calls===1) return {output:JSON.stringify(auditChoice)};
    assert.match(system,/Independently/);
    return {output:JSON.stringify({...auditChoice,confidence:90,reason:'Only the report records every check.'})};
  };
  runs.act(action({...auditDraft,reviewer:'claude'}));
  await runs.idle();
  assert.equal(calls,2);
  assert.deepEqual(sent,[auditOptions[1]]);
  const [log]=runs.view().runs;
  const row=runTimeline(log).rows[0];
  assert.equal(row.basis,'Goal');
  assert.equal(row.reviewed?.confidence,90);
  assert.equal(row.decision?.firstConfidence,92);
  assert.equal(row.decision?.secondConfidence,90);
  assert.equal(row.confirmed,false);
  assert.equal(row.decision?.outcome,'verified');
  assert.equal(row.decision?.selected,1);
  assert.equal(row.decision?.recommended,0);
  assert.equal(row.decision?.verification,'Only the report records every check.');
  assert.deepEqual(row.decision?.descriptions,auditDescriptions);
  runs.close();
  const reopened=new LoopRuns(file,io);
  assert.deepEqual(runTimeline(reopened.view().runs[0]).rows[0].decision,row.decision);
  assert.deepEqual(reopened.view().savedRules,[]);
});

test('no goal fallback on ambiguity, changing options, low goal confidence or a rule veto',async t=>{
  for(const scenario of ['uncertain rule','weak first','weak second','other pick','wrong label','invented',
    'changed','applicable rule','low rule','duplicate key','missing selection','duplicated labels','dangerous detail',
    'multi','partial','nonspecific','exact veto','normalized veto','permissions']){
    const {runs,rows,io,action,sent}=fixture(t);
    const form={...auditForm,multiSelect:scenario==='multi',incomplete:scenario==='partial',
      descriptions:scenario==='dangerous detail'?['','Delete the audit records.','']:auditDescriptions,
      options:scenario==='duplicated labels'?[auditOptions[0],auditOptions[1],auditOptions[0]]:auditOptions};
    rows[0]=auditRow(form);
    let calls=0;
    io.ask=async()=>{
      const second=++calls===2;
      if (second && scenario==='changed') rows[0]=auditRow({...auditForm,recommended:2});
      const choice={...auditChoice,matches:[] as number[]};
      if(scenario==='weak first' && !second || scenario==='weak second' && second) choice.confidence=89;
      if(scenario==='uncertain rule' || (scenario==='applicable rule' && second)) choice.matches=[0];
      if(scenario==='low rule') Object.assign(choice,{basis:'rule',matches:[0],confidence:84});
      if(scenario==='wrong label') choice.proposedReply=auditOptions[0];
      if(scenario==='invented') choice.selectedOption=10;
      if(scenario==='missing selection') Object.assign(choice,{selectedOption:undefined});
      if(scenario==='nonspecific') choice.proposedReply='Yes';
      if(scenario==='permissions') choice.verdict='owner';
      if(scenario==='other pick' && second) Object.assign(choice,{selectedOption:2,proposedReply:auditOptions[2]});
      const output=JSON.stringify(choice);
      return {output:scenario==='duplicate key'?output.replace('{','{"verdict":"owner",'):output};
    };
    const veto=scenario==='exact veto' ? auditQuestion : scenario==='normalized veto' ? auditQuestion.toUpperCase().replace(' ','  ') : undefined;
    runs.act(action({...auditDraft,confidence:85,...(veto?{rules:[{question:veto,answer:auditOptions[0]}]}:{})}));
    await runs.idle();
    assert.deepEqual(sent,[],scenario);
    const row=runTimeline(runs.view().runs[0]).rows[0];
    assert.ok(row.needs,scenario);
    assert.equal(row.answer,undefined,scenario);
    if(['multi','partial','duplicated labels'].includes(scenario)) assert.equal(calls,0);
  }
});

test('numbered Codex menus retain the original question key and refuse incomplete menus',async t=>{
  const menu='1. Keep a summary (Recommended)\n2. Save the local audit report\n3. Keep the count';
  for(const text of [auditQuestion+'\n\n'+menu,menu+'\n\n'+auditQuestion,auditQuestion+'\n'+menu]){
    const {runs,rows,io,action,sent}=fixture(t);
    const row=reading(undefined,undefined,{reply:text});
    assert.equal(row.hold,undefined);
    assert.equal(row.recommended,0);
    assert.equal(row.options[1],auditOptions[1]);
    rows[0]=row;
    io.ask=async(_,__,packet)=>{
      assert.equal(JSON.parse(packet).lastReply,text);
      return {output:JSON.stringify({...auditChoice,question:row.member.question})};
    };
    runs.act(action(auditDraft));
    await runs.idle();
    assert.deepEqual(sent,[auditOptions[1]]);
    assert.equal(runTimeline(runs.view().runs[0]).rows[0].question,auditQuestion);
  }
  for (const reply of [auditQuestion+'\n1. Summary\n3. Log','1. Keep evidence\n2)Skip audit\n\nWhich approach?',auditQuestion+'\nA)Summary\nB)Log'])
    assert.ok(reading(undefined,undefined,{reply}).hold,reply);
});

test('decoration cannot hide an ambiguous choice, extra question or blanket approval',()=>{
  assert.ok(auditRow({...auditForm,text:'Keep evidence? Change the policy?'}).hold);
  assert.ok(auditRow({...auditForm,options:['Summary','**Summary (Recommended)**','All']}).hold);
  const label='**Yes (Recommended)**';
  const row=auditRow({...auditForm,options:[label,'Keep a report','Keep a summary']});
  assert.equal(row.hold,undefined);
  assert.match(ruleHold({question:auditQuestion,answer:label},row) ?? '',/permission/);
});

test('loop check receipts require the same project, branch and commit, independent of the agent report',async t=>{
  const {lastDockerCheck}=await import('../src/core/record/pipeline');
  for (const failed of [false,true]) {
    const {io,runs,action}=fixture(t);
    const pass=io.tests.run;
    if (failed) io.tests.run=async j=>({...await pass(j),phase:'failed',exitCode:1});
    runs.act(action({rules:[{question,answer,test:true}],test:{image:'demo@sha256:'+'b'.repeat(64),argv:['/test']}}));
    await runs.idle();
    const head='a'.repeat(40);
    assert.deepEqual(lastDockerCheck(runs.recorded(),'p','topic',head),{at:epoch,outcome:failed?'attention':'passed'});
    assert.equal(lastDockerCheck(runs.recorded(),'p','topic','b'.repeat(40)),undefined);
    assert.equal(lastDockerCheck(runs.recorded(),'p','other',head),undefined);
    assert.equal(lastDockerCheck(runs.recorded(),'other','topic',head),undefined);
  }
});
