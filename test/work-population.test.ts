// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Branch, Project } from '../src/core/types';
import type { Tracker, TrackerFeature, TrackerTicket } from '../src/core/work/trackers/types';
import { completionDays, forecastPopulation, populationOf, populationPace, reconcileSources, type PopulationFeature } from '../src/core/work/population';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-population-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 17, 12);
const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(NOW); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 29 + i); return d.getTime(); });
const ticket = (id: string, extra: Partial<TrackerTicket> = {}): TrackerTicket => ({ id, title: id, status: 'todo', rawStatus: 'Todo', depends: [], ...extra });
const feature = (id: string, tickets: TrackerTicket[], extra: Partial<PopulationFeature> = {}): PopulationFeature => ({ id, tracker: 'docs', hasStatus: true, tickets, ...extra });
const history = (prefix: string, extra: Partial<TrackerTicket> = {}) => [
  ticket(`${prefix}-1`, { status: 'done', doneAt: days[20] + 1000, ...extra }),
  ticket(`${prefix}-2`, { status: 'done', doneAt: days[23] + 1000, ...extra }),
  ticket(`${prefix}-3`, { status: 'done', doneAt: days[26] + 1000, ...extra }),
  ticket(`${prefix}-4`, extra),
  ticket(`${prefix}-5`, extra),
];

test('work population: explicit identities deduplicate references without joining unrelated service keys', () => {
  const docs = feature('doc', [ticket('ENG-1', { canonicalId: 'jira:example:ENG-1', status: 'done', doneAt: days[20] })]);
  const jira = feature('epic', [ticket('ENG-1', { canonicalId: 'jira:example:ENG-1', capacityGroup: 'jira:ENG' })], { tracker: 'jira' });
  const linear = feature('project', [ticket('ENG-1', { canonicalId: 'linear:uuid1' })], { tracker: 'linear' });
  const population = populationOf([docs, jira, linear]);
  assert.equal(population.counts.total, 2);
  assert.equal(population.counts.remaining, 2, 'the authoritative tracker can reopen a local mirror');
  assert.equal(population.counts.done, 0);
  assert.deepEqual(population.items.find((i) => i.identity === 'jira:example:ENG-1')?.features, ['doc', 'epic']);
  assert.equal(docs.tickets.length, 1, 'the feature keeps its reference');
  assert.equal(populationOf([feature('a', [ticket('SAME-1')], { tracker: 'jira' }), feature('b', [ticket('SAME-1')], { tracker: 'linear' })]).counts.total, 2);
  assert.equal(populationOf([feature('a', [ticket('DOC-1')]), feature('b', [ticket('DOC-1')])]).counts.total, 1, 'same tracker copies count once');
});

test('work population: conflicting undated copies retain unfinished scope and withhold a forecast', () => {
  const a = feature('a', [ticket('DOC-1', { status: 'done', doneAt: days[20] })]);
  const b = feature('b', [ticket('DOC-1', { status: 'active' })]);
  const population = populationOf([a, b]);
  assert.deepEqual([population.counts.total, population.counts.remaining, population.conflicts], [1, 1, true]);
  assert.match(populationPace([a, b], days, NOW).reason ?? '', /disagree/);
  b.tickets[0].updatedAt = NOW;
  a.tickets[0].updatedAt = NOW - DAY;
  assert.equal(populationOf([a, b]).conflicts, false, 'an authoritative later state resolves duplicate copies');
});

