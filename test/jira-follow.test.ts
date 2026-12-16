// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  jiraScope,
  jiraChoices,
  jiraAction,
  jiraQuery,
  jiraRead,
  issueMetadata,
  search,
  parseChange,
  type JiraClient,
} from '../src/core/follow/jira';
import type { FollowSource, FollowItem } from '../src/core/follow/types';

const base = { service: 'jira' as const, site: 'harbor.atlassian.net', key: 'HBR' };
const source: FollowSource = {
  id: 'demo',
  label: 'Harbor',
  kind: 'codex',
  lookbackDays: 3,
  enabled: false,
  everyMin: 10,
};
const sprints = [
  { name: 'One', id: '32' },
  { name: 'Two', id: '45' },
];
const epics = [{ name: 'Ship', id: 'HBR-2' }];
const at = Date.now() - 8000;
const updated = new Date(at).toISOString();
const pointsId = 'customfield_531';
const sprintId = 'customfield_238';
const edit = 'atlassian.editJiraIssue';
const me = 'atlassian.atlassianUserInfo';
const get = 'atlassian.getJiraIssue';
const metadata = { name: 'Story point estimate', schema: { type: 'number' }, operations: ['set'] };
const issue: FollowItem = {
  id: 'demo:jira:harbor.atlassian.net:HBR-9',
  title: 'Sign in',
  sourceId: 'demo',
  where: 'HBR-9',
  kind: 'new',
  at,
  jira: { pointsId, points: null, unassigned: true },
};

test('Jira scopes preserve rolling sprints, intersect epics, and reject malformed or empty selections', () => {
  assert.equal(
    jiraQuery(jiraScope({ ...base, currentSprint: true, epics }), 3),
    'project = "HBR" AND updated >= "-3d" AND sprint in openSprints() AND (parent in ("HBR-2") OR key in ("HBR-2")) ORDER BY updated DESC',
  );
  assert.doesNotMatch(jiraQuery(jiraScope({ ...base, allDates: true }), 3), /updated >=|sprint in/);
  assert.match(jiraQuery(jiraScope({ ...base, sprints }), 3), /sprint in \(32,45\)/);
  for (const invalid of [
    { sprints: [] },
    { epics: [] },
    { epics: [{ id: 'HBR-2) OR status = Open' }] },
    { sprints: [{ id: '-8' }] },
    { sprints: [{ id: '45"' }] },
    { sprints, currentSprint: true },
  ]) {
    assert.throws(() => jiraScope({ ...base, ...invalid }));
  }
  assert.equal(jiraScope({ ...base, sprints: sprints.concat(sprints) }).sprints?.length, 2);
});

test('board lookup includes empty sprints, handles pagination and board overlap, and works without board access', async () => {
  const result = await jiraChoices(
    base,
    async (name, args) => {
      if (name === search) return { issues: { nodes: [{ key: 'HBR-2', fields: { summary: 'Ship' } }] } };
      if (args.name === 'listJiraBoards') return { values: [{ id: 1 }, { id: 2 }] };
      assert.equal(args.name, 'listJiraBoardSprints');
      const more = (args.inputs as { startAt: number }).startAt === 0;
      return {
        isLast: !more,
        values: [{ id: more ? 32 : 45, name: more ? 'One' : 'Two', state: more ? 'closed' : 'active' }],
      };
    },
    true,
  );
  assert.deepEqual(result.epics, epics);
  assert.deepEqual(
    result.sprints.map((s) => s.id),
    ['45', '32'],
  );
  assert.equal(result.notes.length, 0);
  const partial = await jiraChoices(
    base,
    async (name) => {
      assert.equal(name, search);
      return { issues: [] };
    },
    false,
  );
  assert.match(partial.notes.join(' '), /sprint ID/);
});

