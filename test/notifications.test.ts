// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NotificationJournal } from '../src/core/notifications';
import { Coordinator } from '../src/core/coord';
import { readState, writeState } from '../src/core/coord/store';
import type { Engine } from '../src/core/engine';
import type { Follower } from '../src/core/follow';
import { home } from '../src/core/home';
import { briefFacts } from '../src/core/brief-facts';
import { SOURCES } from '../src/core/sources';
import { StatusScan } from '../src/core/status-scan';
import type { Project, Snapshot, Session, SourceHealth, Turn } from '../src/core/types';
import { allowed } from '../src/server/auth';
import { threadReferenceIdentity } from '../src/core/project-links';
import { suggest, SuggestionError } from '../src/server/thread-suggestions';

const file = () => path.join(mkdtempSync(path.join(tmpdir(),'cross-notices-')),'journal.json');
const source = (warn=false): SourceHealth => ({ tool:'claude',label:'Claude',ok:true,sessions:1,detail:'',durationMs:1,...(warn ? {unknown:{total:11,kinds:{fiction:11}}} : {}) });
function thread(at: number, since: number, confirmed=true, id='claude:one'): Session {
  return {id,nativeId:id,tool:'claude',kind:'main',title:'Review cache policy',cwd:'/example',updatedAt:at,live:true,waiting:'a permission prompt',
    status:{status:'needs-you',reason:'approval',since,seenAt:at,sources:[],strength:confirmed?'confirmed':'single'}};
}
const snap = (at: number, sessions: Session[] = [], sources=[source()]): Snapshot =>
  ({generatedAt:at,sessions,sources,projects:[],windowDays:30,folders:[],unassigned:[],durationMs:1});
test('startup imports existing waits quietly, read history and mute survive restarts',() => {
  const path = file(), j = new NotificationJournal(path,true);
  j.observe(snap(100,[thread(100,1)],[source(true)]),100);
  assert.equal(j.view().items.length,1); assert.deepEqual(j.due(60000),[]);
  const entry = j.view().items.find(n=>n.thread)!;
  j.change({action:'read',ids:[entry.id]}); j.change({action:'preferences',popups:false,desktop:true});
  const reopened = new NotificationJournal(path,true);
  reopened.observe(snap(200,[thread(200,1)],[source(true)]),200);
  assert.equal(reopened.view().items.length,1); assert.equal(reopened.view().items.find(n=>n.thread)?.read,true);
  assert.equal(reopened.view().popups,false); assert.equal(reopened.view().desktop,true); assert.deepEqual(reopened.due(60000),[]);
});
test('transient and already-read notices never interrupt; resolved unread stays in history',() => {
  const j = new NotificationJournal(file());
  j.observe(snap(1),1); j.observe(snap(2,[thread(2,2)]),2); j.observe(snap(9000,[{...thread(9000,2),status:undefined}]),9000);
  assert.deepEqual(j.due(30000),[]); assert.equal(j.view().items[0].active,false); assert.equal(j.view().items[0].read,false);
  j.observe(snap(40000,[thread(40000,40000)]),40000);
  const id = j.view().items[0].id; j.change({action:'read',ids:[id]}); assert.deepEqual(j.due(70000),[]);
});
test('only openable conversations notify, even when a reader reports thousands of unfamiliar records',() => {
  const j = new NotificationJournal(file());
  const diagnostic = {...source(true),unknown:{total:25772,kinds:{'api-request-blob':6666}},unknownUpdate:true};
  j.observe(snap(1),1);
  j.observe(snap(2,[],[diagnostic]),2);
  assert.deepEqual(j.view().items,[]); assert.deepEqual(j.due(20002),[]);
  const sessions = [thread(3,3),{...thread(3,3,true,'codex:two'),tool:'codex'}];
  j.observe(snap(3,sessions,[diagnostic]),3); assert.deepEqual(j.due(20002),[]);
  assert.equal(j.due(20003).length,2);
  assert.deepEqual(j.view().items.map(n => n.thread).sort(),['claude:one','codex:two']);
  j.observe(snap(30000,sessions),30000); assert.deepEqual(j.due(80000),[]);
});
test('upgrade drops old reader warnings but preserves actionable history, read flags and delivery preferences',() => {
  const path = file(), j = new NotificationJournal(path,true);
  const s = thread(100,1);
  j.observe(snap(100,[s]),100);
  const original = j.view().items[0]; j.change({action:'read',ids:[original.id]}); j.change({action:'preferences',popups:false,desktop:true});
  const stored=JSON.parse(readFileSync(path,'utf8'));
  stored.items.unshift({id:'legacy',kind:'reader',episode:'reader',active:true,read:false,records:{total:25772,kinds:{ignored:12}}});
  writeFileSync(path,JSON.stringify(stored));
  const updated = new NotificationJournal(path,true);
  updated.observe(snap(200,[s],[source(true)]),200);
  assert.deepEqual(updated.view().items,[original]); assert.equal(updated.view().popups,false); assert.equal(updated.view().desktop,true);
  assert.deepEqual(updated.due(40000),[]); assert.doesNotMatch(readFileSync(path,'utf8'),/legacy|25772/);
});
test('a single reading needs corroboration and a failed source does not manufacture a new episode',() => {
  const j = new NotificationJournal(file());
  j.observe(snap(1),1);j.observe(snap(2,[thread(2,2,false)]),2);assert.deepEqual(j.due(25000),[]);
  j.observe(snap(30000,[thread(30000,2,false)]),30000); assert.equal(j.due(50001).length,1);
  const id=j.view().items[0].id;
  j.observe(snap(60000,[],[{...source(),ok:false}]),60000); assert.deepEqual(j.view().items,[]);
  j.observe(snap(70000,[thread(70000,2)]),70000); assert.equal(j.view().items[0].id,id); assert.deepEqual(j.due(99999),[]);
});
test('quiet mode still collects unread items, turning it back on does not replay them',() => {
  const j = new NotificationJournal(file());
  j.observe(snap(1),1); j.change({action:'preferences',popups:false});
  j.observe(snap(2,[thread(2,2)]),2); j.change({action:'preferences',popups:true});
  assert.deepEqual(j.due(30000),[]); assert.equal(j.view().items[0].read,false);
  assert.equal(allowed('/api/notifications','agent','window','agent'),false);
});

