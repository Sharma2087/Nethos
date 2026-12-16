// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';
import { trackerSetupOptions } from '../src/core/work/trackers';
import { activeBoardSprints, jiraBoards } from '../src/core/work/trackers/jira-board';
import { jiraTracker } from '../src/core/work/trackers/jira';
import type { TrackerConfig, TrackerContext } from '../src/core/work/trackers/types';

const board = { id: 17, name: 'App team', type: 'simple' };
const sprint = (id: number, state = 'active') => ({ id, name: 'Iteration ' + id, state });
const page = (values: unknown[]) => ({ values, isLast: true });
const config = (patch: Partial<TrackerConfig> = {}) => jiraTracker.validate!({
  enabled: true, site: 'http://127.0.0.1', email: 'example@example.test',
  projects: 'APP', periods: 'current', jiraBoard: '17', ...patch,
});

test('boards follow a single project and cannot replace a pinned sprint or backlog selection', () => {
  assert.equal(config().jiraBoard, '17');
  for (const jiraBoard of ['0', '-1', '1,2', '2/other', '3 OR all', '9007199254740992']) {
    assert.throws(() => config({ jiraBoard }), /board/i);
  }
  for (const invalid of [{ projects: 'APP, QA' }, { periods: '52' }, { periods: '' }]) {
    assert.throws(() => config(invalid), /one Jira project/);
    assert.equal(config({ ...invalid, jiraBoard: '' }).jiraBoard, '');
  }
});

test('Jira and connector board discovery use project-scoped pages and skip Kanban', async () => {
  const boards = await jiraBoards(async (name, inputs) => {
    assert.equal(name, 'listJiraBoards');
    assert.equal(inputs.projectKeyOrId, 'APP');
    if (inputs.startAt === 0) return { values: [board], total: 3, isLast: false };
    assert.equal(inputs.startAt, 1);
    return { values: [{ id: 18, name: 'Operations', type: 'kanban' }, { id: 19, name: 'QA', type: 'scrum' }], total: 3, isLast: true };
  }, 'APP');
  assert.deepEqual(boards, [{ id: '17', label: 'App team' }, { id: '19', label: 'QA' }]);
  const ids = await activeBoardSprints(async (name, inputs) => {
    assert.equal(name, 'listJiraBoardSprints');
    assert.equal(inputs.state, 'active');
    assert.equal(inputs.boardId, 17);
    return { values: [sprint(inputs.startAt ? 9 : 12)], total: 2 };
  }, '17');
  assert.deepEqual(ids, ['9', '12']);
});

test('incomplete, repeated, contradictory and unverified sprint pages never yield a usable partial selection', async () => {
  for (const invalid of [
    { values: [] }, { values: [], isLast: false }, { ...page([]), total: 1 },
    { values: [sprint(7)], isLast: false }, { ...page([sprint(7)]), startAt: 1 },
    page([sprint(8, 'closed')]), page([{ id: '3,4', state: 'active' }]), page([sprint(9), sprint(9)]),
  ]) await assert.rejects(activeBoardSprints(async () => invalid, '17'), /incomplete|did not confirm/);
  assert.deepEqual(await activeBoardSprints(async () => page([]), '17'), []);
});

