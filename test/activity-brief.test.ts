// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setImmediate } from 'node:timers/promises';
import type { BriefFactsInput } from '../src/core/brief-facts';
import type { HomeItem } from '../src/core/home';
import { ActivityBriefs, briefWindow, type BriefRequest } from '../src/server/activity-brief';

const today = new Date(2026,11,17).getTime();
const request: BriefRequest = {projects:['one'],range:'today'};
const enable = {...request,configure:{choice:'local',enable:true}};
function setup(t: TestContext, extra:BriefFactsInput['threads']=[]) {
  const dir = mkdtempSync(path.join(tmpdir(),'nethos-brief-'));
  const file = path.join(dir,'brief.json');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const projects = ['one','two'].map(id=>({id,root:'/private/path/'+id,name:id,baseBranch:'main'} as BriefFactsInput['project']));
  const events:BriefFactsInput['events'] = [{kind:'resumed',at:today+100,threadId:'id',text:'private content'}];
  const sent:string[] = [];
  let now = today+5000;
  let choice = 'local';
  let model = async (_signal:AbortSignal) => 'Importer resumed.';
  const io:ConstructorParameters<typeof ActivityBriefs>[1] = {
    now:()=>now,projects:()=>projects,choice:()=>({id:choice,label:choice}),
    collect:()=>project=>Promise.resolve({project,runs:[],events,threads:[{
      tool:'codex',title:'Importer '+project.id,id:'id',branch:'feat/local',live:false,updatedAt:0,
      phase:'finished',since:0,waitsOn:[],cwd:project.root,lastAsk:'private content',reply:'raw transcript',send:{ok:false,why:''},
    },...extra]}),
    generate:async (packet,signal)=>{sent.push(packet);return model(signal);},
  };
  const reopen = ()=>new ActivityBriefs(file,io);
  return {service:reopen(),reopen,events,sent,file,clock:(time:number)=>now=time,
    choose:(id:string)=>choice=id,generate:(fn:typeof model)=>model=fn};
}

test('visit and calendar windows exclude the following midnight and bound old visits',()=>{
  const now = today+10;
  const previous = new Date(today);
  previous.setDate(previous.getDate()-1);
  assert.equal(briefWindow(now,'yesterday').from,previous.getTime());
  assert.equal(briefWindow(now,'yesterday').until,today);
  assert.equal(briefWindow(now,'today').from,today);
  assert.equal(briefWindow(now,'visit',now-6).from,now-6);
  assert.equal(briefWindow(now,'visit',1).from,now-7*86400000);
  assert.equal(briefWindow(now,'day').from,now-86400000);
});

test('Home uses a reliable visit after a break and keeps the seven-day bound on local reads',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {SinceStrip,previousVisit}=await import('../ui/src/views/Since');
  const {service,events,clock,sent}=setup(t);
  const minute=60_000, day=1440*minute, now=today+13*60*minute, lunch=now-60*minute;
  clock(now);
  for(const invalid of [null,undefined,0,-1,NaN,Infinity,String(lunch),now+1,now-30*minute+1]) {
    assert.equal(previousVisit(invalid,now),undefined);
  }
  assert.equal(previousVisit(now-30*minute,now),now-30*minute);
  const strip=(seen?:number)=>renderToStaticMarkup(createElement(SinceStrip,{
    home:true,projects:['one'],stamp:'1',since:previousVisit(seen,now),open:()=>{},openThread:()=>{},
  }));
  assert.match(strip(),/aria-expanded="false".*Last 24 hours/);
  assert.match(strip(lunch),/aria-expanded="false".*Since your visit/);
  const old=now-21*day;
  assert.match(strip(old),/Since your visit.*7 days/);
  events.push({kind:'unblocked',at:lunch,text:'Ready for review'},{kind:'unblocked',at:now-9*day,text:'Earlier release'});
  for (const [since,from,expected] of [[lunch,lunch,1],[old,now-7*day,2]]) {
    const view=await service.read({...request,range:'visit',home:true,since});
    assert.equal(view.from,from);
    assert.equal(view.projects[0].facts.length,expected);
  }
  assert.equal(sent.length,0);
});

