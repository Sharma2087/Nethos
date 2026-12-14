// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import type {Project, SourceHealth} from '../src/core/types';
import type {ThreadView} from '../src/core/coord/types';
import {ProjectLoops} from '../src/core/loops/store';
import {decisionCases,decisionEvidence,readDecision,type DecisionRecord} from '../src/core/loops/decision-review';
import {LoopDecisions} from '../src/server/loop-decisions';
import type {LoopDraft} from '../src/core/loops/preview';
import type {ReviewContext} from '../src/core/record/merge-review';

function fixture(dir:string) {
  const store=new ProjectLoops(dir);
  const question='Can we drop the old route?';
  const thread:ThreadView={id:'codex:one',tool:'codex',title:'Old route',cwd:'/fixture/billing',live:false,since:3,
    updatedAt:5,phase:'asked',question:{text:question,options:[]},waitsOn:[],send:{ok:false,why:'Sample'}};
  const peer:ThreadView={...thread,id:'claude:two',tool:'claude',title:'Mobile clients',cwd:'/fixture/mobile',phase:'working',question:undefined,
    reply:'Mobile clients use the old route.'};
  const threads=[thread,peer], health=threads.map(t=>({tool:t.tool,ok:true})) as SourceHealth[];
  const project={id:'p',signals:[],branches:threads.map(t=>({name:t.title,dirty:0,worktrees:[t.cwd],sessionIds:[t.id]})),sessionIds:threads.map(t=>t.id)} as unknown as Project;
  const draft:LoopDraft={revision:0,goal:'Preserve old mobile clients',check:'Run billing and mobile contracts',preview:true,
    reviewer:'codex-cli',ids:project.sessionIds,scopes:[],rules:[],referenceIds:[]};
  return {store,thread,peer,threads,project,health,draft};
}
function answer(raw:string,kind='ask') {
  const packet=JSON.parse(raw) as ReturnType<typeof decisionEvidence>;
  const sources=packet.sources.filter(s=>['goal','thread0','peer1','git','left-change','right-change'].includes(s.id));
  return JSON.stringify({kind,conclusion:'Which clients still require the route?',rationale:'The retained contract depends on the clients.',check:'Exercise a request from the oldest supported client.',
    citations:sources.map(s=>({source:s.id,quote:s.text.split('\n')[0].slice(0,100)}))});
}
async function eventually(fn:()=>boolean) {
  for(let i=0;i<100;i++){if(fn())return;await delay(10);}assert.ok(fn());
}
test('reviews only enrolled decisions and requires goal, both code sides and a peer thread for a conflict',t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'decision-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=fixture(dir),{project,thread,peer,threads,health,draft,store}=f;
  project.branches[0].head='a'.repeat(40);project.branches[1].head='b'.repeat(40);
  const side=(i:number)=>({head:project.branches[i].head,branch:project.branches[i].name,threads:[threads[i].id],tools:[threads[i].tool]});
  project.signals=[{id:'collision',rule:'overlap',title:'Shared router',detail:'',severity:'risk',
    overlap:{a:side(0),b:side(1),files:[{path:'routes.ts',a:'committed',b:'committed'}],fileCount:1,merge:'conflict',conflictFiles:['routes.ts'],crossTool:true,severity:'conflict',firstSeenAt:1}}];
  const v=store.save(project,threads,health,draft,[]);
  const foreign={...thread,id:'other-project',reply:'Unrelated private session'};
  const cases=decisionCases(v,project,[...threads,foreign]);assert.equal(cases.length,1);assert.ok(cases[0].pair);
  assert.doesNotMatch(JSON.stringify(cases),/Unrelated private/);assert.match(JSON.stringify(cases),/Mobile clients use the old route/);
  const facts={pair:cases[0].pair,base:'c'.repeat(40),git:'conflict',checkedAt:1,fingerprint:'fixture',sampledPaths:1,changedPaths:1,conflictCount:1,files:[{path:'routes.ts',complete:true,pinnedDigest:false}],limits:[],dirty:[],
    sources:['left','right'].map(side=>({id:'change',side,kind:'patch',path:'routes.ts',label:'routes.ts',text:'+'+side+'_route()'}))} as ReviewContext;
  const packet=decisionEvidence(cases[0],facts);
  assert.equal(readDecision(answer(JSON.stringify(packet)),packet).kind,'ask');
  const challenge={input:'Send the old header',expected:'Unauthorized',refutes:'Legacy sign-in still succeeds'};
  const read=(example:unknown)=>readDecision(JSON.stringify({...JSON.parse(answer(JSON.stringify(packet))),counterexample:example}),packet);
  assert.deepEqual(read(challenge).counterexample,challenge);
  assert.throws(()=>read({...challenge,refutes:challenge.expected}));
  assert.throws(()=>read({...challenge,input:42}));
  const clean={...facts,git:'clean' as const,conflictCount:0,files:[]};
  assert.equal(decisionEvidence(cases[0],clean).guarded,false);
  const clipped=decisionEvidence(cases[0],{...clean,sources:clean.sources.map(s=>({...s,text:s.text.repeat(200)}))});
  assert.equal(clipped.guarded,true);
  const classified={...JSON.parse(answer(JSON.stringify(packet))),compatibility:'combine'};
  assert.equal(readDecision(JSON.stringify(classified),packet).compatibility,'combine');
  const clippedAnswer={...JSON.parse(answer(JSON.stringify(clipped))),compatibility:'combine'};
  assert.equal(readDecision(JSON.stringify(clippedAnswer),clipped).compatibility,'unknown');
  assert.match(clipped.sources.find(s=>s.id==='git')!.text,/is incomplete/);
  for(const mistake of ['invent','omit-peer','omit-right','recommend']) {
    const a=JSON.parse(answer(JSON.stringify(packet)));
    if(mistake==='invent') a.citations[0].quote='Not present in the input.';
    if(mistake.startsWith('omit')) a.citations=a.citations.filter((c:{source:string})=>!c.source.startsWith(mistake.slice(5)));
    if(mistake==='recommend') a.kind='recommend';
    assert.throws(()=>readDecision(JSON.stringify(a),packet));
  }
  const off={...v,policy:{...v.policy,reviewer:undefined}};assert.deepEqual(decisionCases(off,project,threads),[]);
  const approval=store.observe(project,[{...thread,waiting:'permission'},peer],health);assert.deepEqual(decisionCases(approval,project,threads),[]);
});
test('conflicting branch and feature rules reach the reviewer with their scope and both proposed answers',t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'decision-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=fixture(dir);
  f.thread.feature={id:'billing',title:'Billing',remaining:2};
  const rules=[
    {scope:JSON.stringify(['branch',f.thread.cwd,f.thread.title]),question:f.thread.question!.text,answer:'Retain the old route.'},
    {scope:JSON.stringify(['feature','billing']),question:f.thread.question!.text,answer:'Remove the old route.'},
  ];
  const v=f.store.save(f.project,f.threads,f.health,{...f.draft,rules},[]);
  const [item]=decisionCases(v,f.project,f.threads);
  assert.equal(item.guarded,true);
  assert.deepEqual(item.sources.filter(s=>s.id.startsWith('rule-')).map(s=>s.text),rules.map(r=>r.answer));
});
test('moving a local head during a review discards the answer before the next scan',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'decision-head-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',['-C',dir,'-c','core.hooksPath=/dev/null','-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{
    encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'},
  }).trim();
  git('init','--quiet','--template=','--initial-branch=billing');
  git('commit','--allow-empty','--quiet','-m','Original route');
  const f=fixture(path.join(dir,'loop'));
  f.project.root=dir;
  Object.assign(f.project.branches[0],{name:'billing',head:git('rev-parse','HEAD'),worktrees:[dir]});
  f.thread.cwd=dir;
  f.store.save(f.project,f.threads,f.health,f.draft,[]);
  let called=false,release=()=>{};
  const worker=new LoopDecisions(f.store,()=>f,async(_provider,_instructions,input)=>{
    called=true;
    await new Promise<void>(resolve=>{release=resolve;});
    return {output:answer(input,'recommend')};
  },()=>{});
  t.after(()=>worker.close());
  assert.ok(worker.tick('p'));
  await eventually(()=>called);
  git('commit','--allow-empty','--quiet','-m','New route');
  release();
  await eventually(()=>f.store.read('p').decisionReviews?.[0].state==='superseded');
  const [result]=f.store.read('p').decisionReviews!;
  assert.equal(result.advice,undefined);
  assert.equal(worker.tick('p',result.key),false);
});
test('deduplicates provider calls and receipts, survives restart and stops at the per-preview budget',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'decision-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=fixture(dir);f.store.save(f.project,f.threads,f.health,f.draft,[]);
  let count=0;const calls=()=>f.store.read('p').decisionReviews??[];
  const make=()=>new LoopDecisions(f.store,()=>f,async(provider,_,input)=>{assert.equal(provider,'codex-cli');count++;await delay(5);return {output:answer(input)};},()=>{});
  let worker=make();t.after(()=>worker.close());
  assert.equal(worker.tick('p'),true);assert.equal(worker.tick('p'),false);
  await eventually(()=>calls().at(-1)?.state==='ready');assert.equal(count,1);
  worker.close();worker=make();assert.equal(worker.tick('p'),false);assert.equal(count,1);
  for(let i=0;i<4;i++){
    f.thread.question={text:'Which clients are in cohort '+i+'?',options:[]};f.thread.updatedAt++;
    const started=worker.tick('p');assert.equal(started,i<3);
    if(started) await eventually(()=>calls().at(-1)?.state==='ready');
  }
  assert.equal(count,4);assert.equal(calls().length,4);assert.deepEqual(worker.currentKeys(f.store.read('p')).filter(k=>calls().some(r=>r.key===k)),[]);
});
test('pausing in flight supersedes the result; interrupted calls are recorded and only a user retry reissues them',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'decision-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=fixture(dir);f.store.save(f.project,f.threads,f.health,f.draft,[]);
  let invoked=0,release=()=>{};const worker=new LoopDecisions(f.store,()=>f,async(_,__,input)=>{invoked++;await new Promise<void>(r=>release=r);return {output:answer(input)};},()=>{});
  t.after(()=>worker.close());worker.tick('p');await eventually(()=>invoked===1);
  f.store.save(f.project,f.threads,f.health,{...f.draft,preview:false,revision:1},[]);worker.tick('p');release();
  await eventually(()=>f.store.read('p').decisionReviews?.[0].state==='superseded');assert.equal(f.store.read('p').decisionReviews?.[0].advice,undefined);
  const v=f.store.save(f.project,f.threads,f.health,{...f.draft,revision:2},[]), item=decisionCases(v,f.project,f.threads)[0];
  const entry:DecisionRecord={key:item.key,revision:v.policy.revision,provider:'codex-cli',title:item.title,thread:item.thread,state:'reviewing',startedAt:1};
  assert.ok(f.store.reserveReview('p',entry,false));worker.tick('p');assert.equal(f.store.read('p').decisionReviews?.[0].state,'interrupted');
  assert.equal(invoked,1);assert.ok(worker.tick('p',item.key));await eventually(()=>invoked===2);release();
  await eventually(()=>f.store.read('p').decisionReviews?.[1].state==='ready');
});
