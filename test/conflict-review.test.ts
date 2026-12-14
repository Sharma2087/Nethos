// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Project } from '../src/core/types';
import { conflictPaths, explainSide, markedRegions, mention, readConflictFile, verifyPair, type FileSide } from '../src/core/record/conflict-review';

test('file-specific accounts require a thread message and a complete matching path',()=>{
  const words = (text:string)=>[{who:'thread' as const,text}];
  assert.equal(mention([{who:'you',text:'I changed api/routes.ts'}],'api/routes.ts','/work'),undefined);
  for (const other of ['other/api/routes.ts','api/routes.tsx','api/routes.ts.old','routes.ts'])
    assert.equal(mention(words(other),'api/routes.ts','/work'),undefined);
  for (const text of ['Changed `./api/routes.ts` today','I edited /work/api/routes.ts:42.','Updated api/routes.ts.'])
    assert.equal(mention(words(text),'api/routes.ts','/work'),text);
});

test('verified conflict review binds the selected path, sides, and live heads, including a filename with pathspec syntax',async t=>{
  const root=mkdtempSync(path.join(tmpdir(),'nethos-conflict-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const g=(...args:string[])=>execFileSync('git',['-C',root,'-c','user.name=Test','-c','user.email=test@example.invalid',...args],{encoding:'utf8'}).trim();
  const file='src/[part].ts', binary='palette.bin';
  g('init','-q','-b','main');mkdirSync(path.join(root,'src'));
  for (const [name,txt] of [[file,'original'],['src/p.ts','unrelated']]) writeFileSync(path.join(root,name),txt+'\n');
  writeFileSync(path.join(root,binary),Buffer.from([0,0]));
  g('add','.');g('commit','-qm','base');const base=g('rev-parse','HEAD');
  function branch(name:string,n:number) {
    g('checkout','-qb',name,base);
    writeFileSync(path.join(root,file),name+'\n');
    writeFileSync(path.join(root,binary),Buffer.from([0,n]));
    for (let i=0;i<62;i++) writeFileSync(path.join(root,'src','file-'+i),name+'\n');
    g('add','.');g('commit','-qm',name);
    return {branch:name,head:g('rev-parse','HEAD')};
  }
  const left=branch('left',1),right=branch('right',2);
  const project={id:'fixture',root,commonDir:path.join(root,'.git'),branches:[left,right].map(s=>({name:s.branch,head:s.head,sessionIds:[]}))} as unknown as Project;
  const pair={project:project.id,left,right,mergeFirst:'right'};
  await verifyPair(project,pair);
  const before=g('status','--porcelain=v1'), tip=g('rev-parse','HEAD');
  const paths=await conflictPaths(project,pair);
  assert.equal(paths.length,64);assert.ok(paths.includes(file));assert.ok(!paths.includes('src/p.ts'));
  const view=await readConflictFile(project,pair,file,[],'Test provider');
  assert.equal(view.base,base);assert.deepEqual(view.regions,[{left:'left',right:'right',ancestor:'original',clipped:false}]);
  assert.match(view.sides[0].patch,/^-original\n\+left$/m);assert.doesNotMatch(view.sides[0].patch,/unrelated/);
  const bin=await readConflictFile(project,pair,binary,[],'Test provider');
  assert.equal(bin.regionCount,0);assert.match(bin.sides[0].notice!,/Binary/);
  await assert.rejects(()=>readConflictFile(project,pair,'src/p.ts',[],'Test provider'),/outside/);
  assert.equal(g('status','--porcelain=v1'),before);assert.equal(g('rev-parse','HEAD'),tip);
  g('commit','--allow-empty','-qm','new revision');
  await assert.rejects(()=>verifyPair(project,pair),/moved/);
});

test('AI explanations cite exact evidence from one side and skip the provider when evidence is absent',async()=>{
  const side:FileSide={branch:'invoice',head:'a',accounts:[{id:'claude:a',title:'Invoice',tool:'claude',text:'I updated src/route.ts to send invoices.'}],
    threadsChecked:1,unavailable:0,moreThreads:0,patch:'+invoice'};
  const response={summary:'The thread describes routing invoices.',source:'Thread 1',quote:'to send invoices'};
  const result=await explainSide('src/route.ts',side,async context=>{assert.match(context,/src\/route.ts/);return JSON.stringify(response);});
  assert.deepEqual(result,response);
  for (const bad of [{...response,quote:'Another branch'},{...response,source:'Thread 2'}])
    await assert.rejects(()=>explainSide('src/route.ts',side,async()=>JSON.stringify(bad)),/did not cite/);
  assert.equal(await explainSide('binary',{...side,accounts:[],patch:''},async()=>assert.fail()),null);
});

test('conflict region reader ignores unrelated marker-like text and marks oversized regions',()=>{
  const a='a'.repeat(40),b='b'.repeat(40),lines=Array(105).fill('long');
  const blob=['<<<<<<< other','test','=======','>>>>>>> ignored','<<<<<<< '+a,...lines,'||||||| base','before','=======','right','>>>>>>> '+b,'<<<<<<< '+a,'incomplete'].join('\n');
  const {regions,regionCount}=markedRegions(blob,a,b,false);
  assert.equal(regionCount,1);assert.equal(regions[0].right,'right');assert.ok(regions[0].clipped);
});