test('Home distinguishes complete quiet periods from missing projects and unavailable sources',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {SummaryStatus,DailyEvents}=await import('../ui/src/views/Since');
  const {service}=setup(t);
  const view=await service.read({...request,home:true,range:'yesterday'});
  const props={projects:request.projects,view,limited:false,retry:()=>{}};
  const status=(patch:Partial<Parameters<typeof SummaryStatus>[0]>)=>
    renderToStaticMarkup(createElement(SummaryStatus,{...props,...patch}));
  assert.match(status({}),/No changes recorded/);
  assert.equal(status({hasDecisions:true}),'');
  assert.match(status({hasDecisions:true,incomplete:true}),/role="status"/);
  for(const patch of [{incomplete:true},{inboxGap:true},{projects:['one','two']},{view:{...view,projects:[]}}]){
    const html=status(patch);
    assert.match(html,/role="status"/);
    assert.doesNotMatch(html,/No changes recorded/);
  }
  const report=view.projects[0];
  report.warning='Merge history unavailable.';
  assert.equal(status({}),'');
  const html=renderToStaticMarkup(createElement(DailyEvents,{report,home:true,open:()=>{},openThread:()=>{}}));
  assert.ok(html.includes(report.warning));
  assert.doesNotMatch(html,/<details/);
});

const question = (branch:string):HomeItem => ({
  id:'ask-'+branch, threadId:'codex:'+branch, type:'agent', ask:true, at:today, projectId:'one', project:'Harbor',
  where:'codex', title:'Check compatibility', question:'Keep the old error format?', snippet:'Keep the old error format? Yes · No',
  branch, reportedBranch:branch, checkoutBranch:branch,
});

test('Home ranks first-scan decisions before newer reports and respects the period, scope and freshness',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {homeReports}=await import('../ui/src/views/Since');
  const {service,sent}=setup(t);
  const view=await service.read({...request,projects:['one','two'],home:true});
  view.projects[1].facts=[];
  const first={...question('mobile'),projectId:'two',blocking:true};
  const second=question('server');
  const needs:HomeItem[]=[first,second,{...first,projectId:'other'},{...first,type:'message'},
    {...first,ask:false},{...first,at:view.from-1},{...first,at:view.until}];
  const generatedAt=view.until-1;
  const reports=(now:number)=>homeReports(view,{needs,generatedAt},now).map(x=>[x.report.id,x.waiting]);
  assert.deepEqual(reports(generatedAt),[['two',[first]],['one',[second]]]);
  assert.deepEqual(reports(generatedAt+600_000),[['one',[]]]);
  assert.deepEqual(sent,[]);
});

test('Home groups matching choices without merging destinations or displacing a plan with a cached recap',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {DailyEvents}=await import('../ui/src/views/Since');
  const {decisionGroups}=await import('../ui/src/views/HomeRequest');
  const {service,sent}=setup(t);
  await service.read({...request,generate:{choice:'local'}});
  const {projects:[report],choice}=await service.read({...request,home:true});
  const a=question('feat/errors'), b=question('fix/mobile');
  const plan={...question('db/locks'),id:'plan',threadId:'claude:plan',where:'claude',approval:true,
    question:undefined,snippet:'a plan to accept',title:'Verify migration',checkoutBranch:'main'};
  assert.deepEqual(decisionGroups([a,plan,b]),[[a,b],[plan]]);
  for(const other of [{...b,threadId:undefined},{...b,snippet:b.question+' Always · Never'},
    {...b,title:'Another task'},{...b,branch:a.branch},{...b,where:'cursor'}]){
    assert.deepEqual(decisionGroups([a,other]),[[a],[other]]);
  }
  const clipped=[a,b].map(x=>({...x,snippet:'An incomplete question…'}));
  assert.equal(decisionGroups(clipped).length,2);
  const render=(waiting:HomeItem[])=>renderToStaticMarkup(createElement(DailyEvents,{
    report,choice,home:true,waiting,open:()=>{},openThread:()=>{},
  }));
  const html=render([a,b,plan]);
  const visible=html.replace(/<[^>]+>/g,' ');
  assert.equal(visible.split(a.question!).length,2);
  assert.match(html,/aria-label="[^"]*feat\/errors"/);
  assert.match(html,/aria-label="[^"]*fix\/mobile"/);
  assert.match(html,/Verify migration.*Claude Code.*db\/locks.*main/);
  assert.doesNotMatch(html,/Importer resumed|Via local|Yes · No/);
  assert.match(render([a]),/feat\/errors.*Importer resumed/);
  assert.match(render([{...a,threadId:undefined}]),/Opens project Threads/);
  assert.doesNotMatch(render([{...a,question:'token=fixture-private'}]),/fixture-private/);
  // Home can refresh before the recorded highlights do. A request just set
  // aside must not reappear through the old summary link.
  report.covered=false;
  report.notes=[];
  report.highlights=[{index:0,pending:true,label:'Decision',text:'Outdated request',source:'Open thread'}];
  assert.doesNotMatch(render([]),/Outdated request/);
  assert.doesNotMatch(render([b]),/Outdated request/);
  assert.match(render([b]),/fix\/mobile/);
  assert.equal(sent.length,1);
});

