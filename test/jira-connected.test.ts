// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { search, type JiraClient } from '../src/core/follow/jira';
import { connectedOptions, connectedSprint } from '../src/core/work/trackers/jira-connected';
import { jiraTracker } from '../src/core/work/trackers/jira';
import { readTrackerAccess, saveTrackerSecret, trackerSetupOptions, updateTrackerConfig } from '../src/core/work/trackers';
import type { TrackerContext } from '../src/core/work/trackers/types';
import { populationOf } from '../src/core/work/population';

const site='https://test.atlassian.net';
const project={id:'10001',key:'APP',name:'Application'};
const resources='atlassian.getAccessibleAtlassianResources';
const read='atlassian.executeRead';

async function sample() {
  const state={sprint:2, changeTo:0, calls:0, partial:false, missing:false, otherProject:false, closed:false, empty:false, overlap:false};
  const trace:string[]=[];
  const projectQueries:unknown[]=[];
  const client:JiraClient={
    pins:{[search]:'s',[resources]:'r',[read]:'d'},
    supports:()=>true,
    async call(name,args) {
      trace.push(name===read ? String(args.name) : name);
      if(name===resources) return {resources:[{url:site,products:[{id:'jira',access:'read-only'}]}]};
      assert.equal(args.cloudId,'test.atlassian.net');
      if(name===read) {
        if(args.name==='listJiraProjects') {
          projectQueries.push((args.inputs as {query?:string}).query);
          return {values:state.missing?[]:[project],isLast:true};
        }
        if(args.name==='listJiraBoards') return {values:[{id:1,name:'App team',type:'simple'}],isLast:true};
        if(args.name==='listJiraBoardSprints'){
          const id = state.calls++ % 2 && state.changeTo ? state.changeTo : state.sprint;
          return {values:id?[{id,state:'active'}]:[],isLast:true};
        }
        if(args.name==='getJiraIssueTypeMetaWithFields') return {fields:[
          {fieldId:'customfield_501',name:'Story point estimate'},
          {fieldId:'customfield_502',name:'Sprint'}
        ]};
      }
      assert.equal(name,search);
      assert.equal(args.view,'full');
      assert.equal(args.jql,'project = "APP" AND sprint in openSprints() AND sprint in ('+state.sprint+') ORDER BY key ASC');
      if(state.empty) return {issues:[],isLast:true};
      const issue=(n:number)=>({key:'APP-'+n,fields:{
        project:state.otherProject?{...project,id:'999'}:project,
        issuetype:{name:n===11?'Bug':'Story',hierarchyLevel:0,id:'10010'},summary:'Issue '+n,
        parent:n===11?undefined:{key:'APP-8',fields:{summary:'Epic'}},
        status:{name:n===9?'Done':'To Do',statusCategory:{key:n===9?'done':'new'}},
        resolutiondate:n===9?'2026-12-10T12:00Z':undefined,
        issuelinks:n===10?[{type:{inward:'is blocked by'},inwardIssue:{key:'APP-11'}}]:[],
        customFields:{'Story point estimate':{id:'customfield_501',value:[2,3,5][n-9]},
          Sprint:{id:'customfield_502',value:[{id:1,state:'closed'},{id:state.sprint,state:state.closed?'closed':'active'}]}},
      }});
      if ((args.fields as string[]).length===1) return {issues:[issue(9),issue(10),issue(11)],isLast:true};
      assert.ok((args.fields as string[]).includes('customfield_501'));
      if (args.nextPageToken) return {issues:[issue(state.overlap?10:11)],isLast:true};
      return {issues:[issue(9),issue(10)],isLast:false,nextPageToken:state.partial?undefined:'two'};
    }
  };
  const options = await connectedOptions(client,{enabled:false});
  const config=updateTrackerConfig('jira',undefined,{
    jiraSource:'codex', enabled:true, periods:'current', ticketAccess:'read', jiraBoard:'1',
    site, projects:'APP',jiraProjectId:project.id,jiraConnector:options.jiraDirectory!.connector,
  });
  const ctx={config} as TrackerContext;
  return {state,trace,client,config,projectQueries,run:()=>connectedSprint(ctx,client)};
}

