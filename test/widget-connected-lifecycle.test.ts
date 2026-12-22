// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import type { AgentProvider, AskInput } from '../src/core/agent/types';
import type { WidgetResult } from '../src/core/widgets/types';
import type { WidgetInventory } from '../src/core/widget-sources/providers';

const scratch = mkdtempSync(path.join(tmpdir(),'nethos-connected-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch,{recursive:true,force:true}));

const question = 'How many of my calendar events had a guest who emailed me in Gmail in the last 7 days?';
const calendarPin = 'a'.repeat(64), mailPin = 'b'.repeat(64);
const calendar = ['google_calendar.get_profile','google_calendar.search_events','google_calendar.read_event'];
const rawData = /private-(?:event|message|title|subject|guest)|@fixture\.invalid/;
const values = (r: WidgetResult) => r.data?.kind === 'series' && r.data.series[0].values;
const unexpected = async () => { throw Error('Unexpected fixture read'); };

test('a mixed chart combines current Jira issues with only Slack posts inside the requested period', async () => {
  const {readConnectedActivity}=await import('../src/core/widget-sources/project-connections');
  const {proposeWidget}=await import('../src/core/widget-sources/widget-planner');
  const {connectedResult}=await import('../src/core/widget-sources/connected-read');
  const now=new Date(2026,3,22,12).getTime();
  const first=new Date(2026,3,9).getTime();
  const workspace={id:'work',slug:'work',root:scratch};
  const tools=['slack.slack_read_channel','slack.slack_list_user_channels'];
  const codex:WidgetInventory={provider:'codex',servers:['codex_apps'],tools:tools.map(tool=>({
    provider:'codex',server:'codex_apps',tool,callable:true,inputSchema:{},description:'',fingerprint:mailPin}))};
  const claude:WidgetInventory={provider:'claude',servers:['plugin:design:atlassian'],tools:[]};
  const context={project:workspace as never,settings:{sources:{claude:true,codex:true}} as never,
    signal:new AbortController().signal,gitlab:[],tools:async (host:'codex'|'claude')=>({codex,claude})[host]};
  const {filter}=await proposeWidget('Show Jira project OPS issues and Slack posts in #delivery for the last 14 days.',
    {codex,claude,gitlab:[],unchecked:[]},async()=>({provider:'Fixture',output:JSON.stringify({
      services:['jira','slack'],operation:'totals',days:14,forward:false,compare:false,scopes:{jira:'OPS',slack:'delivery'}})}));
  const calls:string[]=[];
  const run=()=>readConnectedActivity(context,filter,now,{
    issues:async(service,host,root,key)=>{
      assert.deepEqual([service,host,root,key],['jira','claude',scratch,'OPS']);
      calls.push(service);
      return {total:6,complete:true,pin:calendarPin};
    },
    tracker:unexpected,calendar:unexpected,scopes:unexpected,
  },async(host,root,f,since)=>{
    assert.deepEqual([host,root,f.channel,since],['codex',scratch,'delivery',first]);
    calls.push(f.service);
    return {events:[first-1,first,now,now+1].map((at,i)=>({id:String(i),at})),complete:true,pin:mailPin};
  },unexpected);
  const result=await run();
  const {data}=connectedResult(filter,result.counts);
  assert.ok(data.kind==='series');
  assert.deepEqual(data.x,['Slack','Jira']);
  assert.deepEqual(data.series[0].values,[2,6]);
  codex.tools.pop();
  await assert.rejects(run());
  assert.deepEqual(calls,['slack','jira']);
});

async function fixture(t: TestContext, place: string) {
  const { Widgets } = await import('../src/core/widgets');
  const { PROVIDERS } = await import('../src/core/agent');
  const provider = PROVIDERS.find(p => p.id === 'codex-cli')!;
  const plans: AskInput[] = [];
  t.mock.method(provider,'ask',(async (input,emit) => {
    plans.push(input);
    emit({type:'text',text:JSON.stringify({services:['calendar','gmail'],operation:'sender',days:7,compare:false,forward:false,scopes:{}})});
  }) satisfies AgentProvider['ask']);
  const root = path.join(scratch,place);
  const projects = [{id:place,name:'Harbor',root,slug:place}, {id:'other',name:'Unrelated',root:path.join(scratch,'other')}];
  const settings = {agent:{provider:provider.id,model:'fixture-only'},sources:{codex:true,claude:true}};
  const engine = {settings,current:async () => ({projects,sessions:[]})};
  const initial = new Date(2026,2,9,12).getTime();
  const start = new Date(2026,2,3).getTime();
  const state = {now:initial,gmail:true,guests:true,partial:false,failed:false,calendarPin,mailPin};
  t.mock.method(Date,'now',() => state.now);
  const ari = 'private-guest-ari@fixture.invalid', bee = 'private-guest-bee@fixture.invalid';
  const events = [start,initial,initial+1000].map((at,i) =>
    ({id:'private-event-'+i,at,people:[i ? bee : ari],subject:'private-title-'+i}));
  const messages = [start,start+1,initial+1000].map((at,i) =>
    ({id:'private-message-'+i,at,from:i === 2 ? bee : ari,subject:'private-subject-'+i}));
  const catalog: string[] = [];
  const reads: {source:string; since:number; pin?:string}[] = [];
  const instance = () => new Widgets(engine as never, {} as never, {} as never, {
    discover:async (host,cwd): Promise<WidgetInventory> => {
      assert.equal(cwd,root);
      catalog.push(host);
      if (host === 'claude') return {provider:host,servers:state.gmail ? ['claude.ai Gmail'] : [],tools:[]};
      assert.equal(host,'codex');
      const names = state.guests ? calendar : calendar.slice(0,2);
      return {provider:host,servers:['codex_apps'],tools:names.map(tool => ({
        provider:'codex',server:'codex_apps',tool,fingerprint:'e'.repeat(64),callable:true,
        inputSchema:{type:'object',properties:{}},description:'private-tool-description',
      }))};
    }, call:unexpected, counts:unexpected,
  },undefined,undefined,async (host,cwd,filter,since,pin,_signal,join) => {
    reads.push({source:'gmail',since,pin});
    assert.deepEqual([host,cwd,filter.service,filter.days,join],['claude',root,'gmail',7,'sender']);
    if (state.failed) throw Error('Fixture offline');
    return {events:messages,complete:!state.partial,pin:state.mailPin};
  },{sources:() => [],read:unexpected},{
    calendar:async (host,cwd,since,until,pin,_signal,guests) => {
      reads.push({source:'calendar',since,pin});
      assert.deepEqual([host,cwd,until,guests],['codex',root,state.now+1,true]);
      return {events,complete:true,pin:state.calendarPin};
    },
    issues:unexpected,scopes:unexpected,tracker:unexpected,
  });
  let widgets = instance();
  t.after(() => widgets.stop());
  const plan = async () => {
    const proposal = await widgets.planSources(place,question);
    assert.equal(proposal.designer,provider.label);
    assert.equal(proposal.filter.operation,'sender');
    return {id:'pair-'+place,title:'Meetings with email',kind:'activity',place,ask:question,
      activity:{route:'connected',filter:proposal.filter}};
  };
  return {get widgets(){return widgets;}, restart(){widgets.stop(); widgets=instance();},
    state,plan,plans,reads,catalog,start};
}

test('model proposes the Calendar and Gmail match, preview binds both sources and refresh advances the same window',async t => {
  const f = await fixture(t,'harbor');
  const raw = await f.plan();
  assert.equal(f.plans.length,1);
  assert.equal(f.plans[0].widgetOnly,true);
  assert.equal(f.plans[0].question,question);
  assert.deepEqual(JSON.parse(f.plans[0].context),[
    {service:'calendar',via:['codex'],available:true},{service:'gmail',via:['claude'],available:true},
  ]);
  assert.deepEqual(raw.activity.filter.sources,[{service:'calendar',route:'codex'},{service:'gmail',route:'claude'}]);
  assert.deepEqual(f.reads,[]);
  assert.deepEqual(await f.widgets.list(raw.place),[]);
  const preview = await f.widgets.preview(raw);
  assert.deepEqual(f.reads,[{source:'calendar',since:f.start,pin:undefined},{source:'gmail',since:f.start,pin:undefined}]);
  assert.deepEqual(values(preview),[1,1]);
  assert.doesNotMatch(JSON.stringify(preview),rawData);
  const binding = preview.spec.activity!;
  assert.match(binding.pin!,/^[a-f0-9]{64}$/);
  assert.ok(binding.filter.service === 'connected');
  const filter = binding.filter;
  assert.deepEqual(filter.sources.map(s=>s.pin),[calendarPin,mailPin]);
  const proof = preview.receipt;
  assert.ok(proof);
  await assert.rejects(f.widgets.save(preview.spec,undefined,null));
  for (const change of [{days:8},{operation:'subject'},{sources:filter.sources.map(s=>({...s,pin:'c'.repeat(64)}))}]) {
    await assert.rejects(f.widgets.save({...preview.spec,activity:{...binding,filter:{...filter,...change}}},undefined,null,proof));
  }
  await assert.rejects(f.widgets.save({...preview.spec,place:'other'},undefined,null,proof));
  const saved = await f.widgets.save(preview.spec,undefined,null,proof,undefined,'plan');
  assert.deepEqual(saved.data,preview.data);
  assert.deepEqual(saved.spec.projects,['harbor']);
  await assert.rejects(f.widgets.save(saved.spec,undefined,saved.spec,proof));
  f.restart();
  assert.deepEqual((await f.widgets.list(raw.place))[0].data,preview.data);
  assert.deepEqual(await f.widgets.list('other'),[]);
  assert.equal(f.widgets.placement(raw.place)[raw.id],'plan');
  assert.equal(f.reads.length,2);
  f.state.now = new Date(2026,2,10,12).getTime();
  const refresh = f.widgets.refreshSource(raw.id);
  assert.ok(refresh);
  assert.equal(f.widgets.refreshSource(raw.id),refresh);
  await refresh;
  const [updated] = await f.widgets.list(raw.place);
  const tomorrow = new Date(2026,2,4).getTime();
  assert.deepEqual(f.reads.slice(2),[{source:'calendar',since:tomorrow,pin:calendarPin},{source:'gmail',since:tomorrow,pin:mailPin}]);
  assert.deepEqual(values(updated),[2,0]);
  assert.equal(updated.at,f.state.now);
  assert.deepEqual(updated.spec.activity,binding);
  assert.deepEqual(f.catalog.sort(),['claude','codex']);
  assert.equal(f.plans.length,1);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),rawData);
});

