// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { commitStatus } from '../src/core/commit-status';
import { runRules } from '../src/core/drift';
import { applyLifecycle } from '../src/core/lifecycle';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Branch, Project, Session, WorktreeStatus } from '../src/core/types';
import { buildView, DEFAULT_FILTERS, inventoryRows } from '../ui/src/model';
import { askBranchChoices } from '../ui/src/askChoices';
import { conflictDigest, reviewGroups } from '../ui/src/branchReview';
import type { RecordOverlap, RecordPacket } from '../ui/src/api';

let BranchesView:typeof import('../ui/src/views/Branches').BranchesView;
let BranchReview:typeof import('../ui/src/views/BranchReview').BranchReview;
let BranchRiskList:typeof import('../ui/src/views/BranchComparison').BranchRiskList;
before(async()=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost/'),configurable:true});
  try {
    ({BranchesView}=await import('../ui/src/views/Branches'));
    ({BranchReview}=await import('../ui/src/views/BranchReview'));
    ({BranchRiskList}=await import('../ui/src/views/BranchComparison'));
  } finally { Reflect.deleteProperty(globalThis,'location'); }
});

const now = Date.UTC(2026, 11, 15);
const branch = (name: string, overrides: Partial<Branch> = {}): Branch => ({
  name, exists:true, head:'a'.repeat(40), ahead:0, behind:200, isBase:false,
  worktrees:[], sessionIds:[], tools:[], features:[], lastActivityAt:now,
  activity:'active', state:'active', dirty:0, ...overrides,
});
const repo = (...branches: Branch[]): Project => ({
  id:'fixture', name:'Test', root:'/fixture', commonDir:'/fixture/.git', slug:'test',
  baseBranch:'main', branches:[branch('main', {isBase:true, head:'b'.repeat(40), behind:0}), ...branches],
  sessionIds:[], remotes:[], worktrees:[], lastActivityAt:now, signals:[],
});
function scan(project: Project) {
  const sessions = new Map<string,Session>();
  applyLifecycle(project,sessions,DEFAULT_SETTINGS,now,{version:1,sessions:{},branches:{}});
  return runRules({project,sessions,settings:DEFAULT_SETTINGS,now});
}
function checkout(project: Project, b: Branch, changes?: Partial<WorktreeStatus>) {
  const path = '/fixture-' + b.name;
  b.worktrees = [path];
  project.worktrees.push({path, branch:b.name, head:b.head!, owner:'manual', isMain:false, detached:false, exists:true,
    status:changes && {staged:0,unstaged:0,untracked:0,conflicted:0,checkedAt:now,...changes}});
}
function inventory(project: Project, show: 'open' | 'done' | 'included', q = '') {
  const v = buildView(project, [], DEFAULT_FILTERS);
  const rows = inventoryRows(project,v.byId,{...DEFAULT_FILTERS,show,q});
  return renderToStaticMarkup(createElement(BranchesView,{v:{...v,rows},open(){},track(){}}));
}

function collision(name:string, paths:string[], active=true):RecordOverlap {
  return {
    a:{branch:'billing',head:'a'.repeat(40),threads:['a'],tools:['codex']},
    b:{branch:name,head:'b'.repeat(40),threads:active?['b']:[],tools:[]},
    files:[],fileCount:90,merge:'conflict',severity:'conflict',firstSeenAt:now,
    conflictFiles:paths,conflictFileCount:paths.length,crossTool:false,
  };
}

test('the inventory count is a disclosure for distinct current pairs, including when the selected branch is second',()=>{
  const a=collision('api',['schema.ts']), b=collision('relay',['schema.ts']);
  const project=repo(branch('billing',{ahead:1}),...[a,b].map(p=>branch(p.b.branch,{ahead:2,head:p.b.head})));
  project.signals=[a,{...a,a:a.b,b:a.a},{...b,a:b.b,b:b.a}, {...b,b:{...b.b,head:'old'}}]
    .map((overlap,i)=>({id:String(i),title:'pair',rule:'overlap',detail:'',severity:'risk',overlap}));
  const html=inventory(project,'open','billing');
  assert.match(html,/<button[^>]+aria-expanded="false"[^>]*>Conflicts with 2 branches/);
  assert.doesNotMatch(html,/schema\.ts|cf-browser/);
  project.branches.find(b=>b.name==='api')!.head='changed';
  assert.match(inventory(project,'open','billing'),/Conflicts with 1 branch</);
});