const start = Date.UTC(2026,11,19,10);
const form = (since: number, text = 'Keep the old error format?'): Turn =>
  ({open:true, pending:{tool:'request_user_input',since,question:{text,options:['Yes','No']}}});
const reply = (text:string):Turn => ({open:false,endedAt:start,reply:text});
function session(tool: Session['tool'], name:string, branch:string, projectId='harbor'): Session {
  return {id:tool+':'+name,nativeId:name,tool,projectId,branch,kind:'main',title:'Check compatibility',cwd:'/fixture',updatedAt:start};
}

// Use the same observed turns for the status reader, coordinator and bell. The
// clock and provider reads are fixtures, the inbox and request checks are real.
function replay(t:TestContext) {
  t.mock.timers.enable({apis:['Date'],now:start});
  const turns = new Map<string,Turn>();
  const journalFile = file();
  const scanner = new StatusScan(path.join(path.dirname(journalFile),'status.json'));
  for (const source of SOURCES) t.mock.method(source as Required<typeof source>,'turn',async (s:Session) => turns.get(s.id));
  const engine = {
    snapshot:snap(start), current:async () => engine.snapshot, work:async () => undefined,
    settings:{coord:{lookbackDays:3,send:false,autoDraft:false}},
    summaries:() => engine.snapshot.projects.map(p=>({id:p.id,name:p.name,counts:{active:1}})),
  };
  const coord = new Coordinator(engine as unknown as Engine);
  const journal = new NotificationJournal(journalFile,true,coord);
  journal.observe(engine.snapshot);
  coord.on('observed',(s:Snapshot,p:Project)=>{ if (s===engine.snapshot) journal.reconcile(p.id); });
  coord.on('changed',id=>journal.reconcile(id));
  const scan = async (rows:Session[], delay?:string) => {
    const now = Date.now();
    const s = snap(now,structuredClone(rows),SOURCES.map(src=>({...source(),tool:src.id})));
    for (const id of new Set(rows.map(row=>row.projectId))) if (id) {
      s.projects.push({id,name:id,slug:path.basename(path.dirname(journalFile))+'-'+id,root:'/fixture',commonDir:'',baseBranch:'',
        remotes:[],worktrees:[],branches:[],signals:[],lastActivityAt:now,sessionIds:rows.filter(r=>r.projectId===id).map(r=>r.id)});
    }
    await scanner.publish(s.sessions,s.sources,now,start-86400000,86400000);
    engine.snapshot = s;
    journal.observe(s);
    for (const p of s.projects) if (p.id!==delay) await coord.observe(s,p);
    return s;
  };
  const due = () => journal.due().map(id=>journal.view().items.find(n=>n.id===id)?.thread).sort();
  const page = () => home(engine as unknown as Engine,coord,{everywhere:async()=>[]} as unknown as Follower);
  const advance = (ms:number) => t.mock.timers.tick(ms);
  advance(1);
  return {journal,journalFile,turns,scan,coord,engine,advance,due,page};
}

