// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dayKey, series, type HistoryFile } from '../src/core/work/progress';
import { BurnUp } from '../ui/src/views/BurnUp';

const day = (n: number) => new Date(2026, 9, 30 + n).getTime();
const days = [day(0), day(1), day(2), day(3)];
const todayOnly: HistoryFile = { version: 1, days: {
  [dayKey(day(3))]: { all: [3, 5], planned: [2, 3], features: {} },
} };

test('complete dates reconstruct the current cohort from its first completion through yesterday', () => {
  const pts = series(days, 3, [day(1), day(2), day(3)], r => r.all, todayOnly);
  assert.deepEqual(pts, [{ day: day(0) }, { day: day(1), done: 1 }, { day: day(2), done: 2 }, { day: day(3), done: 3, scope: 5 }]);
});

test('an undated completion leaves unobserved totals unknown even when other tasks have dates', () => {
  for (const known of [[], [day(1), day(2)]]) {
    const pts = series(days, 3, known, r => r.all, todayOnly);
    assert.deepEqual(pts, [{ day: day(0) }, { day: day(1) }, { day: day(2) }, { day: day(3), done: 3, scope: 5 }]);
  }
});

test('observations survive scope changes and reopened work; a missing day inside history stays blank', () => {
  const history: HistoryFile = { version: 1, days: {
    [dayKey(day(1))]: { all: [5, 8], planned: [3, 4], features: {} },
    [dayKey(day(3))]: { all: [1, 9], planned: [0, 4], features: {} },
  } };
  const all = series(days, 1, [day(0)], r => r.all, history);
  const planned = series(days, 0, [], r => r.planned, history);
  assert.deepEqual(all.map(p => p.done), [1, 5, undefined, 1]);
  assert.deepEqual(planned.map(p => p.done), [undefined, 3, undefined, 0]);
  assert.deepEqual(planned.map(p => p.scope), [undefined, 4, undefined, 4]);

  const html = renderToStaticMarkup(createElement(BurnUp, { progress: { all, planned } }));
  assert.match(html, /Net change.*done -3/);
  assert.match(html, /blank days have no verified total/);
  assert.equal(html.match(/<circle /g)?.length, 2);
  assert.ok(!html.includes('burnup-area') && !html.includes('NaN'));
});

test('a first observation of zero is distinct from unknown history and has no window delta', () => {
  const recorded: HistoryFile = { version: 1, days: {
    [dayKey(day(3))]: { all: [0, 3], planned: [0, 3], features: {} },
  } };
  const pts = series(days, 0, [], r => r.all, recorded);
  assert.deepEqual(pts.map(p => p.done), [undefined, undefined, undefined, 0]);
  const html = renderToStaticMarkup(createElement(BurnUp, { progress: { all: pts, planned: pts } }));
  assert.match(html, /First observation/);
  assert.ok(!html.includes('Net change') && !html.includes('+0 in') && !html.includes('NaN'));
});