test('four active conflicts stay separate from twelve idle comparisons and the base check',()=>{
  const active = Array.from({length:4},(_,i)=>collision('active-'+i,['common.ts','local'+i+'.ts']));
  const idle = Array.from({length:12},(_,i)=>collision('idle-'+i,['idle.ts'],false));
  const overlaps=[...active,...idle];
  const groups=reviewGroups(overlaps,'billing');
  assert.deepEqual(groups.conflicts,active);
  assert.deepEqual(groups.other,idle);
  const packet={branch:'billing',base:'main',says:{},mismatches:[],evidence:{overlaps,readiness:{
    verdict:'not-ready',checks:[{id:'merges',state:'fail',reason:'conflict',conflictingPaths:{paths:['base.ts'],total:1}},
      {id:'collisions',state:'fail',reason:'collisions'}]}}} as unknown as RecordPacket;
  const html=renderToStaticMarkup(createElement(BranchReview,{packet,project:repo(),at:now,copy:async()=>true,signals:null}));
  assert.equal(html.match(/class="risk-row"/g)?.length,4);
  assert.match(html,/Merge into main/);
  assert.match(html,/5 distinct files across 4 pairs/);
  assert.doesNotMatch(html,/idle-0|idle\.ts|base\.ts/);
  assert.equal(html.match(/class="peer-action" hidden/g)?.length,4);
  assert.match(html,/Other branch comparisons.*>12</);
});

test('summary uses recorded paths, deduplicates pairs and distinguishes truncated lists and concurrent editing',()=>{
  const a=collision('api',['common.ts','src/a.ts']);
  const b=collision('relay',['common.ts','src/b.ts']);
  const editing:RecordOverlap={...collision('edit',[]),merge:'clean',severity:'both-editing'};
  const list=[a,{...a,a:a.b,b:a.a},{...b,conflictFileCount:99},editing];
  assert.deepEqual(conflictDigest(list),{pairs:2,files:3,partial:true,repeated:[['common.ts',2]]});
  assert.deepEqual(reviewGroups(list,'billing').editing,[editing]);
  const empty=collision('absent',[]);
  assert.doesNotMatch(renderToStaticMarkup(createElement(BranchRiskList,{repo:repo(),items:[empty],current:'billing'})),/undefined/);
});

test('Ask finds older open branches without including closed, merged, missing or target branches', () => {
  const recent = Array.from({length:14}, (_,i) => branch('feature/' + i, {lastActivityAt:now + i}));
  const { branches } = repo(...recent,
    branch('merged',{state:'merged'}), branch('closed',{state:'closed'}), branch('missing',{exists:false}));
  const small = askBranchChoices(branches, '');
  assert.equal(small.searchable, false);
  assert.equal(small.total, 14);
  assert.equal(small.names[0], 'feature/13');
  branches.push(branch('release/Older-API', {lastActivityAt:now - 1000}));
  const all = askBranchChoices(branches, '');
  assert.equal(all.searchable, true);
  assert.equal(all.names.length, 15);
  assert.equal(all.names.at(-1), 'release/Older-API');
  assert.deepEqual(askBranchChoices(branches, ' Older-aPi ').names, ['release/Older-API']);
  assert.deepEqual(askBranchChoices(branches, 'missing').names, []);
  assert.equal(branches[0].name, 'main');
});

test('an included tip creates no behind warning unless the checkout still has edits', () => {
  const clean = branch('clean', {activity:'live', inclusion:{merge:'c'.repeat(40),carrier:'release'}});
  const dirty = branch('dirty');
  const different = branch('different', {ahead:1,matchingPatches:1});
  const project = repo(clean,dirty,different);
  checkout(project,clean,{});
  checkout(project,dirty,{conflicted:1});
  const behind = scan(project).filter(s => s.rule === 'behind-base');
  assert.deepEqual(behind.map(s => s.branch),['dirty','different']);
  assert.match(behind[0].detail,/uncommitted/);
  assert.equal(dirty.dirty,1);
  assert.match(inventory(project,'open'),/dirty/);
  const included = inventory(project,'included');
  assert.match(included,/Merged into main/);
  assert.match(included,/release/);
  assert.doesNotMatch(included,/different/);
});

