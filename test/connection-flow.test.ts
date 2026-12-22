// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HealthRoutes, ciTargets, type Access } from '../src/core/health/routes';
import { gitlabSource, gitlabTracker } from '../src/core/work/trackers/gitlab';
import { githubSource } from '../src/core/work/trackers/github';
import { emptyPolicy } from '../src/core/landing/plan';
import type { LandingView } from '../src/core/landing/store';
import type { Project, TrackerStatus, WorkView, FollowView } from '../ui/src/api';

const urls = ['https://gitlab.com/team/mirror','https://gitlab.com/team/api','https://github.com/team/mirror','https://github.com/team/api'];
const project = {id:'harbor',name:'Harbor',root:'/fixture',baseBranch:'main',branches:[],
  remotes:urls.map((url,i)=>({url,name:'repo'+i}))} as unknown as Project;
const view = (sources: Record<string,Access>): LandingView => ({
  revision:0,policy:emptyPolicy,sources,targets:Object.keys(sources),changes:[],
});
const codex:Access = {via:'codex', id:'a'.repeat(64)};
const local:Access = {via:'local', id:'local'};
const direct:Access = {via:'direct', id:'direct'};

function renderer(t:TestContext) {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis,'location'));
  const requests = t.mock.method(globalThis,'fetch', async () => { throw Error('Unexpected provider read'); });
  t.after(() => { assert.equal(requests.mock.callCount(),0); });
}

