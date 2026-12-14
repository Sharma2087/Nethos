// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compute, type MetricContext } from '../src/core/widgets/metrics';
import { validateQuery } from '../src/core/widgets/query';
import type { WidgetQuery, WidgetView } from '../src/core/widgets/types';

const now = new Date(2026, 4, 3, 12).getTime();
const day = 86_400_000;
const run = (ctx: MetricContext, query: WidgetQuery, view: WidgetView = 'bars', limit?: number) => compute({
  kind: 'query', id: 'w-harbor', title: 'Preview', ask: '', projects: [], refreshMin: 0, createdAt: now, view, query, limit,
}, ctx);
const ticket = (id: string, status: string, sp?: number, extra: object = {}) => ({ id, status, sp, estimateUnit: 'harbor points', ...extra });
const feature = (key: string, title: string, tickets: ReturnType<typeof ticket>[], extra: object = {}) => ({
  id: key, key, title, tickets, tracker: 'jira', lane: 'now', hasStatus: true, ...extra,
});
const branches = [
  { name: 'main', isBase: true, exists: true, state: 'active', ahead: 80 },
  { name: 'feature/ready', exists: true, state: 'ready', ahead: 5, lastActivityAt: now - day },
  { name: 'old-fix', exists: true, state: 'stalled', ahead: 8, lastActivityAt: now - 10 * day },
  { name: 'other-fix', exists: true, state: 'stalled', ahead: 3, lastActivityAt: now - 20 * day },
  { name: 'detached', detached: true, exists: true, state: 'active', ahead: 300, lastActivityAt: now - 40 * day },
  { name: 'removed', exists: false, state: 'closed', ahead: 45, lastActivityAt: now - 30 * day },
];
function fixture(features = [
  feature('PAY', 'Payments', [ticket('parent', 'todo', 34, { container: true }), ticket('PAY-2', 'active', 3, { canonicalId: 'a:2' }), ticket('PAY-3', 'done', 20)]),
  feature('LOOK', 'Search', [ticket('PAY-2', 'active', 3, { canonicalId: 'a:2' }), ticket('LOOK-2', 'review', 5), ticket('LOOK-3', 'dropped', 13)]),
]): MetricContext {
  const project = { id: 'a', name: 'Harbor', branches, landed: [
    { branch: 'fix', how: 'merge', at: now - day }, { branch: 'stale', how: 'merge', at: now - 4 * day }, { branch: 'copied', how: 'copy', at: now },
    { branch: 'future', how: 'merge', at: now + day },
  ] };
  return {
    now, all: [project, { id: 'b', name: 'Beacon' }], projects: [project],
    threads: new Map([
      ['a', [{ id: 't1', tool: 'codex', phase: 'working' }, { id: 't2', tool: 'claude', phase: 'asked' }, { id: 't3', tool: 'codex', phase: 'finished' }]],
      ['b', [{ id: 'foreign', tool: 'cursor', phase: 'stopped' }]],
    ]),
    sessions: [{ id: 't1', projectId: 'a', model: 'Harbor model', stats: { tokens: 120 } }, { id: 't2', projectId: 'a', model: 'Other model' },
      { id: 't3', projectId: 'b', model: 'Foreign', stats: { tokens: 1000 } }],
    work: new Map([['a', { features, trackers: [{ id: 'jira', enabled: true, complete: true }] }]]),
  } as unknown as MetricContext;
}
const remaining: WidgetQuery = { source: 'tickets', measure: 'points', groupBy: 'feature', filters: [
  { field: 'status', op: 'neq', value: 'done' }, { field: 'status', op: 'neq', value: 'dropped' },
] };

test('query validation requires a supported operation, scope and rendering combination', () => {
  for (const [q, view] of [
    [{ source: 'invoices', measure: 'count' }, 'stat'],
    [{ source: 'branches', measure: 'points' }, 'stat'],
    [{ source: 'threads', measure: 'count', days: 5 }, 'stat'],
    [{ source: 'threads', measure: 'count', groupBy: 'day' }, 'line'],
    [{ source: 'threads', measure: 'count', groupBy: 'tool' }, 'line'],
    [{ source: 'landings', measure: 'count', days: 91 }, 'stat'],
    [{ ...remaining, filters: [{ field: 'status', op: 'gte', value: 'done' }] }, 'bars'],
    [{ ...remaining, filters: [{ field: 'status', op: 'eq', value: 'late' }] }, 'bars'],
    [{ ...remaining, filters: [{ field: 'statement', op: 'eq', value: 'custom' }] }, 'bars'],
    [{ ...remaining, execute: 'extra' }, 'bars'],
    [{ ...remaining, filters: Array(7).fill({ field: 'status', op: 'eq', value: 'todo' }) }, 'bars'],
    [{ source: 'threads', measure: 'count', filters: [{ field: 'turns', op: 'gte', value: '3' }] }, 'stat'],
    [{ source: 'threads', measure: 'count', filters: [{ field: 'turns', op: 'gte', value: Infinity }] }, 'stat'],
    [{ source: 'branches', measure: 'count', groupBy: 'state' }, 'stat'],
    [{ source: 'branches', measure: 'count' }, 'table'],
  ]) assert.throws(() => validateQuery(q, view));
  assert.equal(validateQuery({ source: 'landings', measure: 'count', groupBy: 'day' }, 'line').days, 14);
});

