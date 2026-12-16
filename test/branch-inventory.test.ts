// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { commitStatus } from '../src/core/commit-status';
import { runRules } from '../src/core/drift';
import { applyLifecycle } from '../src/core/lifecycle';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Branch, Project, Session, WorktreeStatus } from '../src/core/types';
import { buildView, DEFAULT_FILTERS, inventoryRows } from '../ui/src/model';
import { askBranchChoices } from '../ui/src/askChoices';
import { BranchesView } from '../ui/src/views/Branches';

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