test('work population: parent containers and their descendants never both add scope or estimates', () => {
  const parent = ticket('ENG-1', { canonicalId: 'jira:ENG-1', sp: 8, status: 'done' });
  const child = ticket('ENG-2', { canonicalId: 'jira:ENG-2', parentId: 'jira:ENG-1', sp: 3 });
  const placeholder = ticket('EPIC-1', { container: true, sp: 100 });
  const p = populationOf([feature('epic', [parent, child, placeholder], { tracker: 'jira' })]);
  assert.deepEqual([p.counts.total, p.counts.remaining, p.estimates.total], [1, 1, 3]);
  assert.equal(p.items[0].ticket.id, 'ENG-2');
  const standard = populationOf([feature('standard', [{ ...parent, container: false }, { ...child, container: true }], { tracker: 'jira' })]);
  assert.deepEqual([standard.counts.total, standard.counts.done, standard.estimates.total], [1, 1, 8], 'retained but excluded child rows must not remove their counted parent');
  const leaves = populationOf([feature('leaves', [{ ...parent, container: true }, { ...child, container: false }], { tracker: 'jira' })]);
  assert.deepEqual([leaves.counts.total, leaves.counts.remaining, leaves.estimates.total], [1, 1, 3]);
});

test('work population: missing and invalid estimates remain unknown, and incompatible units are never added', () => {
  const f = feature('docs', [ticket('D-1', { sp: 0 }), ticket('D-2'), ticket('D-3', { sp: -3 })]);
  const p = populationOf([f]);
  assert.deepEqual([p.estimates.known, p.estimates.missing, p.estimates.total], [1, 2, undefined]);
  assert.equal(f.tickets[1].sp, undefined);
  const mixed = populationOf([feature('mixed', [ticket('D-1', { sp: 3, estimateUnit: 'ENG points' }), ticket('D-2', { sp: 5, estimateUnit: 'OPS points' }), ticket('D-3', { sp: 100, status: 'dropped' })])]);
  assert.equal(mixed.estimates.mixed, true);
  assert.equal(mixed.estimates.total, undefined);
  assert.deepEqual(mixed.estimates.units, ['ENG points', 'OPS points']);
  assert.equal(mixed.counts.dropped, 1);
  const zero = populationOf([feature('zero', [ticket('Z-1', { sp: 0 })])]);
  assert.deepEqual([zero.estimates.complete, zero.estimates.total], [true, 0]);
});

test('work population: completion history counts only current valid completions, not reopened or cancelled work', () => {
  const f = feature('f', [
    ticket('D-1', { status: 'done', doneAt: days[20] + 1000 }),
    ticket('D-2', { status: 'active', doneAt: days[20] + 1000 }),
    ticket('D-3', { status: 'dropped', doneAt: days[20] + 1000 }),
    ticket('D-4', { status: 'done', doneAt: NOW + DAY }),
    ticket('D-5', { status: 'done', doneAt: NaN }),
  ]);
  assert.equal(completionDays(populationOf([f, { ...f, id: 'copy' }]), days, NOW).reduce((a, b) => a + b, 0), 1);
});

test('work population: the selected scope uses its own completion dates even without a start date', () => {
  const mine = feature('mine', history('M'));
  const other = feature('other', history('O').flatMap((t) => Array.from({ length: 10 }, (_, i) => ({ ...t, id: `${t.id}-${i}` }))));
  const pace = populationPace([mine], days, NOW);
  assert.equal(pace.reason, undefined);
  assert.equal(pace.completed, 3);
  assert.equal(pace.days, 9);
  assert.equal(pace.population.counts.remaining, 2);
  assert.ok(populationPace([mine, other], days, NOW).completed > pace.completed);
  assert.equal(mine.tickets[0].startedAt, undefined, 'completion evidence does not invent a start time');
  const canonical = history('J').map((t) => ({ ...t, canonicalId: `jira:example:${t.id}` }));
  const local = feature('local', canonical.map((t) => ({ ...t, status: 'todo' as const, doneAt: undefined })), { hasStatus: false, historyComplete: false });
  const remote = feature('remote', canonical, { tracker: 'jira' });
  assert.equal(populationPace([local, remote], days, NOW).reason, undefined, 'an explicitly linked authoritative source supplies the mirror’s missing status/history');
});

