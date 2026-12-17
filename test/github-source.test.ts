// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectedFeatures, githubRepo, githubSource, githubTracker, githubTrackerAccess } from '../src/core/work/trackers/github';
import { codexIssueRead, issuePage } from '../src/core/work/trackers/github-connected';
import { collectTrackers, forgetTrackers } from '../src/core/work/trackers';
import { codexOptions, HealthRoutes, healthRoutes, type Access } from '../src/core/health/routes';
import type { Project } from '../src/core/types';
import type { TrackerContext } from '../src/core/work/trackers/types';

const inputs = (urls: string[]) => ({
  id:'test', root:'/fixture', remotes: urls.map((url,i)=>({name:'remote'+i,url})),
} as Project);
const project = inputs(['https://github.com/team/fork.git','git@github.com:team/project.git']);
const config = {enabled:true};
const base = {project,baseSha:'',open:[],settings:{} as TrackerContext['settings']};
const routes = (saved: Record<string, Access>) => {
  const mock = new HealthRoutes('/fixture/unused');
  mock.route = (_,target) => saved[target.project] ?? {via:'direct',id:'direct',implicit:true};
  return mock;
};
const direct = {via:'direct',id:'direct'} as const;

test('GitHub scope follows the selected repository, never the first remote or a partial hostname', () => {
  const selected = routes({'team/project':direct});
  assert.equal(githubSource(project,config,selected).repo,'team/project');
  assert.equal(githubSource(project,{...config,repo:'team/Fork'},selected).repo,'team/fork');
  assert.equal(githubSource(project,config,routes({})).repo,undefined);
  assert.equal(githubSource(project,config,routes({'team/project':direct,'team/fork':direct})).repo,undefined);
  assert.equal(githubRepo('https://notgithub.com/team/project'),undefined);
  assert.equal(githubRepo('https://foreign.example/github.com/team/project'),undefined);
  assert.throws(()=>githubTracker.validate!({...config,repo:'https://foreign.example/team/project'}),/host/);
});

test('a new issue tracker follows the selected GitHub host and leaves saved trackers alone', async t => {
  const project = inputs(['https://github.com/team/public','https://github.example.com/team/private']);
  t.mock.method(healthRoutes,'route',(_p:Project,target:{host:string})=>
    target.host === 'github.example.com' ? direct : {...direct,implicit:true});
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Unexpected provider read'));
  const saved = {docs:{enabled:false},tasks:{enabled:false}};
  const initial = (await collectTrackers({...base,project},saved)).status.find(s=>s.id==='github')!;
  assert.equal(initial.github?.repo,'team/private');
  assert.equal(initial.config.api,'https://github.example.com/api/v3');
  const existing = (await collectTrackers({...base,project},{...saved,github:{enabled:false,repo:'team/public'}}))
    .status.find(s=>s.id==='github')!;
  assert.equal(existing.github?.repo,'team/public');
  assert.equal(existing.config.api,undefined);
});

test('Direct reuse is exact, read-only and scoped to the saved GitHub target', async () => {
  const selected = routes({'team/project':direct});
  const source = githubSource(project,config,selected);
  const read = async () => ({token:'shared',source:'keychain' as const});
  assert.deepEqual(await githubTrackerAccess(source,async()=>({}),read),{value:'shared',source:'keychain',shared:true});
  const refuse = async ()=>assert.fail('Unexpected access');
  assert.deepEqual(await githubTrackerAccess(source,async()=>({value:'issue-specific'}),refuse),{value:'issue-specific'});
  const other = githubSource(project,{...config,repo:'team/other'},selected);
  assert.deepEqual(await githubTrackerAccess(other,async()=>({}),refuse),{});
  const enterprise = inputs(['https://github.example.com/team/project']);
  const enterpriseSource = (api:string) => githubSource(enterprise,{...config,api},selected);
  assert.equal(enterpriseSource('https://github.example.com/api/v3').target?.project,'team/project');
  assert.equal(enterpriseSource('https://github.example.com/other').target,undefined);
  assert.equal(enterpriseSource('https://github.invalid/api/v3').target,undefined);
});

test('local and agent-only Actions routes prevent direct reads, even with a tracker token', async t => {
  t.mock.method(globalThis, 'fetch', async()=>assert.fail('Unexpected network request'));
  const refuse = async ()=>assert.fail('Unexpected credential lookup');
  for(const via of ['local','codex','claude'] as const) {
    const github = githubSource(project,{...config,repo:'team/PROJECT'},routes({'team/project':{via,id:'fixture'}}));
    assert.equal(github.via,via);
    assert.deepEqual(await githubTrackerAccess(github,refuse,refuse),{});
    const ctx = {...base,config,github,secret:'fixture'};
    assert.equal((await githubTracker.setupOptions!(ctx)).projects.length,2);
    const expected = via === 'local' ? /Connected tools/ : /Read again/;
    await assert.rejects(githubTracker.collect(ctx),expected);
    await assert.rejects(githubTracker.test!(ctx),expected);
  }
  const github = githubSource(project,config,routes({}));
  await assert.rejects(githubTracker.collect({...base,config,github}), /Choose a repository/);
});