test('issue metadata keeps zero, unknown, explicit null and current sprint distinct', () => {
  assert.equal(issueMetadata({ customFields: { 'Story Points': { id: pointsId, value: 0 } } }, base).points, 0);
  assert.equal(issueMetadata({ customFields: { 'Story Points': { id: pointsId } } }, base).points, null);
  assert.equal(issueMetadata({ customFields: {} }, base).points, undefined);
  assert.equal(issueMetadata({ sprint: null }, base).sprint, null);
  assert.equal(
    issueMetadata(
      {
        sprint: [
          { id: 4, state: 'closed' },
          { id: 3, state: 'active' },
        ],
      },
      base,
    ).sprint?.id,
    '3',
  );
  assert.equal(
    issueMetadata({ sprint: [{ id: 4, state: 'closed' }] }, { ...base, currentSprint: true }).sprint,
    undefined,
  );
});

test('only identifies an epic from its work type, including renamed team-managed epics', async () => {
  const parent = (issuetype: object) => ({ parent: { key: 'HBR-2', fields: { summary: 'Ship', issuetype } } });
  assert.equal(issueMetadata(parent({ name: 'Story', hierarchyLevel: 0 }), base).epic, undefined);
  assert.equal(issueMetadata(parent({}), base).epic, undefined);
  assert.equal(issueMetadata(parent({ name: 'Epic', hierarchyLevel: 0 }), base).epic, undefined);
  assert.deepEqual(issueMetadata(parent({ name: 'Milestone', hierarchyLevel: 1 }), base).epic, epics[0]);
  assert.deepEqual(issueMetadata(parent({ name: 'Epic' }), base).epic, epics[0]);
  const calls: string[] = [];
  const result = await jiraChoices(base, async (_, args) => {
    calls.push(String(args.jql));
    if (calls.length === 1) throw new Error('Older search service');
    return { issues: [{ key: 'HBR-2', fields: { summary: 'Ship' } }] };
  }, false);
  assert.match(calls[0], /hierarchyLevel = 1/);
  assert.match(calls[1], /issuetype = Epic/);
  assert.deepEqual(result.epics, epics);
});

test('uses each work type’s point field and never confirms empties against another type’s field', async () => {
  const other = 'customfield_818';
  const client: JiraClient = {
    pins: {},
    supports: () => true,
    call: async (name, args) => {
      if (name === 'atlassian.executeRead') {
        const story = (args.inputs as { issueTypeId: string }).issueTypeId === '10';
        return { fields: [
          { key: story ? pointsId : other, ...metadata, name: 'Puntos', untranslatedName: 'Story point estimate' },
          { id: sprintId, schema: { custom: 'jira:gh-sprint' } },
        ] };
      }
      assert.equal(name, search);
      if (String(args.jql).includes('IS EMPTY')) {
        assert.match(String(args.jql), /key in \("HBR-10"\) AND cf\[818\]/);
        return { issues: [{ key: 'HBR-10', fields: { updated } }] };
      }
      if (args.maxResults === 50) {
        assert.ok((args.fields as string[]).includes(pointsId));
        assert.ok((args.fields as string[]).includes(other));
      }
      return { issues: [10, 11, 12].map((id) => ({
        key: 'HBR-' + (id - 1),
        fields: {
          updated, summary: 'Team issue', issuetype: { id }, [sprintId]: [],
          [pointsId]: 7,
          ...(id === 10 && { customFields: { Puntos: { id: pointsId, value: 0 } } }),
          ...(id === 12 && { [other]: 4 }),
        },
      })) };
    },
  };
  const { items } = await jiraRead(source, base, 0, client);
  assert.deepEqual(items.map((i) => i.jira?.points), [0, null, 4]);
  assert.deepEqual(items.map((i) => i.jira?.pointsId), [pointsId, other, other]);
});

test('active sprint results exclude contradicted memberships and retain issues with omitted history', async () => {
  const client: JiraClient = {
    pins: {},
    supports: () => false,
    call: async () => ({
      issues: ['closed', 'future', 'active', undefined].map((state, i) => ({
        key: 'HBR-' + (i + 1),
        fields: { updated, summary: 'Issue', ...(state && {
          customFields: { Sprint: { id: sprintId, value: [{ id: i + 1, state }] } },
        }) },
      })),
    }),
  };
  const { items, coverage } = await jiraRead(source, { ...base, currentSprint: true }, 0, client);
  assert.deepEqual(items.map((i) => i.where), ['HBR-3', 'HBR-4']);
  assert.equal(items[0].jira?.sprint?.id, '3');
  assert.match(coverage ?? '', /sprint memberships/);
  assert.equal(issueMetadata({ sprint: [{ id: 45, state: 'active' }] }, base, {}, sprints[0]).sprint, undefined);
});

