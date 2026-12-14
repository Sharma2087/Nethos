// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {enroll,emptyLoop,decideLoop, REVIEW_LIMIT} from '../src/core/loops/preview';
import {decisionCases} from '../src/core/loops/decision-review';
import {reviewPriorities,comparePriority} from '../src/core/coord/priority';
import type {ThreadView} from '../src/core/coord/types';
import type {Project,SourceHealth} from '../src/core/types';

function* permutations(ids:number[]):Generator<number[]> {
  if (!ids.length) yield [];
  for (const id of ids) for (const rest of permutations(ids.filter(i=>id!==i))) yield [id,...rest];
}
const titles=['Label 1','Label 2','Label 3','Label 4','Punctuation','Keep legacy protocol','Client','Pipeline'];
function fixture(owner='p',history=false) {
  const threads:ThreadView[]=titles.map((title,i)=>({
    id:'t'+i,tool:i%2?'claude':'codex',title,cwd:'/sample/'+i,live:false,since:10+i,updatedAt:20+i,
    phase:i<6?'asked':'working',item:i<6?'question'+i:undefined,question:i<6?{text:title+'?',options:[]}:undefined,
    waitsOn:i>=6?[{id:'API',done:false,title:'API',remaining:2}]:[],
    feature:{id:[4,5].includes(i)?'API':'F'+i,title:'API',remaining:2},send:{ok:false,why:'Test'}
  }));
  if(history) for(let i=8;i<2024;i++) threads.push({...threads[0],id:owner+i,item:'q'+i,since:i+20,title:'Same chat name',cwd:'/sample/'+i});
  const project={id:owner,signals:[],branches:threads.slice(0,24).map(t=>({name:'branch-'+t.id,dirty:0,worktrees:[t.cwd],sessionIds:[t.id]})),sessionIds:threads.map(t=>t.id)} as unknown as Project;
  const health=['claude','codex'].map(tool=>({tool,ok:true})) as SourceHealth[];
  const run=(ids:number[],clients=[6,7])=>{
    const policy={...emptyLoop(owner),preview:true,reviewer:'codex-cli' as const,goal:'Maintain compatibility',check:'Legacy client',threads:ids.concat(clients).map(i=>enroll(project,threads[i]))};
    const rows=decideLoop(policy,project,threads,health);
    return decisionCases({policy,rows,history:[]},project,threads).slice(0,REVIEW_LIMIT);
  };
  return {threads,run};
}
for (const exact of [false,true]) test('all 720 orders, exact event '+exact,()=>{
  const {threads,run}=fixture();
  if(exact) threads[6].waitsOn[0].pendingItem='question5';
  const order=exact?['t5','t4','t0','t1']:['t4','t5','t0','t1'];
  const human=[...reviewPriorities(threads).values()].sort(comparePriority).slice(0,4);
  assert.deepEqual(human.map(r=>r.id),order);
  let n=0;
  for (const ids of permutations([0,1,2,3,4,5])) {
    const cases=run(ids);
    assert.deepEqual(cases.map(c=>c.thread),order);
    assert.deepEqual(cases.map(c=>c.priority),human.map(r=>r.reason));
    n++;
  }
  assert.equal(n,720);
  threads[5].item='replacement';
  assert.equal(run([0,1,2,3,4,5])[0].thread,'t4');
  threads[1].pinnedForReview=true;
  assert.equal(run([0,1,2,3,4,5])[0].thread,'t1');
  threads[1].awaitingReceipt=true;
  assert.equal(run([0,1,2,3,4,5])[0].thread,'t4');
});

import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setupFacts} from '../src/core/loops/setup';
test('setup reads fixed markers, returns no project content and never runs checks',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'setup-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  assert.deepEqual(await setupFacts(dir),{guidance:[],candidates:[]});
  writeFileSync(join(dir,'AGENTS.md'),'private');
  writeFileSync(join(dir,'CLAUDE.md'),'private');
  writeFileSync(join(dir,'package.json'),JSON.stringify({scripts:{test:'echo private'}}));
  assert.deepEqual(await setupFacts(dir),{guidance:['AGENTS.md','CLAUDE.md'],candidates:['npm test']});
});

test('a confirmed consumer contributes context only inside the active enrollment',()=>{
  const {threads,run}=fixture();
  threads[6].waitsOn[0].pendingItem='question5';
  threads[6].lastAsk='Check the mobile client against both response formats.';
  threads[7].lastAsk='Unrelated pipeline work.';
  const first=run([5])[0];
  assert.match(JSON.stringify(first.sources),/Check the mobile client/);
  assert.match(JSON.stringify(first.sources),/user confirmed/);
  assert.doesNotMatch(JSON.stringify(first.sources),/Unrelated pipeline/);
  const narrow=run([5],[])[0];
  assert.doesNotMatch(JSON.stringify(narrow.sources),/Check the mobile client/);
  assert.notEqual(narrow.key,first.key);
  threads[6].phase='approval';
  assert.doesNotMatch(JSON.stringify(run([5])[0].sources),/Check the mobile client/);
});

test('24 enrolled sessions retain their project scope amid unrelated historical threads',()=>{
  for(const owner of ['Harbor','Spruce']) {
    const {threads,run}=fixture(owner,true);
    threads[6].waitsOn[0].pendingItem='question5';
    threads[6].lastAsk=owner+' compatibility fixture';
    const choices=run([0,1,2,3,4,5,...Array.from({length:16},(_,i)=>i+8)]);
    assert.equal(choices[0].thread,'t5');
    assert.match(JSON.stringify(choices[0].sources),new RegExp(owner+' compatibility fixture'));
    assert.equal(choices.length,REVIEW_LIMIT);
  }
});
