// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { combinedCI, readCombinedCI, resolutionSources, ResolutionWorkspaces } from '../src/core/record/resolution';
import { healthRoutes, type Access } from '../src/core/health/routes';
import { readConflictFile } from '../src/core/record/conflict-review';
import { gatherReview } from '../src/core/record/merge-review';
import type { Project, Session } from '../src/core/types';
import { github, gitlab, type RunStatus } from '../src/core/health/ci';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CombinedCiAction } from '../ui/src/views/CombinedCi';

test('two insertions conflict in Git; only the combined resolution passes both original regression cases',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nethos-behaviors-')),root=join(dir,'source');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(root);
  const git=(cwd:string,...args:string[])=>execFileSync('git',['-C',cwd,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{encoding:'utf8'}).trim();
  git(root,'init','-qb','main');
  const contents=(keys:string[])=>['module.exports = {',...keys.map(key=>'  '+key+': true,'),'};',''].join('\n');
  writeFileSync(join(root,'routes.cjs'),contents([]));git(root,'add','.');git(root,'commit','-qm','Base');
  const sessions:Session[]=[];
  function branch(name:string) {
    git(root,'switch','-qc',name,'main');writeFileSync(join(root,'routes.cjs'),contents([name]));
    writeFileSync(join(root,name+'.test.cjs'),"require('node:assert/strict').equal(require('./routes.cjs')."+name+", true);\n");
    git(root,'add','.');git(root,'commit','-qm','Register '+name);
    const transcript=join(dir,name+'.jsonl');
    writeFileSync(transcript,JSON.stringify({type:'assistant',message:{role:'assistant',content:[{type:'text',text:'Retain '+name+' handling on restart.'}]}})+'\n');
    sessions.push({projectId:'fixture',kind:'main',id:'claude:'+name,nativeId:name,tool:'claude',branch:name,reportedBranch:name,cwd:root,
      updatedAt:1,title:name,transcriptPath:transcript,firstPrompt:'Keep the '+name+' route available.'});
    return {branch:name,head:git(root,'rev-parse','HEAD')};
  }
  const left=branch('billing'),right=branch('invoice'),pair={project:'fixture',left,right,mergeFirst:'billing'};
  const project={id:'fixture',root,commonDir:join(root,'.git'),branches:[left,right].map((s,i)=>({name:s.branch,head:s.head,dirty:0,sessionIds:[sessions[i].id],worktrees:[root]}))} as Project;
  const refs=git(root,'show-ref'),before=readFileSync(join(root,'routes.cjs'),'utf8');
  const facts=await gatherReview(project,pair,sessions);
  assert.equal(facts.git,'conflict');
  assert.deepEqual(facts.files[0].edits,{left:{added:1,removed:0},right:{added:1,removed:0}});
  const file=await readConflictFile(project,pair,'routes.cjs',sessions,'fixture');
  assert.equal(file.sides[0].accounts[0].scope,'branch');assert.match(file.sides[0].accounts[0].text,/Keep the billing route available/);
  assert.doesNotMatch(file.sides[0].accounts[0].text,/invoice/);
  assert.equal(file.sides[1].accounts[0].id,'claude:invoice');
  const manager=new ResolutionWorkspaces(join(dir,'resolutions'));
  assert.equal(await manager.status(pair),undefined);
  const [a,b]=await Promise.all([manager.prepare(project,pair),manager.prepare(project,pair)]);
  assert.ok(a && b);assert.equal((await manager.status({...pair,left:right,right:left}))?.path,a.path);assert.equal(a.path,b.path);assert.equal(a.state,'unresolved');assert.equal(a.remaining,1);
  const testEnv={...process.env};
  delete testEnv.NODE_TEST_CONTEXT;
  const checks=()=>spawnSync(process.execPath,['--test','billing.test.cjs','invoice.test.cjs'],{cwd:a.path,env:testEnv}).status;
  writeFileSync(join(a.path,'routes.cjs'),contents(['billing']));
  git(a.path,'add','routes.cjs');
  assert.equal(checks(),1);
  assert.notEqual((await manager.status(pair))?.state,'combined');
  writeFileSync(join(a.path,'routes.cjs'),contents(['billing','invoice']));
  assert.equal(checks(),0);
  git(a.path,'add','routes.cjs');git(a.path,'commit','-qm','Preserve both handlers');
  const final=await manager.status(pair);assert.equal(final?.state,'combined');
  assert.deepEqual(await manager.prepare(project,pair),final);
  project.remotes=[{name:'origin',url:'https://github.com/fixture/never-contacted.git'}];
  const prior=process.env.NETHOS_NO_SECRETS;
  process.env.NETHOS_NO_SECRETS='1';
  t.after(()=>{if (prior===undefined) delete process.env.NETHOS_NO_SECRETS;else process.env.NETHOS_NO_SECRETS=prior;});
  let editDuringRead=false;
  const fetchCI=t.mock.method(github,'runsForSha',async (target:{project:string},sha:string)=>{
    assert.equal(target.project,'fixture/never-contacted');assert.equal(sha,final!.sha);
    if (editDuringRead) writeFileSync(join(a.path,'uncommitted'),'pending');
    return [{id:'42',sha,status:'success',at:1}];
  });
  t.mock.method(healthRoutes,'route',()=>({via:'direct',id:'direct'} as const));
  const source=resolutionSources(project)[0].key;
  await assert.rejects(()=>manager.check(project,pair,'origin',source,{...final!,branch:'changed'}),/resolution changed/);
  assert.equal((await manager.check(project,pair,'origin',source,final!)).state,'passed');
  editDuringRead=true;
  await assert.rejects(()=>manager.check(project,pair,'origin',source,final!),/changed/);
  assert.equal((await manager.status(pair))?.state,'uncommitted');
  await assert.rejects(()=>manager.check(project,pair,'origin',source,final!),/Commit the resolution/);
  assert.equal(fetchCI.mock.callCount(),2);
  assert.equal(git(root,'show-ref'),refs);assert.equal(git(root,'status','--short'),'');assert.equal(readFileSync(join(root,'routes.cjs'),'utf8'),before);
});

