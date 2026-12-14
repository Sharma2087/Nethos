// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureView } from '../src/core/work';
import type { TrackerTicket } from '../src/core/work/trackers/types';
import { groupWork } from '../src/core/work/groups';
import { populationOf } from '../src/core/work/population';

// Pure fixtures: no settings, credentials, repository reads, models or tracker requests.
const NOW = Date.UTC(2026, 10, 17, 12);
const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(NOW); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 29 + i); return d.getTime(); });
const ticket = (id: string, extra: Partial<TrackerTicket> = {}): TrackerTicket => ({ id, canonicalId: `linear:${id}`, title: id, status: 'todo', rawStatus: 'Todo', depends: [], container: false, ...extra });
const history = (prefix: string, extra: Partial<TrackerTicket> = {}): TrackerTicket[] => [
  ticket(`${prefix}-1`, { status: 'done', doneAt: days[20] + 1000, ...extra }),
  ticket(`${prefix}-2`, { status: 'done', doneAt: days[23] + 1000, ...extra }),
  ticket(`${prefix}-3`, { status: 'done', doneAt: days[26] + 1000, ...extra }),
  ticket(`${prefix}-4`, extra),
  ticket(`${prefix}-5`, extra),
];
const feature = (id: string, tickets: TrackerTicket[], extra: Partial<FeatureView> = {}): FeatureView => {
  const base = { id, tracker: 'linear', tickets, hasStatus: true, capacityGroup: 'linear:team:eng', ...extra };
  const population = populationOf([base]);
  return { key: id, title: id, lane: 'now', laneAuto: false, status: 'active', counts: population.counts, sp: { total: population.estimates.total ?? 0, done: population.estimates.done ?? 0, remaining: population.estimates.remaining ?? 0 }, branches: [], tools: [], dependsOn: [], criticalPath: [], lastActivityAt: NOW, ...base };
};
const grouped = (features: FeatureView[]) => new Map(groupWork(features, days, NOW).map((group) => [group.id, group]));

test('work groups: stable membership IDs distinguish same labels and survive renames', () => {
  const first = feature('first', [ticket('A')], { groups: [{ id: 'linear:initiative:a', label: 'Launch' }] });
  const second = feature('second', [ticket('B')], { groups: [{ id: 'linear:initiative:b', label: 'Launch' }] });
  const before = grouped([first, second]);
  assert.equal(before.size, 2, 'different initiative identities must not merge just because their names match');
  assert.deepEqual(before.get('linear:initiative:a')?.features.map((f) => f.id), ['first']);
  assert.deepEqual(before.get('linear:initiative:b')?.features.map((f) => f.id), ['second']);
  const renamed = grouped([{ ...first, groups: [{ id: 'linear:initiative:a', label: 'Customer launch' }] }, second]);
  assert.equal(renamed.get('linear:initiative:a')?.name, 'Customer launch');
  assert.deepEqual([...renamed.keys()].sort(), [...before.keys()].sort());
  const fallback = grouped([feature('jira', [ticket('J')], { tracker: 'jira', area: 'Platform' }), feature('linear', [ticket('L')], { area: 'Platform' })]);
  assert.equal(fallback.size, 2, 'legacy area names retain their source namespace');
});

test('work groups: every initiative membership is visible without cloning feature or project scope', () => {
  const shared = feature('shared', history('S'), { groups: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'b', label: 'B' }] });
  const extra = feature('extra', [ticket('X')], { groups: [{ id: 'b', label: 'B' }] });
  const source = [shared, extra];
  const before = structuredClone(source);
  const groups = grouped(source);
  assert.deepEqual(groups.get('a')?.features.map((f) => f.id), ['shared']);
  assert.deepEqual(groups.get('b')?.features.map((f) => f.id), ['shared', 'extra']);
  assert.deepEqual([groups.get('a')?.total, groups.get('a')?.left, groups.get('b')?.total, groups.get('b')?.left], [5, 2, 6, 3]);
  assert.equal(groups.get('b')?.features[0], shared, 'membership keeps the original feature reference');
  assert.equal(populationOf(source).counts.total, 6, 'project scope counts the shared work once');
  assert.deepEqual(source, before, 'grouping does not mutate source tickets or their memberships');
});

test('work groups: canonical tickets and completions count once inside each group', () => {
  const tickets = history('I', { sp: 2, estimateUnit: 'ENG scale' });
  const a = feature('a', tickets, { groups: [{ id: 'shared', label: 'Shared' }] });
  const b = feature('b', tickets.map((t) => ({ ...t, id: `renamed-${t.id}` })), { groups: [{ id: 'shared', label: 'Shared' }] });
  const unique = grouped([a]).get('shared')!;
  const copies = grouped([a, b]).get('shared')!;
  assert.deepEqual([copies.features.length, copies.done, copies.total, copies.left], [2, 3, 5, 2]);
  assert.deepEqual([copies.estimates.total, copies.estimates.done, copies.estimates.remaining], [10, 6, 4]);
  assert.ok(unique.forecast, 'fixture has enough dated completions and full days for a forecast');
  assert.deepEqual(copies.forecast, unique.forecast, 'overlapping epics do not multiply historical throughput');
  const different = feature('different-service', [ticket('I-4', { canonicalId: 'jira:site:I-4' })], { tracker: 'jira', groups: [{ id: 'shared', label: 'Shared' }] });
  assert.equal(grouped([a, b, different]).get('shared')?.total, 6, 'a matching display key in a different service is separate work');
});