for (const aside of [false,true]) test('two scans separate explicit prompts from prose'+(aside?' and respect set-aside during delivery':''),
  async t => {
    const {journal,journalFile,turns,scan,coord,advance,due,page} = replay(t);
    const rows = [session('codex','errors','feat/errors'),session('codex','mobile','fix/mobile'),session('claude','plan','main'),
      session('cursor','schema','db/schema'),session('codex','docs','docs'),session('codex','checks','checks')];
    rows[2].reportedBranch = 'db/locks';
    turns.set(rows[0].id,form(start));
    turns.set(rows[1].id,form(start));
    turns.set(rows[2].id,{open:true,pending:{tool:'ExitPlanMode',plan:true,since:start}});
    turns.set(rows[3].id,reply('Should we keep the old schema?'));
    turns.set(rows[4].id,reply('Let me know if you want anything else.'));
    turns.set(rows[5].id,reply('All checks passed.'));
    const confirmed = ['claude:plan','codex:errors','codex:mobile'];
    for (const ms of [0,90_000]) {
      advance(ms);
      assert.deepEqual(due(),[]);
      const s = await scan(rows);
      const {items,possible} = journal.view();
      assert.deepEqual(items.filter(n=>!n.read).map(n=>n.thread).sort(),confirmed);
      assert.deepEqual(possible.map(n=>n.thread).sort(),['codex:docs','cursor:schema']);
      assert.equal(s.sessions[5].status?.status,'handed-back');
      for (const row of rows.slice(0,2)) assert.ok(items.find(n=>n.thread===row.id)?.detail.includes(row.branch!));
    }
    const home = await page();
    assert.deepEqual(home.needs.map(n=>n.threadId).sort(),confirmed);
    const question=home.needs.find(n=>n.threadId==='codex:errors')!;
    assert.equal(question.question,turns.get('codex:errors')?.pending?.question?.text);
    assert.ok(question.snippet?.includes('Yes · No'));
    assert.ok(home.needs.find(n=>n.threadId==='claude:plan')?.approval);
    advance(5000);
    const mobile = home.needs.find(n=>n.threadId==='codex:mobile')!;
    const before = journal.view().items.find(n=>n.thread===mobile.threadId)!.detail;
    if (aside) await coord.resolve(mobile.projectId,mobile.id,'dismissed');
    advance(14_999);
    assert.deepEqual(due(),[]);
    advance(1);
    assert.deepEqual(due(),aside ? confirmed.slice(0,2) : confirmed);
    const {items} = journal.view();
    const mobileNotice = items.find(n=>n.thread===mobile.threadId)!;
    assert.equal(mobileNotice.read,false);
    assert.equal(mobileNotice.active,!aside);
    assert.equal(mobileNotice.detail === before,!aside);
    for (const row of rows.slice(0,2)) {
      const n = items.find(n=>n.thread===row.id)!;
      assert.equal(n.branch,row.branch);
      assert.ok(n.detail.endsWith(row.branch!));
    }
    if (aside) await coord.resolve(mobile.projectId,mobile.id,'reopen');
    assert.deepEqual(due(),[]);
    assert.doesNotMatch(readFileSync(journalFile,'utf8'),/Keep the old|Should we keep|Let me know|All checks passed|feat\/errors|fix\/mobile/);
  });