test('partial reads, provider failure and changed accounts preserve the last verified pair',async t => {
  const f = await fixture(t,'retention');
  const raw = await f.plan();
  const preview = await f.widgets.preview(raw);
  const saved = await f.widgets.save(preview.spec,undefined,null,preview.receipt);
  for (const change of [{partial:true},{failed:true},{mailPin:'c'.repeat(64)},{calendarPin:'d'.repeat(64)}]) {
    Object.assign(f.state,{partial:false,failed:false,calendarPin,mailPin},change);
    f.state.now += 5000;
    const before = f.reads.length;
    await assert.rejects(f.widgets.refreshSource(raw.id)!);
    assert.equal(f.reads.length-before,'calendarPin' in change ? 1 : 2);
    const [stale] = await f.widgets.list(raw.place);
    assert.ok(stale.error);
    assert.equal(stale.at,saved.at);
    assert.equal(stale.attemptedAt,f.state.now);
    assert.deepEqual(stale.data,saved.data);
    assert.deepEqual(stale.spec.activity,saved.spec.activity);
  }
  f.state.calendarPin = calendarPin;
  await f.widgets.refreshSource(raw.id);
  const [recovered] = await f.widgets.list(raw.place);
  assert.equal(recovered.error,undefined);
  assert.equal(recovered.at,f.state.now);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),rawData);
});

