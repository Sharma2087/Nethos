// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WIDGET_DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-widgets-')));
process.env.NETHOS_DATA = WIDGET_DATA;

const DAY = 86_400_000;
const NOW = new Date(2026, 10, 13, 15, 0, 0).getTime();

async function fixture() {
  const { compute, dayStarts } = await import('../src/core/widgets/metrics');
  const { portfolioDigest } = await import('../src/core/widgets/portfolio');
  const branch = (name: string, state: string, extra: Record<string, unknown> = {}) => ({ name, state, isBase: false, ahead: 3, lastActivityAt: NOW - 2 * DAY, ...extra });
  const projects = [
    {
      id: 'a',
      name: 'Harbor',
      waiting: 2,
      working: 1,
      health: 'healthy',
      branches: [{ name: 'base', state: 'active', isBase: true }, branch('feature/x', 'working'), branch('fix/y', 'ready', { evidence: { verdict: 'ready' } }), branch('old/z', 'stalled'), branch('old/w', 'stalled')],
      landed: [
        { branch: 'feature/a', at: NOW - 1 * DAY, how: 'merge' },
        { branch: 'feature/b', at: NOW - 1 * DAY, how: 'merge' },
        { branch: 'feature/c', at: NOW - 3 * DAY, how: 'copy' },
        { branch: 'feature/old', at: NOW - 40 * DAY, how: 'merge' },
      ],
    },
    { id: 'l', name: 'Spruce', waiting: 0, working: 1, branches: [branch('feature/q', 'active')], landed: [{ branch: 'feature/p', at: NOW - 2 * DAY, how: 'direct' }] },
  ];
  const thread = (id: string, tool: string, phase: string, title: string) => ({ id, tool, phase, status: { status: phase === 'asked' ? 'needs-you' : phase === 'finished' ? 'handed-back' : phase, seenAt: NOW }, title, since: NOW - 3_600_000, updatedAt: NOW, reply: 'Done.\n\nPushed at abc.', waitsOn: [], send: { ok: false, why: '' }, cwd: '/x', live: false });
  const ctx = {
    now: NOW,
    all: [
      { id: 'a', name: 'Harbor' },
      { id: 'l', name: 'Spruce' },
    ],
    projects,
    home: {
      projects: projects.map((p) => ({ id: p.id, name: p.name })),
      needs: [
        { type: 'agent', id: 'n1', projectId: 'a', project: 'Harbor', title: 'Approve the plan?', where: 'claude', at: NOW - 5 * 3_600_000, ask: true },
        { type: 'message', id: 'n2', projectId: '~everywhere', project: '', title: 'PAY guard fixes', where: '#oncall', from: 'Dev', at: NOW - 9 * 3_600_000, ask: true },
        { type: 'message', id: 'n3', projectId: '~everywhere', project: '', title: 'Access review', where: 'Gmail', at: NOW - 30 * 3_600_000, ask: false },
      ],
      branches: [
        { projectId: 'a', project: 'Harbor', name: 'fix/y', state: 'ready', evidence: { verdict: 'ready' }, lastActivityAt: NOW - 5 * 3_600_000, ahead: 4 },
        { projectId: 'a', project: 'Harbor', name: 'old/z', state: 'stalled', lastActivityAt: NOW - 9 * DAY, ahead: 2 },
        { projectId: 'a', project: 'Harbor', name: 'old/w', state: 'stalled', lastActivityAt: NOW - 20 * DAY, ahead: 1 },
      ],
      timeline: [{ at: NOW - 3_600_000, kind: 'merged', text: 'feature/a is merged into base', projectId: 'a', project: 'Harbor' }],
    },
    sessions: [
      { id: 'claude:1', tool: 'claude', kind: 'main', projectId: 'a', title: 'Big one', updatedAt: NOW - DAY, model: 'claude-opus-5-5', effort: 'xhigh', stats: { turns: 40 } },
      { id: 'codex:2', tool: 'codex', kind: 'main', projectId: 'a', title: 'Small one', updatedAt: NOW - DAY, stats: { tokens: 5 } },
      { id: 'claude:3', tool: 'claude', kind: 'subagent', projectId: 'a', title: 'Helper', updatedAt: NOW, stats: { turns: 99 } },
    ],
    threads: new Map([
      ['a', [thread('t1', 'claude', 'working', 'Build X'), thread('t2', 'claude', 'asked', 'Approve the plan?'), thread('t3', 'codex', 'finished', 'Check readiness')]],
      ['l', [thread('t4', 'cursor', 'working', 'Pricing page')]],
    ]),
    work: new Map(),
  } as never;
  return { compute, dayStarts, portfolioDigest, ctx };
}