test('successful observed CI requires matching clean-commit evidence and complete run results',()=>{
  const run=(status:RunStatus,sha='paired')=>({id:'1',status,sha,at:5});
  for(const forge of ['github','gitlab']) {
    assert.equal(combinedCI('paired',[run('success','source')],forge),'unverified');
    assert.equal(combinedCI('paired',[run('success')],forge),'passed');
    assert.equal(combinedCI('paired',[run('success'),run('failed')],forge),'failed');
    assert.equal(combinedCI('paired',[run('running'),run('success')],forge),'running');
    assert.equal(combinedCI('paired',[run('skipped'),run('success')],forge),'unverified');
    assert.equal(combinedCI('paired',Array(forge==='gitlab'?10:30).fill(run('success')),forge),'unverified');
  }
});

test('combined CI uses only the displayed account and the exact combined branch and SHA',async t=>{
  const project={id:'demo',root:'/fixture',remotes:[
    {name:'origin',url:'https://gitlab.com/example/demo.git'},
    {name:'upstream',url:'https://github.com/example/demo.git'},
  ]} as Project;
  const sha='a'.repeat(40);
  let access:Access={via:'claude',id:'b'.repeat(64)};
  t.mock.method(healthRoutes,'route',()=>access);
  const lab=t.mock.method(gitlab,'runsForSha',async()=>[]);
  const hub=t.mock.method(github,'runsForSha',async()=>[]);
  let runs=[{id:'1',sha,status:'success',at:1}];
  const reader=t.mock.method(healthRoutes,'checkBranch',async()=>runs);
  const [source]=resolutionSources(project);
  const markup=(via:Access['via'],branch?:string)=>renderToStaticMarkup(createElement(CombinedCiAction,{
    source:{...source,via},branch,disabled:false,onCheck:()=>assert.fail('Unexpected check'),
  }));
  assert.match(markup('claude','trial/demo'),/Check combined CI · Claude/);
  assert.match(markup('codex','trial/demo'),/Check combined CI · Codex/);
  assert.match(markup('direct'),/Check combined CI · Direct/);
  assert.doesNotMatch(markup('claude'),/button/);
  assert.doesNotMatch(markup('local','trial/demo'),/button/);
  await assert.rejects(readCombinedCI(project,'origin',sha,source.key),/named branch/);
  await assert.rejects(readCombinedCI(project,'upstream',sha,source.key,'trial/demo'),/source changed/);
  assert.equal(reader.mock.callCount(),0);
  const ci=await readCombinedCI(project,'origin',sha,source.key,'trial/demo');
  assert.equal(ci.state,'passed');
  assert.equal(ci.source,source.key);
  assert.deepEqual(reader.mock.calls[0].arguments.slice(2,5),['trial/demo',sha,access.id]);
  access={via:'codex',id:'c'.repeat(64)};
  await assert.rejects(readCombinedCI(project,'origin',sha,source.key,'trial/demo'),/source changed/);
  const other=resolutionSources(project)[1];
  runs=[{id:'2',sha:'d'.repeat(40),status:'success',at:2}];
  assert.equal((await readCombinedCI(project,'upstream',sha,other.key,'trial/demo')).state,'unverified');
  runs=Array.from({length:20},(_,i)=>({id:String(i+1),sha,status:'success',at:i}));
  assert.equal((await readCombinedCI(project,'upstream',sha,other.key,'trial/demo')).state,'unverified');
  reader.mock.mockImplementationOnce(async()=>{throw Error('Connector offline');});
  await assert.rejects(readCombinedCI(project,'upstream',sha,other.key,'trial/demo'),/Connector offline/);
  reader.mock.mockImplementationOnce(async()=>{access={via:'direct',id:'direct'};return [];});
  await assert.rejects(readCombinedCI(project,'upstream',sha,other.key,'trial/demo'),/source changed/);
  access={via:'local',id:'local'};
  await assert.rejects(readCombinedCI(project,'origin',sha,resolutionSources(project)[0].key,'trial/demo'),/local only/);
  for (access of [{via:'direct',id:'direct',implicit:true},{via:'codex',id:'c'.repeat(64),noPipelines:true}] as Access[]) {
    const [unavailable] = resolutionSources(project);
    assert.doesNotMatch(renderToStaticMarkup(createElement(CombinedCiAction,{
      source:unavailable,branch:'trial/demo',disabled:false,onCheck:()=>assert.fail('Unexpected check'),
    })), /button/);
    await assert.rejects(readCombinedCI(project,'origin',sha,unavailable.key,'trial/demo'), /pipeline access/);
  }
  assert.equal(lab.mock.callCount()+hub.mock.callCount(),0);
});

