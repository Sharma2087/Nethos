// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Project, Session } from '../src/core/types';
import { gatherReview, validateAdvice, reviewPacket, ReviewValidationError, type Disposition, type ReviewContext, type ReviewSource } from '../src/core/record/merge-review';

function quote(s:ReviewSource) {
  const line=s.text.split('\n').find(l=>l.startsWith('+')) ?? s.text.split('\n')[0];
  return {source:s.id,quote:line.slice(0,150)};
}
function example(facts:ReviewContext, kind:Disposition) {
  const bySide=(side:'left'|'right')=>facts.sources.filter(s=>s.side===side);
  const side=(name:'left'|'right')=>{
    const sources=bySide(name);
    return {text:'The request and implementation for '+name+'.',citations:[sources.find(s=>s.kind==='patch'),sources.find(s=>s.kind==='thread')].filter((s):s is ReviewSource=>!!s).map(quote)};
  };
  const left=side('left'),right=side('right');
  return {kind,changeIn:'integration',left,right,reasoning:{text:'Assess both changes together.',citations:[...left.citations,...right.citations]},
    files:facts.files.map(f=>({path:f.path,kind,changeIn:'integration',finding:{text:'Reconcile the two implementations.',citations:facts.sources.filter(s=>s.path===f.path && s.kind==='region').slice(0,2).map(quote)}})),
    checks:['Run both branch-specific behavior tests together.']};
}

test('joint review binds both branches, threads, code and related inputs to a reproducible digest decision',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'joint-review-')),repo=join(dir,'project');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  execFileSync('git',['init','-q','-b','main',repo]);
  const g=(...args:string[])=>execFileSync('git',['-C',repo,'-c','user.name=Engineer','-c','user.email=example@example.invalid',...args],{encoding:'utf8'}).trim();
  function pin(value:string) {return 'BEFORE = true\nEDGE_INVENTORY_SHA256: Final = "'+value.repeat(64)+'"\n';}
  writeFileSync(join(repo,'digest.py'),pin('a'));
  writeFileSync(join(repo,'test_inventory.py'),'assert digest(inventory) == EDGE_INVENTORY_SHA256\n');
  g('add','.');g('commit','-qm','Base pin');
  const sessions:Session[]=[];
  function branch(name:string,tool:'codex'|'claude',value:string) {
    g('checkout','-qb',name,'main');
    writeFileSync(join(repo,'digest.py'),pin(value));writeFileSync(join(repo,'inputs-'+name+'.json'),JSON.stringify([name]));
    g('add','.');g('commit','-qm','Register '+name);
    const file=join(dir,tool+'.jsonl'),text='Register '+name+' in digest.py';
    writeFileSync(file,JSON.stringify(tool==='claude'?{type:'assistant',message:{role:'assistant',content:[{type:'text',text}]}}
      : {type:'event_msg',payload:{type:'task_complete',last_agent_message:text}})+'\n');
    sessions.push({projectId:'p',kind:'main',id:tool+':one',nativeId:'one',tool,branch:name,reportedBranch:name,cwd:repo,
      updatedAt:100,title:name,transcriptPath:file,firstPrompt:'Preserve '+name+'.'});
    return {branch:name,head:g('rev-parse','HEAD')};
  }
  const left=branch('inventory','claude','b'),right=branch('billing','codex','c');
  const pair={project:'p',left,right,mergeFirst:right.branch};
  const project={id:'p',root:repo,commonDir:join(repo,'.git'),branches:[left,right].map((tip,i)=>({
    name:tip.branch,head:tip.head,dirty:0,worktrees:[repo],sessionIds:[sessions[i].id,'shared']}))} as Project;
  const ambiguous={...sessions[0],id:'shared',title:'Do not cite me'};
  async function read(){return gatherReview(project,pair,[...sessions,ambiguous]);}
  const refs=g('show-ref'),status=g('status','--porcelain=v1');
  const facts=await read();
  assert.equal(facts.git,'conflict');assert.equal(facts.conflictCount,1);assert.deepEqual(facts.limits,[]);
  assert.equal(facts.files[0].pinnedDigest,true);assert.ok(facts.sources.some(s=>s.path==='inputs-billing.json'));
  assert.deepEqual(facts.sources.filter(s=>s.kind==='thread').map(s=>s.threadId),['claude:one','codex:one']);
  assert.equal((await read()).fingerprint,facts.fingerprint);
  const ans=example(facts,'combine'),validated=validateAdvice(JSON.stringify(ans),facts);
  assert.equal(validated.kind,'decide');assert.equal(validated.files[0].kind,'verify-inputs');
  assert.deepEqual(validated.files[0].finding.citations.filter(c=>c.source.includes('-pin-')).map(c=>c.quote),[pin('b'),pin('c')].map(s=>s.trim().split('\n')[1]));
  assert.deepEqual(facts.sources.filter(s=>s.kind==='reference').map(s=>[s.side,s.label,s.relatesTo]),
    [['left','test_inventory.py:1','digest.py'],['right','test_inventory.py:1','digest.py']]);
  assert.ok(validated.files[0].finding.citations.some(c=>c.quote==='assert digest(inventory) == EDGE_INVENTORY_SHA256'));
  assert.ok(!validated.reasoning.text.includes('Assess both changes together'));
  writeFileSync(sessions[1].transcriptPath!,JSON.stringify({type:'event_msg',payload:{type:'task_complete',last_agent_message:'Billing requirements revised'}}));
  assert.notEqual((await read()).fingerprint,facts.fingerprint);
  assert.equal(g('show-ref'),refs);assert.equal(g('status','--porcelain=v1'),status);
});