test('work population: incomplete scope, dates, status and independent capacity remain explicit unknowns', () => {
  const good = feature('good', history('G'));
  assert.match(populationPace([{ ...good, scopeComplete: false }], days, NOW).reason ?? '', /part of the selected scope/);
  assert.match(populationPace([{ ...good, historyComplete: false }], days, NOW).reason ?? '', /history is incomplete/);
  assert.match(populationPace([{ ...good, hasStatus: false }], days, NOW).reason ?? '', /no recorded ticket status/);
  assert.match(populationPace([feature('unknown', [...history('G'), ticket('OLD-1', { status: 'done' })])], days, NOW).reason ?? '', /no reliable completion date/);
  const another = feature('another', history('A'), { capacityGroup: 'OPS' });
  const joint = populationPace([{ ...good, capacityGroup: 'ENG' }, another], days, NOW);
  assert.equal(joint.reason, undefined);
  assert.equal(joint.cohorts?.length, 2);
  assert.ok(forecastPopulation(joint));
  assert.ok(populationPace([{ ...good, capacityGroup: 'ENG' }, feature('new-team', [ticket('NEW-1')], { capacityGroup: 'NEW' })], days, NOW).reason, 'one team’s evidence cannot stand in for another team’s missing pace');
  assert.match(populationPace([feature('tiny', [ticket('T-1')])], days, NOW).reason ?? '', /three completed tickets/);
  const limited = populationPace([{ ...good, historyFrom: days[27] }], days, NOW);
  assert.equal(limited.days, 2);
  assert.ok(limited.reason);
});

test('work population: fully blocked capacity cannot get a date from its earlier output or another team', () => {
  const blocked = feature('blocked', history('B').map((t) => t.status === 'done' ? t : { ...t, status: 'blocked' as const }), { capacityGroup: 'ENG' });
  const free = feature('free', history('F'), { capacityGroup: 'OPS' });
  const pace = populationPace([blocked, free], days, NOW);
  assert.match(pace.reason ?? '', /All remaining work.*blocked/);
  assert.equal(forecastPopulation(pace), undefined);
  const resumed = { ...blocked, tickets: blocked.tickets.map((t) => t.status === 'blocked' ? { ...t, status: 'active' as const } : t) };
  assert.ok(forecastPopulation(populationPace([resumed, free], days, NOW)), 'resumed work may use its own completion evidence again');
});

test('source reconciliation: auto mirrors only exact issue URLs or canonical identities without changing either source', () => {
  const docs = feature('ledger', [
    ticket('ENG-1', { title: 'Local design wording', url: 'https://JIRA.example/browse/ENG-1?focusedCommentId=3#comment', sp: 2, depends: ['LOCAL-1'] }),
    ticket('ENG-2', { canonicalId: 'jira:site:ENG-2', sp: 3 }),
  ], { hasStatus: false });
  const jira = feature('epic', [
    ticket('ENG-1', { canonicalId: 'jira:site:ENG-1', url: 'https://jira.example/browse/ENG-1', status: 'done', rawStatus: 'Resolved', doneAt: days[20], startedAt: days[18], sp: 8, estimateUnit: 'ENG scale', capacityGroup: 'ENG', depends: ['REMOTE-1'] }),
    ticket('ENG-2', { canonicalId: 'jira:site:ENG-2', status: 'active', rawStatus: 'In progress', sp: 0, estimateUnit: 'ENG scale', capacityGroup: 'ENG', parentId: 'jira:site:ENG-0', container: false }),
  ], { tracker: 'jira', historyFrom: days[10] });
  const input = [docs, jira];
  const before = structuredClone(input);
  const out = reconcileSources(input);
  assert.deepEqual(input, before, 'reconciliation edits only its returned computed view');
  assert.notEqual(out[0].tickets, docs.tickets);
  assert.deepEqual([out[0].hasStatus, out[0].tickets[0].title, out[0].tickets[0].status, out[0].tickets[0].doneAt, out[0].tickets[0].sp], [true, 'Local design wording', 'done', days[20], 8]);
  assert.deepEqual(out[0].tickets[0].depends, ['LOCAL-1', 'REMOTE-1']);
  assert.deepEqual([out[0].tickets[1].sp, out[0].tickets[1].container, out[0].tickets[1].capacityGroup, out[0].historyFrom], [0, false, 'ENG', days[10]]);
  assert.equal(populationOf(out).counts.total, 2);
});

