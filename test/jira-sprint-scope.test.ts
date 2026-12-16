// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';
import { populationOf } from '../src/core/work/population';
import { jiraTracker } from '../src/core/work/trackers/jira';
import type { TrackerConfig, TrackerContext, TrackerFeature } from '../src/core/work/trackers/types';

const epic = { id: '10000', name: 'Epic', hierarchyLevel: 1 };
const story = { id: '10001', name: 'Story', hierarchyLevel: 0 };
const task = { id: '10002', name: 'Task', hierarchyLevel: 0 };
const bug = { id: '10003', name: 'Bug', hierarchyLevel: 0 };
const subtask = { id: '10004', name: 'Subtask', hierarchyLevel: -1, subtask: true };
const initiative = { id: '10005', name: 'Initiative', hierarchyLevel: 2 };
const issue = (key: string, type = story, parent?: string, extra: Record<string, unknown> = {}) => ({
  key,
  fields: {
    summary: 'Issue ' + key, project: { key: key.split('-')[0] }, issuetype: type,
    parent: parent ? { key: parent } : null, subtasks: [], issuelinks: [],
    status: { name: 'To do', statusCategory: { key: 'new' } },
    updated: '2026-11-01T00:00:00Z', ...extra,
  },
});
type Row = ReturnType<typeof issue>;
const finished = {
  status: { name: 'Released', statusCategory: { key: 'done' } },
  resolutiondate: '2026-11-02T07:00:00Z',
  updated: '2026-11-02T08:00:00Z',
};

// The hierarchy and sprint queries deliberately return independent snapshots.
// All HTTP calls are intercepted before they can leave this process.
function fixture(t: TestContext, data: { roots?: Row[]; standalone?: Row[]; children?: Record<string, Row[]>; members: Row[] }) {
  const requests: {jql: string; fields: string[]}[] = [];
  const warnings: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.host, 'jira-fixture.example.test');
    if (url.pathname.endsWith('/field')) return Response.json([
      { id: 'customfield_41', name: 'Iteration', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
      { id: 'customfield_42', name: 'Flagged' },
      { id: 'customfield_7', name: 'Story Points' }, { id: 'customfield_8', name: 'Epic Link' },
    ]);
    if (url.pathname.endsWith('/issuetype')) return Response.json([initiative, epic, story, bug, task, subtask]);
    assert.match(url.pathname, /^\/rest\/api\/(?:3\/search\/jql|2\/search)$/);
    assert.equal(init?.method, 'POST');
    const request = JSON.parse(String(init.body));
    const q = String(request.jql);
    requests.push(request);
    const parents = q.match(/^(?:parent|"Epic Link") in \(([^)]+)\)/)?.[1].split(',');
    const result = q.includes('sprint in ') ? data.members
      : q.startsWith('project in ') ? data.roots ?? []
      : q.startsWith('issuetype in ') ? data.standalone ?? []
      : parents ? parents.flatMap(key => data.children?.[key] ?? [])
      : assert.fail('Unexpected query ' + q);
    return Response.json({ issues: result, isLast: true, total: result.length });
  });
  const read = (config: Partial<TrackerConfig> = {}) => {
    const ctx: TrackerContext = {
      settings: DEFAULT_SETTINGS, project: { id: 'sprint-test' } as Project, baseSha: '', open: [],
      config: jiraTracker.validate!({ enabled: true, site: 'https://jira-fixture.example.test', email: 'tester@example.test', projects: 'APP', periods: 'current', ...config }),
      secret: 'fixture', warn: message => warnings.push(message),
    };
    return jiraTracker.collect(ctx);
  };
  return { read, requests, warnings };
}

const counted = (rows: TrackerFeature[]) => populationOf(rows.map(f => ({ ...f, tracker: 'jira' }))).items.map(item => item.ticket.id).sort();

