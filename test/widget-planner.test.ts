// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {needsProjectPlan,requestedServices,validateConnected,type ConnectedFilter} from '../src/core/widget-sources/connected-plan';
import {collectConnected,connectedResult} from '../src/core/widget-sources/connected-read';
import {availableSources,proposeWidget,type Inventory} from '../src/core/widget-sources/widget-planner';
import {parseGitLabIntent} from '../src/core/widget-sources/gitlab-intent';
import {parseDesign} from '../src/core/widgets/designer';
import {DesignQuestion} from '../src/core/widgets/types';

const tools=['google_calendar.get_profile','google_calendar.search_events','google_calendar.read_event',
  'slack.slack_list_user_channels','slack.slack_read_channel'];
function inventory():Inventory {
  return {unchecked:[],gitlab:[],codex:{provider:'codex',servers:['codex_apps'],tools:tools.map(tool=>({
    server:'codex_apps',provider:'codex',tool,description:'private description',callable:true,
    inputSchema:{},fingerprint:'f'.repeat(64)}))},
    claude:{provider:'claude',servers:['claude.ai Gmail','plugin:design:atlassian'],tools:[]}};
}
const model=(plan:Record<string,unknown>)=>async (_system:string,context:string)=>{
  assert.doesNotMatch(context,/private|plugin:|\.ai|fingerprint|secret|@/);
  return {output:JSON.stringify({days:7,forward:false,compare:false,scopes:{},...plan}),provider:'Fixture'};
};

test('route one author to the dedicated GitLab reader and keep local charts local',()=>{
  const mine='Compare my GitLab MRs against the previous 7 days';
  assert.equal(needsProjectPlan(mine),false);
  assert.equal(parseGitLabIntent(mine)?.mine,true);
  assert.deepEqual(requestedServices('Show upcoming meetings with jane@gmail.com'),['calendar']);
  assert.deepEqual(requestedServices('Graph Gmail from dev@linear.app'),['gmail']);
  assert.deepEqual(requestedServices('Count Slack posts in #jira'),['slack']);
  for (const request of ['Git commits over the last 7 calendar days','Count code changes per calendar month',
    'Show a linear regression for commits','Gmail per day','Slack posts in #build']) assert.equal(needsProjectPlan(request),false);
  assert.deepEqual(requestedServices('Compare GitLab merge requests and Slack posts in #build'),['slack','gitlab']);
});

test('a designer can infer both services from an indirect request without selecting an account',async ()=>{
  const request='Which invitations had an organizer who wrote to my inbox this week?';
  const hint=JSON.stringify({kind:'source',service:'connected'});
  assert.throws(()=>parseDesign(hint,[],'demo'),e=>e instanceof DesignQuestion && e.suggestion?.service==='connected');
  assert.throws(()=>parseDesign(hint,[]),e=>!(e instanceof DesignQuestion));
  assert.deepEqual(requestedServices(request),[]);
  const p=await proposeWidget(request,inventory(),model({services:['calendar','gmail'],operation:'sender'}));
  assert.equal(p.filter.operation,'sender');
  assert.deepEqual(p.filter.sources.map(s=>s.route),['codex','claude']);
  await assert.rejects(proposeWidget(request,inventory(),model({services:['unknown'],operation:'totals'})));
});

test('infer a calendar–mail join and require a field when the request is ambiguous',async ()=>{
  const ask='How many meetings had a guest who emailed me in the past week?';
  const services=['calendar','gmail'];
  assert.equal(needsProjectPlan(ask),true);
  const p=await proposeWidget(ask,inventory(),model({services,operation:'sender'}));
  assert.equal(p.designer,'Fixture');
  assert.equal(p.clarification,undefined);
  assert.equal(p.chooseMatch,false);
  assert.deepEqual(validateConnected(p.filter).sources.map(s=>s.route),['codex','claude']);
  const ambiguous='Match the last 7 days of Calendar events with Gmail.';
  const q=await proposeWidget(ambiguous,inventory(),model({services,operation:null,clarification:'Which field?'}));
  assert.equal(q.chooseMatch,true);
  assert.equal(q.designer,'Fixture');
  assert.equal((await proposeWidget(ambiguous,inventory(),model({services,operation:'sender'}))).chooseMatch,true);
  const limited=inventory();
  limited.codex!.tools=limited.codex!.tools.filter(t=>t.tool!=='google_calendar.read_event');
  assert.equal(availableSources(limited,'calendar','').choices[0].guests,false);
});