test('source reconciliation: bare-key collisions stay visible and block dates until the source is confirmed', () => {
  const docs = feature('ledger', [ticket('ENG-1')]);
  const jira = feature('epic', [ticket('ENG-1', { canonicalId: 'jira:site:ENG-1' })], { tracker: 'jira' });
  const auto = reconcileSources([docs, jira]);
  assert.equal(populationOf(auto).counts.total, 2);
  assert.deepEqual([auto[0].scopeComplete, auto[0].historyComplete], [false, false]);
  assert.match(auto[0].warnings?.join(' ') ?? '', /Choose Mirror ledger tickets/);
  const separate = reconcileSources([docs, jira], { mirror: 'separate' });
  assert.equal(populationOf(separate).counts.total, 2);
  assert.equal(separate[0].scopeComplete, undefined);
  assert.equal(separate[0].warnings, undefined);
  const declaredAlias = feature('alias', [ticket('ENG-1', { canonicalId: 'jira:site:ENG-1' })]);
  assert.equal(populationOf(reconcileSources([declaredAlias, jira], { mirror: 'separate' })).counts.total, 2, 'independent-source mode removes a foreign alias from the computed copy');
  assert.equal(declaredAlias.tickets[0].canonicalId, 'jira:site:ENG-1');
});

test('source reconciliation: an explicit mirror uses one unique entity only in the chosen remote namespace', () => {
  const docs = feature('ledger', [ticket('ENG-1')]);
  const jira = feature('epic', [ticket('ENG-1', { canonicalId: 'jira:site:ENG-1', status: 'done', doneAt: days[20], sp: 5 })], { tracker: 'jira' });
  const linear = feature('project', [ticket('ENG-1', { canonicalId: 'linear:uuid-1', status: 'active' })], { tracker: 'linear' });
  const out = reconcileSources([docs, jira, linear], { mirror: 'jira' });
  assert.deepEqual([out[0].tickets[0].canonicalId, out[0].tickets[0].status, populationOf(out).counts.total], ['jira:site:ENG-1', 'done', 2]);
  const other = reconcileSources([docs, jira, linear], { mirror: 'linear' });
  assert.deepEqual([other[0].tickets[0].canonicalId, other[0].tickets[0].status, other[0].tickets[0].sp], ['linear:uuid-1', 'active', undefined], 'a remote missing estimate replaces an old local estimate with unknown');
  const anotherSite = feature('other-site', [ticket('ENG-1', { canonicalId: 'jira:another-site:ENG-1' })], { tracker: 'jira' });
  const ambiguous = reconcileSources([docs, jira, anotherSite], { mirror: 'jira' });
  assert.equal(ambiguous[0].tickets[0].canonicalId, undefined);
  assert.equal(ambiguous[0].scopeComplete, false);
  assert.equal(populationOf(ambiguous).counts.total, 3, 'same keys in different Jira sites are not silently joined');
  const repeated = reconcileSources([docs, jira, { ...jira, id: 'other-membership' }], { mirror: 'jira' });
  assert.equal(populationOf(repeated).counts.total, 1, 'repeated feature membership of one entity is not an ambiguous second issue');
  const urlOnlySites = reconcileSources([docs, feature('site-a', [ticket('ENG-1', { url: 'https://a.example/browse/ENG-1' })], { tracker: 'jira' }), feature('site-b', [ticket('ENG-1', { url: 'https://b.example/browse/ENG-1' })], { tracker: 'jira' })], { mirror: 'jira' });
  assert.equal(populationOf(urlOnlySites).counts.total, 3);
  assert.equal(urlOnlySites[0].scopeComplete, false);
});

