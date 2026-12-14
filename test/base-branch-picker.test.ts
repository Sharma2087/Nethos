// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { baseMenu, BaseBranchSelect } from '../ui/src/BaseBranchSelect';
import type { Project } from '../src/core/types';

const project = {
  id: 'demo', defaultBaseBranch: 'main',
  baseBranch: 'main',
  baseBranchChoices: ['main', 'release/next', 'team/integration-v2'],
  branches: [],
} satisfies Pick<Project, 'id' | 'defaultBaseBranch' | 'baseBranch' | 'baseBranchChoices' | 'branches'>;

function render(override?: string, settings = false, effective = 'main') {
  return renderToStaticMarkup(createElement(BaseBranchSelect, {
    project: { ...project, baseBranch: effective, baseBranchOverride: override },
    value: override ?? '',
    choose: () => {},
    id: settings ? 'project-base-branch' : undefined,
  }));
}

test('both base menus offer inactive and unconventional local branches through search', () => {
  for (const settings of [false, true]) {
    const html = render(undefined, settings);
    assert.match(html, /Automatic · main/);
    assert.match(html, /Find another branch/);
    assert.doesNotMatch(html, /value="team\/integration-v2"/);
    assert.deepEqual(baseMenu(project.baseBranchChoices,'main','main',[],'integration').results,['team/integration-v2']);
    assert.match(html, settings ? /aria-describedby="project-base-branch-help"/ : /aria-label="Base branch"/);
    assert.doesNotMatch(html, /Other branch…/);
  }
});

test('a manual choice is selected without being identified as the detected base', () => {
  const html = render('team/integration-v2', true, 'team/integration-v2');
  assert.match(html, /value="team\/integration-v2" selected=""/);
  assert.match(html, /<option value="">Automatic · main<\/option>/);
});

test('a deleted override shows the effective fallback and cannot be picked again', () => {
  const html = render('retired', false);
  assert.match(html, /<option value="retired" disabled="" selected="">retired unavailable · using main/);
  assert.match(html, /<option value="">Automatic · main<\/option>/);
});

test('base search caps rows and uses five recent choices', () => {
  const names = Array.from({length:800},(_,i) => 'branch/'+i);
  const {short,results} = baseMenu(names,names[12],names[21],names.slice(0,10),'branch');
  assert.deepEqual(short,[names[12],names[21],...names.slice(0,5)]);
  assert.equal(results.length,12);
});
