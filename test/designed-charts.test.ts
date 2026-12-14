// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { EXAMPLE_CHART, validateChart, type ChartDefinition } from '../src/core/widgets/chart-spec';
import { computeChart } from '../src/core/widgets/chart-data';
import type { MetricContext } from '../src/core/widgets/metrics';
import { exportRecipe, localRecipeSpec, parseRecipe } from '../src/core/widgets/recipe';
import type { WidgetQuery, WidgetSpec } from '../src/core/widgets/types';
import { DesignDrafts, type DraftAnswer } from '../src/core/widgets/drafts';
import { NotificationJournal } from '../src/core/notifications';
import { STATUS_LIMITS } from '../src/core/status';

const now = 1_900_000_000_000;
const query:WidgetQuery = {source:'threads',groupBy:'statusClass',measure:'count'};
const pie:WidgetSpec = {id:'chart-pie',kind:'query',title:'Waiting vs running',projects:['qa'],place:'qa',ask:'Pie',view:'table',query,chart:EXAMPLE_CHART,refreshMin:0,createdAt:now};
function fixture() {
  const session = (id:string,status:string,extra:object={}) => ({id,kind:'main',projectId:'qa',tool:'codex',status:{status,seenAt:now},...extra});
  const sessions = [...Array.from({length:3},(_,i)=>session('wait'+i,'needs-you')),...Array.from({length:7},(_,i)=>session('run'+i,'working')),
    ...Array.from({length:4},(_,i)=>session('idle'+i,'quiet')),session('run0','working'),session('sub','working',{kind:'subagent'}),
    session('closed','working',{closed:true}),session('elsewhere','needs-you',{projectId:'other'})];
  return {now,projects:[{id:'qa',name:'QA',branches:[],landed:[]}],sessions,sources:[{tool:'codex',ok:true}],
    threads:new Map(),work:new Map()} as unknown as MetricContext;
}
test('pie counts canonical main threads, keeps zero groups and discloses unknown coverage',()=>{
  const ctx=fixture();
  const get=(ctx:MetricContext)=>{const result=computeChart(pie,ctx);assert.equal(result.data.kind,'chart');return {...result,data:result.data};};
  const first=get(ctx);
  assert.deepEqual(first.data.rows,[{statusClass:'waiting',count:3},{statusClass:'running',count:7}]);
  assert.match(first.note,/10 running or waiting · 4 other/);
  ctx.sessions[0].status!.status='working';
  assert.deepEqual(get(ctx).data.rows.map(r=>r.count),[2,8]);
  assert.deepEqual(get({...ctx,now:now+STATUS_LIMITS.unseenMs}).data.rows.map(r=>r.count),[2,0]);
  assert.match(get({...ctx,sessions:[]}).data.empty!,/No threads/);
  assert.match(get({...ctx,sessions:[],sources:ctx.sources!.map(s=>({...s,ok:false}))}).data.empty!,/unavailable/);
  const donut={...EXAMPLE_CHART,colors:['#825acd','#33ae83'],layers:[{...EXAMPLE_CHART.layers[0],opacity:0.75,innerRadius:42}]};
  assert.deepEqual(validateChart(donut,query),donut);
});
test('chart fields, shapes, styling, live rows and portable filters share one checked contract',()=>{
  for(const bad of [{url:'https://example.com'}, {colors:['url(x)']},{dimensions:['__proto__']},{version:2},
    {layers:[{mark:'point',x:'count',y:'absent'}]},{layers:[{mark:'arc',angle:'count',color:'statusClass',opacity:-1}]}])
    assert.throws(()=>validateChart({...EXAMPLE_CHART,...bad},query));
  const q:WidgetQuery={source:'branches',groupBy:'branch',measure:'ahead',filters:[{field:'branch',op:'eq',value:'private-release'}]};
  const scatter:ChartDefinition={version:1,dimensions:['branch'],measures:['ahead','behind'],layers:[{mark:'point',x:'ahead',y:'behind',color:'branch'},{mark:'rule',target:3}],domain:'expanding'};
  const spec={...pie,query:q,chart:scatter};
  const exported=exportRecipe(spec);
  assert.equal(exported.version,2);
  assert.ok(!JSON.stringify(exported).includes('private-release'));
  const imported=localRecipeSpec(parseRecipe(JSON.stringify(exported),[]),[],'new-project',['release']);
  assert.deepEqual(imported.chart,scatter);assert.deepEqual(imported.projects,['new-project']);assert.equal(imported.query?.filters?.[0].value,'release');
  const ctx=fixture();ctx.projects[0].branches=[{exists:true,name:'private-release',ahead:9,behind:4}] as never;
  const {data}=computeChart(spec,ctx);assert.equal(data.kind,'chart');assert.deepEqual(data.rows,[{branch:'private-release',ahead:9,behind:4}]);assert.deepEqual(data.extent,[0,9]);
  const tree:ChartDefinition={version:1,dimensions:['branch'],measures:['ahead'],layers:[],renderer:{id:'treemap',version:1}};
  assert.deepEqual(validateChart(tree,q),tree);
  const future=exportRecipe({...spec,chart:{...tree,renderer:{id:'treemap',version:2}}});
  assert.equal(localRecipeSpec(parseRecipe(JSON.stringify(future),[]),[],'new-project',['release']).chart?.renderer?.version,2);
  assert.throws(()=>validateChart({...tree,renderer:{id:'treemap',version:1,script:'x'}},q));
  const heat={version:1,dimensions:['tool','statusClass'],measures:['count'],facet:'tool',layers:[{mark:'rect',x:'tool',y:'statusClass',color:'count'}]};
  assert.deepEqual(validateChart(heat,{...query,groupBy:'tool'}),heat);
});
test('background revisions survive restart, announce once, preserve retry context and suppress obsolete completions',async t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'nethos-chart-jobs-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'drafts.json'), journal=new NotificationJournal(path.join(dir,'notices.json'),true);
  journal.change({action:'preferences',popups:false,desktop:false});
  const runs=new Map<string,(answer:DraftAnswer)=>void>();
  const create=()=>new DesignDrafts(file,(j,signal,checking)=>{checking();return new Promise(res=>runs.set(j.id,res));},()=>{});
  let jobs=create();
  const finish=async(id:string)=>{runs.get(id)!({how:'model',result:{spec:pie,data:{kind:'chart',rows:[],columns:[]},at:now}});await new Promise<void>(r=>setImmediate(r));};
  const first=jobs.start({id:randomUUID(),ask:'pie',place:'qa'});assert.equal(first.state,'checking');
  jobs.action(first.id,'background');await finish(first.id);
  const sync=()=>journal.syncPreviews(jobs.notices(),()=> 'QA');
  assert.equal(sync(),true);assert.equal(sync(),false);assert.deepEqual(journal.due(),[]);
  assert.equal(journal.view().items[0].id,first.id);assert.equal(journal.view().items[0].read,false);
  jobs=create();assert.deepEqual(jobs.get(first.id).answer?.result.spec,pie);
  jobs.action(first.id,'seen');sync();assert.equal(journal.view().items[0].read,true);
  const revision=jobs.start({id:randomUUID(),ask:'donut',previous:pie,place:'qa',replaces:first.id});assert.equal(revision.revision,2);assert.equal(revision.prior?.spec.title,pie.title);sync();assert.equal(journal.view().items.length,0);
  const last=jobs.start({id:randomUUID(),ask:'violet donut',previous:pie,place:'qa',replaces:revision.id});
  await finish(revision.id);assert.throws(()=>jobs.get(revision.id));assert.equal(jobs.notices().length,0);
  jobs.stop();jobs=create();assert.match(jobs.get(last.id).error!,/Retry/);assert.equal(jobs.get(last.id).prior?.spec.title,pie.title);
  sync();assert.equal(journal.view().items[0].kind,'widget-preview');
  jobs.action(last.id,'discard');sync();assert.deepEqual(journal.view().items,[]);
  const inline=jobs.start({id:randomUUID(),ask:'pie'});await finish(inline.id);jobs.action(inline.id,'seen');
  assert.deepEqual(jobs.notices(Date.now()+100000),[]);
  jobs=create();sync();
  assert.equal(journal.view().items[0].id,inline.id);
  assert.equal(journal.view().items[0].read,true);
  assert.deepEqual(journal.due(),[]);
});