test('source reconciliation: partial remote history or conflicting copies cannot produce a clean local pace', () => {
  const docs = feature('ledger', history('ENG'));
  const jira = feature('epic', history('ENG').map((t) => ({ ...t, canonicalId: `jira:site:${t.id}` })), { tracker: 'jira', scopeComplete: false, historyComplete: false, warnings: ['Import limit reached.'] });
  const out = reconcileSources([docs, jira], { mirror: 'jira' });
  assert.deepEqual([out[0].scopeComplete, out[0].historyComplete], [false, false]);
  assert.ok(out[0].warnings?.includes('Import limit reached.'));
  assert.ok(populationPace([out[0]], days, NOW).reason);
  const sameIdentity = feature('another', [ticket('ENG-1', { canonicalId: 'jira:site:ENG-1', status: 'active' })], { tracker: 'jira' });
  const conflicting = reconcileSources([feature('local', [ticket('ENG-1')]), { ...jira, scopeComplete: true, historyComplete: true }, sameIdentity], { mirror: 'jira' });
  assert.equal(conflicting[0].scopeComplete, false, 'undated disagreements about the chosen entity are not resolved arbitrarily');
});

let serial = 0;
async function assemblyFixture(features: (TrackerFeature & { tracker?: string })[], branches: Branch[] = [], mappings: Record<string, string> = {}, sprint?: string) {
  const [{ buildWork, writePlan }, { TRACKERS }, { DEFAULT_SETTINGS }] = await Promise.all([import('../src/core/work'), import('../src/core/work/trackers'), import('../src/core/settings')]);
  const id = `population-test-${++serial}`;
  const root = path.join(DATA, id); mkdirSync(root);
  const project: Project = { id, name: id, slug: id, root, commonDir: '', baseBranch: 'main', remotes: [], worktrees: [], branches, sessionIds: [], signals: [], lastActivityAt: NOW };
  // One stand-in per source lets the real assembler exercise canonical source precedence.
  const added: Tracker[] = [...new Set(features.map((f) => f.tracker ?? id))].map((source) => ({ id: source, label: source, description: 'Scratch population fixture', defaultEnabled: true, ttlMs: 0, fields: [], collect: async () => features.filter((f) => (f.tracker ?? id) === source) }));
  const previous = TRACKERS.splice(0, TRACKERS.length, ...added);
  writePlan(project, { version: 1, order: [], features: sprint ? { unrelated: { lane: 'parked' } } : Object.fromEntries(features.map((f) => [f.id, { lane: f.id === 'unrelated' ? 'parked' : 'now' }])), custom: [], branches: mappings,
    ...(sprint && {trackers: { jira: { enabled:true, periods:sprint } }}) });
  try { return await buildWork(project, new Map(), structuredClone(DEFAULT_SETTINGS), NOW); }
  finally { TRACKERS.splice(0, TRACKERS.length, ...previous); }
}

test('work assembly: plan throughput and progress deduplicate mirrors and exclude unrelated capacity', async () => {
  const own = history('ENG').map((t) => ({ ...t, canonicalId: `jira:site:${t.id}`, capacityGroup: 'ENG' }));
  const unrelated = history('OPS').flatMap((t) => Array.from({ length: 6 }, (_, i) => ({ ...t, id: `${t.id}-${i}`, capacityGroup: 'OPS' })));
  const work = await assemblyFixture([
    { ...feature('local-copy', own), key: 'LOCAL', title: 'Local copy', tracker: 'docs' },
    { ...feature('remote', own), key: 'REMOTE', title: 'Remote', tracker: 'jira' },
    { ...feature('unrelated', unrelated), key: 'OPS', title: 'Other capacity', tracker: 'linear' },
  ]);
  assert.equal(work.velocity.remaining.tickets, 2);
  assert.equal(work.velocity.samples.reduce((a, b) => a + b, 0), 3);
  assert.ok(work.velocity.forecast);
  assert.equal(work.velocity.done30, 21, 'all-work history remains visible, but no ticket is counted twice');
  assert.equal(work.progress.all.at(-1)?.done, 21);
  assert.equal(work.progress.planned.at(-1)?.done, 3);
  assert.equal(work.features.find((f) => f.id === 'remote')?.forecast?.done, 3, 'a remote feature needs completion evidence, not a guessed start timestamp');
});