test('the default persists across a restart and stays scoped to one provider and project', async t => {
  renderer(t);
  const {initialComparison} = await import('../ui/src/views/LandingPlan');
  const dir = mkdtempSync(path.join(tmpdir(),'connections-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,'saved.json');
  const current = new HealthRoutes(file);
  const [mirror,api,other,hub] = ciTargets(project);
  for (const target of [mirror,api,other,hub]) await current.choose(project,target,'direct');
  assert.equal(gitlabSource(project,{enabled:true},current).repo,undefined);
  assert.throws(()=>current.prefer(project,api,codex.id),/Check the repository/);
  current.prefer(project,api,direct.id);
  current.prefer(project,hub,direct.id);
  const restarted = new HealthRoutes(file);
  const choice = gitlabSource(project,{enabled:true},restarted);
  assert.equal(choice.repo,urls[1]);
  assert.equal(githubSource(project,{enabled:true},restarted).repo,'team/api');
  assert.equal(gitlabSource({...project,id:'new'},{enabled:true},restarted).repo,undefined);
  const plans = view({[urls[0]]:restarted.route(project,mirror),[urls[1]]:restarted.route(project,api)});
  assert.equal(initialComparison(plans).forge,choice.repo);
  assert.equal(initialComparison({...plans,revision:1}).forge,'');
  assert.equal(initialComparison({...plans,policy:{...emptyPolicy,forge:urls[0]}}).forge,urls[0]);
  assert.equal(gitlabSource(project,{enabled:true,repository:urls[0]},restarted).repo,urls[0]);
  restarted.prefer(project,mirror,direct.id);
  assert.equal(restarted.route(project,api).primary,undefined);
  assert.equal(restarted.route(project,hub).primary,true);
  await restarted.choose(project,mirror,'local');
  assert.deepEqual(restarted.route(project,mirror),local);
  assert.throws(()=>restarted.prefer(project,mirror,'local'));
  await restarted.choose(project,mirror,'direct');
  assert.equal(restarted.route(project,mirror).primary,undefined);
});

test('merge order shows the saved reader with no scheduled Claude turns or reads in local mode', async t => {
  renderer(t);
  const {initialComparison,PlanEditor} = await import('../ui/src/views/LandingPlan');
  assert.equal(initialComparison(view({[urls[0]]:local,[urls[1]]:{...direct,implicit:true}})).forge,'');
  assert.equal(initialComparison(view({[urls[0]]:direct,[urls[1]]:codex})).forge,'');
  const render = (source: Access) => renderToStaticMarkup(createElement(PlanEditor,{
    project,view:view({[urls[1]]:source}),busy:false,suggested:[],reload(){},save(){},cancel(){},
  }));
  const selected = render(codex);
  assert.match(selected,/gitlab.com\/team\/api · Codex/);
  assert.match(selected,/Find open MRs/);
  assert.doesNotMatch(selected,/Direct GitLab|token|password/);
  const manual = render({via:'claude',id:'b'.repeat(64)});
  assert.match(manual,/Claude turns/);
  assert.doesNotMatch(manual,/every five minutes/);
  assert.doesNotMatch(render(local),/Find open MRs/);
});

test('GitLab Issues exposes the source picker and only allows preview with a chosen reader', async t => {
  renderer(t);
  const {TrackersView} = await import('../ui/src/views/Trackers');
  const render = (via:Access['via'], implicit = false) => {
    const repo = urls[1];
    const tracker:TrackerStatus = {
      id:'gitlab',label:'GitLab Issues',description:'',enabled:false,config:{enabled:false},fields:gitlabTracker.fields,
      tickets:0,features:0,gitlab:{repo,via,implicit,choices:[{repo,via,implicit}]},
    };
    return renderToStaticMarkup(createElement(TrackersView,{
      project,work:{trackers:[tracker]} as WorkView,setupTracker:'gitlab',setWork(){},
    }));
  };
  for (const via of ['direct','codex','claude'] as const) {
    const markup = render(via);
    assert.equal(markup.split('gitlab.com/team/api').length,2);
    assert.match(markup,/Preview scope/);
    assert.doesNotMatch(markup,/password|Choose a GitLab repository|Find repositories/);
  }
  assert.match(render('local'),/Change source/);
  assert.doesNotMatch(render('local'),/Preview scope|Apply to project/);
  const unselected = render('direct',true);
  assert.match(unselected,/Choose source/);
  assert.doesNotMatch(unselected,/Direct|Preview scope|Apply to project/);
});

test('an Inbox view keeps the saved Jira route while conflicting or Direct connections require a choice', async t => {
  renderer(t);
  const {SourceForm} = await import('../ui/src/views/Inbox');
  const render = (sourceDefaults: FollowView['sourceDefaults']) => renderToStaticMarkup(createElement(SourceForm,{
    project,service:'jira',setView(){},notify(){},close(){},openPlan(){},
    view:{sources:[],items:[],related:[],terms:[],keywords:[],everywhere:0,done:0,
      slack:{saved:false},claude:{available:true},servers:[],trusted:true,sourceDefaults},
  }));
  assert.match(render({jira:{kind:'codex',tracker:'codex'}}),/value="codex" selected/);
  assert.match(render({jira:{tracker:'direct'}}),/View issues in Plan/);
  const ambiguous = render({jira:{ambiguous:true}});
  assert.match(ambiguous,/Choose a connection/);
  assert.doesNotMatch(ambiguous,/Preview read/);
});

test('stale issue forms cannot start reads through a newly selected connection', async t => {
  renderer(t);
  const {healthRoutes} = await import('../src/core/health/routes');
  const {previewTracker,checkIssueSource,updateTrackerConfig} = await import('../src/core/work/trackers');
  const rev = String(healthRoutes.version(project));
  checkIssueSource(project,'github',rev);
  const patch = {enabled:true,repository:urls[1],connectionVersion:rev};
  assert.equal(updateTrackerConfig('gitlab',undefined,patch).connectionVersion,undefined);
  healthRoutes.invalidate(project);
  assert.throws(()=>checkIssueSource(project,'github',rev),/connection changed/);
  await assert.rejects(previewTracker('gitlab',{project,open:[],baseSha:'',
    settings:{} as import('../src/core/work/trackers/types').TrackerContext['settings']},undefined,patch),/connection changed/);
});

test('an agent branch check reads only the chosen commit through the selected source', async t => {
  renderer(t);
  const sha = 'b'.repeat(40);
  const branch = {name:'feature/api',exists:true,detached:false,head:sha};
  const p = {...project,branches:[branch]} as unknown as Project;
  const target = ciTargets(p)[1];
  let requests = 0;
  const routes = new HealthRoutes('/fixture/not-used',async (check,remote,source,head)=>{
    requests++;
    assert.equal(check.baseBranch,branch.name);
    assert.deepEqual(remote,target);
    assert.equal(source.id,codex.id);
    assert.equal(head,sha);
    return [{id:'1',at:1,status:'failed' as const,sha:'c'.repeat(40)},{id:'2',at:2,status:'success' as const,sha}];
  });
  t.mock.method(routes,'route',()=>codex);
  await assert.rejects(routes.previewBranch(p,target,branch.name,'a'.repeat(40),codex.id),/changed/);
  await assert.rejects(routes.previewBranch(p,target,branch.name,sha,'direct'),/selected/);
  assert.deepEqual(await routes.previewBranch(p,target,branch.name,sha,codex.id),{sha,verdict:'passing'});
  assert.equal(requests,1);
});