test('work groups: incomplete scope, status and completion history withhold a date', () => {
  const good = feature('good', history('G'), { groups: [{ id: 'g', label: 'Group' }] });
  assert.ok(grouped([good]).get('g')?.forecast);
  for (const [change, expected] of [
    [{ scopeComplete: false }, /part of the selected scope/],
    [{ historyComplete: false }, /history is incomplete/],
    [{ hasStatus: false }, /no recorded ticket status/],
    [{ historyFrom: days[27] }, /three completed tickets/],
  ] as [Partial<FeatureView>, RegExp][]) {
    const group = grouped([{ ...good, ...change }]).get('g')!;
    assert.equal(group.forecast, undefined);
    assert.match(group.forecastWhy ?? '', expected);
  }
  const missingDate = grouped([{ ...good, tickets: [...good.tickets, ticket('UNDATED', { status: 'done' })] }]).get('g')!;
  assert.equal(missingDate.forecast, undefined);
  assert.match(missingDate.forecastWhy ?? '', /no reliable completion date/);
});

test('work groups: a team without history cannot borrow another team’s throughput', () => {
  const eng = feature('eng', history('E'), { groups: [{ id: 'initiative', label: 'Initiative' }], capacityGroup: 'linear:team:eng' });
  const ops = feature('ops', [ticket('OPS-1')], { groups: [{ id: 'initiative', label: 'Initiative' }], capacityGroup: 'linear:team:ops' });
  const group = grouped([eng, ops]).get('initiative')!;
  assert.deepEqual([group.done, group.total, group.left], [3, 6, 3]);
  assert.equal(group.forecast, undefined);
  assert.match(group.forecastWhy ?? '', /three completed tickets/);
  const bothKnown = grouped([eng, { ...ops, tickets: history('O') }]).get('initiative')!;
  assert.ok(bothKnown.forecast, 'each team can contribute its own aligned, dated completion evidence');
  const incompleteOps = grouped([eng, { ...ops, tickets: history('O'), historyComplete: false }]).get('initiative')!;
  assert.equal(incompleteOps.forecast, undefined);
  assert.match(incompleteOps.forecastWhy ?? '', /history is incomplete/);
});

test('work groups: an unfinished external dependency withholds the dependent group’s date', () => {
  const a = feature('a', history('A'), { groups: [{ id: 'a-group', label: 'A' }], dependsOn: [{ id: 'b', why: 'tracker' }] });
  const b = feature('b', history('B'), { groups: [{ id: 'b-group', label: 'B' }], capacityGroup: 'linear:team:ops' });
  const blocked = grouped([a, b]);
  assert.equal(blocked.get('a-group')?.forecast, undefined);
  assert.match(blocked.get('a-group')?.forecastWhy ?? '', /unfinished work outside/);
  assert.ok(blocked.get('b-group')?.forecast, 'the prerequisite keeps its own evidence-based date');
  const finished = feature('b', b.tickets.map((t) => ({ ...t, status: 'done', doneAt: days[26] + 1000 })), { groups: b.groups, capacityGroup: b.capacityGroup, lane: 'done', status: 'done' });
  assert.ok(grouped([a, finished]).get('a-group')?.forecast, 'a completed prerequisite does not suppress the date');
  const together = grouped([a, { ...b, groups: a.groups }]).get('a-group')!;
  assert.ok(together.forecast, 'work inside the group is included in its own joint completion range');
  const unknown = feature('b', [], { groups: b.groups, hasStatus: false, lane: 'later' });
  const missingStatus = grouped([a, unknown]).get('a-group')!;
  assert.equal(missingStatus.forecast, undefined, 'an external prerequisite with no recorded tickets is not assumed finished');
  assert.match(missingStatus.forecastWhy ?? '', /unfinished work outside/);
  const doneA = feature('a', a.tickets.map((t) => ({ ...t, status: 'done', doneAt: days[26] + 1000 })), { groups: a.groups, dependsOn: a.dependsOn });
  const ongoing = feature('ongoing', history('C'), { groups: a.groups });
  assert.ok(grouped([doneA, ongoing, b]).get('a-group')?.forecast, 'a completed member’s former dependency cannot block other ongoing members');
});

test('work groups: incompatible estimate scales remain unknown while ticket scope stays valid', () => {
  const a = feature('a', history('A', { sp: 0, estimateUnit: 'linear:team:eng:points' }), { groups: [{ id: 'g', label: 'Group' }] });
  const b = feature('b', history('B', { sp: 3, estimateUnit: 'linear:team:ops:points' }), { groups: a.groups, capacityGroup: 'linear:team:ops' });
  const mixed = grouped([a, b]).get('g')!;
  assert.deepEqual([mixed.done, mixed.total, mixed.left], [6, 10, 4]);
  assert.deepEqual([mixed.estimates.total, mixed.estimates.done, mixed.estimates.remaining], [undefined, undefined, undefined]);
  assert.deepEqual([mixed.estimates.mixed, mixed.estimates.complete, mixed.estimates.known, mixed.estimates.missing], [true, false, 10, 0]);
  assert.deepEqual(mixed.estimates.units, ['linear:team:eng:points', 'linear:team:ops:points']);
  assert.ok(mixed.forecast, 'ticket throughput remains usable without summing incompatible estimates');
  const zero = grouped([a]).get('g')!;
  assert.deepEqual([zero.estimates.complete, zero.estimates.total, zero.estimates.remaining], [true, 0, 0]);
  const missing = grouped([a, feature('missing', [ticket('UNKNOWN')], { groups: a.groups })]).get('g')!;
  assert.equal(missing.estimates.remaining, undefined);
  assert.equal(missing.estimates.missing, 1);
});
