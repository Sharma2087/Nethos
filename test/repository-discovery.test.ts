// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RepositoryDiscovery, projectRepository } from '../src/core/health/discovery';
import { HealthRoutes, ciTargets, verificationLifetime, type Option } from '../src/core/health/routes';
import type { Project } from '../src/core/types';
import { toolsView } from '../src/core/tools';

const sha = 'c'.repeat(40);
const claude:Option = {id:'a'.repeat(64),via:'claude',name:'Account',state:'available'};
const codex:Option = {id:'b'.repeat(64),via:'codex',name:'Account',state:'available',mergeRequests:true};
const address = 'gitlab.com/team/ledger';
const hosts = {claude:true,codex:true};
const connect = {id:claude.id,address,onOpen:true};

function fixture(t:TestContext, options:Option[]) {
  const root = mkdtempSync(join(tmpdir(),'repo-check-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const p = {id:'p',root,commonDir:root,baseBranch:'main',remotes:[{name:'origin',url:'https://'+address+'.git'}],
    branches:[{name:'main',head:sha,isBase:true}]} as unknown as Project;
  const [target] = ciTargets(p);
  const reads:string[] = [];
  const state = {sha,run:sha,mr:true,ci:true,current:true};
  const routes = new HealthRoutes(join(root,'prefs.json'),async (_p,_t,route)=>{
    reads.push(route.via+'/ci');
    if (!state.ci) throw Error('Unavailable');
    return [{id:'1',sha:state.run,status:'success',at:1}];
  },async (_p,host)=>[{target,options:options.filter(o=>o.via===host)}],async()=>state.sha);
  const discovery = new RepositoryDiscovery(routes,async (_p,_t,route,check)=>{
    check();
    reads.push(route.via+'/requests');
    if (!state.mr) throw Error('Unavailable');
    return {base:'main',forge:'https://'+address,limited:false,rows:[]};
  });
  const current = async ()=>state.current?p:undefined;
  const inspect = (activation?:typeof connect)=>discovery.inspect(p,hosts,current,activation);
  return {p,target,reads,routes,state,discovery,current,inspect};
}

test('one available account beats a duplicate signed-out plugin, with Claude turns only by consent',async t=>{
  const f=fixture(t,[claude,{...claude,id:'d'.repeat(64),state:'sign-in'}]);
  assert.equal((await f.inspect())?.id,claude.id);
  assert.deepEqual(f.reads,[]);
  assert.equal(await f.inspect({...connect,address:'gitlab.com/team/other'}),undefined);
  await assert.rejects(f.inspect({...connect,id:codex.id}));
  assert.equal(f.routes.route(f.p,f.target).implicit,true);
  const result = await f.inspect(connect);
  assert.equal(result?.state,'verified');
  assert.equal(result?.pipeline,'passing');
  assert.equal(result?.requests,0);
  assert.equal((await f.inspect())?.onOpen,true);
  assert.deepEqual(f.reads,['claude/requests','claude/ci']);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+verificationLifetime+1);
  assert.equal((await f.discovery.inspect(f.p,hosts,f.current,undefined,false,false))?.state,'available');
  assert.equal(f.reads.length,2);
  assert.equal((await f.inspect())?.state,'verified');
  assert.equal(f.reads.length,4);
  f.routes.setOnOpen(f.p,f.target,claude.id,false);
  assert.equal((await f.inspect())?.onOpen,undefined);
  f.routes.invalidate(f.p);
  assert.equal((await f.inspect())?.state,'available');
  assert.equal(f.reads.length,4);
});

test('an automatic Codex check is shared, scopes the MR list and never credits a different commit',async t=>{
  const f=fixture(t,[claude,codex]);
  f.state.run='e'.repeat(40);
  const [a,b]=await Promise.all([f.inspect(),f.inspect()]);
  assert.equal(a?.pipeline,'none');
  assert.equal(b?.via,'codex');
  assert.deepEqual(f.reads,['codex/requests','codex/ci']);
  assert.ok(f.routes.requestSnapshot(f.p,f.target,codex));
  assert.equal(f.routes.requestSnapshot({...f.p,baseBranch:'release'},f.target,codex),undefined);
  await f.routes.choose(f.p,f.target,'local');
  assert.equal(await f.inspect(),undefined);
  assert.equal(f.routes.requestSnapshot(f.p,f.target,codex),undefined);
  assert.equal(f.reads.length,2);
});