test('independent sprint reads use site field IDs, keep one active copy and verify empty estimates by timestamp', async () => {
  const scopes: string[] = [];
  const client: JiraClient = {
    pins: {},
    supports: () => true,
    call: async (name, args) => {
      if (name === 'atlassian.executeRead') {
        assert.equal(args.name, 'getJiraIssueTypeMetaWithFields');
        return {
          fields: [
            { fieldId: pointsId, ...metadata },
            { fieldId: sprintId, name: 'Sprint' },
          ],
        };
      }
      assert.equal(name, search);
      const jql = String(args.jql);
      if (jql.includes('IS EMPTY')) {
        assert.match(jql, /cf\[531\] IS EMPTY/);
        return {
          issues: [
            { key: 'HBR-9', fields: { updated } },
            { key: 'HBR-10', fields: { updated: new Date(at - 500).toISOString() } },
          ],
        };
      }
      assert.match(jql, /parent in \("HBR-2"\)/);
      if (args.maxResults === 8)
        return { issues: [{ key: 'HBR-9', fields: { issuetype: { id: '10', name: 'Story' } } }] };
      assert.ok((args.fields as string[]).includes(pointsId));
      scopes.push(jql);
      const first = jql.includes('sprint = 32');
      return {
        issues: {
          nodes: (first ? [9, 10] : [9, 11]).map((n) => ({
            key: 'HBR-' + n,
            fields: {
              updated,
              summary: 'Task ' + n,
              parent: { key: 'HBR-2', fields: { summary: 'Ship' } },
              customFields: {
                Sprint: {
                  id: sprintId,
                  value: [
                    { ...sprints[0], state: 'closed' },
                    { ...sprints[1], state: 'active' },
                  ],
                },
                ...(n === 11 && { 'Story point estimate': { id: pointsId, value: 0 } }),
              },
            },
          })),
        },
      };
    },
  };
  const { items } = await jiraRead(source, jiraScope({ ...base, sprints, epics, allDates: true }), Date.now(), client);
  assert.equal(scopes.length, 2);
  assert.equal(items.length, 3);
  assert.equal(items[0].jira?.sprint?.id, '45');
  assert.equal(items[0].jira?.points, null);
  assert.equal(items[1].jira?.points, undefined);
  assert.equal(items[2].jira?.points, 0);
});

function fixture() {
  const writes: Record<string, unknown>[] = [];
  const fields: Record<string, unknown> = { updated, assignee: null, [pointsId]: null };
  const client: JiraClient = {
    pins: { [edit]: 'pin', [me]: 'account' },
    supports: () => true,
    call: async (name, args) => {
      if (name === me) return { accountId: 'me-9' };
      if (name === get)
        return {
          issues: {
            nodes: [
              {
                key: 'HBR-9',
                fields,
                editmeta: { fields: { [pointsId]: metadata, assignee: { operations: ['set'] } } },
              },
            ],
          },
        };
      assert.equal(name, edit);
      writes.push(args);
      if (args.assignee) fields.assignee = { accountId: 'me-9' };
      else fields[pointsId] = (args.fields as { value: number }[])[0].value;
      return {};
    },
  };
  return { client, fields, writes };
}

test('only confirmed one-field updates use the verified issue and signed-in user, then read back', async () => {
  const { client, writes } = fixture();
  assert.deepEqual(await jiraAction(client, base, issue), { assign: true, points: true });
  assert.equal(writes.length, 0);
  await jiraAction(client, base, issue, { action: 'points', points: 0 }, () => true);
  await jiraAction(client, base, issue, parseChange({ action: 'assign', user: 'someone-else' }), () => true);
  assert.deepEqual(writes, [
    { cloudId: base.site, issueIdOrKey: 'HBR-9', fields: [{ id: pointsId, value: 0 }] },
    { cloudId: base.site, issueIdOrKey: 'HBR-9', assignee: { id: 'me-9' } },
  ]);
  assert.deepEqual(await jiraAction(client, base, issue), { assign: false, points: false });
});