test('a reply and a structured prompt with identical wording retain separate evidence through rescans and restart',async t=>{
  const {turns,scan,advance,journal,page,engine}=replay(t);
  const row=session('codex','schema','db/schema');
  const text='Should we keep the old schema?';
  await scan([row]);
  turns.set(row.id,reply(text));
  for (const ms of [1000,90_000]) {
    advance(ms);
    await scan([row]);
    const home=await page();
    assert.equal(home.needs.length,0);
    assert.deepEqual(home.timeline.map(e=>[e.kind,e.threadId]),[['possible',row.id]]);
    assert.deepEqual(journal.view().possible.map(n=>n.thread),[row.id]);
  }
  advance(1000);
  row.updatedAt=Date.now();
  turns.set(row.id,form(row.updatedAt,text));
  const snap=await scan([row]);
  assert.deepEqual((await page()).needs.map(n=>n.threadId),[row.id]);
  assert.equal(journal.view().possible.length,0);
  assert.deepEqual(journal.view().items.filter(n=>n.active).map(n=>n.thread),[row.id]);
  const project=snap.projects[0];
  const restart=()=>new Coordinator(engine as unknown as Engine);
  const restored=restart();
  await restored.observe(snap,project);
  const events=restored.eventsEverywhere(0)[0].events;
  assert.deepEqual(events.map(e=>e.kind),['possible','asked']);
  // Older timelines recorded both kinds as asked. Today's prompt cannot
  // prove a prompt was present in an earlier reply.
  const saved=readState(project)!;
  delete saved.events[1].explicitQuestion;
  writeState(project,saved);
  const legacy=restart().eventsEverywhere(0)[0].events[1];
  assert.equal(legacy.kind,'possible');
  assert.equal(legacy.threadId,row.id);
  assert.ok(legacy.text.includes(text));
  assert.doesNotMatch(legacy.text,/ asked: /);
});

async function matchingPrompts(t:TestContext,requests:string[]=[]) {
  const {turns,scan,coord,page}=replay(t);
  const rows=[session('codex','api','feat/api'),session('codex','mobile','fix/mobile')];
  for (const [i,s] of rows.entries()) {
    s.worktreePath=s.cwd+'/'+s.nativeId;
    turns.set(s.id,{...form(start),lastAsk:requests[i]});
  }
  const snapshot=await scan(rows,'harbor');
  const [project]=snapshot.projects;
  for (const s of rows) project.worktrees.push({path:s.worktreePath!,branch:s.branch!,head:'',exists:true,detached:false,isMain:false,owner:'main'});
  await coord.observe(snapshot,project);
  const needs=(await page()).needs;
  const targets=rows.map(s=>{
    const item=needs.find(i=>i.threadId===s.id)!;
    assert.ok(item.comparisonKey);
    return {thread:s.id,branch:item.checkoutBranch!,revision:item.comparisonKey};
  });
  const input={action:'compare' as const,choice:'model',project:project.id,targets};
  return {input,targets,needs,rows,snapshot,coord,project};
}