test('ambiguous projects, tied accounts, disabled hosts and stale responses cannot silently select a source',async t=>{
  const f=fixture(t,[codex,{...codex,id:'d'.repeat(64)}]);
  assert.equal((await f.inspect())?.state,'choose');
  f.p.remotes.push({name:'mirror',url:'https://gitlab.com/team/mirror.git'});
  assert.equal(projectRepository(f.p,f.routes),undefined);
  f.p.branches[0].upstream='origin/main';
  assert.deepEqual(projectRepository(f.p,f.routes),f.target);
  assert.equal((await f.discovery.inspect(f.p,{claude:false,codex:false},f.current))?.id,undefined);
  assert.deepEqual(f.reads,[]);
  const pending=fixture(t,[codex]);
  const result=pending.inspect();
  pending.state.current=false;
  assert.equal(await result,undefined);
  assert.deepEqual(pending.reads,[]);
  assert.equal(pending.routes.route(pending.p,pending.target).implicit,true);
});

test('MR and pipeline permissions fail independently and failed automatic access can offer Claude',async t=>{
  const f=fixture(t,[codex,claude]);
  f.state.ci=false;
  f.state.mr=false;
  const alternative=await f.inspect();
  assert.equal(alternative?.id,claude.id);
  assert.equal(alternative?.state,'available');
  assert.equal(f.routes.route(f.p,f.target).implicit,true);
  assert.deepEqual(f.reads,['codex/requests','codex/ci']);
  f.state.mr=true;
  const mrs=await f.inspect(connect);
  assert.equal(mrs?.requests,0);
  assert.equal(mrs?.pipelineError,true);
  assert.equal(mrs?.state,'verified');
  const g=fixture(t,[codex]);
  g.state.mr=false;
  const ci=await g.inspect();
  assert.equal(ci?.requests,undefined);
  assert.equal(ci?.requestsError,true);
  assert.equal(ci?.pipeline,'passing');
});

test('a moved tip stops verification before spending a turn, and disabling an account revokes both proofs',async t=>{
  const f=fixture(t,[claude]);
  f.state.sha='e'.repeat(40);
  assert.equal((await f.inspect(connect))?.state,'failed');
  assert.deepEqual(f.reads,[]);
  f.state.sha=sha;
  assert.equal((await f.inspect(connect))?.state,'verified');
  await f.discovery.inspect(f.p,{claude:false,codex:true},f.current);
  assert.equal(f.routes.snapshot(f.p,f.target,claude,sha),undefined);
  assert.equal(f.routes.requestSnapshot(f.p,f.target,claude),undefined);
  assert.equal(f.reads.length,2);
});

test('the tools view drops raw commands, private endpoint parameters and CLI errors',()=>{
  const tools=toolsView(['https://example.org/private?secret=private','stdio --token private'].map((target,i)=>({
    target,scope:'user',name:String(i),key:String(i),state:'connected',projects:[],detail:'private'
  })),[],[],{saved:false}).tools;
  assert.deepEqual(tools.map(t=>t.target),['https://example.org','']);
  assert.ok(!JSON.stringify(tools).includes('private'));
});

test('Overview shows one service with the verified MR result and a separate pipeline action',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>{Reflect.deleteProperty(globalThis,'location');});
  const {RepositoryContext,RepositorySummary}=await import('../ui/src/views/RepositoryCheck');
  const f=fixture(t,[claude]);
  const render=async()=>renderToStaticMarkup(createElement(RepositoryContext.Provider,
    {value:{result:await f.inspect(),run:async()=>{}}},createElement(RepositorySummary,{goto:()=>{}})));
  assert.match(await render(),/type="checkbox"/);
  f.state.ci=false;
  await f.inspect(connect);
  const verified=await render();
  assert.equal(verified.match(/<button/g)?.length,2);
  assert.doesNotMatch(verified,/type="checkbox"|token|password/i);
});

test('a saved plan can show the verified open requests without offering edits',async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>{Reflect.deleteProperty(globalThis,'location');});
  const {OpenRequests}=await import('../ui/src/views/LandingPlan');
  const url='https://'+address+'/-/merge_requests/17';
  const html=renderToStaticMarkup(createElement(OpenRequests,{list:{
    base:'main',forge:'https://'+address,limited:false,rows:[
      {request:17,branch:'fix/billing',match:'missing',draft:false,url},
    ],
  }}));
  assert.ok(html.includes(url) && html.includes('fix/billing'));
  assert.doesNotMatch(html,/<button|<input/);
});