test('Codex must offer GitHub issue reads on the exact selected Actions connection', () => {
  const ctx = {...base,project:{...project,baseBranch:'main'},config};
  const target = githubSource(project,config,routes({'team/project':direct})).target!;
  const schema = {type:'object',properties:{owner:{type:'string'},repo:{type:'string'},branch:{type:'string'}}};
  const selected = {server:'mine',origin:'https://api.githubcopilot.com',tool:'list_workflow_runs',fingerprint:'123',schema};
  const id = codexOptions(target,'main',[selected])[0].option.id;
  const list = {...selected,tool:'list_issues',fingerprint:'456',schema:{
    ...schema,properties:{...schema.properties,perPage:{type:'integer'}}
  }};
  const other = {...list,server:'other'};
  assert.deepEqual(codexIssueRead(ctx,target,id,[selected,other,list]),{
    tool:list,args:{owner:'team',repo:'project',perPage:100}
  });
  assert.throws(()=>codexIssueRead(ctx,target,id,[selected,other]),/list_issues/);
  assert.throws(()=>codexIssueRead(ctx,target,id,[selected,list,list]),/list_issues/);
  assert.throws(()=>codexIssueRead(ctx,target,id,[selected,{...list,origin:'https:\/\/other.example'}]),/list_issues/);
  assert.throws(()=>codexIssueRead(ctx,target,'different',[selected,list]),/Reconnect/);
});

test('only a GitHub-specific refresh may call the agent, even after cache expiry or a full rescan', async t => {
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Unexpected direct call'));
  const route: Access = {via:'claude', id:'fixture'};
  t.mock.method(healthRoutes,'route',()=>route);
  const saved = {github:{...config,repo:'team/project'},docs:{enabled:false},tasks:{enabled:false}};
  const initial = await collectTrackers(base,saved,true);
  assert.match(initial.status.find(s=>s.id==='github')!.error!, /Read again/);
  assert.equal(initial.status.find(s=>s.id==='github')!.attemptedAt,undefined);
  const spy = t.mock.method(githubTracker,'collect',async (ctx: TrackerContext)=>{
    assert.equal(ctx.explicit,true);
    return [];
  });
  assert.equal((await collectTrackers(base,saved,'github')).status.find(s=>s.id==='github')!.error,undefined);
  assert.equal((await collectTrackers(base,saved,true)).status.find(s=>s.id==='github')!.error,undefined);
  forgetTrackers(project.id,'github');
  const expired = await collectTrackers(base,saved,'jira');
  assert.match(expired.status.find(s=>s.id==='github')!.error!, /Read again/);
  assert.equal(spy.mock.callCount(),1);
});

test('agent issue results never infer closure dates, trust prose, or claim an incomplete list is complete', () => {
  const target = githubSource(project,config,routes({'team/project':direct})).target!;
  const row = {number:7,title:'Build',state:'OPEN',labels:['blocked','epic/app','size: 3'],assignees:['sue']};
  const payload = {totalCount:2,pageInfo:{hasNextPage:false},issues:[
    row, {number:8,title:'Plan',state:'CLOSED',updated_at:'2026-11-01T00:00:00Z'}
  ]};
  const {issues,partial} = issuePage(payload,target);
  assert.equal(partial,false);
  const ctx = {...base,config};
  const [feature] = connectedFeatures(ctx,target.project,issues,partial);
  assert.equal(feature.tickets[0].url,'https://github.com/team/project/issues/7');
  assert.equal(feature.tickets[0].status,'blocked');
  assert.equal(feature.tickets[0].sp,3);
  assert.equal(feature.tickets[0].assignee,'sue');
  assert.equal(feature.tickets[1].doneAt,undefined);
  assert.equal(feature.historyComplete,false);
  assert.equal(issuePage({...payload,pageInfo:undefined},target).partial,true);
  assert.equal(issuePage({...payload,totalCount:3},target).partial,true);
  const [label] = connectedFeatures({...ctx,config:{...config,group:'label:epic/'}},target.project,issues,true);
  assert.equal(label.title,'app');
  assert.equal(label.tickets.length,1);
  assert.equal(label.scopeComplete,false);
  for(const wrong of ['success',{...payload,issues:[row,row]}, {...payload,issues:[{...row,url:'https://github.com/team/other/issues/7'}]},
    {...payload,issues:[{...row,pull_request:{}}]}, {...payload,issues:[{...row,state:'pending'}]}]) {
    assert.throws(()=>issuePage(wrong,target),/unexpected issue/);
  }
});

test('a shared token cannot list account repositories, follow cross-repository pages or publish after a source change', async t => {
  const github = {...githubSource(project,config,routes({'team/project':direct})),shared:true};
  const ctx = {...base,config:{...config, group:'label:epic/'},github,secret:'fixture'};
  const seen:string[] = [];
  let revision = github.version;
  t.mock.method(healthRoutes, 'version', ()=>revision);
  t.mock.method(globalThis, 'fetch', async(url:string)=>{
    seen.push(url);
    if (seen.length===2) revision++;
    return new Response('[]',{headers:{link:'<https://api.github.com/repos/team/other/issues?page=2>; rel="next"'}});
  });
  await githubTracker.setupOptions!(ctx);
  assert.equal(seen.length,0);
  await assert.rejects(githubTracker.collect(ctx),/outside the selected repository/);
  assert.equal(seen.length,1);
  assert.match(seen[0],/\/repos\/team\/project\/issues\?/);
  await assert.rejects(githubTracker.collect(ctx),/access changed/);
  assert.equal(seen.length,2);
});