test('comparing matching prompts keeps each claim tied to the correct checkout and observed question',async t=>{
  const requests=['The new endpoint supports structured errors.','The shipped client reads the legacy message.'];
  const {input,targets,needs,rows,snapshot,coord,project}=await matchingPrompts(t,requests);
  const output=[
    {index:2,note:'The legacy message still has a consumer.',source:'request'},
    {index:1,note:'The API accepts structured errors.',source:'request'},
  ];
  const result=await suggest(input,coord,()=>snapshot,async (_,body)=>{
    const data=JSON.parse(body);
    assert.deepEqual(data.rows.map((r:{evidence:{request:string}})=>r.evidence.request),requests);
    assert.deepEqual(data.options,['Yes','No']);
    assert.ok(!body.includes('/fixture'));
    return JSON.stringify(output);
  });
  assert.deepEqual(result.notes?.map(n=>[n.thread,n.note,n.excerpt]),rows.map((s,i)=>[s.id,output[1-i].note,requests[i]]));
  for (const response of [[output[0],output[0]],[output[0],{...output[1],source:'decision'}],[output[0],{...output[1],source:['request']}]]) {
    await assert.rejects(suggest(input,coord,()=>snapshot,async()=>JSON.stringify(response)),SuggestionError);
  }
  const unexpected=async()=>assert.fail('stale input reached the model');
  for (const changed of [{branch:'wrong'},{revision:'replaced'}]) {
    await assert.rejects(suggest({...input,targets:[targets[0],{...targets[1],...changed}]},coord,()=>snapshot,unexpected),SuggestionError);
  }
  await assert.rejects(suggest(input,coord,()=>snapshot,async()=>{
    await coord.resolve(project.id,needs[0].id,'dismissed');
    return JSON.stringify(output);
  }),SuggestionError);
  await assert.rejects(suggest(input,coord,()=>snapshot,unexpected),SuggestionError);
});

test('branch names alone do not justify sending identical questions to a model',async t=>{
  const {input,coord,snapshot}=await matchingPrompts(t);
  const result=await suggest(input,coord,()=>snapshot,async()=>assert.fail('no distinct evidence'));
  assert.deepEqual(result,{notes:[]});
});

test('a goal uses only a current thread exchange and returns plain draft text',async t=>{
  const {turns,scan,coord}=replay(t);
  const row=session('codex','staging','release/api');
  turns.set(row.id,{...reply('Staging failed. Local tests passed.'),lastAsk:'token=fixture-value'});
  const snapshot=await scan([row]);
  const [project]=snapshot.projects;
  const input={action:'goal' as const,project:project.id,choice:'model',thread:row.id,branch:row.branch,
    identity:threadReferenceIdentity(row,project),updatedAt:row.updatedAt};
  const goal='Compare the local and staging test lists.';
  const result=await suggest(input,coord,()=>snapshot,async (_,body)=>{
    assert.equal(JSON.parse(body).reply,turns.get(row.id)?.reply);
    assert.ok(!body.includes('fixture-value'));
    return goal;
  });
  assert.deepEqual(result,{goal});
  for (const output of ['','null','token=fixture-value','{"mode":"auto"}','One line\nNext line']) {
    await assert.rejects(suggest(input,coord,()=>snapshot,async()=>output),SuggestionError);
  }
  for (const changed of [{identity:'different'},{branch:'other'},{updatedAt:start+1}]) {
    await assert.rejects(suggest({...input,...changed},coord,()=>snapshot,async()=>assert.fail('stale thread')),SuggestionError);
  }
  await assert.rejects(suggest(input,coord,()=>snapshot,async()=>{
    snapshot.sessions[0].updatedAt++;
    return goal;
  }),SuggestionError);
});

test('setting a request aside retains its branch in Recent and the observed checkout in Activity', async t=>{
  const {turns,scan,advance,coord,page,engine}=replay(t);
  const row=session('claude','plan','main');
  row.reportedBranch='db/locks';
  row.worktreePath=row.cwd;
  await scan([row]);
  advance(1000);
  row.updatedAt=Date.now();
  turns.set(row.id,{open:true,pending:{tool:'ExitPlanMode',plan:true,since:row.updatedAt}});
  const snap=await scan([row],row.projectId);
  const project=snap.projects[0];
  const checkout={path:row.cwd,branch:'main',head:'',exists:true,detached:false,isMain:true,owner:'main' as const};
  project.worktrees.push(checkout);
  await coord.observe(snap,project);
  const [request]=(await page()).needs;
  await coord.resolve(project.id,request.id,'dismissed');
  const [recent]=(await page()).recentSessions!;
  assert.deepEqual([recent.id,recent.reportedBranch,recent.checkoutBranch],[row.id,'db/locks','main']);

  checkout.branch='next';
  assert.equal((await page()).recentSessions![0].checkoutBranch,'next');
  checkout.detached=true;
  assert.equal((await page()).recentSessions![0].checkoutBranch,undefined);
  const events=new Coordinator(engine as unknown as Engine).eventsEverywhere(0)[0].events;
  const [fact]=briefFacts({project,events,sessions:snap.sessions,threads:[],from:start,until:Date.now()+1,runs:[]});
  assert.deepEqual([fact.thread,fact.reportedBranch,fact.checkoutBranch],[row.id,'db/locks','main']);
});