function fixture(t: TestContext) {
  const queries: string[] = [];
  const ctx: TrackerContext = { settings: DEFAULT_SETTINGS, project: {id:'jira-board'} as Project,
    baseSha: '', open: [], secret: 'fixture-only', config: config() };
  const state = {
    ctx, queries, active: [21], boardReads: 0, changeAfterSearch: false, unavailable: false,
    history: [sprint(20, 'closed'), sprint(21), sprint(41)],
  };
  const bug = { id: '2', name: 'Bug', hierarchyLevel: 0 };
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.host, '127.0.0.1');
    if (url.pathname.endsWith('/field')) return Response.json([{ id: 'customfield_90', name: 'Sprint' }]);
    if (url.pathname.endsWith('/project/search')) return Response.json(page([{id:'100', key:'APP', name:'App'}]));
    if (url.pathname.endsWith('/versions')) return Response.json([]);
    if (url.pathname.endsWith('/issuetype')) return Response.json([bug, { id:'1', name:'Epic', hierarchyLevel:1 }]);
    if (url.pathname.startsWith('/rest/agile/')) {
      assert.equal(init.method, 'GET');
      state.boardReads++;
      if (state.unavailable) return Response.json({}, {status:403});
      if (url.pathname.endsWith('/board')) {
        assert.equal(url.searchParams.get('projectKeyOrId'), 'APP');
        return Response.json(page([board]));
      }
      assert.equal(url.pathname, '/rest/agile/1.0/board/17/sprint');
      assert.equal(url.searchParams.get('state'), 'active');
      return Response.json(page(state.active.map(id => sprint(id))));
    }
    assert.equal(url.pathname, '/rest/api/3/search/jql');
    const { jql } = JSON.parse(String(init.body));
    if (!jql.includes('sprint in ')) return Response.json({ issues: [], isLast: true });
    queries.push(jql);
    if (state.changeAfterSearch) state.active = [22];
    return Response.json({ isLast: true, issues: [{ key: 'APP-42', fields: {
      summary: 'Bug', project: {key:'APP'}, issuetype:bug, issuelinks:[], customfield_90:state.history,
      status: {name:'In Progress', statusCategory:{key:'indeterminate'}},
    } }] });
  });
  return state;
}

test('selecting a project offers its boards without requiring permission for a project-wide sprint', async t => {
  const data = fixture(t);
  const discover = (periods: string) => trackerSetupOptions('jira', data.ctx, undefined, config({ jiraBoard: '', periods }), 'fixture-only');
  assert.equal((await discover('')).boards, undefined);
  assert.equal(data.boardReads, 0);
  const options = await discover('current');
  assert.deepEqual(options.boards, [{ id:'17', label:'App team' }]);
  data.unavailable = true;
  const restricted = await discover('current');
  assert.equal(restricted.complete, true);
  assert.deepEqual(restricted.boards, []);
  assert.ok(restricted.diagnostics.some(d => d.code === 'BOARD_OPTIONS_UNAVAILABLE'));
});

test('direct Jira follows a board across rollovers and idle intervals, retaining only its active sprint metadata', async t => {
  const data = fixture(t);
  const read = () => jiraTracker.collect(data.ctx);
  assert.deepEqual((await read())[0].tickets[0].jiraSprints?.map(s => s.id), ['21']);
  assert.equal(data.queries[0], 'project in (APP) AND sprint in openSprints() AND sprint in (21) ORDER BY key ASC');
  data.active = [];
  assert.deepEqual(await read(), []);
  assert.equal(data.queries.length, 1, 'an idle board cannot fall back to project-wide work');
  data.active = [22, 23];
  data.history = [sprint(21, 'closed'), sprint(22), sprint(23)];
  assert.deepEqual((await read())[0].tickets[0].jiraSprints?.map(s => s.id), ['22', '23']);
  assert.match(data.queries[1], /openSprints\(\) AND sprint in \(22,23\)/);
  assert.equal(data.ctx.config.jiraBoard, '17');
  assert.equal(data.ctx.config.periods, 'current');
});

test('mid-read rollover, other-board carryover and permission loss cannot become complete sprint progress', async t => {
  const data = fixture(t);
  const read = () => jiraTracker.collect(data.ctx);
  data.changeAfterSearch = true;
  await assert.rejects(read(), /changed during/);
  data.changeAfterSearch = false;
  data.history = [sprint(22, 'closed'), sprint(42)];
  await assert.rejects(read(), /incomplete/);
  data.unavailable = true;
  await assert.rejects(read(), /403/);
  const requests = data.boardReads;
  data.ctx.config = config({ jiraBoard: '' });
  assert.deepEqual((await read())[0].tickets[0].jiraSprints?.map(s => s.id), ['42']);
  assert.equal(data.boardReads, requests, 'project-wide refresh must not require board permissions');
});