const spec = (over: Record<string, unknown>) => ({ id: 'w1', kind: 'data', title: 't', ask: '', projects: [], refreshMin: 5, createdAt: 0, ...over }) as never;

test('merged per day counts what landed on base in the window, by project', async () => {
  const { compute, dayStarts, ctx } = await fixture();
  const r = compute(spec({ metric: 'merged_per_day', view: 'bars', days: 7, groupBy: 'project' }), ctx).data;
  assert.equal(r.kind, 'series');
  if (r.kind !== 'series') return;
  assert.equal(r.total, 4, 'three in Harbor and one in Spruce; the one from 40 days ago is outside the window');
  assert.deepEqual(r.series.map((s) => [s.label, s.values.reduce((a, b) => a + b, 0)]), [['Harbor', 3], ['Spruce', 1]]);
  assert.notEqual(r.series[0].slot, r.series[1].slot, 'two projects never share a colour');
  assert.equal(r.x.length, 7);
  assert.equal(Number(r.x[6]), dayStarts(NOW, 7)[6], 'the last bar is today');
  const stat = compute(spec({ metric: 'merged_per_day', view: 'stat', days: 7 }), ctx).data;
  assert.deepEqual(stat.kind === 'stat' && [stat.value, stat.label], ['4', 'local branch landings']);
  const one = compute(spec({ metric: 'merged_per_day', view: 'bars', days: 7, groupBy: 'project', projects: ['l'] }), { ...(ctx as object), projects: (ctx as { projects: { id: string }[] }).projects.filter((p) => p.id === 'l') } as never).data;
  assert.equal(one.kind === 'series' && one.total, 1, 'a widget for one project counts only that project');
});

test('project status is one row per project with a status word', async () => {
  const { compute, ctx } = await fixture();
  const r = compute(spec({ metric: 'project_status', days: 7 }), ctx).data;
  assert.equal(r.kind, 'table');
  if (r.kind !== 'table') return;
  const a = r.rows.find((x) => x.project === 'Harbor')!;
  assert.deepEqual([a.status, a.waiting, a.working, a.ready, a.stalled, a.merged, a.ci], ['Needs you', 2, 1, 1, 2, 3, 'Green']);
  assert.equal(a.tickets, '—', 'no plan: no ticket count, not a zero');
  assert.equal(r.rows.find((x) => x.project === 'Spruce')!.status, 'Moving');
});