test('older completion excerpts have the same attribution as new reports without rewriting history',async t=>{
  const {turns,scan,advance,engine,coord}=replay(t);
  const row=session('codex','checks','test/api');
  await scan([row]);
  advance(1000);
  const result='All checks passed.';
  turns.set(row.id,reply(result));
  const {projects:[project]}=await scan([row]);
  const [current]=coord.eventsEverywhere(0)[0].events;
  assert.equal(current.kind,'finished');
  const saved=readState(project)!;
  const original=`“${row.title}” finished: ${result}`;
  saved.events[0].text=original;
  writeState(project,saved);
  const restored=new Coordinator(engine as unknown as Engine);
  const [legacy]=restored.eventsEverywhere(0)[0].events;
  assert.deepEqual(legacy,current);
  assert.notEqual(legacy.text,original);
  assert.ok(legacy.text.includes(result));
  assert.equal(readState(project)!.events[0].text,original);
});

test('a reused thread ID cannot lend its new branch to a cleared request',()=>{
  const j=new NotificationJournal(file());
  const first={...thread(10,10),branch:'first'}, second={...thread(10,10,true,'claude:two'),branch:'second'};
  j.observe(snap(10,[first,second]),10);
  const old=j.view().items[0];
  assert.equal(old.branch,'first');
  j.observe(snap(20,[{...first,nativeId:'replacement',branch:'new'},second]),20);
  const {items}=j.view();
  const cleared=items.find(n=>n.id===old.id)!;
  assert.equal(cleared.active,false);
  assert.equal(cleared.branch,undefined);
  assert.equal(items.find(n=>n.thread===first.id && n.active)?.branch,'new');
});

test('the 25th of 50 sessions stays reachable until its reply is superseded',async t=>{
  const {turns,scan,advance,journal,page,due} = replay(t);
  const rows = Array.from({length:50},(_,i)=>({...session('cursor',String(i),'feature'),updatedAt:start-i}));
  const row = rows[24];
  turns.set(row.id,reply('Should we keep the old schema?'));
  await scan(rows);
  advance(90_000);
  await scan(rows);
  const home = await page();
  assert.equal(home.recentSessions?.length,24);
  assert.ok(!home.recentSessions?.some(n=>n.id===row.id));
  assert.deepEqual(journal.view().possible.map(n=>n.thread),[row.id]);
  assert.deepEqual(journal.view().items,[]);
  advance(20_000);
  assert.deepEqual(due(),[]);
  row.updatedAt=Date.now();
  turns.set(row.id,reply('All checks passed.'));
  await scan(rows);
  assert.deepEqual(journal.view().possible,[]);
});

test('a replacement in the same thread has its own evidence and delay, even after a read',async t=>{
  const {turns,scan,advance,journal,page,due} = replay(t);
  const s=session('codex','errors','feat/errors');
  turns.set(s.id,form(start));
  await scan([s]);
  advance(90_000);
  await scan([s]);
  const a=journal.view().items[0];
  advance(1_000);
  s.updatedAt=Date.now();
  turns.set(s.id,form(s.updatedAt));
  const newer=await scan([s]);
  const b=journal.view().items[0];
  assert.notEqual(a.id,b.id);
  assert.equal(b.branch,undefined);
  assert.equal(a.active,false);
  journal.change({action:'read',ids:[a.id]});
  advance(90_000);
  assert.deepEqual(due(),[]);
  assert.equal(journal.observe(newer),false);
  await scan([s]);
  advance(19_999);
  assert.deepEqual(due(),[]);
  advance(1);
  assert.deepEqual(journal.due(),[b.id]);
  journal.change({action:'read',ids:[b.id]});
  assert.deepEqual((await page()).needs.map(n=>n.threadId),[s.id]);
});