test('work assembly: known unfinished work outside Now/Next withholds an unscheduled completion date', async () => {
  const upstream: TrackerFeature = { ...feature('unrelated', history('UP')), key: 'UP', title: 'Upstream work' };
  const selected: TrackerFeature = { ...feature('selected', history('SEL')), key: 'SEL', title: 'Selected work', dependsOn: ['unrelated'] };
  const work = await assemblyFixture([upstream, selected]);
  assert.equal(work.velocity.forecast, undefined);
  assert.match(work.velocity.forecastWhy ?? '', /unfinished work outside this scope/);
  assert.equal(work.features.find((f) => f.id === 'selected')?.forecast, undefined);
  assert.match(work.features.find((f) => f.id === 'selected')?.forecastWhy ?? '', /Waiting on unfinished work/);
  const done = { ...upstream, tickets: upstream.tickets.map((t) => ({ ...t, status: 'done' as const, doneAt: t.doneAt ?? days[27] })) };
  assert.ok((await assemblyFixture([done, selected])).velocity.forecast, 'a completed external dependency does not block its former dependants');
  const finishedSelected = { ...selected, tickets: selected.tickets.map((t) => ({ ...t, status: 'done' as const, doneAt: t.doneAt ?? days[27] })) };
  const independent: TrackerFeature = { ...feature('independent', history('IND')), key: 'IND', title: 'Independent work' };
  assert.ok((await assemblyFixture([upstream, finishedSelected, independent])).velocity.forecast, 'a completed selected feature’s old dependency does not block independent remaining work');
});

test('branch associations disclose whether Plan, a tracker, ticket identity or name inference supplied the feature', async () => {
  const names = ['manual-choice', 'tracker-choice', 'feature/ENG-2-change', 'feature/compatibility-layer', 'unmatched'];
  const branches: Branch[] = names.map(name => ({ name, state: 'active', activity: 'active', exists: true, isBase: false, dirty: 0, sessionIds: [], worktrees: [], features: [], tools: [], lastActivityAt: NOW }));
  const work = await assemblyFixture([{ ...feature('compat', history('ENG')), key: 'CORE', title: 'Compatibility layer', branchHint: 'tracker-choice' }], branches, { 'manual-choice': 'compat' });
  assert.deepEqual(work.features[0].branchMatches, [
    { branch: names[0], reason: 'Mapped explicitly in Plan' },
    { branch: names[1], reason: 'The tracker names this branch' },
    { branch: names[2], reason: 'Matched a ticket key in the branch name' },
    { branch: names[3], reason: 'Inferred from words in the branch name' },
  ]);
});

test('included branches require a strong link and stay out of the open feature count', async () => {
  const names = ['manual-choice', 'tracker-choice', 'feature/ENG-2-change', 'feature/compatibility-layer', 'unmatched'];
  const branches: Branch[] = names.map(name => ({ name, state: 'merged', activity: 'active', exists: true, isBase: false, dirty: 0, sessionIds: [], worktrees: [], features: [], tools: [], lastActivityAt: NOW, head:'b'.repeat(40), ahead:0 }));
  const work = await assemblyFixture([{ ...feature('compat', history('ENG')), key: 'CORE', title: 'Compatibility layer', branchHint: 'tracker-choice' }], branches, { 'manual-choice': 'compat' });
  assert.deepEqual(work.features[0].includedBranches?.sort(),names.slice(0,3).sort());
  assert.deepEqual(work.features[0].branches,[]);
});