test('threads by phase, by tool, and the lists', async () => {
  const { compute, ctx } = await fixture();
  const r = compute(spec({ metric: 'threads_by_phase', view: 'bars', groupBy: 'tool' }), ctx).data;
  assert.equal(r.kind === 'series' && r.total, 4);
  if (r.kind === 'series') {
    assert.deepEqual(r.x, ['Working', 'Needs you', 'Waiting on itself', 'Finished its turn', 'Stopped', 'Open, idle', 'Quiet', "Can't tell"]);
    assert.deepEqual(r.series.find((s) => s.key === 'claude')!.values, [1, 1, 0, 0, 0, 0, 0, 0]);
    assert.equal(r.series.find((s) => s.key === 'cursor')!.tool, 'cursor', 'a tool keeps its own colour');
  }
  const waiting = compute(spec({ metric: 'waiting_on_you' }), ctx).data;
  assert.deepEqual(waiting.kind === 'table' && waiting.rows.map((x) => x.what), ['PAY guard fixes', 'Approve the plan?'], 'longest wait first; unanswered ones are not waiting on you');
  const stalled = compute(spec({ metric: 'stalled_branches' }), ctx).data;
  assert.deepEqual(stalled.kind === 'table' && stalled.rows.map((x) => x.branch), ['old/w', 'old/z'], 'longest idle first');
  const busy = compute(spec({ metric: 'busiest_threads', days: 7 }), ctx).data;
  assert.deepEqual(busy.kind === 'table' && busy.rows.map((x) => [x.thread, x.turns, x.model]), [['Big one', 40, 'claude-opus-5-5 · xhigh'], ['Small one', '—', '—']], 'helpers are left out');
  const table = compute(spec({ metric: 'branches_by_state', view: 'table', groupBy: 'none' }), ctx).data;
  assert.deepEqual(table.kind === 'table' && table.rows.map((x) => [x.x, x.all]), [['Working', 1], ['In progress', 1], ['Ready to merge', 1], ['Stalled', 2]]);
});

test('a request becomes a widget from its words when no model is at hand', async () => {
  const { guessSpec, daysIn, refreshIn, cleanSpec } = await import('../src/core/widgets');
  assert.deepEqual([daysIn('last two weeks'), daysIn('over the past 10 days'), daysIn('this month'), daysIn('whatever')], [14, 10, 30, undefined]);
  assert.deepEqual([refreshIn('refresh every 15 minutes'), refreshIn('update hourly'), refreshIn('every morning'), refreshIn('only when I ask'), refreshIn('a chart')], [15, 60, 1440, 0, undefined]);
  const g = (ask: string) => guessSpec(ask);
  assert.deepEqual([g('chart of merges per day by project, last two weeks').metric, g('chart of merges per day by project, last two weeks').groupBy, g('chart of merges per day by project, last two weeks').days], ['merged_per_day', 'project', 14]);
  assert.equal(g('what is ready to merge').metric, 'ready_to_merge');
  assert.equal(g('which threads are waiting on me').metric, 'waiting_on_you');
  assert.equal(g('how many tickets did we close this week').metric, 'tickets_per_day');
  assert.equal(g('how many tickets did we close this week').view, 'stat');
  assert.equal(g('status of every project').metric, 'project_status');
  assert.equal(g('write a weekly status for my manager, every morning').kind, 'brief');
  assert.equal(g('write a weekly status for my manager, every morning').refreshMin, 1440);

  const projects = [
    { id: 'a', name: 'Harbor' },
    { id: 'l', name: 'Spruce' },
  ];
  const s = cleanSpec({ kind: 'data', metric: 'merged_per_day', view: 'pie', groupBy: 'tool', days: 900, refreshMin: 7, projectNames: ['harbor', 'Nope'], title: 'Merges', ask: 'x' }, projects)!;
  assert.deepEqual([s.view, s.groupBy, s.days, s.refreshMin, s.projects], ['bars', 'project', 90, 5, ['a']], 'a view or grouping the metric lacks falls back to its own; numbers are clamped');
  assert.equal(cleanSpec({ kind: 'data', metric: 'made_up' }, projects), undefined);
  assert.equal(cleanSpec({ kind: 'brief', prompt: 'status', refreshMin: 5 }, projects)!.refreshMin, 60, 'a brief refreshes hourly at most');
  assert.deepEqual(cleanSpec({ kind: 'data', metric: 'waiting_on_you', projects: ['a', 'l'] }, projects)!.projects, [], 'every project is the same as no filter');
});

