// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { combinedCI, ResolutionWorkspaces } from '../src/core/record/resolution';
import { readConflictFile } from '../src/core/record/conflict-review';
import { gatherReview } from '../src/core/record/merge-review';
import type { Project, Session } from '../src/core/types';
import { github, type RunStatus } from '../src/core/health/ci';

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
  assert.equal((await manager.check(project,pair,'origin')).state,'passed');
  editDuringRead=true;
  await assert.rejects(()=>manager.check(project,pair,'origin'),/changed/);
  assert.equal((await manager.status(pair))?.state,'uncommitted');
  await assert.rejects(()=>manager.check(project,pair,'origin'),/Commit the resolution/);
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