test('active and pinned sprints include standalone work once and keep unrelated epics out', async t => {
  const linked = issue('APP-10', story, 'APP-1');
  const loose = issue('APP-11', bug, undefined, { customfield_7: 0 });
  const data = {
    roots: [issue('APP-1', epic), issue('APP-2', epic)],
    children: { 'APP-1': [linked, issue('APP-20', task, 'APP-1')] },
    members: [linked, loose, issue('APP-12', task), issue('APP-2', epic), issue('OTHER-71', task)],
  };
  const { read, requests } = fixture(t, data);
  const active = await read();
  assert.deepEqual(active.map(f => f.key), ['APP-1', 'APP-OTHER']);
  assert.deepEqual(active.flatMap(f => f.tickets.map(row => row.id)), ['APP-10', 'APP-11', 'APP-12']);
  assert.equal(active[1].tickets[0].sp, 0);
  assert.ok(active.every(f => f.scopeComplete && f.historyComplete));
  const query = requests.find(r => r.jql.includes('openSprints()'))!;
  assert.ok(['parent', 'issuetype', 'status', 'customfield_7'].every(id => query.fields.includes(id)));
  assert.ok(!requests.some(r => r.jql.startsWith('issuetype in ')), 'a standalone sprint issue can be outside the bounded backlog');
  data.members = [loose];
  assert.deepEqual(counted(await read({ periods: '23,24' })), ['APP-11']);
  assert.ok(requests.some(r => r.jql.includes('sprint in (23,24)')));
  data.members = [];
  assert.deepEqual(await read(), []);
});

test('explicit epics, issue filters, JQL and opt-out cannot import unrelated sprint issues', async t => {
  const linked = issue('APP-10', story, 'APP-1');
  const other = issue('APP-11', bug);
  const allowed = issue('APP-12', task);
  const {read} = fixture(t, {
    roots: [issue('APP-1', epic)], children: { 'APP-1': [linked] },
    standalone: [allowed], members: [linked, other, allowed],
  });
  assert.deepEqual(counted(await read({ featureKeys: 'APP-1' })), ['APP-10']);
  assert.deepEqual(counted(await read({ includeUnparented: 'no' })), ['APP-10']);
  assert.deepEqual(counted(await read({ issueKeys: 'APP-11' })), ['APP-11']);
  assert.deepEqual(counted(await read({ issueMode: 'exclude', issueKeys: 'APP-12' })), ['APP-10', 'APP-11']);
  assert.deepEqual(counted(await read({ jql: 'labels = platform' })), ['APP-10', 'APP-12']);
});

test('a newer sprint row updates release status and estimates, while an older read cannot undo it', async t => {
  const original = issue('APP-10', story, 'APP-1', { customfield_7: 2 });
  const current = issue('APP-10', story, 'APP-1', { ...finished, customfield_7: 5 });
  const data = { roots: [issue('APP-1', epic)], children: { 'APP-1': [original] }, members: [current] };
  const { read, warnings } = fixture(t, data);
  const [fresh] = await read();
  assert.deepEqual(fresh.tickets.map(i => [i.status, i.sp]), [['done', 5]]);
  assert.equal(fresh.scopeComplete, true);
  data.children['APP-1'] = [current];
  data.members = [original];
  const [stale] = await read();
  assert.deepEqual(stale.tickets.map(i => [i.status, i.sp]), [['done', 5]]);
  assert.equal(stale.scopeComplete, false);
  assert.equal(stale.historyComplete, false);
  assert.ok(warnings.some(text => /different sprint.*APP-10/.test(text)));
});

test('a visible sprint issue missing from the epic read keeps its verified parent, never a second standalone copy', async t => {
  const { read, warnings } = fixture(t, {
    roots: [issue('APP-1', epic)],
    members: [issue('APP-11', bug, 'APP-1'), issue('APP-12', task, 'APP-999')],
  });
  const [result] = await read();
  assert.equal(result.key, 'APP-1');
  assert.deepEqual(result.tickets.map(i => [i.id, i.parentId]), [['APP-11', 'APP-1']]);
  assert.equal(result.scopeComplete, false);
  assert.ok(warnings.some(text => /parents.*APP-12/.test(text)));
});

test('sprint leaf counting retains parents as context and excludes subtasks outside the sprint', async t => {
  const parent = issue('APP-10', task, undefined, { subtasks: [{key: 'APP-11'}, {key: 'APP-12'}] });
  const child = issue('APP-11', subtask, 'APP-10');
  const data = { standalone: [parent], children: { 'APP-10': [child, issue('APP-12', subtask, 'APP-10')] }, members: [child, parent] };
  const {read} = fixture(t, data);
  assert.deepEqual(counted(await read()), ['APP-10']);
  assert.deepEqual(counted(await read({countMode: 'leaves'})), ['APP-11']);
  assert.deepEqual(await read({ countMode: 'leaves', includeUnparented: 'no' }), []);
  data.members = [child];
  const [group] = await read({countMode: 'leaves'});
  assert.deepEqual(group.tickets.map(i => [i.id, i.container]), [['APP-10', true], ['APP-11', false]]);
  data.members = [parent];
  assert.deepEqual(await read({countMode: 'leaves'}), []);
});