test('a missing second source or unavailable guest list stops before either provider reads records',async t => {
  const f = await fixture(t,'missing');
  f.state.gmail = false;
  const missing = await f.plan();
  assert.equal(missing.activity.filter.sources.find(s=>s.service === 'gmail')?.route,'');
  await assert.rejects(f.widgets.preview(missing));
  assert.deepEqual(f.reads,[]);
  f.state.gmail = true;
  await f.widgets.tools(missing.place,'claude',undefined,true);
  const raw = await f.plan();
  const preview = await f.widgets.preview(raw);
  await f.widgets.save(preview.spec,undefined,null,preview.receipt);
  f.state.guests = false;
  await f.widgets.tools(raw.place,'codex',undefined,true);
  await assert.rejects(f.widgets.preview(raw));
  f.state.guests = true;
  f.state.gmail = false;
  const reviewed = await f.widgets.planSources(raw.place,'',undefined,undefined,true,raw.activity.filter);
  assert.equal(reviewed.catalog.find(c=>c.service==='gmail')?.choices.length,0);
  assert.equal(f.plans.length,2);
  await assert.rejects(f.widgets.refreshSource(raw.id)!);
  const [stale] = await f.widgets.list(raw.place);
  assert.ok(stale.error);
  assert.deepEqual(stale.data,preview.data);
  assert.equal(f.reads.length,2);
});