test('a delayed project is held independently and an older observation cannot replace the current request',async t=>{
  const {turns,scan,advance,journal,coord,due} = replay(t);
  const fast=session('codex','fast','api'), slow=session('codex','slow','web','other');
  turns.set(fast.id,form(start));
  turns.set(slow.id,form(start));
  const old=await scan([fast,slow],'other');
  advance(90_000);
  const current=await scan([fast,slow],'other');
  await coord.observe(old,old.projects[1]);
  advance(20_000);
  assert.deepEqual(due(),[fast.id]);
  await coord.observe(current,current.projects[1]);
  assert.deepEqual(due(),[slow.id]);
  assert.equal(journal.view().items.filter(n=>n.active).length,2);
  advance(1);
  slow.updatedAt=Date.now();
  turns.set(slow.id,form(slow.updatedAt,'A later request?'));
  await scan([fast,slow]);
  await coord.observe(old,old.projects[1]);
  advance(90_000);
  await scan([fast,slow]);
  advance(20_000);
  assert.deepEqual(due(),[slow.id]);
});

test('a new scan that overlaps an older project read waits for its own observation',async t=>{
  const {turns,scan,advance,coord,engine,due} = replay(t);
  const s=session('codex','slow','api');
  turns.set(s.id,form(start));
  await scan([s]);
  advance(90_000);
  const old=await scan([s],'harbor');
  let finish!: () => void;
  t.mock.method(engine,'work',()=>new Promise<void>(resolve=>{finish=resolve;}),{times:1});
  const pending=coord.observe(old,old.projects[0]);
  advance(20_000);
  const current=await scan([s],'harbor');
  const next=coord.observe(current,current.projects[0]);
  assert.deepEqual(due(),[]);
  finish();
  await Promise.all([pending,next]);
  assert.deepEqual(due(),[s.id]);
});

test('delivery checks the current inbox even without an event and leaves widget previews independent',async t=>{
  const {turns,scan,advance,journal,coord} = replay(t);
  const rows=['answered','handed','recipient','item','receipt','edited'].map(id=>session('codex',id,'work'));
  for (const row of rows) turns.set(row.id,form(start));
  await scan(rows);
  advance(90_000);
  const s=await scan(rows);
  const requests=coord.observedRequests('harbor',s.generatedAt)!;
  const get = (name:string) => requests.get('codex:'+name)!;
  get('answered').item!.status='answered';
  get('handed').item!.status='handed';
  get('recipient').item!.threadId='codex:another';
  get('item').turn.item=undefined;
  get('receipt').turn.awaitingReceipt=true;
  get('edited').item!.question='A different question?';
  journal.syncPreviews([{id:'preview',revision:1,ask:'Review a chart',at:start,state:'ready',background:true,seen:false}],()=> 'Harbor');
  advance(20_000);
  assert.deepEqual(journal.due(),['preview']);
  assert.deepEqual(journal.due(),[]);
});

test('a unique live approval or sign-in can precede a transcript, while uncertain recipients stay silent',()=>{
  const j=new NotificationJournal(file());
  const approval=thread(10,10), login=thread(10,10,false,'claude:login'), duplicate=thread(10,10,true,'claude:duplicate');
  login.waiting='sign in';
  login.status!.reason='sign-in';
  const missing={...thread(10,10,true,'claude:missing'),projectId:'gone'};
  const vague={...thread(10,10,true,'claude:vague'),waiting:undefined};
  j.observe(snap(1),1);
  j.observe(snap(10,[approval,login,duplicate,duplicate,missing,vague]),10);
  assert.deepEqual(j.view().items.map(n=>n.thread),[approval.id,login.id]);
  j.observe(snap(100,[approval,login]),100);
  approval.live=false;
  assert.deepEqual(j.due(20100),[j.view().items.find(n=>n.thread===login.id)!.id]);
});