test('a manual resolution checks the displayed branch and rejects changes before or during the read',async t=>{
  const project={id:'fixture',root:'/fixture',remotes:[{name:'origin',url:'https://gitlab.com/example/project.git'}]} as Project;
  const pair={project:project.id,mergeFirst:'left',left:{branch:'left',head:'1'.repeat(40)},right:{branch:'right',head:'2'.repeat(40)}};
  const checkout={path:'/fixture/checkout',state:'combined',sha:'3'.repeat(40),branch:'integration/review',remaining:0} as const;
  const manager=new ResolutionWorkspaces('/unused');
  t.mock.method(healthRoutes,'route',()=>({via:'codex',id:'a'.repeat(64)}));
  const reader=t.mock.method(healthRoutes,'checkBranch',async()=>[{id:'1',sha:checkout.sha,status:'success',at:1}]);
  const status=t.mock.method(manager,'status',async()=>checkout);
  const source=resolutionSources(project)[0].key;
  await assert.rejects(manager.check(project,pair,'origin',source,{...checkout,sha:pair.left.head}),/resolution changed/);
  assert.equal(reader.mock.callCount(),0);
  const result=await manager.check(project,pair,'origin',source,checkout);
  assert.equal(result.state,'passed');
  assert.deepEqual(reader.mock.calls[0].arguments.slice(2,4),[checkout.branch,checkout.sha]);
  status.mock.mockImplementationOnce(async()=>checkout);
  status.mock.mockImplementationOnce(async()=>({...checkout,branch:'other'}),status.mock.callCount()+1);
  await assert.rejects(manager.check(project,pair,'origin',source,checkout),/changed during/);
});