test('a missing local ref stays searchable without claiming a merge or offering a restore', () => {
  const missing = branch('gone', {exists:false, head:undefined, ahead:undefined});
  const unknown = branch('unknown', {ahead:undefined,behind:undefined});
  const project = repo(missing,unknown);
  scan(project);
  assert.equal(missing.state,'unavailable');
  assert.equal(commitStatus(project,missing).included,false);
  const hidden = inventory(project,'done','gon');
  assert.match(hidden,/Local branch unavailable/);
  assert.doesNotMatch(hidden,/merged|Restore/i);
  assert.match(inventory(project,'open'),/Comparison unavailable/);
  assert.doesNotMatch(inventory(project,'included'),/gone|unknown/);
});

test('patch matches and identical tracked files remain separate from inclusion by commit ID', () => {
  const partial = branch('partial',{ahead:3,matchingPatches:1});
  const same = branch('squash',{ahead:2,sameTree:true});
  const project = repo(partial,same);
  scan(project);
  const open = inventory(project,'open');
  assert.match(open,/1 patch matches main/);
  assert.match(open,/3 commits outside main/);
  assert.match(open,/Files match main/);
  assert.doesNotMatch(open,/merged into|All commits in/i);
  assert.match(inventory(project,'included'),/No branches match/);
});

test('a missing comparison target invalidates an old zero-ahead result', () => {
  const old = branch('old', {state:'merged',inclusion:{merge:'c'.repeat(40)}});
  const project = repo(old);
  project.branches[0].head = undefined;
  assert.ok(!scan(project).some(s=>s.rule==='behind-base'));
  assert.notEqual(old.state,'merged');
  assert.match(inventory(project,'open'),/Comparison unavailable/);
  assert.match(inventory(project,'included'),/No branches match/);
});

test('cleanup notes require a checked, clean, separate checkout at the recorded tip', () => {
  const idle = (name: string) => branch(name,{activity:'idle',lastActivityAt:now - 10 * 86_400_000});
  const clean = idle('clean'), unknown = idle('unchecked'), conflict = idle('conflict');
  const project = repo(clean,unknown,conflict);
  checkout(project,clean,{});
  checkout(project,unknown);
  checkout(project,conflict,{conflicted:1});
  const signals = scan(project);
  assert.deepEqual(signals.filter(s=>s.rule==='merged-leftover').map(s=>s.branch),['clean']);
  assert.deepEqual(signals.filter(s=>s.rule==='stale-dirty').map(s=>s.branch),['conflict']);
});

test('automated checks stay visible with blockers, showing only local results on the reviewed revision',async()=>{
  const {pipelineReview}=await import('../src/core/record/pipeline');
  const target={provider:'gitlab',host:'gitlab.com',project:'example/app',remote:'origin'};
  const head='a'.repeat(40);
  const {check,ci}=pipelineReview(head,[{target,skip:'access'}]);
  ci.docker={at:now,outcome:'passed'};
  function render(branch:string,revision:string) {
    const packet={branch:'billing',base:'main',head,says:{report:{branch,head:revision,
      checks:[{result:'pass',command:'sensitive command'},{result:'not-run',command:'another command'}]}},
      mismatches:[],evidence:{overlaps:[],ci,readiness:{verdict:'not-ready',checks:[
        {id:'merges',state:'fail',reason:'base conflict'},check]}}} as unknown as RecordPacket;
    return renderToStaticMarkup(createElement(BranchReview,{packet,project:repo(),at:now,copy:async()=>true,refresh:async()=>{},signals:null}));
  }
  const html=render('billing',head);
  assert.match(html,/class="br-check unknown"/);
  assert.equal(html.match(/br-pipeline-heading/g)?.length,1);
  assert.match(html,/GitLab/);
  assert.match(html,/Change source/);
  assert.match(html,/Docker/);
  assert.match(html,/Agent reported 1 passed/);
  assert.doesNotMatch(html,/sensitive command|another command|<details|no CI token/);
  assert.doesNotMatch(render('other',head),/Agent reported/);
  assert.doesNotMatch(render('billing','c'.repeat(40)),/Agent reported/);
  for (const via of ['claude','codex'] as const) {
    const {ci: pending}=pipelineReview(head,[{target,skip:'agent',agent:{via,target,id:'fixture'}}]);
    ci.sources=pending.sources;
    const html=render('billing',head);
    assert.match(html,via === 'claude' ? /Check with Claude · 1 turn/ : /Check with Codex/);
    assert.doesNotMatch(html,/Change source|Direct|Refresh automated checks/);
  }
  ci.sources=pipelineReview(head,[{target,skip:'choose'}]).ci.sources;
  assert.match(render('billing',head),/Choose source/);
  assert.doesNotMatch(render('billing',head),/Refresh automated checks|Direct/);
});