test('missing, listed without access, ambiguous and failed discovery stay distinct',async ()=>{
  const list=inventory();
  const ask='Count Linear issues for this project.';
  const p=await proposeWidget(ask,list,model({services:['linear'],operation:'totals'}));
  assert.equal(p.catalog[0].choices.length,0);
  assert.throws(()=>validateConnected(p.filter));
  const errors=new Set([p.catalog[0].reason]);
  list.unchecked.push('Codex');
  errors.add(availableSources(list,'linear',ask).reason);
  list.claude!.servers.push('claude.ai Linear');
  list.claude!.connectedServers=[];
  errors.add(availableSources(list,'linear',ask).reason);
  assert.equal(errors.size,3);
  list.claude!.connectedServers=['claude.ai Google Calendar'];
  assert.equal(availableSources(list,'calendar','').selected,undefined);
  assert.equal(availableSources(list,'calendar','using Codex').selected,'codex');
});

test('scope Jira and Slack independently and never substitute the saved project for a requested key',async ()=>{
  const list=inventory();
  const ask='Show Jira project OPS issues and Slack posts in #delivery for the last 14 days.';
  const design=model({services:['jira','slack'],operation:'totals',days:14,scopes:{jira:'OPS',slack:'delivery'}});
  const p=await proposeWidget(ask,list,design);
  assert.equal(p.designer,'Fixture');
  assert.equal(p.filter.days,14);
  assert.deepEqual(validateConnected(p.filter).sources,[
    {service:'slack',route:'codex',scope:'delivery'},{service:'jira',route:'claude',scope:'OPS'}]);
  list.trackers={jira:{enabled:true,projects:'OTHER'}} as Inventory['trackers'];
  const q=await proposeWidget(ask,list,design);
  assert.equal(q.filter.sources[1].scope,'OPS');
  assert.equal(q.filter.sources[1].route,'');
  assert.ok(!q.catalog[1].choices.some(o=>o.id==='plan'));
});

test('the designer can interpret an implicit window but cannot drop a service, choose tools or invent a scope',async ()=>{
  const list=inventory();
  const p=await proposeWidget('Compare my daily calendar events this past fortnight with the previous fortnight.',list,
    model({services:['calendar'],operation:'daily',days:14,compare:true}));
  assert.equal(p.filter.days,14);
  assert.equal(p.filter.compare,true);
  const q=await proposeWidget('Count Jira issues',list,model({services:['jira'],operation:'totals',scopes:{jira:'HIDDEN'}}));
  assert.equal(q.filter.sources[0].scope,undefined);
  for (const proposal of [{services:['calendar']},{services:['calendar','gmail'],tool:'extra'}]) {
    const rejected=await proposeWidget('Calendar and Gmail totals',list,model({...proposal,operation:'totals'}));
    assert.ok(rejected.clarification);
    assert.equal(rejected.designer,undefined);
    assert.equal(rejected.filter.sources.length,2);
  }
});

test('count an event once even if multiple emails match and keep header values out of saved results',async ()=>{
  const now=Date.now();
  const f:ConnectedFilter={service:'connected',sources:[{service:'calendar',route:'codex'},{service:'gmail',route:'claude'}],
    days:7,compare:false,forward:false,operation:'subject'};
  const read=async ({service}:{service:string})=>({pin:'a'.repeat(64),label:service,complete:true,events:
    (service==='calendar' ? ['private title','Other'] : [' PRIVATE  title','Private title']).map((subject,i)=>({id:String(i),subject,at:now}))});
  const result=await collectConnected(f,now,read,new AbortController().signal);
  assert.deepEqual(result.counts.values,[1,1]);
  assert.doesNotMatch(JSON.stringify(result),/private/i);
  const {data}=connectedResult(f,result.counts);
  assert.equal(data.kind,'series');
  assert.throws(()=>validateConnected({...f,sources:[...f.sources,f.sources[0]]}));
  assert.throws(()=>validateConnected({...f,forward:true}));
  assert.throws(()=>validateConnected({...f,sources:[...f.sources,{service:'jira',route:'plan'}]}));
});
