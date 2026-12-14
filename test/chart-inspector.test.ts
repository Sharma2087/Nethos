// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TopLevelSpec } from 'vega-lite';
import { chartTargets, nearestTarget } from '../ui/src/chartInspector';

type Mark = Parameters<typeof chartTargets>[0];

// Exercise the actual compiled scene, including Vega-Lite's generated groups,
// stack transforms, role descriptions, and the extra point layer on short lines.
async function layout(spec: TopLevelSpec) {
  const [{ View, parse }, { compile }] = await Promise.all([import('vega'), import('vega-lite')]);
  const view = new View(parse(compile(spec).spec), { renderer: 'none' });
  try {
    await view.runAsync();
    return chartTargets((view.scenegraph() as unknown as { root: Mark }).root);
  } finally {
    view.finalize();
  }
}
const rows = [
  { date: 'Nov 25', n: 112 },
  { date: 'Nov 26', n: 53 },
  { date: 'Nov 27', n: 0 },
];
const dates = { field: 'date', type: 'ordinal' as const };
const counts = { field: 'n', title: 'Commits', type: 'quantitative' as const };
const tooltip = [dates, counts];

test('one stop per day for overlaid bars, lines and dots, even on a zero day', async () => {
  const t = await layout({
    data: { values: rows },
    width: 300,
    height: 180,
    encoding: { x: dates, y: counts, tooltip },
    layer: [{ mark: 'bar' }, { mark: { type: 'line', point: true } }],
  });
  assert.equal(t.length, 3);
  assert.deepEqual(
    t.map((r) => r.fields[1]),
    [
      ['Commits', '112'],
      ['Commits', '53'],
      ['Commits', '0'],
    ],
  );
  assert.ok(t[0].bounds && t[0].y < t[0].bounds.height / 2);
  assert.equal(nearestTarget(t, t[1].x + 19, 5), t[1]);
  assert.equal(nearestTarget(t, 299, 5), t[2]);
  assert.equal(nearestTarget(t, t[2].x, 180), t[2]);
  assert.equal(nearestTarget(t, 299, 183), undefined);
  assert.equal(nearestTarget(t, -1, 172), undefined);
});

test('horizontal bars use the nearest row across the width of the plot', async () => {
  const t = await layout({
    data: { values: rows },
    width: 300,
    height: 180,
    mark: 'bar',
    encoding: { x: counts, y: dates, tooltip },
  });
  assert.equal(t.length, 3);
  assert.equal(nearestTarget(t, 278, 160), t[2]);
  assert.equal(nearestTarget(t, 15, 22), t[0]);
});

test('separate lines at the same date and facets resolve to the closest series within the panel', async () => {
  const values = ['East', 'West'].flatMap((region) =>
    ['main', 'dev'].flatMap((branch) =>
      rows.map((r) => ({ ...r, n: r.n + (branch === 'dev' ? 40 : 0), region, branch })),
    ),
  );
  const branch = { field: 'branch', type: 'nominal' as const };
  const region = { field: 'region', type: 'nominal' as const };
  const t = await layout({
    data: { values },
    facet: { row: region },
    spec: {
      width: 300,
      height: 180,
      mark: 'line',
      encoding: { x: dates, y: counts, color: branch, tooltip: [dates, branch, region, counts] },
    },
  });
  assert.equal(t.length, 12);
  for (const item of t) assert.equal(nearestTarget(t, item.x, item.y), item);
  assert.equal(nearestTarget(t, 55, 181), undefined);
});

test('donut sectors ignore the hole and zero slices, and hit both sides of the circle', async () => {
  const t = await layout({
    data: { values: rows },
    width: 200,
    height: 200,
    mark: { type: 'arc', innerRadius: 30, outerRadius: 80 },
    encoding: { theta: counts, color: dates, tooltip },
  });
  assert.equal(t.length, 2);
  for (const item of t) assert.equal(nearestTarget(t, item.x, item.y), item);
  assert.equal(nearestTarget(t, 100, 100), undefined);
  assert.equal(nearestTarget(t, 100, 10), undefined);
});

test('treemap cells, labels and points only expose tooltip fields under the pointer', () => {
  const root: Mark = {
    marktype: 'group',
    role: 'frame',
    items: [
      {
        x: 5,
        y: 6,
        width: 180,
        height: 150,
        items: [
          {
            marktype: 'rect',
            role: 'mark',
            items: [
              { x: 0, y: 0, width: 60, height: 50, tooltip: { Project: 'North', Commits: 0 } },
              { x: 80, y: 0, width: 50, height: 50 },
            ],
          },
          {
            marktype: 'symbol',
            role: 'mark',
            items: [
              { x: 72, y: 111, tooltip: '<b>plain</b>' },
              { x: 50, y: 100, tooltip: 'hidden', defined: false },
            ],
          },
          { marktype: 'text', role: 'axis-label', items: [{ x: 15, y: 15, tooltip: 'axis' }] },
        ],
      },
    ],
  };
  const t = chartTargets(root);
  assert.equal(t.length, 2);
  assert.deepEqual(nearestTarget(t, 8, 8)?.fields, [
    ['Project', 'North'],
    ['Commits', '0'],
  ]);
  assert.deepEqual(nearestTarget(t, 77, 116)?.fields, [['', '<b>plain</b>']]);
  assert.equal(nearestTarget(t, 100, 44), undefined);
  assert.equal(nearestTarget(t, 65, 93), undefined);
});