test('cross-feature blockers retain ticket evidence in their own tracker and disclose unknown targets', async () => {
  const group = (id: string, tracker: string, tickets: TrackerTicket[]) => ({ ...feature(id, tickets, { tracker }), key: id, title: id });
  const work = await assemblyFixture([
    group('jira-api', 'jira', [ticket('OPS-1')]),
    group('linear-api', 'linear', [ticket('OPS-1'), ticket('OPS-2', {status:'done'})]),
    group('payments', 'linear', [ticket('PAY-1', { depends: ['OPS-1', 'OPS-2', 'EXT-4'] }), ticket('PAY-2', { depends: ['OPS-1'] })]),
    group('other', 'jira', [ticket('EXT-4')]),
  ]);
  const pay = work.features.find(f => f.id === 'payments')!;
  assert.deepEqual(pay.dependsOn.map(d => d.id), ['linear-api']);
  assert.deepEqual(pay.dependsOn[0].evidence?.sort(), ['PAY-1 depends on OPS-1', 'PAY-2 depends on OPS-1']);
  assert.deepEqual(pay.tickets[0].waitsOn, ['OPS-1']);
  assert.deepEqual(pay.unresolvedDependencies, ['EXT-4']);
  assert.match(pay.forecastWhy!, /could not be resolved/);
});

test('same tracker with ambiguous ownership leaves the target unresolved', async () => {
  const groups = ['a', 'b', 'c'].map(id => ({ ...feature(id, [ticket(id === 'c' ? 'REL-1' : 'OPS-1', id === 'c' ? {depends:['OPS-1']} : {})]), key:id, title:id }));
  const work = await assemblyFixture(groups);
  assert.deepEqual(work.features.find(f => f.id === 'c')!.dependsOn, []);
  assert.deepEqual(work.features.find(f => f.id === 'c')!.unresolvedDependencies, ['OPS-1']);
});

test('dependency stages handle diamonds and leave a cycle and its downstream unranked', async () => {
  const { waves, criticalPath } = await import('../src/core/work/dependency-order');
  const items = [{ id: 'last', depends: ['a', 'b'] }, { id:'b', depends:['root'] }, { id:'root', depends:[] }, { id:'a', depends:['root','root'] }];
  assert.deepEqual(items.map(i => waves(items).get(i.id)), [3, 2, 1, 2]);
  assert.deepEqual(criticalPath(items), ['root','a','last']);
  const loop = [...items, {id:'x',depends:['y']}, {id:'y',depends:['x']}, {id:'z',depends:['y']}];
  assert.deepEqual([...waves(loop).keys()].sort(), ['a','b','last','root']);
  assert.deepEqual(criticalPath(loop), []);
});

test('unstarted sprint commitments count in Now without changing Jira status or overriding an explicit lane', async () => {
  const story = (key:string, id:string, extra:Partial<TrackerTicket> = {}) => ({
    ...feature(key,[ticket(id,extra)],{tracker:'jira'}), key, title:key, liveStatus:true,
  });
  const rows = [story('APP-1','APP-9',{sp:3}), story('unrelated','APP-10',{sp:1})];
  const work=await assemblyFixture(rows,[],{},'current');
  const active=work.features.find(f=>f.id==='APP-1')!;
  assert.equal(active.lane,'now');
  assert.equal(active.tickets[0].status,'todo');
  assert.equal(work.features.find(f=>f.id==='unrelated')?.lane,'parked');
  assert.equal(work.velocity.remaining.tickets,1);
  const pinned=await assemblyFixture([
    story('APP-2','APP-11',{jiraSprints:[{id:'2',state:'future',name:'Next'}]}),
    story('APP-3','APP-12',{jiraSprints:[{id:'3',state:'active',name:'Current'}]}),
  ],[],{},'2,3');
  assert.equal(pinned.features.find(f=>f.id==='APP-2')?.lane,'later');
  assert.equal(pinned.features.find(f=>f.id==='APP-3')?.lane,'now');
});