test('Home puts reported issues ahead of routine projects and recaps while keeping live decisions first',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {DailyEvents,homeReports}=await import('../ui/src/views/Since');
  const {service,sent}=setup(t);
  const view=await service.read({...request,projects:['one','two'],home:true});
  const [routine,report]=view.projects;
  const issue={index:0,label:'Report',reportedBy:'Codex',reportedIssue:true as const,text:'Deployment failed.',source:'Open thread'};
  report.highlights=[issue];
  report.notes=[{day:today-86400000,text:'All checks passed.',source:view.choice}];
  report.facts.push({...report.facts[0],at:today-10,thread:'earlier'});
  const rank=(needs:HomeItem[])=>homeReports(view,{generatedAt:view.until-1,needs},view.until).map(r=>r.report.id);
  assert.deepEqual(rank([]),[report.id,routine.id]);
  assert.deepEqual(rank([question('main')]),[routine.id,report.id]);
  const render=(waiting:HomeItem[]=[])=>renderToStaticMarkup(createElement(DailyEvents,{
    report,home:true,waiting,open:()=>{},openThread:()=>{},
  }));
  const withNote=render();
  assert.match(withNote,/Deployment failed.*All checks passed/);
  const pending=render([{...question('mobile'),projectId:report.id}]);
  assert.match(pending,/mobile.*Deployment failed/);
  assert.doesNotMatch(pending,/All checks passed/);
  report.facts.push({...report.facts[0],thread:'release'});
  report.highlights.push({...issue,index:2,text:'Release is blocked.'});
  assert.match(render(),/Deployment failed.*Release is blocked/);
  assert.doesNotMatch(render(),/All checks passed/);
  report.covered=true;
  assert.match(render(),/Deployment failed.*Release is blocked/);
  assert.deepEqual(rank([]),[report.id,routine.id]);
  assert.deepEqual(sent,[]);
});

test('Home keeps the linked failure under a matching recap and uses a spare line for a grounded check',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {DailyEvents}=await import('../ui/src/views/Since');
  const reply='Staging tests failed. Local tests passed.';
  const recap='The API failed in staging and passed locally.';
  const check='Check whether the same test ran locally and in staging.';
  for (const manual of [false,true]) for (const excerpts of [false,true]) {
    const {service,generate,sent}=setup(t,[{
      id:'staging',tool:'codex',title:'Deploy API',branch:'release/api',cwd:'/example',live:false,
      updatedAt:today+50,since:today+50,replyAt:today+50,phase:'finished',reply,waitsOn:[],send:{ok:false,why:''},
    }]);
    generate(async()=>JSON.stringify([recap,check]));
    const options={choice:'local',excerpts};
    await service.read(manual ? {...request,generate:options} : {...request,configure:{...options,enable:true}});
    await setImmediate();
    const [overview]=(await service.read(request)).projects;
    assert.ok(overview.notes[0].text.includes(recap));
    const [report]=(await service.read({...request,home:true})).projects;
    const [issue]=report.highlights;
    assert.ok(issue?.reportedIssue);
    assert.equal(report.facts[issue.index].thread,'staging');
    const render=(waiting:HomeItem[])=>renderToStaticMarkup(createElement(DailyEvents,{
      report,home:true,waiting,open:()=>{},openThread:()=>{},
    }));
    const html=render([]);
    assert.match(html,/class="brief-source".*release\/api.*Staging tests failed/);
    assert.ok(!html.includes(recap));
    assert.equal(html.includes(check),excerpts);
    const waiting=render([question('mobile')]);
    assert.match(waiting,/mobile.*release\/api.*Staging tests failed/);
    assert.ok(!waiting.includes(check));
    assert.equal(sent.length,1);
    assert.equal(sent[0].includes(reply),excerpts);
    service.close();
  }
});