test('the digest across projects says what needs you first, with each project named', async () => {
  const { portfolioDigest, ctx } = await fixture();
  const c = ctx as { now: number; projects: never; home: never; threads: never; work: never };
  const d = portfolioDigest({ now: c.now, projects: c.projects, home: c.home, threads: c.threads, work: c.work });
  assert.match(d, /2 waiting on you \(1 agent questions, 1 messages\); 1 unanswered messages/);
  assert.ok(d.indexOf('## Needs you') < d.indexOf('## Projects'));
  assert.match(d, /### Harbor\nThreads: 2 waiting on you, 1 working, 1 finished recently/);
  assert.match(d, /Local branch landings in 7 days: 3\./);
  assert.match(d, /- ready to merge: fix\/y \(\+3\)/);
  assert.match(d, /finished 1h ago: codex “Check readiness”: Done\./);
});

test('an explicit Deep portfolio scope excludes unassigned needs and timeline even for the only Home project', async () => {
  const { Widgets } = await import('../src/core/widgets');
  const { ctx } = await fixture();
  const c = ctx as unknown as import('../src/core/widgets/portfolio').PortfolioInput;
  const picked = c.projects.filter((p) => p.id === 'a');
  const base = { ...(ctx as object), picked, all: picked.map((p) => ({ id: p.id, name: p.name })), home: {
    ...c.home, projects: c.home.projects.filter((p) => p.id === 'a'),
    timeline: [...c.home.timeline, { at: NOW - 1000, kind: 'message' as const, text: 'Global timeline outside this project', projectId: '~everywhere', project: '' }],
  } };
  const widgets = new Widgets({} as never, {} as never, {} as never);
  Object.assign(widgets, { context: async () => base });
  const quick = await widgets.digest();
  assert.match(quick, /PAY guard fixes/); assert.match(quick, /Global timeline outside this project/);
  const deep = await widgets.digest(['a']);
  assert.match(deep, /Approve the plan/); assert.match(deep, /feature\/a is merged/);
  assert.ok(!deep.includes('PAY guard fixes') && !deep.includes('Access review') && !deep.includes('Global timeline outside this project'));
  await assert.rejects(widgets.digest([]), /selected project.*available/i);
  await assert.rejects(widgets.digest(['unknown']), /selected project.*available/i);
});


test('project widgets: placement is immutable, scoped exactly, and width is snapped', async () => {
  const { cleanSpec, inPlace } = await import('../src/core/widgets');
  const projects = [{ id: 'a', name: 'Harbor' }];
  const raw = { kind: 'data', metric: 'merged_per_day', place: 'a', groupBy: 'project', cols: 7, projects: [] };
  const placed = cleanSpec(raw, projects)!;
  assert.deepEqual([placed.place, placed.projects, placed.groupBy, placed.cols], ['a', ['a'], 'none', 6]);
  assert.equal(cleanSpec({ ...raw, place: 'unknown' }, projects), undefined);
  const home = cleanSpec({ kind: 'data', metric: 'waiting_on_you' }, projects)!;
  assert.equal(cleanSpec({ ...home, place: 'a' }, projects, home)!.place, undefined, 'Home widgets cannot be moved by editing the payload');
  assert.equal(cleanSpec({ ...placed, place: '' }, projects, placed)!.place, 'a', 'project widgets cannot move Home');
  assert.equal(cleanSpec({ ...placed, place: 'b' }, [...projects, { id: 'b', name: 'Beta' }], placed)!.place, 'a');
  assert.equal(cleanSpec({ ...placed }, [], placed), undefined, 'an unavailable project cannot silently become a global widget');
  const emptyHome = { ...home, id: 'empty-home', place: '' };
  const other = { ...placed, id: 'other', place: 'b' };
  assert.deepEqual(inPlace([home, emptyHome, placed, other]).map((w) => w.id), [home.id, 'empty-home']);
  assert.deepEqual(inPlace([home, emptyHome, placed, other], 'a').map((w) => w.id), [placed.id]);
});

test('project widgets: one project omits the Project column and unassigned global messages, even when it is the only project', async () => {
  const { compute, ctx } = await fixture();
  const all = ctx as { projects: { id: string; name: string }[]; all: { id: string; name: string }[]; home: unknown };
  const project = all.projects.filter((p) => p.id === 'a');
  const scoped = { ...(ctx as object), projects: project, all: [{ id: 'a', name: 'Harbor' }] } as never;
  const ready = compute(spec({ metric: 'ready_to_merge', place: 'a', projects: ['a'] }), scoped).data;
  assert.equal(ready.kind, 'table');
  if (ready.kind === 'table') {
    assert.equal(ready.columns.some((c) => c.label === 'Project'), false);
    assert.deepEqual(ready.rows.map((r) => r.branch), ['fix/y']);
  }
  const waiting = compute(spec({ metric: 'waiting_on_you', place: 'a', projects: ['a'] }), scoped).data;
  assert.deepEqual(waiting.kind === 'table' && waiting.rows.map((r) => r.what), ['Approve the plan?']);
  const messages = compute(spec({ metric: 'messages_waiting', place: 'a', projects: ['a'] }), scoped).data;
  assert.deepEqual(messages.kind === 'table' && messages.rows, []);
  const selected = compute(spec({ metric: 'waiting_on_you', fixedProjects: true, projects: ['a'] }), scoped).data;
  assert.deepEqual(selected.kind === 'table' && selected.rows.map(r => r.what), ['Approve the plan?'], 'a shared Home widget stays scoped when the recipient selects their only project');
  const home = compute(spec({ metric: 'waiting_on_you' }), scoped).data;
  assert.deepEqual(home.kind === 'table' && home.rows.map((r) => r.what), ['PAY guard fixes', 'Approve the plan?'], 'Home keeps its global Inbox items');
});

test('project widgets: list isolation and missing-project errors cover data and saved briefs', async () => {
  const { Widgets } = await import('../src/core/widgets');
  const { ctx } = await fixture();
  const base = { ...(ctx as object), picked: (ctx as { projects: unknown[] }).projects };
  const widgets = new Widgets({} as never, {} as never, {} as never);
  Object.assign(widgets, { context: async () => base });
  const make = (id: string, place?: string) => ({ id, kind: 'data', title: id, ask: id, projects: place ? [place] : [], metric: 'merged_per_day', refreshMin: 0, createdAt: NOW, ...(place ? { place } : {}) });
  writeFileSync(path.join(WIDGET_DATA, 'widgets.json'), JSON.stringify({ version: 1, widgets: [make('home-only'), make('project-a', 'a'), make('project-l', 'l'), make('gone-data', 'gone'), { ...make('gone-brief', 'gone'), kind: 'brief', prompt: 'Status' }], briefs: { 'gone-brief': { at: NOW, text: 'Old text must not show as current project data.' } } }));
  assert.deepEqual((await widgets.list()).map((r) => r.spec.id), ['home-only']);
  const a = await widgets.list('a');
  assert.deepEqual(a.map((r) => r.spec.id), ['project-a']);
  assert.equal(a[0].data?.kind === 'series' && a[0].data.total, 3);
  const gone = await widgets.list('gone');
  assert.equal(gone.length, 2);
  assert.ok(gone.every((r) => r.error === 'Nothing from this project in the scan window.' && r.data === undefined));
});

test('project widgets: limits apply separately to Home and each project', async () => {
  const { Widgets } = await import('../src/core/widgets');
  const { ctx } = await fixture();
  const base = { ...(ctx as object), picked: (ctx as { projects: unknown[] }).projects };
  const widgets = new Widgets({} as never, {} as never, {} as never);
  Object.assign(widgets, { context: async () => base });
  const make = (id: string, place?: string) => ({ id, kind: 'data', title: id, ask: id, projects: place ? [place] : [], metric: 'merged_per_day', refreshMin: 0, createdAt: NOW, ...(place ? { place } : {}) });
  writeFileSync(path.join(WIDGET_DATA, 'widgets.json'), JSON.stringify({ version: 1, widgets: Array.from({ length: 40 }, (_, i) => make(`home-${i}`)), briefs: {} }));
  const raw = { kind: 'data', metric: 'merged_per_day', title: 'New' };
  await assert.rejects(widgets.save(raw), /Home holds up to 40 widgets/);
  for (let i = 0; i < 12; i++) await widgets.save({ ...raw, place: 'a' });
  await assert.rejects(widgets.save({ ...raw, place: 'a' }), /A project holds up to 12 widgets/);
  await widgets.save({ ...raw, place: 'l' });
  assert.equal((await widgets.list()).length, 40);
  assert.equal((await widgets.list('a')).length, 12);
  assert.equal((await widgets.list('l')).length, 1);
  const existing = (await widgets.list('a'))[0].spec;
  const edited = await widgets.save({ ...existing, title: 'Edited at the limit', place: 'l' });
  assert.deepEqual([edited.spec.place, edited.spec.title], ['a', 'Edited at the limit']);
});


test('project widgets: word fallback chooses project briefs without offering Home status tables', async () => {
  const { guessSpec } = await import('../src/core/widgets');
  for (const ask of ['Where this project stands', 'Where this project stands, refreshed every morning', 'The biggest risks in this project', 'The biggest risks in this project, refresh daily']) {
    const choice = guessSpec(ask, 'a');
    assert.equal(choice.kind, 'brief', ask);
    assert.equal(choice.metric, undefined, ask);
    assert.equal(choice.prompt, ask);
    if (/morning|daily/.test(ask)) assert.equal(choice.refreshMin, 1440);
  }
  assert.equal(guessSpec('Project status', 'a').kind, 'brief', 'Overview already has its status tiles');
  assert.equal(guessSpec('Project status').metric, 'project_status', 'Home keeps its existing status widget');
  assert.equal(guessSpec('Merges per day, last two weeks', 'a').metric, 'merged_per_day');
  assert.equal(guessSpec('Stalled branches', 'a').metric, 'stalled_branches');
});

test('Home Ask issues stable turn links only for resolved threads in its selected digest', async () => {
  const { portfolioDigest, ctx } = await fixture();
  const c = ctx as unknown as import('../src/core/widgets/portfolio').PortfolioInput;
  const item = c.home.needs[0];
  const refs: import('../src/core/agent/home-answer').HomeThreadSource[] = [];
  const data = {...c, strictScope:true, projects:c.projects.filter(p=>p.id==='a'), home:{...c.home,needs:[
    {...item, threadId:'exact'},
    {...item, projectId:'l', threadId:'out-of-scope'},
    {...item, threadId:undefined},
  ]}};
  const text = portfolioDigest({...data,threadSource:s=>refs.push(s)});
  assert.equal(refs.length,1);
  assert.equal(refs[0].threadId,'exact');
  assert.ok(text.includes('[Open thread](#'+refs[0].ref+')'));
  assert.ok(!portfolioDigest(data).includes('#home-thread-'));
});

test('widgets do not turn an incomplete ticket read into zero or a partial total', async () => {
  const { compute, ctx } = await fixture();
  const work = (ctx as { work: Map<string, unknown> }).work;
  work.set('a', { features: [{ hasStatus: true }], progress: { incomplete: { last: 1 } } });
  const data = compute(spec({ metric: 'tickets_per_day', view: 'stat', days: 7 }), ctx).data;
  assert.equal(data.kind === 'stat' && data.value, '—');
  const table = compute(spec({ metric: 'project_status', days: 7 }), ctx).data;
  assert.equal(table.kind === 'table' && table.rows.find(r => r.project === 'Harbor')?.tickets, '—');
});
