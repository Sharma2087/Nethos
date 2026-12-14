// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureProgress } from '../ui/src/featureProgress';
import type { TicketView } from '../ui/src/api';

const ticket = (id: string, status: TicketView['status'], fields: Partial<TicketView> = {}): TicketView => ({ id, title: id, status, rawStatus: status, depends: [], ...fields });

test('feature estimate coverage counts children once, keeps real zero, and separates estimate scales', () => {
  const points = { id: 'customfield_10001', label: 'Story Points', unit: 'points' as const };
  const complete = ticket('AE-10', 'done', { sp: 2.5, estimateUnit: 'AE', estimateField: points, updatedAt: 100 });
  const progress = featureProgress({ id: 'jira:epic', tracker: 'jira', hasStatus: true, tickets: [
    ticket('AE-1', 'active', { sp: 99, container: true, updatedAt: 1000 }),
    complete, { ...complete },
    ticket('AE-11', 'active', { sp: 0, estimateUnit: 'AE', estimateField: points }),
    ticket('AE-12', 'todo', { estimateField: points }),
    ticket('OPS-11', 'todo', { sp: 8, estimateUnit: 'OPS', updatedAt: 300 }),
    ticket('AE-13', 'dropped', { sp: 13, estimateUnit: 'AE' }),
  ] });
  assert.deepEqual(progress.counted.map((item) => item.id), ['AE-10', 'AE-11', 'AE-12', 'OPS-11', 'AE-13']);
  assert.deepEqual(progress.excluded.map((item) => item.id), ['AE-1']);
  assert.equal(progress.estimated, 3);
  assert.equal(progress.estimateTotal, 4);
  assert.equal(progress.unestimatedLeft, 1);
  assert.equal(progress.latestChange, 300);
  assert.deepEqual(progress.scales.map(({ key, done, left, unit }) => ({ key, done, left, unit })), [
    { key: 'AE', done: 2.5, left: 0, unit: 'story points' },
    { key: 'OPS', done: 0, left: 8, unit: 'estimate units' },
  ]);
});