test('local report costs no calls, includes only requested projects and connects each exact conversation',async t=>{
  const {service,sent} = setup(t);
  const {projects} = await service.read({...request,projects:['two','two','one']});
  assert.deepEqual(projects.map(p=>[p.id,p.facts[0].thread,p.facts[0].title]),[
    ['one','id','Importer one'],['two','id','Importer two'],
  ]);
  assert.deepEqual((await service.read({...request,range:'yesterday'})).projects[0].facts,[]);
  await assert.rejects(service.read({...enable,projects:['one','two']}));
  await assert.rejects(service.read({...enable,configure:{choice:'other',enable:true}}));
  await service.tick();
  assert.equal(sent.length,0);
});

test('opt-in survives restart, coalesces repeated scans and drops outdated recaps on new facts',async t=>{
  const {service,reopen,events,sent,file,clock,choose} = setup(t);
  await service.read(enable);
  await setImmediate();
  assert.equal(sent.length,1);
  assert.match(sent[0],/Importer one/);
  assert.doesNotMatch(sent[0],/private|raw transcript|Importer two/);
  assert.doesNotMatch(readFileSync(file,'utf8'),/private|raw transcript|Importer one/);
  service.close();
  const next = reopen();
  assert.equal((await next.read(request)).projects[0].notes.length,1);
  events.unshift({kind:'finished',threadId:'id',at:today+200,text:'private reply'});
  assert.equal((await next.read(request)).projects[0].notes.length,0);
  await next.tick();
  assert.equal(sent.length,1);
  clock(today+180000);
  await next.tick();
  assert.equal(sent.length,2);
  clock(today+360000);
  await next.tick();
  assert.equal(sent.length,2);
  choose('another');
  events.unshift({kind:'stopped',threadId:'id',at:today+300,text:''});
  await next.tick();
  assert.equal(sent.length,2);
  const changed = (await next.read(request)).projects[0];
  assert.equal(changed.mode,'paused');
  assert.deepEqual(changed.notes,[]);
});

test('stopping mid-request aborts the model and a late result cannot restore consent',async t=>{
  const {service,generate,reopen,sent,clock} = setup(t);
  let release!: (value:string)=>void;
  let signal!:AbortSignal;
  generate(s=>new Promise<string>(resolve=>{signal=s;release=resolve;}));
  await service.read(enable);
  await setImmediate();
  await service.tick();
  assert.equal(sent.length,1);
  await service.read({...request,configure:{choice:'local',enable:false}});
  assert.ok(signal.aborted);
  release('Stale output');
  await setImmediate();
  clock(today+300000);
  const reset = reopen();
  await reset.tick();
  assert.equal(sent.length,1);
  assert.equal((await reset.read(request)).projects[0].mode,'off');
});

test('overnight rollover catches late events without using a full-day note for a partial visit',async t=>{
  const {service,sent,events,clock} = setup(t);
  await service.read(enable);
  await setImmediate();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate()+1);
  events.push({kind:'finished',threadId:'id',at:+tomorrow-1,text:''});
  clock(+tomorrow+100);
  await service.tick();
  assert.equal(sent.length,2);
  assert.equal((await service.read({...request,range:'yesterday'})).projects[0].notes.length,1);
  assert.equal((await service.read({...request,range:'visit',since:+tomorrow-2})).projects[0].notes.length,0);
  assert.equal((await service.read(request)).projects[0].facts.length,0);
});

test('failed model output keeps the local evidence, backs off and never echoes provider errors',async t=>{
  const {service,generate,clock,sent} = setup(t);
  generate(async()=>{throw Error('private metadata');});
  await service.read(enable);
  await setImmediate();
  const report=(await service.read(request)).projects[0];
  assert.equal(report.mode,'failed');
  assert.ok(report.facts.length);
  assert.doesNotMatch(JSON.stringify(report),/private/);
  clock(today+4*60_000);
  await service.tick();
  assert.equal(sent.length,1);
});