test('an expired or failed observation cancels delivery, and recovery keeps the same history',()=>{
  for (const failure of ['age','failure','disagreement','closed','mute']) {
    const j=new NotificationJournal(file());
    const s=thread(10,10);
    j.observe(snap(1),1);
    j.observe(snap(10,[s]),10);
    const id=j.view().items[0].id;
    if (failure==='failure') j.observe(snap(20,[s],[{...source(),ok:false}]),20);
    if (failure==='disagreement') s.status!.disagreement={scans:1,at:10};
    if (failure==='closed') s.closed=true;
    if (failure==='mute') j.change({action:'preferences',popups:false});
    assert.deepEqual(j.due(failure==='age'?180010:20010),[],failure);
    j.change({action:'preferences',popups:true});
    j.observe(snap(200000,[thread(200000,10)]),200000);
    assert.equal(j.view().items[0].id,id);
    assert.deepEqual(j.due(230000),[]);
  }
});

test('legacy read flags survive reclassification and a later explicit form starts its own delay',async t=>{
  const {journalFile,turns,scan,advance,coord} = replay(t);
  const s=session('codex','docs','docs'), live=session('codex','live','feat/errors');
  const legacy = [s,live].map((row,i)=>({
    kind:'thread',id:'original-'+i,thread:row.id,tool:row.tool,title:row.title,detail:'Answer requested',
    episode:JSON.stringify([row.id,'question',start]),at:start,active:true,read:i===1,
  }));
  const oldFile=file();
  writeFileSync(oldFile,JSON.stringify({version:1,items:legacy,popups:false,desktop:true}));
  const j=new NotificationJournal(oldFile,true,coord);
  turns.set(s.id,reply('Keep the old error format?'));
  turns.set(live.id,form(start));
  j.observe(await scan([s,live]));
  advance(90_000);
  j.observe(await scan([s,live]));
  assert.deepEqual(j.view().items.map(n=>[n.id,n.read]),[['original-1',true]]);
  assert.deepEqual(j.view().possible.map(n=>n.thread),[s.id]);
  assert.equal(JSON.parse(readFileSync(oldFile,'utf8')).items.find((n:{id:string})=>n.id==='original-0').read,false);
  assert.equal(j.view().desktop,true);
  assert.equal(j.view().popups,false);
  assert.deepEqual(j.due(),[]);
  advance(1);
  s.updatedAt=Date.now();
  turns.set(s.id,form(s.updatedAt));
  j.observe(await scan([s,live]));
  assert.deepEqual(j.view().possible,[]);
  advance(90_000);
  assert.deepEqual(j.due(),[]);
  const last=await scan([s,live]);
  j.observe(last);
  advance(20_000);
  assert.deepEqual(j.due(),[j.view().items[0].id]);
  const restarted=new NotificationJournal(oldFile,true,coord);
  restarted.observe(last);
  assert.deepEqual(restarted.view().items,j.view().items);
  assert.deepEqual(restarted.due(),[]);
  assert.doesNotMatch(readFileSync(journalFile,'utf8'),/Keep the old/);
});

test('an observed native prompt can precede inbox persistence, but a linked item cannot disappear',async t=>{
  const {scan,advance,coord,journal,due} = replay(t);
  const rows=['pending','linked'].map(id=>({...session('claude',id,'work'),live:true,waiting:'a permission prompt'}));
  const lookup=coord.observedRequests.bind(coord);
  let unlink=false;
  t.mock.method(coord,'observedRequests',(project:string,at:number)=>{
    const requests=lookup(project,at);
    for (const [id,row] of requests ?? []) if (id===rows[0].id || unlink)
      requests!.set(id,{...row,turn:{...row.turn,item:undefined},item:undefined});
    return requests;
  });
  await scan(rows);
  advance(90_000);
  await scan(rows);
  assert.equal(journal.view().items.length,2);
  unlink=true;
  advance(20_000);
  assert.deepEqual(due(),[rows[0].id]);
});