test('local category styles rebind together with filters and private values stay on the author’s machine',()=>{
  const q:WidgetQuery={source:'branches',groupBy:'branch',measure:'count',filters:[{field:'project',op:'eq',value:'Sensitive account'}]};
  const chart:ChartDefinition={version:1,dimensions:['branch'],measures:['count'],layers:[{mark:'arc',angle:'count',color:'branch'}],
    overrides:[{field:'branch',value:'private/name',color:'#223344'}]};
  const recipe=exportRecipe({...pie,chart,query:q});
  assert.doesNotMatch(JSON.stringify(recipe),/Sensitive account|private\/name/);
  const checked=parseRecipe(JSON.stringify(recipe),[]);
  assert.throws(()=>localRecipeSpec(checked,[],'team',['Harbor']));
  const rebound=localRecipeSpec(checked,[],'team',['Harbor','feature/QA']);
  assert.deepEqual(rebound.chart?.overrides,[{field:'branch',value:'feature/QA',color:'#223344'}]);
  assert.equal(rebound.query?.filters?.[0].value,'Harbor');
});

test('last expanding scale and local chart survive restart, smaller readings and a provider outage',async t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'nethos-chart-scale-'));
  process.env.NETHOS_DATA=dir;process.env.NETHOS_NO_SECRETS='1';
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {Widgets}=await import('../src/core/widgets');
  const ctx=fixture();
  const make=()=>{const w=new Widgets({} as never,{} as never,{} as never);
    Object.assign(w,{context:async()=>({...ctx,picked:ctx.projects,all:ctx.projects})});return w;};
  const chart:ChartDefinition={version:1,dimensions:['statusClass'],measures:['count'],layers:[{mark:'bar',x:'statusClass',y:'count'}],domain:'expanding'};
  const saved=await make().save({...pie,chart},undefined,null);
  const first=saved.data;assert.equal(first?.kind,'chart');assert.deepEqual(first.extent,[0,7]);
  ctx.sessions=ctx.sessions.filter(s=>s.id==='wait0');
  const next=(await make().list('qa'))[0];assert.equal(next.data?.kind,'chart');assert.deepEqual(next.data.extent,[0,7]);
  assert.deepEqual(next.data.rows,[{statusClass:'waiting',count:1}]);assert.deepEqual((await make().list('elsewhere')),[]);
  const changed=await make().save({...next.spec,chart:{...chart,domain:[0,1]}},undefined,next.spec);
  assert.deepEqual(changed.spec.chart?.domain,[0,1]);
  await assert.rejects(make().save({...next.spec,title:'Stale revision'},undefined,next.spec),/changed/);
});