test('a late reply preserves both calendar days for the same thread and an earlier failure cannot starve today',async t=>{
  const {service,clock,events,sent,generate} = setup(t);
  generate(async()=>{throw Error('unavailable');});
  await service.read(enable);
  await setImmediate();
  const nextDay = new Date(today);
  nextDay.setDate(nextDay.getDate()+1);
  clock(+nextDay+10);
  events.push({kind:'finished',threadId:'id',at:+nextDay,text:''});
  generate(async()=>sent.length===2 ? 'The importer finished.' : 'The importer resumed.');
  await service.tick();
  const report = (await service.read({...request,range:'visit',since:today+1})).projects[0];
  assert.equal(report.facts.length,2);
  assert.deepEqual(report.notes.map(n=>n.day),[+nextDay,today]);
  assert.equal(report.mode,'enabled');
});

test('Home includes clone conversations without sharing the parent consent or duplicating merge history',async t=>{
  const {file}=setup(t);
  const lead={id:'one',name:'Harbor',root:'/example',baseBranch:'main'} as BriefFactsInput['project'];
  const clone={...lead,id:'two',group:'Harbor',name:'Harbor copy'};
  const calls:string[]=[];
  const service=new ActivityBriefs(file,{
    now:()=>today+50,projects:()=>[lead,clone],choice:()=>({id:'local',label:'local'}),
    collect:()=>async project=>({project,runs:[],threads:[],
      sessions:[{id:project.id,projectId:project.id,title:project.name,kind:'main',tool:'codex',updatedAt:today+10}],
      history:{kind:'merges',ref:'main',entries:[{sha:'abcdef123',at:today+5,subject:'Merge'}]},
      events:[{at:today+10,kind:'resumed',threadId:project.id,text:''}],
    }),
    generate:async input=>{calls.push(input);return 'Importer resumed.';},
  });
  await service.read(enable);
  await setImmediate();
  const report=(await service.read({...request,home:true})).projects[0];
  assert.equal(report.facts.filter(f=>f.kind==='merge').length,1);
  assert.deepEqual(report.facts.filter(f=>f.kind==='thread').map(f=>f.thread),['one','two']);
  assert.equal(calls.length,1);
  assert.doesNotMatch(calls[0],/Harbor copy/);
  await service.read({...request,generate:{choice:'local',excerpts:true}});
  const combined=(await service.read({...request,home:true})).projects[0];
  assert.equal(combined.notes.length,1);
  assert.equal(combined.highlights.length,1);
  assert.equal(combined.facts[combined.highlights[0].index].thread,clone.id);
  assert.ok(calls.every(packet=>!packet.includes('Harbor copy')));
});

test('Home and the opt-in recap retain uncertainty when a reported question came only from prose',async t=>{
  const {service,sent,events}=setup(t);
  const text='Should we keep the old schema?';
  events.push({at:today+250,threadId:'id',kind:'possible',tool:'codex',text});
  const local=(await service.read({...request,home:true})).projects[0];
  assert.deepEqual(local.highlights.map(h=>h.label),['Activity']);
  assert.equal(sent.length,0);
  await service.read({...request,generate:{choice:'local',excerpts:true}});
  const [record]=JSON.parse(sent[0]);
  assert.match(record.detail,/Possible question/);
  assert.equal(record.excerpt,undefined);
  assert.ok(!sent[0].includes(text));
});

test('a one-off recap covers exactly the selected visit and never subscribes, duplicates a click or calls from a read',async t=>{
  const {service,sent,events,generate,reopen} = setup(t);
  events.push({at:today+250,threadId:'id',kind:'asked',tool:'codex',text:'“Importer one” asked: Preserve legacy IDs?'});
  const visit:BriefRequest = {projects:['one'],range:'visit',since:today+150,generate:{choice:'local',excerpts:true}};
  let release!: (value:string)=>void;
  generate(()=>new Promise<string>(resolve=>release=resolve));
  const a = service.read(visit);
  const b = service.read(visit);
  await setImmediate();
  assert.equal(sent.length,1);
  assert.match(sent[0],/Preserve legacy IDs/);
  assert.doesNotMatch(sent[0],/resumed|private|Importer two/);
  assert.equal((await service.read({...visit,generate:undefined})).projects[0].generating,true);
  release('The importer asked whether to preserve legacy IDs.');
  for (const read of [a,b,service.read(visit)]) {
    const report = (await read).projects[0];
    assert.equal(report.mode,'off');
    assert.equal(report.notes[0].selected,true);
    assert.equal(report.covered,true);
    assert.equal(report.facts[report.highlights[0].index].thread,'id');
  }
  await service.tick();
  assert.equal(sent.length,1);
  assert.equal((await service.read(request)).projects[0].notes.length,0);
  assert.equal((await reopen().read({...visit,generate:undefined})).projects[0].notes.length,0);
  await assert.rejects(service.read({...visit,home:true}));
  await assert.rejects(service.read({...visit,projects:['one','two']}));
  await assert.rejects(service.read({...visit,generate:{choice:'different'}}));
  assert.equal(sent.length,1);
});