test('Jira refuses stale, occupied, unavailable or unconfirmed fields without sending edits', async () => {
  const { client, fields, writes } = fixture();
  const assign = { action: 'assign' as const };
  await assert.rejects(jiraAction(client, base, issue, assign, () => false));
  await assert.rejects(jiraAction(client, base, { ...issue, at: at - 1 }, assign, () => true));
  await assert.rejects(jiraAction(client, base, { ...issue, where: 'HBR-99' }, assign, () => true));
  fields.assignee = { accountId: 'someone' };
  await assert.rejects(jiraAction(client, base, issue, assign, () => true));
  fields[pointsId] = 0;
  await assert.rejects(jiraAction(client, base, issue, { action: 'points', points: 1 }, () => true));
  delete client.pins[edit];
  assert.deepEqual(await jiraAction(client, base, issue), { assign: false, points: false });
  for (const action of [
    { action: 'move' },
    { action: 'points', points: -1 },
    { action: 'points', points: '3' },
    { action: 'points', points: Infinity },
  ])
    assert.throws(() => parseChange(action));
  assert.equal(writes.length, 0);
});

test('a sprint rollover invalidates a cached action even when the issue timestamp did not change', async () => {
  const { client, writes } = fixture();
  const original = client.call;
  const scope = { ...base, currentSprint: true, epics };
  const cached = { ...issue, jira: { ...issue.jira, sprint: sprints[0] } };
  const checks: string[] = [];
  client.call = async (name, args) => {
    if (name !== search) return original(name, args);
    checks.push(String(args.jql));
    const state = checks.length === 2 ? 'closed' : 'active';
    return { issues: checks.length === 1 ? [] : [{
      key: issue.where, fields: { updated, sprint: [{ ...sprints[0], state }] },
    }] };
  };
  const assign = () => jiraAction(client, scope, cached, { action: 'assign' }, () => true);
  await assert.rejects(assign(), /scope/);
  await assert.rejects(assign(), /scope/);
  assert.equal(writes.length, 0);
  await assign();
  assert.equal(writes.length, 1);
  assert.match(checks[0], /sprint in openSprints\(\).*parent in \("HBR-2"\).*key = "HBR-9"/);
});

test('pinned sprint edits recheck the displayed sprint and reject a conflicting parent', async () => {
  const { client, writes } = fixture();
  const original = client.call;
  const scope = jiraScope({ ...base, sprints, epics });
  const cached = { ...issue, jira: { ...issue.jira, sprint: sprints[1] } };
  let parent = 'HBR-1';
  client.call = async (name, args) => {
    if (name !== search) return original(name, args);
    assert.match(String(args.jql), /sprint = 45 AND .*key = "HBR-9"/);
    return { issues: [{ key: issue.where, fields: { updated, parent: { key: parent } } }] };
  };
  const estimate = () => jiraAction(client, scope, cached, { action: 'points', points: 3 }, () => true);
  await assert.rejects(estimate(), /scope/);
  assert.equal(writes.length, 0);
  parent = 'HBR-2';
  await estimate();
  assert.equal(writes.length, 1);
});

test('inbox renders flat separated sprint lists with one heading per ID and a real zero', async (t) => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { IssueLine, groupedRows } = await import('../ui/src/views/JiraFollow');
  const items = [issue, { ...issue, id: 'two' }, { ...issue, id: 'third' }].map((v, n) => ({
    ...v,
    jira: { sprint: sprints[n % 2], points: n === 0 ? null : n === 1 ? 0 : undefined },
  }));
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      groupedRows(items, (item) => createElement(IssueLine, { key: item.id, item })),
    ),
  );
  assert.equal(html.split('class="jira-group"').length - 1, 2);
  assert.match(html, /No estimate/);
  assert.match(html, /0 SP/);
  assert.match(html, /SP unavailable/);
});

test('unverified writes never report success or retry the edit', async () => {
  const { client } = fixture();
  const original = client.call;
  let attempts = 0;
  client.call = async (name, args) => {
    if (name === edit) {
      attempts++;
      return {};
    }
    return original(name, args);
  };
  await assert.rejects(
    jiraAction(client, base, issue, { action: 'points', points: 2 }, () => true),
    /verify/,
  );
  assert.equal(attempts, 1);
});
