// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BriefFactsInput } from '../src/core/brief-facts';
import { ActivityBriefs, type BriefRequest } from '../src/server/activity-brief';

const today = new Date(2026,11,17).getTime();
const view:BriefRequest = {projects:['harbor'],range:'today'};
const primary = {enable:true,choice:'first',excerpts:false};
const withBackup = {...primary,backup:'second'};
const valid = 'The importer requested a decision about compatibility.';

function fixture(t:TestContext, repair=false) {
  const dir = mkdtempSync(path.join(tmpdir(),'nethos-brief-routing-'));
  const file = path.join(dir,'summaries.json');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const project = {id:'harbor',root:'/example',name:'Harbor',baseBranch:'main'} as BriefFactsInput['project'];
  const events:BriefFactsInput['events'] = [
    {kind:'asked',at:today+10,threadId:'a',tool:'codex',text:'“Importer” asked: Keep private-example fields?'},
  ];
  const calls:{id:string;repair:boolean;packet:string}[]=[];
  let now=today+100, selected='first';
  let answer=async (id:string, retry:boolean):Promise<string>=>id==='first' && !retry ? 'Importer' : valid;
  const io:ConstructorParameters<typeof ActivityBriefs>[1]={
    now:()=>now, projects:()=>[project], choice:()=>({id:selected,label:selected,repair}),
    alternatives:()=>[{id:'second',label:'Backup'}],
    collect:()=>async()=>({project,runs:[],events,threads:[],sessions:[
      {id:'a',title:'Importer',tool:'codex',kind:'main',projectId:project.id,updatedAt:today+10},
    ]}),
    generate:async(packet,_signal,id,retry)=>{
      calls.push({id,repair:!!retry,packet});
      return answer(id,!!retry);
    },
  };
  const reopen=()=>new ActivityBriefs(file,io);
  const service=reopen();
  const enable=async(configure:typeof primary & {backup?:string})=>{
    await service.read({...view,configure});
    await setImmediate();
  };
  return {service,reopen,file,calls,events,enable,respond:(fn:typeof answer)=>answer=fn,
    switchProvider:()=>selected='other',clock:(at:number)=>now=at};
}

test('backup is opt-in and neither a manual nor a recurring recap can route to an unknown provider',async t=>{
  const {service,enable,calls}=fixture(t);
  await assert.rejects(service.read({...view,configure:{...primary,backup:'unknown'}}));
  await assert.rejects(service.read({...view,generate:{choice:'first',via:'unknown'}}));
  assert.equal(calls.length,0);
  await enable(primary);
  const report=(await service.read(view)).projects[0];
  assert.equal(report.reason,'invalid');
  assert.equal(report.backup,undefined);
  assert.deepEqual(calls.map(c=>c.id),['first']);
});

test('authorized backup uses the original event scope and its attribution survives restart',async t=>{
  const {service,enable,calls,reopen,events,clock}=fixture(t);
  await enable(withBackup);
  assert.deepEqual(calls.map(c=>c.id),['first','second']);
  assert.equal(calls[0].packet,calls[1].packet);
  assert.doesNotMatch(calls[1].packet,/private-example/);
  service.close();
  const next=reopen();
  const report=(await next.read(view)).projects[0];
  assert.equal(report.backup,'second');
  assert.equal(report.notes[0].source?.id,'second');
  assert.equal(report.reason,undefined);
  await next.tick();
  assert.equal(calls.length,2);
  events.push({kind:'finished',threadId:'a',at:today+200,text:''});
  clock(today+180_000);
  await next.tick();
  assert.deepEqual(calls.map(c=>c.id),['first','second','first','second']);
});

test('a format rejection can be repaired by the same provider without sending data elsewhere',async t=>{
  const {service,calls}=fixture(t,true);
  const report=(await service.read({...view,generate:{choice:'first',excerpts:false}})).projects[0];
  assert.deepEqual(calls.map(c=>[c.id,c.repair]),[['first',false],['first',true]]);
  assert.equal(report.notes[0].text,valid);
  assert.equal(report.reason,undefined);
});

test('a provider policy error is terminal even with repair and an authorized backup',async t=>{
  const {service,calls,enable,respond}=fixture(t,true);
  respond(async()=>{throw Error('API key restricted by provider policy');});
  await enable(withBackup);
  assert.deepEqual(calls.map(c=>c.id),['first']);
  assert.equal((await service.read(view)).projects[0].reason,'policy');
});