test('manual retry bypasses failed cooldown, repairs the daily cache and never discloses diagnostics',async t=>{
  const {service,sent,file,generate,reopen} = setup(t);
  generate(async()=>{throw Error('429 usage limit. private account data');});
  await service.read(enable);
  await setImmediate();
  const failed=(await service.read(request)).projects[0];
  assert.equal(failed.reason,'quota');
  assert.equal(failed.notes.length,0);
  assert.ok(failed.highlights.length);
  assert.doesNotMatch(JSON.stringify(failed)+readFileSync(file,'utf8'),/private account/);
  generate(async()=>'Importer -> resumed.');
  const success=(await service.read({...request,generate:{choice:'local'}})).projects[0];
  assert.equal(sent.length,2);
  assert.equal(success.notes[0].text,'Importer → resumed.');
  assert.equal(success.reason,undefined);
  const next = reopen();
  assert.equal((await next.read(request)).projects[0].notes.length,1);
  await next.tick();
  assert.equal(sent.length,2);
});

test('only explicit consent adds excerpts to an automatic recap and sensitive fragments stay out',async t=>{
  const {service,events,sent,file} = setup(t);
  const add = (text:string) => events.push({kind:'asked',threadId:'id',tool:'codex',at:today+200,text:'“Importer one” asked: '+text});
  add('Which CSV format?');
  await service.read(enable);
  await setImmediate();
  assert.doesNotMatch(sent[0],/CSV/);
  const optIn = {...enable,configure:{...enable.configure,excerpts:true}};
  await service.read(optIn);
  await setImmediate();
  assert.match(sent[1],/CSV/);
  assert.equal((await service.read(request)).projects[0].covered,true);
  assert.doesNotMatch(readFileSync(file,'utf8'),/CSV/);
  await service.read(enable);
  await setImmediate();
  assert.doesNotMatch(sent[2],/CSV/);
  assert.equal((await service.read(request)).projects[0].covered,false);
  events.pop();
  add('token=should-be-omitted');
  await service.read(optIn);
  await setImmediate();
  assert.doesNotMatch(sent[3],/should-be-omitted/);
  assert.doesNotMatch(JSON.stringify(await service.read(request)),/should-be-omitted/);
});

test('changing the model discards a late result and invalid output leaves a usable handoff',async t=>{
  const {service,choose,generate} = setup(t);
  let release!: (value:string)=>void;
  generate(()=>new Promise<string>(resolve=>release=resolve));
  const call = service.read({...request,generate:{choice:'local'}});
  await setImmediate();
  choose('another');
  release('Stale.');
  await assert.rejects(call);
  generate(async()=>'<script>bad</script>');
  const report=(await service.read({...request,generate:{choice:'another'}})).projects[0];
  assert.equal(report.reason,'invalid');
  assert.equal(report.notes.length,0);
  assert.ok(report.highlights.length);
});

test('a new turn with unchanged wording invalidates the previous recap',async t=>{
  const {service,events}=setup(t);
  await service.read(enable);
  await setImmediate();
  assert.equal((await service.read(request)).projects[0].notes.length,1);
  events[0].at++;
  assert.equal((await service.read(request)).projects[0].notes.length,0);
});

test('recap keeps qualifications together and renders independent outcomes as an accessible list after restart',async t=>{
  const {service,generate,reopen}=setup(t);
  generate(async()=>'- **Importer** shipped v2.3.1.\r\n  Staging is still pending.\n\n- Keep the old error code?\n• The audit needs review.');
  await service.read(enable);
  await setImmediate();
  const report = (await reopen().read(request)).projects[0];
  const points = report.notes[0].text.split('\n');
  assert.deepEqual(points,['Importer shipped v2.3.1. Staging is still pending.','Keep the old error code?','The audit needs review.']);

  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const { DailyEvents } = await import('../ui/src/views/Since');
  const html = renderToStaticMarkup(createElement(DailyEvents,{report,home:false,openThread:()=>{},open:()=>{}}));
  assert.ok(html.includes('<ul>'+points.map(text=>'<li>'+text+'</li>').join('')+'</ul>'));
  assert.ok(!html.includes('brief-picks'));
  assert.match(html,/class="brief-source"/);
});