function simple(git:ReviewContext['git']='conflict'):ReviewContext {
  const path='routes.ts';
  const sides=['left','right'] as const;
  return {pair:{project:'p',left:{branch:'invoice',head:'a'},right:{branch:'billing',head:'b'},mergeFirst:'invoice'},base:'base',git,
    checkedAt:1,dirty:[],limits:[],fingerprint:'fixture',conflictCount:git==='conflict'?1:0,changedPaths:1,sampledPaths:1,
    files:git==='conflict'?[{path,pinnedDigest:false,complete:true}]:[],
    sources:sides.flatMap(side=> (['patch','region','thread'] as const).map(kind=>({...kind==='thread'?{}:{path},side,kind,
      id:side+'-'+kind,label:side,text:kind==='thread'?'Preserve '+side+' behavior':'+enable_'+side+'()'})))};
}
test('distinguishes compatible intent, manageable edits, a semantic break after a clean Git merge, and a policy decision',()=>{
  for (const [git,kind] of [['conflict','combine'],['conflict','adapt'],['clean','adapt'],['clean','decide'],['clean','combine']] as const) {
    const facts=simple(git);assert.equal(validateAdvice(JSON.stringify(example(facts,kind)),facts).kind,kind);
  }
  const facts=simple(),reply=example(facts,'combine');reply.files[0].kind='adapt';
  assert.equal(validateAdvice(JSON.stringify(reply),facts).kind,'adapt');
  assert.equal(validateAdvice(JSON.stringify(reply),facts).changeIn,'integration');
  reply.files[0].changeIn='not-a-branch';assert.throws(()=>validateAdvice(JSON.stringify(reply),facts));
});
test('unsupported quotes, missing file findings, cross-branch intent and missing thread citations are rejected',()=>{
  const facts=simple();
  for (const edit of [
    (a:ReturnType<typeof example>)=>{a.left.citations[0].quote='invented';},
    (a:ReturnType<typeof example>)=>{a.left=a.right;},
    (a:ReturnType<typeof example>)=>{a.left.citations.pop();},
    (a:ReturnType<typeof example>)=>{a.files=[];},
    (a:ReturnType<typeof example>)=>{a.files[0].finding.citations=a.left.citations;},
    (a:ReturnType<typeof example>)=>{a.reasoning.citations=a.right.citations;},
    (a:ReturnType<typeof example>)=>{a.files[0].path='not-reviewed.ts';},
  ]) {const answer=example(facts,'combine');edit(answer);assert.throws(()=>validateAdvice(JSON.stringify(answer),facts));}
});
test('incomplete coverage prevents a whole-pair verdict and scoped file findings survive',()=>{
  for (const mutate of [
    (c:ReviewContext)=>{c.dirty=['invoice'];},(c:ReviewContext)=>{c.base=undefined;},(c:ReviewContext)=>{c.git='unknown';},
    (c:ReviewContext)=>{c.limits=['A linked thread was unavailable.'];},(c:ReviewContext)=>{c.files[0].complete=false;},
  ]) {const facts=simple();mutate(facts);const r=validateAdvice(JSON.stringify(example(facts,'combine')),facts);
    assert.equal(r.kind,'unknown');assert.doesNotMatch(r.reasoning.text,/Assess both changes together/);
    assert.equal(r.files[0].kind,facts.files[0].complete?'combine':'unknown');}
});

test('excerpt keys reconstruct the selected text exactly and never cross files or revisions',()=>{
  const facts=simple();
  const code="  +route('signed/λ', {label: \"test\"})\n".repeat(14);
  facts.sources[0].text=code;
  facts.sources[2].threadId='private-session-id';
  facts.sources.push({...facts.sources[0],id:'other',path:'other.ts'});
  const packet=reviewPacket(facts);
  assert.doesNotMatch(packet,/private-session-id|fingerprint|replyEligible|checkedAt/);
  const chunks=JSON.parse(packet).sources[0].excerpts;
  assert.equal(Object.values(chunks).join(''),code);
  const answer=example(facts,'combine');
  const left={text:'Check this route.',citations:['left-patch#2','left-thread#1']};
  const files=[{path:facts.files[0].path,kind:'combine',finding:{text:'Check both revisions.',citations:['left-region#1','right-region#1']}}];
  const check=()=>validateAdvice(JSON.stringify({...answer,left,files}),facts);
  assert.deepEqual(check().left.citations[0],{source:'left-patch',quote:chunks['left-patch#2']});
  assert.equal(check().files[0].finding.citations[1].quote,'+enable_right()');
  for (const [key,code] of [['other#1','WRONG_FILE'],['left-region#999','UNKNOWN_SOURCE'],['right-patch#1','MISSING_SIDE']]) {
    files[0].finding.citations[0]=key;
    assert.throws(check,e=>e instanceof ReviewValidationError && e.code===code && e.section==='file' && e.fileIndex===0);
  }
});

test('diagnostics identify the failing rule without quoting the model output',()=>{
  const facts=simple();
  const invalid=(code:string,raw:string)=>assert.throws(()=>validateAdvice(raw,facts),e=>
    e instanceof ReviewValidationError && e.code===code && !e.message.includes('SECRET'));
  invalid('INVALID_JSON','SECRET');
  const a=example(facts,'combine');
  a.left.citations.pop();
  invalid('MISSING_THREAD',JSON.stringify(a));
  a.left.citations[0].quote='SECRET';
  invalid('QUOTE_MISMATCH',JSON.stringify(a));
  invalid('INVALID_CHECKS',JSON.stringify({...a,checks:[]}));
  invalid('FILE_COVERAGE',JSON.stringify({...a,files:[]}));
  invalid('MISSING_TARGET',JSON.stringify({...example(facts,'adapt'),changeIn:null}));
});
