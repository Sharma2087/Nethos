// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProvider } from '../src/core/agent/types';
import type { Project, Snapshot, Session } from '../src/core/types';
import type { ReviewDiagnostic } from '../src/server/branch-review';

test('branch reviews reject a misattributed citation, retry on the same snapshot and discard stale responses',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'review-attempt-')),repo=join(dir,'project');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  process.env.NETHOS_DATA=join(dir,'data');
  const {DEFAULT_SETTINGS,DATA_DIR}=await import('../src/core/settings');
  assert.equal(DATA_DIR,join(dir,'data'));
  const {updateShared}=await import('../src/core/shared-context');
  const {PROVIDERS}=await import('../src/core/agent');
  const {branchReview}=await import('../src/server/branch-review');
  execFileSync('git',['init','-q','-b','main',repo]);
  const git=(...args:string[])=>execFileSync('git',['-C',repo,'-c','user.name=Engineer','-c','user.email=x@example.invalid',...args],{encoding:'utf8'}).trim();
  const file='private-code.ts';
  const commit=(name:string)=>{
    if (name!=='main') git('checkout','-qb',name,'main');
    writeFileSync(join(repo,file),'private-change-'+name+'\n');
    git('add','.');git('commit','-qm',name);
    return {branch:name,head:git('rev-parse','HEAD')};
  };
  commit('main');
  const left=commit('private-a'),right=commit('private-b');
  const pair={project:'private-project',mergeFirst:left.branch,left,right};
  const sessions=[left,right].map(tip=>({id:tip.branch,projectId:pair.project,tool:'codex',kind:'main',title:'private-title',firstPrompt:'private-message',branch:tip.branch,reportedBranch:tip.branch,cwd:repo})) as Session[];
  const project={id:pair.project,root:repo,commonDir:join(repo,'.git'),branches:[left,right].map(tip=>({
    name:tip.branch,head:tip.head,dirty:0,worktrees:[repo],sessionIds:[tip.branch]}))} as Project;
  const engine={settings:DEFAULT_SETTINGS,current:async()=>({projects:[project],sessions} as Snapshot)};
  const controller=new AbortController();
  const share=(goal:string,revision:string)=>updateShared({projects:[project],sessions} as Snapshot,project,{action:'save',goal,description:'',revision});
  const v=share('private-project-constraint','0');
  const context=await branchReview(engine,dir,pair,undefined,controller.signal);
  assert.ok('facts' in context.body && context.body.facts);
  const facts=context.body.facts;
  assert.equal(facts.git,'conflict');
  assert.equal(facts.sources.filter(s=>s.kind==='thread').length,2);
  assert.ok(facts.shared?.id);
  const req={provider:'codex-cli',fingerprint:facts.fingerprint,sharedId:undefined as string|undefined};
  const run=()=>branchReview(engine,dir,pair,req,controller.signal);
  let calls=0;
  const fake:AgentProvider['ask']=async(input,emit)=>{
    calls++;
    const packet=JSON.parse(input.context);
    const key=(side:string,kind:string)=>Object.keys(packet.sources.find((s:{side:string;kind:string})=>s.side===side && s.kind===kind).excerpts)[0];
    const summary=(side:string)=>({text:'private-summary',citations:[key(side,'patch'),key(side,'thread')]});
    const joint={text:'private-finding',citations:[key('left','region'),key('right','region')]};
    if (calls===1) joint.citations.pop();
    if (calls===2 || calls===3) assert.match(packet.projectGuidance,/private-project-constraint/);
    else assert.equal(packet.projectGuidance,undefined);
    if (calls===3) share('changed constraint',v.revision);
    if (calls===4) sessions[0].firstPrompt='private-revised';
    emit({type:'text',text:JSON.stringify({kind:'combine',left:summary('left'),right:summary('right'),
      files:[{path:file,kind:'combine',finding:joint}],reasoning:joint,checks:['private-check']})});
  };
  t.mock.method(PROVIDERS.find(p=>p.id==='codex-cli')!,'ask',fake);
  const failed=await run();
  assert.equal(failed.status,422);
  function failure(result:Awaited<ReturnType<typeof run>>) {
    assert.ok('review' in result.body);
    return result.body.review;
  }
  const issue=failure(failed);
  assert.equal(issue.diagnostic.code,'MISSING_SIDE');
  assert.equal(issue.diagnostic.section,'file');
  assert.equal(issue.recovery,'retry');
  assert.equal(issue.logged,true);
  assert.doesNotMatch(JSON.stringify(failed.body),/private-/);
  req.sharedId=facts.shared.id;
  const retry=await run();
  assert.equal(retry.status,200);
  assert.ok('advice' in retry.body && retry.body.advice?.kind==='combine');
  assert.equal(failure(await run()).recovery,'refresh');
  assert.equal(failure(await run()).diagnostic.code,'EVIDENCE_CHANGED');
  assert.equal(calls,3,'a changed brief should invalidate the previous request');
  req.sharedId=undefined;
  assert.equal(failure(await run()).recovery,'refresh');
  assert.equal(failure(await run()).diagnostic.code,'EVIDENCE_CHANGED');
  assert.equal(calls,4,'stale evidence must stop before a new provider invocation');
  git('branch','-f',left.branch,'main');
  assert.equal(failure(await run()).recovery,'reopen');
  controller.abort();
  assert.equal(failure(await run()).diagnostic.event,'cancelled');
  const log=readFileSync(join(dir,'diagnostics','branch-reviews.jsonl'),'utf8');
  assert.doesNotMatch(log,/private-|fingerprint|[0-9a-f]{40}/);
  const rows=log.trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(rows.find(row=>row.id===issue.diagnostic.id && row.event==='failed'),JSON.parse(JSON.stringify(issue.diagnostic)));
  assert.ok(rows.some(row=>row.event==='completed' && row.phase==='recheck'));
});

test('local diagnostics rotate, retain only two private files and tolerate unavailable storage',async t=>{
  const {logReview}=await import('../src/server/branch-review');
  const dir=mkdtempSync(join(tmpdir(),'review-log-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const entry:ReviewDiagnostic={id:'test',at:new Date().toISOString(),elapsedMs:122,phase:'validation',event:'failed',code:'MISSING_THREAD',provider:'claude-cli'};
  const folder=join(dir,'diagnostics'), file=join(folder,'branch-reviews.jsonl');
  assert.ok(logReview(dir,entry));
  assert.equal(statSync(file).mode & 0o777,0o600);
  for (let i=0;i<2;i++) {
    writeFileSync(file,String(i).repeat(256*1024-1));
    assert.ok(logReview(dir,entry));
    assert.equal(readFileSync(file+'.1','utf8')[0],String(i));
    assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),entry);
  }
  assert.equal(readdirSync(folder).length,2);
  assert.equal(logReview(file,entry),false);
});