test('short recaps keep prose intact and drop a lone list marker',async t=>{
  for (const prefix of ['','- ']) {
    const {service,generate}=setup(t);
    generate(async()=>prefix+'The build took 2.7 s.\nOnly local checks passed.');
    const report = (await service.read({...request,generate:{choice:'local'}})).projects[0];
    assert.equal(report.notes[0].text,'The build took 2.7 s. Only local checks passed.');
  }
});

test('rejects mirrored transcripts and titles, preserves negative findings and coalesces repeated bullets',async t=>{
  const {service,events,generate}=setup(t);
  events.push({at:today+200,tool:'codex',threadId:'id',kind:'asked',text:'“Importer one” asked: Keep CSV output?'});
  const read=async (reply:string)=>{
    generate(async()=>reply);
    return (await service.read({...request,generate:{choice:'local',excerpts:true}})).projects[0];
  };
  for (const reply of ['- Keep CSV output?', 'Codex asked: “Keep CSV output?”', 'Importer one.', 'Yes, I agree.', '- Bearer private-example', '- Unverified https://example.invalid/']) {
    const report=await read(reply);
    assert.equal(report.reason,'invalid');
    assert.ok(report.highlights.length);
    assert.equal(report.notes.length,0);
  }
  assert.equal((await read('- '+'Word '.repeat(40))).reason,'tooLong');
  assert.equal((await read('  ')).reason,'empty');
  const result=await read('- No tests failed.\n- No tests failed.\n- Staging still needs verification.');
  assert.equal(result.notes[0].text,'No tests failed.\nStaging still needs verification.');
});

test('keeps complete points above 320 characters, ignoring repeated titles and excess bullets',async t=>{
  const {service,generate}=setup(t);
  const points=[
    'A decision was requested on preserving CSV output for offline exports after the compatibility change in the receipts service.',
    'The print layout and tax rounding changes landed on the main branch. The release checklist still needs verification.',
    'Codex resumed the receipt import work after the fixture update. No production export has been recorded in this period.',
  ];
  assert.ok(points.join('\n').length>320);
  generate(async()=>['**Summary**','- Importer one',...points.map(p=>'- '+p),'- Additional activity recorded.'].join('\n'));
  const report=(await service.read({...request,generate:{choice:'local'}})).projects[0];
  assert.deepEqual(report.notes[0].text.split('\n'),points);
  assert.ok(report.covered);
});

test('switching providers mid-call cannot attribute the original response to the new provider',async t=>{
  const {service,choose,generate,sent}=setup(t);
  let finish!:(text:string)=>void;
  generate(()=>new Promise(resolve=>finish=resolve));
  const first=service.read({...request,generate:{choice:'local'}});
  await setImmediate();
  choose('other');
  assert.equal((await service.read(request)).projects[0].generating,false);
  const next={...request,generate:{choice:'other'}};
  const busy=(await service.read(next)).projects[0];
  assert.equal(busy.reason,'busy');
  finish('Old result.');
  await assert.rejects(first);
  generate(async()=>'New result.');
  const last=(await service.read(next)).projects[0];
  assert.equal(last.notes[0].text,'New result.');
  assert.equal(sent.length,2);
});

test('retry preserves automatic sharing scope, and an in-progress attempt replaces the error',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {SummarySetting}=await import('../ui/src/views/Since');
  for (const excerpts of [false,true]) {
    const {service,generate,sent,events}=setup(t);
    events.push({at:today+150,threadId:'id',kind:'asked',text:'“Importer one” asked: Retain the backup format?'});
    generate(async()=>{throw Object.assign(Error('ignored'),{reason:'EMPTY_REPLY'});});
    await service.read({...enable,configure:{...enable.configure,excerpts}});
    await setImmediate();
    const {choice,projects:[report]}=await service.read(request);
    assert.equal(report.reason,'empty');
    assert.equal(report.retryExcerpts,excerpts);
    const html=(generating:boolean)=>renderToStaticMarkup(createElement(SummarySetting,{
      choice,report:{...report,generating},saving:false,save:()=>{},openAgentSettings:()=>{},
    }));
    assert.match(html(false),excerpts ? /Retry with excerpts/ : /Retry with event details only/);
    assert.doesNotMatch(html(true),/Retry|empty reply|reply was empty/);
    assert.match(html(true),/role="status"/);
    generate(async()=>'Backup compatibility was raised.');
    await service.read({...request,generate:{choice:'local',excerpts:report.retryExcerpts}});
    assert.equal(sent.length,2);
    assert.equal(sent[0],sent[1]);
    assert.equal(sent[1].includes('backup format'),excerpts);
    assert.equal((await service.read(request)).projects[0].reason,undefined);
  }
});

