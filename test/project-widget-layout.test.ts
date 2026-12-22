// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WidgetPosition } from '../src/core/widgets/placement';
import { moveWidget, ProjectWidgetLayout, visiblePage } from '../ui/src/views/ProjectWidgetLayout';

const rows: WidgetPosition[] = [
  { id: 'tickets', page: 'plan' }, { id: 'failures', page: 'health' },
  { id: 'backlog', page: 'plan' }, { id: 'checks', page: 'health' },
];

test('project arrangement reorders only siblings and keeps the source order for conflict checks', () => {
  const earlier = moveWidget(rows, 'backlog', -1);
  assert.deepEqual(earlier.map(entry => entry.id), ['backlog', 'failures', 'tickets', 'checks']);
  assert.deepEqual(moveWidget(earlier, 'backlog', 1), rows);
  assert.equal(moveWidget(rows, 'failures', -1), rows);
  assert.equal(moveWidget(rows, 'backlog', 1), rows);
  assert.equal(moveWidget(rows, 'missing', 'overview'), rows);
  assert.deepEqual(rows.map(entry => entry.id), ['tickets', 'failures', 'backlog', 'checks']);
});

test('changing the page appends to that page and moving back never duplicates a widget', () => {
  const moved = moveWidget(rows, 'failures', 'plan');
  assert.deepEqual(moved.filter(row => row.page === 'plan').map(row => row.id), ['tickets', 'backlog', 'failures']);
  assert.equal(moveWidget(moved, 'failures', 'plan'), moved);
  const back = moveWidget(moved, 'failures', 'overview');
  assert.deepEqual(back.filter(row => row.page === 'overview'), [{ id: 'failures', page: 'overview' }]);
  assert.deepEqual(back.map(row => row.id).sort(), rows.map(row => row.id).sort());
});

test('a project without Git keeps otherwise inaccessible cards in Overview and offers only reachable pages', () => {
  assert.equal(visiblePage('health', false), 'overview');
  assert.equal(visiblePage('work', false), 'overview');
  assert.equal(visiblePage('plan', false), 'plan');
  assert.equal(visiblePage('health', true), 'health');
  const choices = (repo: boolean) => renderToStaticMarkup(createElement(ProjectWidgetLayout, {
    project: 'Harbor', repo, initial: rows, titles: new Map(rows.map(row => [row.id, row.id])),
    save: async () => {}, close: () => {},
  }));
  const local = choices(false);
  assert.doesNotMatch(local, /<option value="(?:work|health)"/);
  assert.match(local, /<option value="overview" selected/);
  assert.match(local, /<option value="plan" selected/);
  assert.match(choices(true), /<option value="health" selected/);
});