test('sprint results omit a separately selected higher parent with no counted work of its own', async t => {
  const childEpic = issue('APP-2', epic, 'APP-1');
  const member = issue('APP-3', story, 'APP-2');
  const {read} = fixture(t, {
    roots: [issue('APP-1', initiative), childEpic], children: { 'APP-1': [childEpic], 'APP-2': [member] }, members: [member],
  });
  const result = await read({featureKeys: 'APP-1, APP-2'});
  assert.deepEqual(result.map(f => f.key), ['APP-2']);
  assert.deepEqual(counted(result), ['APP-3']);
});

test('leaf counting cannot promote a sprint parent when Jira omits the children from the hierarchy', async t => {
  const parent = issue('APP-10', task, undefined, { subtasks: [{ key: 'APP-11' }] });
  const {read} = fixture(t, { standalone: [parent], members: [parent, issue('APP-12', bug)] });
  assert.deepEqual(counted(await read({ countMode: 'leaves' })), ['APP-12']);
});

test('moved tasks and their subtasks cannot retain the previous epic attribution', async t => {
  const prior = issue('APP-10', task, 'APP-1', { subtasks: [{ key: 'APP-11' }] });
  const child = issue('APP-11', subtask, 'APP-10');
  const stable = issue('APP-12', bug, 'APP-1');
  const {read, warnings} = fixture(t, {
    roots: [issue('APP-1', epic)], children: { 'APP-1': [prior, stable], 'APP-10': [child] },
    members: [child, issue('APP-10', task, 'APP-99', finished), stable],
  });
  const result = await read({ countMode: 'leaves', featureKeys: 'APP-1' });
  assert.deepEqual(counted(result), ['APP-12']);
  assert.equal(result[0].scopeComplete, false);
  assert.ok(warnings.some(w => /different sprint.*APP-10/.test(w)));
});

test('Data Center Epic Link takes precedence over fallback grouping', async t => {
  const linked = issue('APP-3', story, undefined, { customfield_8: 'APP-1' });
  const {read} = fixture(t, {
    roots: [issue('APP-1', epic)], children: { 'APP-1': [linked] },
    members: [linked, issue('APP-4', task)],
  });
  const result = await read({ email: '', periods: '23' });
  assert.deepEqual(result.map(f => [f.key, f.tickets.map(i => i.id)]), [
    ['APP-1', ['APP-3']], ['APP-OTHER', ['APP-4']],
  ]);
  assert.ok(result.every(f => f.scopeComplete));
});

test('a restricted sprint read retains known scoped rows with a visible warning and no forecast', async t => {
  const linked = issue('APP-10', story, 'APP-1');
  const { read, warnings } = fixture(t, {
    roots: [issue('APP-1', epic)], children: { 'APP-1': [linked] },
    members: [issue('APP-10', story, undefined, { issuetype: undefined })],
  });
  const result = await read();
  assert.deepEqual(counted(result), ['APP-10']);
  assert.equal(result[0].historyComplete, false);
  assert.equal(result[0].scopeComplete, false);
  assert.ok(warnings.some(text => /sprint issue types.*APP-10/.test(text)));
});

test('sprint metadata follows membership, even after a carry-over or a custom field rename', async t => {
  const data = { members: [issue('APP-11', bug, undefined, {
    customfield_41: [
      { id: 7, state: 'closed', name: 'Previous' },
      { id: 12, state: 'ACTIVE', name: 'Delivery', goal: 'Improve retries', endDate: '2026-12-22T00:00:00Z' },
    ],
    customfield_42: [{value:'Impediment'}],
  })] };
  const { read, requests } = fixture(t, data);
  const row = (await read())[0].tickets[0];
  assert.ok(requests.some(r => r.jql.includes('openSprints()') && r.fields.includes('customfield_41')));
  assert.deepEqual(row.jiraSprints?.map(s => [s.id, s.name, s.goal, s.endAt]),
    [['12','Delivery','Improve retries',Date.parse('2026-12-22T00:00:00Z')]]);
  assert.ok(row.jiraFlagged);
  assert.equal(row.status, 'todo', 'a flag does not rewrite workflow status');
  const previous = (await read({periods:'7'}))[0].tickets[0];
  assert.deepEqual(previous.jiraSprints?.map(s => s.name), ['Previous']);
});