test('diagnoses missing CLI, authentication and provider reply limits without echoing diagnostics',async t=>{
  for (const [message,code,expected] of [['Claude Code CLI not found','','missing'],['Codex is not signed in','','signIn'],
    ['Not logged in','','signIn'],['private','REPLY_TOO_LONG','tooLong'],['private','TIMED_OUT','timeout']]) {
    const {service,generate}=setup(t);
    generate(async()=>{throw Object.assign(Error(message),{reason:code});});
    const report=(await service.read({...request,generate:{choice:'local'}})).projects[0];
    assert.equal(report.reason,expected);
    assert.ok(report.highlights.length);
    assert.doesNotMatch(JSON.stringify(report),/private/);
  }
});

test('a manual failure survives polling alongside another day’s good note until a successful retry',async t=>{
  const {service,generate,clock,events}=setup(t);
  await service.read(enable);
  await setImmediate();
  const midnight=new Date(today);
  midnight.setDate(midnight.getDate()+1);
  clock(+midnight+500);
  events.push({kind:'finished',threadId:'id',at:+midnight+5,text:''});
  const period:BriefRequest={projects:['one'],range:'visit',since:today+1};
  const retry={...period,generate:{choice:'local',excerpts:true}};
  generate(async()=>'');
  await service.read(retry);
  const report=(await service.read(period)).projects[0];
  assert.equal(report.notes.length,1);
  assert.equal(report.reason,'empty');
  assert.equal(report.retryExcerpts,true);
  generate(async()=>'The import resumed and the turn ended.');
  await service.read(retry);
  const done=(await service.read(period)).projects[0];
  assert.equal(done.reason,undefined);
  assert.ok(done.covered);
});

test('a cached day excludes only its own merges from a multi-day local recap and source links stay accurate',async t=>{
  const {file}=setup(t);
  const project={id:'one',name:'Example',root:'/example',baseBranch:'main'} as BriefFactsInput['project'];
  const service=new ActivityBriefs(file,{
    now:()=>today+5000,projects:()=>[project],choice:()=>({id:'local',label:'local'}),
    collect:()=>async()=>({project,runs:[],events:[],threads:[],history:{kind:'gitlab',ref:'main',
      entries:[-30,60].map((offset,i)=>({sha:'1234567'+i,at:today+offset,request:20+i,subject:'Merge'}))}}),
    generate:async()=>'The second change landed.',
  });
  await service.read(enable);
  await setImmediate();
  const report=(await service.read({...request,range:'visit',since:today-100})).projects[0];
  assert.equal(report.facts.length,2);
  assert.equal(report.notes.length,1);
  assert.equal(report.highlights.length,1);
  const [point]=report.highlights;
  assert.match(point.text,/!20/);
  assert.doesNotMatch(point.text,/!21/);
  assert.equal(report.facts[point.index].at,today-30);
});

test('project recap leads with the greeting and at most three bullets, deferring the timeline until opened',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {SinceStrip,DailyEvents,greeting}=await import('../ui/src/views/Since');
  const navigation={openThread:()=>{},open:()=>{}};
  const strip=(home:boolean)=>renderToStaticMarkup(createElement(SinceStrip,{...navigation,home,projects:['one'],stamp:'1'}));
  assert.match(strip(false),/brief-welcome.*aria-expanded="true"/);
  assert.doesNotMatch(strip(true),/brief-welcome|aria-expanded="true"/);
  assert.equal(new Set([2,8,13,19].map(greeting)).size,4);
  const {service}=setup(t);
  const report=(await service.read(request)).projects[0];
  report.notes=[{day:today,text:'First result.\nSecond result.\nThird result.'}];
  const html=renderToStaticMarkup(createElement(DailyEvents,{report,...navigation,home:false}));
  assert.equal(html.match(/<li>/g)?.length,3);
  assert.doesNotMatch(html,/<ol>|raw transcript|Third result/);
});