test('Plan follows a signed-in project and board without a token, including new sprint IDs and empty periods',async()=>{
  const {run,state,config,trace,projectQueries}=await sample();
  const result=await run();
  assert.deepEqual(projectQueries, [undefined, 'APP']);
  const pop=populationOf(result.map(f=>({...f,tracker:'jira'})));
  assert.equal(pop.counts.total,3);
  assert.equal(pop.counts.done,1);
  assert.equal(pop.estimates.total,10);
  assert.equal(pop.estimates.done,2);
  assert.deepEqual(pop.items.find(i=>i.ticket.id==='APP-10')?.ticket.depends,['APP-11']);
  assert.ok(result.some(f=>f.key==='APP-OTHER' && f.tickets[0].id==='APP-11'));
  assert.equal(result[0].tickets[0].jiraSprints?.[0].id,'2');
  state.sprint=0;
  assert.deepEqual(await run(),[]);
  assert.equal(trace.at(-1),'listJiraBoardSprints');
  state.sprint=3;
  assert.equal((await run())[0].tickets[0].jiraSprints?.[0].id,'3');
  assert.deepEqual(projectQueries, [undefined, 'APP', 'APP', 'APP']);
  state.empty=true;
  assert.deepEqual(await run(),[]);
  assert.equal(config.periods,'current');
  assert.equal(config.jiraBoard,'1');
  assert.equal(config.ticketAccess,'read');
  assert.deepEqual(await readTrackerAccess('jira','p',config),{});
  await assert.rejects(saveTrackerSecret('jira',{jira:config},'fake','p'),/Codex manages/);
  for(const patch of [{ticketAccess:'create'},{periods:'2'},{issueKeys:'APP-10'}])
    assert.throws(()=>updateTrackerConfig('jira',{jira:config},patch),/Use the Jira API/);
});

test('Plan rejects drift in project identity, unreadable pages, repeated keys and rollovers during a read',async()=>{
  for (const problem of ['partial','missing','closed','otherProject','overlap'] as const) {
    const {state,run}=await sample();
    state[problem]=true;
    await assert.rejects(run(),/Jira|sprint/);
  }
  const {state,run,client,trace}=await sample();
  state.changeTo=3;
  await assert.rejects(run(),/sprint changed/);
  const before=trace.length;
  client.pins[search]='changed';
  await assert.rejects(run(),/connection.*changed/);
  assert.equal(trace.length,before);
});

test('Jira discovery checks host preference and read capabilities before any directory request',async()=>{
  const {client,trace}=await sample();
  const before=trace.length;
  for (const unready of [{...client,supports:()=>false},{...client,pins:{...client.pins,[search]:''}}]) {
    await assert.rejects(connectedOptions(unready,{enabled:false}));
    assert.equal(trace.length,before);
  }
  const base={settings:{sources:{codex:false}},project:{}} as TrackerContext;
  const options=await trackerSetupOptions('jira',base,undefined,{jiraSource:'codex',autoJira:true});
  assert.equal(options.complete,false);
  assert.equal(options.jiraDirectory,undefined);
  assert.equal(options.diagnostics[0].code,'SETUP_READ_FAILED');
  assert.equal(updateTrackerConfig('jira',undefined,{jiraSource:'codex',autoJira:true}).autoJira,undefined);
});

test('switching from a Codex sprint to the Jira API never borrows direct access at the same site',async t=>{
  const {config}=await sample();
  const accounts=t.mock.method(jiraTracker.secret!,'account',()=>undefined);
  const options=await trackerSetupOptions('jira',{project:{}} as TrackerContext,{jira:config},
    {jiraSource:'api',site,projects:'APP'});
  assert.equal(options.complete,false);
  assert.equal(accounts.mock.callCount(),0);
});

test('setup suggests only a unique match and never picks from a partial directory', async(t)=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const {suggestedProject}=await import('../ui/src/views/JiraSetup');
  const {client}=await sample();
  const list=await connectedOptions(client,{enabled:false});
  assert.equal(suggestedProject(list,'Engineering'),'APP');
  assert.equal(suggestedProject(list,'Engineering',true),'','no automatic issue read from an unrelated project');
  assert.equal(suggestedProject(list,'Application',true),'APP');
  list.projects.push({id:'2',key:'ENG',label:'Engineering'});
  assert.equal(suggestedProject(list,'Application'),'APP');
  assert.equal(suggestedProject(list,'Engineering'),'ENG');
  assert.equal(suggestedProject(list,'Other'),'');
  assert.equal(suggestedProject({...list,complete:false},'Application'),'');
  const inbox = {kind:'codex', scope:{service:'jira', site:'test.atlassian.net', key:'APP'}} as const;
  const same = await connectedOptions(client, {enabled:false}, inbox);
  same.projects.push({id:'2',key:'ENG',label:'Engineering'});
  assert.equal(suggestedProject(same,'Engineering'),'APP','the saved Inbox target wins over a project name match');
  assert.equal(suggestedProject(same,'Engineering',true),'APP');
  assert.equal(suggestedProject({...same,complete:false},'Application'),'');
  for (const choice of [{...inbox,scope:{...inbox.scope,key:'GONE'}}, {ambiguous:true}]) {
    const changed = await connectedOptions(client, {enabled:false}, choice);
    assert.equal(suggestedProject(changed,'Application'),'','a stale or ambiguous binding must not select the only project');
  }
  const missing = await connectedOptions(client, {enabled:false}, {...inbox, scope:{...inbox.scope,site:'other.atlassian.net'}});
  assert.equal(missing.jiraDirectory?.site,undefined);
  assert.equal(missing.projects.length,0);
});
