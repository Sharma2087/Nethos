// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { projectCounts } from '../src/core/status';
import type { ProjectSummary } from '../ui/src/api';
import { ProjectPicker, projectPickerRows } from '../ui/src/ProjectPicker';

function project(id: string, lastActivityAt: number, name = id): ProjectSummary {
  return {
    id, lastActivityAt, name, root: '/Users/dev/work/' + id, baseBranch: 'main',
    counts: { ...projectCounts([]), active: 0, ready: 0, open: 0, live: 0, branches: 0, signals: 0, byTool: {} },
  };
}

const projects = [
  project('alpha', 1),
  project('client', 17, 'API'),
  project('server', 3, 'API'),
  project('sync', 9),
  { ...project('copy', 0), group: 'Harbor' },
  { ...project('atlas', 22), def: 'atlas' },
];

test('the folded rail keeps the current project and fills four slots by last activity', () => {
  const before = projects.slice();
  const rows = projectPickerRows(projects, 'alpha');
  assert.deepEqual(rows.map(row => row.id), ['alpha', 'atlas', 'client', 'sync']);
  assert.equal(rows[0].detail, '');
  assert.equal(rows[2].detail, '/Users/dev/work/client');
  assert.deepEqual(projectPickerRows(projects).map(row => row.id), ['atlas', 'client', 'sync', 'server']);
  assert.deepEqual(projects, before);
});

test('All projects searches quiet clones, parent names and paths and keeps identical names distinct', () => {
  const search = (q: string) => projectPickerRows(projects, undefined, q);
  assert.equal(search('').length, projects.length);
  assert.equal(search(' harbor ')[0].detail, 'Clone of Harbor · ~/work/copy');
  assert.deepEqual(search('~/WORK/CL').map(row => row.id), ['client']);
  assert.deepEqual(search('api').map(row => row.detail), ['/Users/dev/work/client', '/Users/dev/work/server']);
  assert.deepEqual(search('unmatched'), []);
});

test('the folder button opens a searchable project dialog with a creation path even on first use', () => {
  function render(openAll: boolean, items = projects) {
    return renderToStaticMarkup(createElement(ProjectPicker, {
      projects: items, current: 'alpha', openAll, select() {}, create() {}, showAll() {}, closeAll() {},
    }));
  }
  const closed = render(false);
  assert.equal(closed.match(/<button/g)?.length, 1);
  assert.match(closed, /aria-label="Projects"/);
  assert.doesNotMatch(closed, /<dialog|alpha|API/);
  const all = render(true);
  assert.match(all, /<dialog[^>]+aria-label="All projects"/);
  assert.match(all, /type="search"/);
  assert.match(all, /aria-label="Close projects"/);
  assert.equal(all.match(/aria-current="page"/g)?.length, 1);
  assert.match(all, /Clone of Harbor/);
  assert.match(render(true, []), /No projects yet\.[\s\S]*New project/);
});
