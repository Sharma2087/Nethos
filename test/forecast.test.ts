// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecastCohorts, forecastDays, targetHealth, targetHealthCohorts } from '../src/core/work/forecast';

test('targetHealth: on track, at risk and off track follow the chance of making the date', () => {
  const steady = Array(28).fill(1);
  assert.equal(targetHealth(10, steady, 10).state, 'on');
  assert.equal(targetHealth(10, steady, 5).state, 'off');
  assert.equal(targetHealth(10, steady, 5).chance, 0);

  // Two tickets on half the days: about 62% of futures finish 10 tickets within 10 days.
  const lumpy = Array.from({ length: 28 }, (_, i) => (i % 2 ? 2 : 0));
  const h = targetHealth(10, lumpy, 10);
  assert.equal(h.state, 'risk');
  assert.ok(h.chance! > 0.5 && h.chance! < 0.75, String(h.chance));
});

test('targetHealth: no pace, a passed date, and nothing left are said plainly', () => {
  assert.equal(targetHealth(5, undefined, 30).state, 'unknown');
  assert.equal(targetHealth(5, [0, 0, 0], 30).state, 'unknown');
  assert.match(targetHealth(5, [1, 1, 1], -1).why, /passed with 5 tickets left/);
  assert.equal(targetHealth(0, undefined, -3).state, 'on');
});

test('forecastDays and targetHealth replay the same futures', () => {
  const daily = [0, 1, 3, 0, 2, 1, 0, 4, 1, 0];
  const fc = forecastDays(20, daily)!;
  // Half the futures finish by p50 and 85% by p85, so the chance by those days sits at or above that.
  assert.ok(targetHealth(20, daily, fc.p50).chance! >= 0.5);
  assert.ok(targetHealth(20, daily, fc.p85).chance! >= 0.85);
  assert.ok(targetHealth(20, daily, fc.p50 - 1).chance! < 0.5);
});

test('forecast: unfinished trials are censored rather than counted as done at the horizon', () => {
  assert.equal(forecastDays(10_000, [1], 100), undefined);
  const atLimit = targetHealth(10_000, [1], 3650, 100);
  assert.deepEqual([atLimit.state, atLimit.chance], ['off', 0]);
  assert.equal(targetHealth(10_000, [1], 5000, 100).state, 'unknown');
  assert.deepEqual(forecastDays(3650, [1], 10), { p50: 3650, p85: 3650 }, 'real completion at the limit is still a completion');
});

test('forecast: invalid work, samples or trial counts do not fabricate a date or chance', () => {
  for (const remaining of [NaN, Infinity, -1]) assert.equal(forecastDays(remaining, [1]), undefined);
  for (const daily of [[NaN], [Infinity], [-1, 2]]) {
    assert.equal(forecastDays(10, daily), undefined);
    assert.equal(targetHealth(10, daily, 30).state, 'unknown');
  }
  for (const trials of [0, -1, NaN, Infinity, 0.5, 20_001]) {
    assert.equal(forecastDays(10, [1], trials), undefined);
    assert.equal(targetHealth(10, [1], 30, trials).state, 'unknown');
  }
  assert.equal(targetHealth(10, [1], NaN).state, 'unknown');
  assert.match(targetHealth(1, [1], 2, 25).why, /25 replays/);
});

test('joint forecast: a fast team cannot donate its throughput to a separate bottleneck team', () => {
  const cohorts = [{ id: 'fast', remaining: 1, daily: [10, 10, 10] }, { id: 'slow', remaining: 10, daily: [1, 1, 1] }];
  assert.deepEqual(forecastDays(11, [11, 11, 11]), { p50: 1, p85: 1 }, 'pooled throughput would fabricate a one-day date');
  assert.deepEqual(forecastCohorts(cohorts), { p50: 10, p85: 10 });
  assert.equal(targetHealthCohorts(cohorts, 5).chance, 0);
  assert.equal(targetHealthCohorts(cohorts, 10).chance, 1);
  assert.equal(forecastCohorts([{ id: 'a', remaining: 1, daily: [1] }, { id: 'b', remaining: 10_000, daily: [1] }], 50), undefined);
  assert.equal(targetHealthCohorts([{ id: 'a', remaining: 1, daily: [1] }, { id: 'b', remaining: 10_000, daily: [1] }], 5000, 50).state, 'unknown');
});

test('joint forecast: replays preserve same-day correlation and require aligned valid histories', () => {
  const alternating = [{ id: 'a', remaining: 1, daily: [1, 0] }, { id: 'b', remaining: 1, daily: [0, 1] }];
  assert.equal(targetHealthCohorts(alternating, 1).chance, 0, 'there was no observed day on which both teams could finish');
  const fc = forecastCohorts(alternating)!;
  assert.ok(targetHealthCohorts(alternating, fc.p85).chance! >= 0.85);
  assert.ok(targetHealthCohorts(alternating, fc.p50 - 1).chance! < 0.5);
  for (const bad of [
    [{ id: 'a', remaining: 1, daily: [1] }, { id: 'b', remaining: 1, daily: [1, 0] }],
    [{ id: 'a', remaining: 1, daily: [NaN] }],
    [{ id: 'a', remaining: 1, daily: [0, 0] }],
  ]) {
    assert.equal(forecastCohorts(bad), undefined);
    assert.equal(targetHealthCohorts(bad, 30).state, 'unknown');
  }
});