test('remaining estimates by epic use canonical tickets, filters and compatible estimate scales', () => {
  const { data } = run(fixture(), remaining);
  assert.equal(data.kind, 'series');
  if (data.kind !== 'series') return;
  assert.equal(data.axisLabel, 'Feature');
  assert.deepEqual(data.x, ['Search', 'Payments']);
  assert.deepEqual(data.series[0].values, [5, 3]);
  assert.equal(data.total, 8);
  for (const [rows, reason] of [
    [[ticket('p', 'active', 3), ticket('q', 'review')], /lacked a reported value/],
    [[ticket('p', 'active', 3), ticket('q', 'review', 2, { estimateUnit: 'different team' })], /different scales/],
  ] as const) {
    const result = run(fixture([feature('X', 'Scope', [...rows])]), remaining);
    assert.equal(result.data.kind === 'stat' && result.data.value, '—');
    assert.match(result.note, reason);
  }
  const unknown = run(fixture([feature('X', 'Scope', [ticket('x', 'todo', 2)], { hasStatus: false })]), remaining);
  assert.equal(unknown.data.kind === 'stat' && unknown.data.value, '—');
  assert.match(unknown.note, /lacked a value required by the filters/);
});

test('separate features with the same title keep distinct groups and labels', () => {
  const ctx = fixture([feature('FRONT', 'Release', [ticket('F-1', 'todo', 3)]), feature('API', 'Release', [ticket('A-1', 'todo', 5)])]);
  const { data } = run(ctx, remaining, 'table');
  assert.equal(data.kind, 'table');
  if (data.kind === 'table') assert.deepEqual(data.rows.map(r => r.x), ['Release · API · Harbor', 'Release · FRONT · Harbor']);
});

test('a valid zero is distinguishable from plans that were unavailable or incomplete', () => {
  const ctx = fixture([]);
  const count: WidgetQuery = { source: 'tickets', measure: 'count' };
  assert.equal(run(ctx, count, 'stat').data.kind, 'stat');
  assert.deepEqual(run(ctx, count, 'stat').data, { kind: 'stat', value: '0', label: 'tickets' });
  ctx.work.get('a')!.trackers[0].id='docs';
  const undiscovered=run(ctx,{...count,groupBy:'feature'},'table');
  assert.deepEqual(undiscovered.data,{kind:'stat',value:'—',label:'tickets unavailable'});
  ctx.work.clear();
  const unavailable = run(ctx, count, 'stat');
  assert.equal(unavailable.data.kind === 'stat' && unavailable.data.value, '—');
  assert.match(unavailable.note, /Plan data unavailable for Harbor/);
  const partial = run(fixture([feature('X', 'Scope', [ticket('x', 'todo', 2)], { scopeComplete: false })]), count, 'stat');
  assert.match(partial.note, /incomplete or cached/);
});

test('query ranking excludes missing or detached branches and keeps the requested limit', () => {
  const r = run(fixture(), { source: 'branches', measure: 'ahead', groupBy: 'branch',
    filters: [{ field: 'idleDays', op: 'gte', value: 7 }] }, 'table', 1);
  assert.equal(r.data.kind, 'table');
  if (r.data.kind === 'table') {
    assert.equal(r.data.columns[0].label, 'Branch');
    assert.deepEqual(r.data.rows.map(row => [row.x, row.value]), [['old-fix', 8]]);
  }
  assert.match(r.note, /Sum of commits ahead by branch/);
  assert.match(r.note, /top 1 of 2 groups/);
});

test('thread queries use project-owned metadata and report unavailable counts', () => {
  const r = run(fixture(), { source: 'threads', measure: 'tokens', groupBy: 'model' });
  assert.equal(r.data.kind, 'series');
  if (r.data.kind === 'series') {
    assert.deepEqual(r.data.x, ['Harbor model']);
    assert.equal(r.data.total, 120);
  }
  assert.match(r.note, /2 records lacked a reported value/);
  const phases = run(fixture(), { source: 'threads', measure: 'count', groupBy: 'tool', filters: [{ field: 'phase', op: 'eq', value: 'ASKED' }] });
  if (phases.data.kind === 'series') assert.deepEqual(phases.data.x, ['claude']);
  else assert.fail('expected grouped counts');
});

test('landing lines include empty calendar days and omit future and out-of-window landings', () => {
  const r = run(fixture(), { source: 'landings', measure: 'count', days: 3, groupBy: 'day', filters: [{ field: 'method', op: 'eq', value: 'merge' }] }, 'line');
  assert.equal(r.data.kind, 'series');
  if (r.data.kind === 'series') assert.deepEqual([r.data.axis, r.data.chart, r.data.series[0].values], ['day', 'line', [0, 1, 0]]);
});

test('ticket charts keep category labels and colors aligned after ranking and switching to a table', () => {
  const chart = { source: 'tickets', measure: 'count', groupBy: 'status' } as const;
  const { data } = run(fixture(), chart);
  assert.equal(data.kind, 'series');
  if (data.kind !== 'series') return;
  assert.ok(data.x.includes('Done'));
  assert.equal(data.categoryTones?.[data.x.indexOf('Done')], 'green');
  assert.ok(!data.x.includes('todo'));
  const table = run(fixture(), chart, 'table').data;
  assert.deepEqual(table.kind === 'table' && table.rows.map(r => r.x), data.x);
});