test('changing the primary while it answers prevents a delayed backup call',async t=>{
  const {service,calls,enable,respond,switchProvider}=fixture(t);
  let release!:(answer:string)=>void;
  respond(()=>new Promise<string>(resolve=>release=resolve));
  await enable(withBackup);
  switchProvider();
  release('Importer');
  await setImmediate();
  assert.deepEqual(calls.map(c=>c.id),['first']);
  const report=(await service.read(view)).projects[0];
  assert.equal(report.mode,'paused');
  assert.equal(report.notes.length,0);
});

test('one-off backup results retain their provider across reads without enabling automatic summaries',async t=>{
  const {service,calls}=fixture(t);
  const request={...view,generate:{choice:'first',via:'second',excerpts:false}};
  for (const read of [request,view]) {
    const result=await service.read(read);
    assert.equal(result.choice?.id,'first');
    assert.equal(result.projects[0].notes[0].source?.id,'second');
    assert.equal(result.projects[0].mode,'off');
  }
  await service.tick();
  assert.deepEqual(calls.map(c=>c.id),['second']);
});

test('the project offers a scoped alternative and credits the model that actually supplied the visible bullets',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {SummarySetting,DailyEvents}=await import('../ui/src/views/Since');
  const {service,calls,enable,reopen}=fixture(t);
  await enable(primary);
  const {choice,alternatives,projects:[report]}=await service.read(view);
  const options=renderToStaticMarkup(createElement(SummarySetting,{
    choice,alternatives,report,saving:false,save:()=>{},
  }));
  assert.match(options,/Try Backup · events only/);
  assert.match(options,/<option value="" selected="">None/);
  assert.doesNotMatch(options,/Try Backup with excerpts/);
  await enable(withBackup);
  service.close();
  const refreshed = (await reopen().read(view)).projects[0];
  const render=()=>renderToStaticMarkup(createElement(DailyEvents,{
    report:refreshed,choice,home:false,openThread:()=>{},open:()=>{},
  }));
  assert.match(render(),/Via Backup/);
  assert.doesNotMatch(render(),/Via first/);
  assert.deepEqual(calls.map(c=>c.id),['first','first','second']);
  refreshed.notes.push({day:today-1,text:valid,source:choice});
  assert.doesNotMatch(render(),/Backup and first/);
});

test('changing backup keeps a valid recap and disabling it while the first model responds prevents rerouting',async t=>{
  const {service,enable,calls,respond,events,clock}=fixture(t);
  respond(async()=>valid);
  await enable(primary);
  await enable(withBackup);
  assert.equal((await service.read(view)).projects[0].notes[0].text,valid);
  assert.equal(calls.length,1);
  let finish!:(value:string)=>void;
  respond(()=>new Promise(resolve=>finish=resolve));
  clock(today+180_000);
  events.push({kind:'finished',threadId:'a',at:today+200,text:''});
  const work=service.tick();
  await setImmediate();
  await enable(primary);
  finish('Importer');
  await work;
  assert.deepEqual(calls.map(c=>c.id),['first','first']);
  assert.equal((await service.read(view)).projects[0].backup,undefined);
});

test('old format failures can recover on a scheduled tick without charging again for a good saved day',async t=>{
  const {service,enable,calls,reopen,file,events,clock,respond}=fixture(t);
  respond(async()=>valid);
  await enable(primary);
  const tomorrow=new Date(2026,11,18).getTime();
  clock(tomorrow+100);
  events.push({kind:'resumed',threadId:'a',at:tomorrow+50,text:''});
  respond(async()=>'Importer');
  await service.tick();
  service.close();
  const stored=JSON.parse(readFileSync(file,'utf8'));
  const sub=stored[Object.keys(stored)[0]];
  const failure=sub.attempts.find((a:{day:number})=>a.day===tomorrow);
  assert.equal(failure.reason,'invalid');
  sub.attempts=[{day:failure.day,at:failure.at,digest:failure.digest,failed:true,reason:'invalid'}];
  writeFileSync(file,JSON.stringify(stored));
  const next=reopen();
  const before=calls.length;
  const yesterday=await next.read({...view,range:'yesterday'});
  assert.equal(yesterday.projects[0].notes[0].text,valid);
  assert.equal(calls.length,before);
  respond(async()=>'Import work resumed.');
  await next.tick();
  assert.equal(calls.length,before+1);
  assert.equal((await next.read(view)).projects[0].notes[0].text,'Import work resumed.');
});
