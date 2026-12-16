// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { previewTracker } from '../src/core/work/trackers';
import { jiraTracker } from '../src/core/work/trackers/jira';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { populationOf } from '../src/core/work/population';
import type { Project } from '../src/core/types';
import type { TrackerConfig, TrackerContext } from '../src/core/work/trackers/types';

// These fixtures model Atlassian's documented levels (Epic1, standard0, Subtask-1)
// and enhanced search nextPageToken/isLast. They never connect to a real Jira.
// https://support.atlassian.com/jira-cloud-administration/docs/configure-the-issue-type-hierarchy
// https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
interface Issue { key: string; fields: Record<string, any> }
const issue = (key: string, fields: Record<string, unknown> = {}): Issue => {
  const project = key.split('-')[0];
  return { key, fields: { summary: `Fixture ${key}`, project: { id: `project-${project}`, key: project, name: `Project ${project}` }, issuetype: { id: '10001', name: 'Story', hierarchyLevel: 0 }, status: { name: 'To do', statusCategory: { key: 'new' } }, resolution: null, issuelinks: [], subtasks: [], updated: '2026-11-16T12:00:00Z', ...fields } };
};
const epic = (key: string, fields: Record<string, unknown> = {}) => issue(key, { issuetype: { id: '10000', name: 'Epic', hierarchyLevel: 1 }, ...fields });
const child = (key: string, parent: string, fields: Record<string, unknown> = {}) => issue(key, { parent: { key: parent }, ...fields });
const done = { status: { name: 'Done', statusCategory: { key: 'done' } }, resolution: { name: 'Done' }, resolutiondate: '2026-11-15T12:00:00Z' };
const dropped = { status: { name: 'Cancelled', statusCategory: { key: 'done' } }, resolution: { name: 'Cancelled' }, resolutiondate: '2026-11-15T12:00:00Z' };
const fieldDefs = [{ id: 'customfield_10016', name: 'Story Points' }];
const typeDefs = [{ id: '10000', name: 'Epic', hierarchyLevel: 1 }, { id: '20000', name: 'Initiative', hierarchyLevel: 2 }, { id: '10001', name: 'Story', hierarchyLevel: 0 }, { id: '10002', name: 'Subtask', hierarchyLevel: -1 }];

type Reply = { status?: number; body: unknown; location?: string };
interface Request { method: string; url: string; body?: any; auth?: string }
async function mockJira(t: TestContext, handler: (request: Request) => Reply) {
  const requests: Request[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => raw += chunk).on('end', () => {
      const request = { method: req.method ?? '', url: req.url ?? '', body: raw ? JSON.parse(raw) : undefined, auth: req.headers.authorization };
      requests.push(request);
      try {
        const reply = handler(request);
        res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...(reply.location ? { location: reply.location } : {}) });
        res.end(JSON.stringify(reply.body));
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ errorMessages: [String(error)] }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const warnings: string[] = [];
  const context = (config: Partial<TrackerConfig> = {}): TrackerContext => ({ project: { id: 'fixture-local-project' } as Project, baseSha: '', open: [], settings: DEFAULT_SETTINGS, config: jiraTracker.validate!({ enabled: true, site, email: 'fixture@example.test', projects: 'AE, OPS', ...config }), secret: 'fixture-only-not-a-token', warn: (message) => warnings.push(message) });
  return { site, requests, warnings, context };
}

function forest(roots: Issue[], descendants: Map<string, Issue[]>, fields = fieldDefs, types: { id: string; name: string; hierarchyLevel?: number; subtask?: boolean }[] = typeDefs, standard: Issue[] = []) {
  return (request: Request): Reply => {
    if (request.url.endsWith('/field')) return { body: fields };
    if (request.url.endsWith('/issuetype')) return { body: types };
    if (!request.url.endsWith('/search/jql') && !request.url.endsWith('/search')) throw new Error(`Unexpected route ${request.url}`);
    const jql = String(request.body.jql);
    const issues = jql.startsWith('project in ') ? roots : jql.startsWith('issuetype in ') ? standard : (jql.match(/ in \(([^)]+)\)/)?.[1].split(',').flatMap((key) => descendants.get(key.trim()) ?? []) ?? []);
    return { body: request.url.endsWith('/search/jql') ? { issues, isLast: true } : { issues, total: issues.length } };
  };
}

const count = (features: Awaited<ReturnType<typeof jiraTracker.collect>>) => populationOf(features.map((feature) => ({ ...feature, tracker: 'jira' })));

test('Jira: two project keys under one initiative share stable group identity without duplicating work', async (t) => {
  let label = 'Shared platform';
  const parent = () => ({ key: 'ORG-1', id: 'initiative-1', fields: { summary: label } });
  const rows = () => [epic('AE-100', { parent: parent() }), epic('OPS-100', { parent: parent(), issuetype: { id: '10007', name: 'Capability', hierarchyLevel: 1 } })];
  const descendants = new Map([['AE-100', [child('AE-101', 'AE-100')]], ['OPS-100', [child('OPS-101', 'OPS-100')]]]);
  const base = forest([], descendants, fieldDefs, [...typeDefs, { id: '10007', name: 'Capability', hierarchyLevel: 1 }]);
  const mock = await mockJira(t, (request) => forest(rows(), descendants, fieldDefs, [...typeDefs, { id: '10007', name: 'Capability', hierarchyLevel: 1 }])(request));
  const features = await jiraTracker.collect(mock.context());
  assert.equal(features.length, 2);
  assert.equal(features[0].areaId, features[1].areaId);
  assert.equal(features[0].area, 'Shared platform');
  assert.equal(count(features).counts.total, 2);
  assert.equal(count(features).capacityGroups.length, 2, 'a shared initiative does not imply shared team capacity');
  const rootQuery = mock.requests.find((r) => String(r.body?.jql).startsWith('project in '))!.body.jql;
  assert.match(rootQuery, /^project in \(AE,OPS\) AND issuetype in \("10000","10007"\)/);
  assert.ok(!rootQuery.includes('"20000"'), 'automatic feature roots use level1 rather than hardcoding names');
  label = 'Renamed platform';
  const renamed = await jiraTracker.collect(mock.context());
  assert.equal(renamed[0].areaId, features[0].areaId);
  assert.equal(renamed[0].area, 'Renamed platform');
  assert.ok(mock.requests.every((r) => r.method === 'GET' || (r.method === 'POST' && /\/search(?:\/jql)?$/.test(r.url))));
  assert.ok(mock.requests.every((r) => r.auth === `Basic ${Buffer.from('fixture@example.test:fixture-only-not-a-token').toString('base64')}`));
  void base;
});

test('Jira: custom Initiative → Epic → Story → Subtask supports standard or leaf counting without containers', async (t) => {
  const roots = [issue('AE-1', { issuetype: { id: '20000', name: 'Initiative', hierarchyLevel: 2 } })];
  const descendants = new Map([
    ['AE-1', [child('AE-2', 'AE-1', { issuetype: { id: '10000', name: 'Epic', hierarchyLevel: 1 } })]],
    ['AE-2', [child('AE-3', 'AE-2', { subtasks: [{ key: 'AE-4' }], customfield_10016: 5 })]],
    ['AE-3', [child('AE-4', 'AE-3', { issuetype: { id: '10002', name: 'Subtask', hierarchyLevel: -1, subtask: true }, customfield_10016: 2 })]],
  ]);
  const mock = await mockJira(t, forest(roots, descendants));
  const standard = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Initiative', countMode: 'standard' }));
  assert.deepEqual(standard[0].tickets.filter((ticket) => !ticket.container).map((ticket) => ticket.id), ['AE-3']);
  assert.equal(count(standard).counts.total, 1);
  const leaves = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Initiative', countMode: 'leaves' }));
  assert.deepEqual(leaves[0].tickets.filter((ticket) => !ticket.container).map((ticket) => ticket.id), ['AE-4']);
  assert.equal(count(leaves).counts.total, 1);
  assert.equal(leaves[0].scopeComplete, true);
  assert.ok(mock.requests.filter((r) => r.body?.jql).every((r) => r.body.jql.includes('Initiative') || r.body.jql.startsWith('parent in ') || r.body.jql.startsWith('issuetype in ("10001") AND project in (AE)')));
});

test('Jira: zero stays zero, unknown estimates stay unknown, and project estimate scales stay separate', async (t) => {
  const fields = [...fieldDefs, { id: 'customfield_10026', name: 'Story point estimate' }];
  const roots = [epic('AE-1'), epic('OPS-1')];
  const descendants = new Map([['AE-1', [child('AE-2', 'AE-1', { customfield_10016: 0 }), child('AE-3', 'AE-1')]], ['OPS-1', [child('OPS-2', 'OPS-1', { customfield_10026: 8.5 })]]]);
  const mock = await mockJira(t, forest(roots, descendants, fields));
  const mapped = await jiraTracker.collect(mock.context({ featureTypes: 'Epic', estimateFields: 'AE=customfield_10016, OPS=customfield_10026' }));
  assert.equal(mapped[0].tickets[0].sp, 0);
  assert.equal(mapped[0].tickets[1].sp, undefined);
  assert.equal(mapped[1].tickets[0].sp, 8.5);
  assert.notEqual(mapped[0].tickets[0].estimateUnit, mapped[1].tickets[0].estimateUnit);
  assert.equal(count(mapped).estimates.total, undefined);
  assert.equal(count(mapped).estimates.mixed, true);
  assert.equal(count(mapped).estimates.missing, 1);
  const automatic = await jiraTracker.collect(mock.context({ featureTypes: 'Epic' }));
  assert.deepEqual(automatic.map((feature) => feature.tickets.map(({ sp, estimateField }) => [sp, estimateField])), [
    [[0, { id: 'customfield_10016', label: 'Story Points', unit: 'points' }], [undefined, { id: 'customfield_10016', label: 'Story Points', unit: 'points' }]],
    [[8.5, { id: 'customfield_10026', label: 'Story point estimate', unit: 'points' }]],
  ]);
  assert.equal(count(automatic).estimates.mixed, true);
  assert.equal(count(automatic).estimates.missing, 1);
  assert.ok(!mock.warnings.some((message) => /several story-point fields/.test(message)));
});

test('Jira: competing counted fields stay unknown only for that project, and explicit overrides win', async (t) => {
  const fields = [...fieldDefs, { id: 'customfield_10026', name: 'Story point estimate' }];
  const roots = [epic('AE-1'), epic('OPS-1')];
  const descendants = new Map([
    ['AE-1', [child('AE-2', 'AE-1', { customfield_10016: 3 }), child('AE-3', 'AE-1', { customfield_10026: 3 })]],
    ['OPS-1', [child('OPS-2', 'OPS-1', { customfield_10026: 5 })]],
  ]);
  const mock = await mockJira(t, forest(roots, descendants, fields));
  const automatic = await jiraTracker.collect(mock.context({ featureTypes: 'Epic' }));
  assert.deepEqual(automatic.map((feature) => feature.tickets.map((ticket) => ticket.sp)), [[undefined, undefined], [5]]);
  assert.ok(automatic[0].warnings?.some((message) => /AE has values in several story-point fields/.test(message)));
  assert.ok(!automatic[1].warnings?.some((message) => /AE has values/.test(message)));
  assert.ok(automatic.every((feature) => feature.scopeComplete === true), 'estimate ambiguity alone does not hide ticket counts');

  const explicit = await jiraTracker.collect(mock.context({ featureTypes: 'Epic', pointsField: 'customfield_10016', estimateFields: 'OPS=customfield_10026' }));
  assert.deepEqual(explicit.map((feature) => feature.tickets.map((ticket) => ticket.sp)), [[3, undefined], [5]]);
});

test('Jira: each collection re-reads estimate metadata, ticket updates and the selected release population', async (t) => {
  const version = [{ id: '5' }];
  const roots = [epic('AE-1', { customfield_10026: 100 })];
  let fields = [{ id: 'customfield_90012', name: 'Story points adjustment', schema: { type: 'number' } }];
  let updated = false;
  const mock = await mockJira(t, (request) => {
    if (request.url.endsWith('/versions')) return { body: [{ id: '5', name: 'Target release' }, { id: '6', name: 'Future release' }] };
    const issues = [
      child('AE-2', 'AE-1', { fixVersions: version, customfield_10016: updated ? 1.5 : undefined, customfield_90012: 40, ...(updated ? { ...done, updated: '2026-11-17T18:25:00Z' } : {}) }),
      child('AE-3', 'AE-1', { ...dropped, fixVersions: version, customfield_10026: 42 }),
      child('AE-4', 'AE-1', { fixVersions: [{ id: '6' }], customfield_10026: 99 }),
    ];
    return forest(roots, new Map([['AE-1', issues]]), fields)(request);
  });
  const ctx = mock.context({ projects: 'AE', releaseVersions: 'AE=5' });
  const before = await jiraTracker.collect(ctx);
  assert.deepEqual(before[0].tickets.map((ticket) => [ticket.id, ticket.sp]), [['AE-2', undefined], ['AE-3', undefined]]);
  assert.equal(count(before).counts.done, 0);

  fields = [...fields, ...fieldDefs.map((field) => ({ ...field, schema: { type: 'number' } })), { id: 'customfield_10026', name: 'Story point estimate', schema: { type: 'number' } }];
  updated = true;
  const after = await jiraTracker.collect(ctx);
  const row = after[0].tickets.find((ticket) => ticket.id === 'AE-2')!;
  assert.equal(row.sp, 1.5);
  assert.equal(row.status, 'done');
  assert.equal(row.updatedAt, Date.parse('2026-11-17T18:25:00Z'));
  assert.equal(count(after).estimates.done, 1.5);
  assert.equal(count(after).counts.remaining, 0);
  assert.equal(mock.requests.filter((request) => request.url.endsWith('/field')).length, 2);
});

test('Jira: multiple custom-field group memberships remain metadata rather than duplicate work', async (t) => {
  let memberships = [{ id: 'g1', value: 'Platform' }, { id: 'g2', value: 'Security' }];
  const descendants = new Map([['AE-1', [child('AE-2', 'AE-1')]]]);
  const mock = await mockJira(t, (request) => forest([epic('AE-1', { customfield_12345: memberships })], descendants)(request));
  const first = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Epic', groupBy: 'field', groupField: 'customfield_12345' }));
  assert.equal(first[0].groups?.length, 2);
  assert.equal(count(first).counts.total, 1);
  memberships = memberships.slice().reverse();
  const reordered = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Epic', groupBy: 'field', groupField: 'customfield_12345' }));
  assert.equal(reordered[0].areaId, first[0].areaId);
});

test('Jira: missing completion dates, cancellation with open children, and overlapping feature roots remain explicit unknowns', async (t) => {
  const roots = [epic('AE-1'), epic('AE-10', dropped), issue('AE-20', { issuetype: { id: '20000', name: 'Initiative', hierarchyLevel: 2 } }), epic('AE-21', { parent: { key: 'AE-20' } })];
  const descendants = new Map([
    ['AE-1', [child('AE-2', 'AE-1', { ...done, resolutiondate: undefined, statuscategorychangedate: undefined }), child('AE-3', 'AE-1', dropped)]],
    ['AE-10', [child('AE-11', 'AE-10')]],
    ['AE-20', [roots[3]]],
    ['AE-21', [child('AE-22', 'AE-21')]],
  ]);
  const mock = await mockJira(t, forest(roots, descendants));
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Epic, Initiative' }));
  const missing = features.find((f) => f.key === 'AE-1')!;
  assert.equal(missing.historyComplete, false);
  assert.ok(missing.warnings?.some((warning) => /missing completion dates/.test(warning)));
  assert.equal(missing.tickets.find((ticket) => ticket.id === 'AE-3')?.status, 'dropped');
  assert.equal(missing.tickets.find((ticket) => ticket.id === 'AE-3')?.doneAt, undefined);
  const cancelled = features.find((f) => f.key === 'AE-10')!;
  assert.equal(cancelled.open, false);
  assert.equal(cancelled.scopeComplete, false);
  assert.ok(cancelled.warnings?.some((warning) => /cancelled while child work remains open/.test(warning)));
  const ancestor = features.find((f) => f.key === 'AE-20')!;
  assert.equal(ancestor.scopeComplete, false);
  assert.ok(ancestor.warnings?.some((warning) => /overlap hierarchy levels/.test(warning)));
  assert.equal(features.filter((f) => f.key === 'AE-20' || f.key === 'AE-21').flatMap((f) => f.tickets).filter((ticket) => ticket.id === 'AE-22').length, 1);
});

test('Jira: repeated page tokens stop promptly and never present truncated roots as complete', async (t) => {
  let pages = 0;
  const root = epic('AE-1');
  const base = forest([root], new Map());
  const mock = await mockJira(t, (request) => {
    if (String(request.body?.jql).startsWith('project in ')) { pages++; return { body: { issues: [root], nextPageToken: 'repeated-token', isLast: false } }; }
    return base(request);
  });
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Epic' }));
  assert.equal(pages, 2);
  assert.equal(features.length, 1, 'duplicate roots from repeated pages do not become duplicate features');
  assert.equal(features[0].scopeComplete, false);
  assert.equal(features[0].historyComplete, false);
  assert.ok(mock.warnings.some((warning) => /feature search reached its limit/.test(warning)));
});

test('Jira: root cap and descendant cap both mark scope incomplete', async (t) => {
  const roots = Array.from({ length: 301 }, (_, i) => epic(`AE-${i + 1}`));
  const base = forest([], new Map());
  const mock = await mockJira(t, (request) => {
    if (String(request.body?.jql).startsWith('project in ')) {
      const start = Number(request.body.nextPageToken || 0);
      return { body: { issues: roots.slice(start, start + 100), nextPageToken: String(start + 100), isLast: false } };
    }
    return base(request);
  });
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: 'Epic' }));
  assert.equal(features.length, 300);
  assert.ok(features.every((f) => f.scopeComplete === false));
  assert.equal(mock.requests.filter((r) => String(r.body?.jql).startsWith('project in ')).length, 3);

  const secondBase = forest([epic('AE-999')], new Map());
  let descendantPages = 0;
  const second = await mockJira(t, (request) => {
    if (String(request.body?.jql).startsWith('parent in ')) {
      const start = Number(request.body.nextPageToken || 0); descendantPages++;
      return { body: { issues: Array.from({ length: 100 }, (_, i) => child(`AE-${200000 + start + i}`, 'AE-999')), nextPageToken: String(start + 100), isLast: false } };
    }
    return secondBase(request);
  });
  const capped = await jiraTracker.collect(second.context({ projects: 'AE', featureTypes: 'Epic' }));
  assert.equal(descendantPages, 50);
  assert.equal(capped[0].tickets.length, 5000);
  assert.equal(capped[0].scopeComplete, false);
  assert.ok(second.warnings.some((warning) => /descendant search reached its limit/.test(warning)));
});

test('Jira Data Center: legacy Epic Link is retained and dependencies ignore self and unrelated links', async (t) => {
  const root = epic('AE-1', { issuetype: { id: '10000', name: 'Epic' } });
  const fields = [...fieldDefs, { id: 'customfield_10008', name: 'Epic Link' }];
  const task = issue('AE-2', { parent: undefined, customfield_10008: 'AE-1', issuetype: { id: '10001', name: 'Task' }, status: { name: 'In progress', statusCategory: { key: 'indeterminate' } }, statuscategorychangedate: '2026-11-12T12:00:00Z', issuelinks: [
    { inwardIssue: { key: 'OPS-3' }, type: { inward: 'is blocked by' } },
    { outwardIssue: { key: 'OPS-4' }, type: { outward: 'depends on' } },
    { inwardIssue: { key: 'AE-2' }, type: { inward: 'is blocked by' } },
    { inwardIssue: { key: 'OPS-99' }, type: { inward: 'relates to' } },
  ] });
  const base = forest([root], new Map([['AE-1', [task]]]), fields);
  const mock = await mockJira(t, base);
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', email: '', featureTypes: 'Epic' }));
  assert.deepEqual(features[0].tickets[0].depends, ['OPS-3', 'OPS-4']);
  assert.equal(features[0].tickets[0].status, 'active');
  assert.equal(features[0].tickets[0].startedAt, Date.parse('2026-11-12T12:00:00Z'));
  assert.ok(mock.requests.some((r) => r.url === '/rest/api/2/search' && r.body.jql.startsWith('"Epic Link" in ')));
  assert.ok(mock.requests.every((r) => r.auth === 'Bearer fixture-only-not-a-token'));
});

test('Jira: config validation rejects unsafe addresses, fields and query fragments; work-type literals are quoted', async (t) => {
  const valid = { enabled: true, site: 'https://jira.example.test/jira/', projects: 'ae, ops' };
  assert.equal(jiraTracker.validate!(valid).site, 'https://jira.example.test/jira');
  assert.equal(jiraTracker.validate!(valid).projects, 'AE, OPS');
  const invalid: Record<string, string>[] = [{ site: 'http://jira.example.test' }, { site: 'https://fixture:password@jira.example.test' }, { site: 'https://jira.example.test?token=fixture' }, { projects: 'AE) OR project=HIDDEN' }, { groupBy: 'invented' }, { countMode: 'everything' }, { groupBy: 'field' }, { groupField: 'customfield_1) OR project=HIDDEN' }, { pointsField: 'customfield_1,summary' }, { parentField: 'customfield_2) OR project=HIDDEN' }, { capacityField: 'Team) OR project=HIDDEN' }, { includeUnparented: 'all' }, { estimateFields: 'AE=customfield_1=wrong' }];
  for (const bad of invalid) assert.throws(() => jiraTracker.validate!({ ...valid, ...bad }), JSON.stringify(bad));
  // An unbalanced fragment can escape the collector's AND (...) wrapper and widen the project scope.
  assert.throws(() => jiraTracker.validate!({ ...valid, jql: 'status = Open) OR project = HIDDEN OR (status = Open' }), /query|JQL|balance|parenthes/i);
  const base = forest([], new Map());
  const mock = await mockJira(t, base);
  const kind = 'Epic") OR project=HIDDEN OR ("Epic';
  await jiraTracker.collect(mock.context({ projects: 'AE', featureTypes: kind, jql: 'labels = platform OR labels = reliability' }));
  const query = mock.requests.find((r) => r.body?.jql)!.body.jql as string;
  assert.ok(query.startsWith(`project in (AE) AND issuetype in (${JSON.stringify(kind)})`));
  assert.ok(query.includes('AND (labels = platform OR labels = reliability)'));
});

test('Jira: redirects never forward the fixture token to a second address', async (t) => {
  const mock = await mockJira(t, () => ({ status: 302, body: {}, location: 'https://unrelated.example.test' }));
  await assert.rejects(jiraTracker.collect(mock.context()), /redirected/);
  assert.equal(mock.requests.length, 1);
});

// Advanced Roadmaps Data Center has two different relationships, rather than
// an arbitrary issue link named "ParentOf": Parent Link above Epic, Epic Link
// from standard work to Epic, and native parent only for subtasks.
// https://confluence.atlassian.com/advancedroadmapsserver/searching-for-issues-using-advanced-roadmaps-details-940678957.html
// https://confluence.atlassian.com/roadmaps-kb/advanced-roadmaps-issue-hierarchy-is-not-respected-1188421037.html
test('Jira Data Center: custom root traverses Parent Link, Epic Link and native subtask parent separately', async (t) => {
  const fields = [...fieldDefs, { id: 'customfield_10008', name: 'Epic Link' }, { id: 'customfield_10009', name: 'Parent Link' }];
  const root = issue('AE-1', { issuetype: { id: '20000', name: 'Initiative', hierarchyLevel: 2 } });
  const middle = epic('AE-2', { customfield_10009: { data: { key: 'AE-1' } }, parent: undefined });
  const task = issue('AE-3', { customfield_10008: 'AE-2', parent: { key: 'IGNORED-1' }, subtasks: [{ key: 'AE-4' }] });
  const subtask = child('AE-4', 'AE-3', { issuetype: { id: '10002', name: 'Subtask', hierarchyLevel: -1, subtask: true } });
  const base = forest([root], new Map(), fields);
  const mock = await mockJira(t, (request) => {
    const jql = String(request.body?.jql ?? '');
    const issues = jql.startsWith('cf[10009] in (AE-1)') ? [middle] : jql.startsWith('"Epic Link" in (AE-2)') ? [task] : jql.startsWith('parent in (AE-3)') ? [subtask] : undefined;
    return issues ? { body: { issues, total: issues.length } } : base(request);
  });
  const standard = await jiraTracker.collect(mock.context({ projects: 'AE', email: '', featureTypes: 'Initiative', includeUnparented: 'no' }));
  assert.deepEqual(standard[0].tickets.filter((row) => !row.container).map((row) => row.id), ['AE-3']);
  assert.equal(standard[0].tickets.find((row) => row.id === 'AE-3')?.parentId, 'AE-2', 'the field used to find the child wins over an unrelated native parent');
  assert.equal(standard[0].scopeComplete, true);
  const leaves = await jiraTracker.collect(mock.context({ projects: 'AE', email: '', featureTypes: 'Initiative', includeUnparented: 'no', countMode: 'leaves' }));
  assert.deepEqual(leaves[0].tickets.filter((row) => !row.container).map((row) => row.id), ['AE-4']);
  assert.equal(count(leaves).counts.total, 1);
  assert.equal(leaves[0].scopeComplete, true);
  assert.ok(mock.requests.filter((r) => r.body?.jql).every((r) => r.body.fields.includes('customfield_10009')));
});

test('Jira Data Center: explicit renamed Parent Link groups epics and overlapping selected roots without duplicate descendants', async (t) => {
  const fields = [...fieldDefs, { id: 'customfield_10008', name: 'Epic Link' }, { id: 'customfield_12000', name: 'Portfolio parent' }];
  const root = issue('AE-1', { issuetype: { id: '20000', name: 'Initiative', hierarchyLevel: 2 } });
  const middle = epic('AE-2', { customfield_12000: 'AE-1', parent: undefined });
  const task = issue('AE-3', { customfield_10008: 'AE-2' });
  const base = forest([root, middle], new Map(), fields);
  const mock = await mockJira(t, (request) => {
    const jql = String(request.body?.jql ?? '');
    const issues = jql.startsWith('cf[12000] in (AE-1)') ? [middle] : jql.startsWith('"Epic Link" in (AE-2)') ? [task] : undefined;
    return issues ? { body: { issues, total: issues.length } } : base(request);
  });
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', email: '', featureTypes: 'Initiative, Epic', parentField: 'customfield_12000', includeUnparented: 'no' }));
  assert.equal(count(features).counts.total, 1);
  assert.equal(features.flatMap((f) => f.tickets).filter((row) => row.id === 'AE-3').length, 1);
  const parent = features.find((f) => f.key === 'AE-1')!;
  const nested = features.find((f) => f.key === 'AE-2')!;
  assert.equal(parent.scopeComplete, false);
  assert.ok(parent.warnings?.some((text) => /overlap hierarchy levels/.test(text)));
  assert.match(nested.areaId!, /parent:AE-1$/);
  assert.equal(nested.scopeComplete, true);
});

test('Jira: projects without epics include only unparented standard work in stable per-project Other work', async (t) => {
  const standard = [issue('AE-1', { customfield_10016: 3 }), issue('OPS-1', done), child('AE-2', 'AE-500'), epic('AE-3'), issue('HIDDEN-1'), issue('AE-4', { customfield_10008: 'AE-600' }), issue('AE-5', { customfield_10009: 'AE-700' }), child('AE-6', 'AE-1', { issuetype: { id: '10002', name: 'Subtask', hierarchyLevel: -1, subtask: true } })];
  const fields = [...fieldDefs, { id: 'customfield_10008', name: 'Epic Link' }, { id: 'customfield_10009', name: 'Parent Link' }];
  const mock = await mockJira(t, forest([], new Map(), fields, typeDefs, standard));
  const features = await jiraTracker.collect(mock.context());
  assert.equal(features.length, 2);
  assert.ok(features.every((f) => /Other work/.test(f.title) && f.scopeComplete === true));
  assert.deepEqual(features.flatMap((f) => f.tickets).map((row) => row.id), ['AE-1', 'OPS-1']);
  assert.equal(count(features).counts.total, 2);
  assert.equal(features[0].tickets[0].sp, 3);
  assert.equal(features[1].open, false);
  assert.notEqual(features[0].id, features[1].id);
  const query = mock.requests.find((r) => String(r.body?.jql).startsWith('issuetype in '))!.body.jql;
  assert.match(query, /^issuetype in \("10001"\) AND project in \(AE,OPS\)/);
  assert.ok(!query.includes('IS EMPTY'), 'native parent JQL does not support the IS operator');
  const again = await jiraTracker.collect(mock.context());
  assert.deepEqual(again.map((f) => f.id), features.map((f) => f.id));
});

test('Jira: Other work keeps root descendants separate, supports leaves, and obeys the opt-out and JQL guard', async (t) => {
  const root = epic('AE-100');
  const linked = child('AE-101', 'AE-100');
  const orphan = issue('AE-1', { subtasks: [{ key: 'AE-2' }] });
  const subtask = child('AE-2', 'AE-1', { issuetype: { id: '10002', name: 'Subtask', hierarchyLevel: -1, subtask: true } });
  const mock = await mockJira(t, forest([root], new Map([['AE-100', [linked]], ['AE-1', [subtask]]]), fieldDefs, typeDefs, [linked, orphan]));
  const standard = await jiraTracker.collect(mock.context({ projects: 'AE' }));
  assert.equal(count(standard).counts.total, 2);
  assert.deepEqual(standard.flatMap((f) => f.tickets).filter((row) => !row.container).map((row) => row.id), ['AE-101', 'AE-1']);
  const leaf = await jiraTracker.collect(mock.context({ projects: 'AE', countMode: 'leaves' }));
  assert.deepEqual(leaf.flatMap((f) => f.tickets).filter((row) => !row.container).map((row) => row.id), ['AE-101', 'AE-2']);
  assert.equal(count(leaf).counts.total, 2);
  const before = mock.requests.length;
  const off = await jiraTracker.collect(mock.context({ projects: 'AE', includeUnparented: 'no' }));
  assert.equal(off.length, 1);
  assert.equal(count(off).counts.total, 1);
  assert.ok(!mock.requests.slice(before).some((r) => String(r.body?.jql).startsWith('issuetype in ')));
  await jiraTracker.collect(mock.context({ projects: 'AE', jql: 'labels = platform OR labels = reliability' }));
  const filtered = mock.requests.filter((r) => String(r.body?.jql).startsWith('issuetype in ')).at(-1)!.body.jql;
  assert.ok(filtered.includes('AND project in (AE) AND (labels = platform OR labels = reliability)'));
  assert.ok(mock.warnings.some((text) => /applied to feature roots and directly to unparented/.test(text)));
});

test('Jira: unverified standard types and unavailable higher relationships stay incomplete', async (t) => {
  const types = [...typeDefs, { id: '555', name: 'Unmapped custom type' }];
  const root = issue('AE-1', { issuetype: { id: '20000', name: 'Initiative', hierarchyLevel: 2 } });
  const mock = await mockJira(t, forest([root], new Map(), fieldDefs, types, [issue('AE-2', { issuetype: { id: '555', name: 'Unmapped custom type' } })]));
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', email: '', featureTypes: 'Initiative' }));
  assert.equal(features.length, 1, 'an unknown container must not become standard work');
  assert.equal(features[0].scopeComplete, false);
  assert.equal(features[0].historyComplete, false);
  assert.ok(mock.warnings.some((text) => /do not expose their hierarchy level/.test(text)));
  assert.ok(mock.warnings.some((text) => /no readable Parent Link/.test(text)));
});

test('Jira: one project can keep separate team capacity and estimate scales, with unknown team assignments withholding dates', async (t) => {
  const teamField = 'customfield_14000';
  const task = (key: string, team: unknown) => child(key, 'AE-1', { [teamField]: team, customfield_10016: 5 });
  const descendants = new Map([['AE-1', [task('AE-2', { id: 'platform-id', name: 'Platform' }), task('AE-3', { id: 'mobile-id', name: 'Mobile' })]]]);
  const mock = await mockJira(t, forest([epic('AE-1')], descendants));
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', capacityField: teamField, includeUnparented: 'no' }));
  assert.equal(count(features).counts.total, 2);
  assert.equal(count(features).capacityGroups.length, 2);
  assert.equal(count(features).estimates.mixed, true, 'two team point scales are not silently added');
  assert.notEqual(features[0].tickets[0].estimateUnit, features[0].tickets[1].estimateUnit);
  assert.equal(features[0].historyComplete, true);
  assert.ok(mock.requests.filter((r) => r.body?.jql).every((r) => r.body.fields.includes(teamField)));
  const stable = features[0].tickets[0].capacityGroup;
  descendants.set('AE-1', [task('AE-2', { id: 'platform-id', name: 'Renamed platform' }), task('AE-3', [{ id: 'platform-id', name: 'Platform' }, { id: 'mobile-id', name: 'Mobile' }]), task('AE-4', undefined)]);
  const unknown = await jiraTracker.collect(mock.context({ projects: 'AE', capacityField: teamField, includeUnparented: 'no' }));
  assert.equal(unknown[0].tickets[0].capacityGroup, stable, 'renaming a team does not change its identity');
  assert.equal(unknown[0].scopeComplete, true, 'known ticket counts stay visible');
  assert.equal(unknown[0].historyComplete, false);
  assert.ok(unknown[0].warnings?.some((text) => /Team capacity is unknown/.test(text)));
  const fallback = await jiraTracker.collect(mock.context({ projects: 'AE', includeUnparented: 'no' }));
  assert.equal(count(fallback).capacityGroups.length, 1, 'blank keeps the documented per-project capacity assumption');
});

test('Jira: a truncated standard-work search with no visible rows is an incomplete source, not a complete empty project', async (t) => {
  const base = forest([], new Map());
  const mock = await mockJira(t, (request) => String(request.body?.jql).startsWith('issuetype in ') ? { body: { issues: [], isLast: false } } : base(request));
  await assert.rejects(jiraTracker.collect(mock.context({ projects: 'AE' })), /scope is incomplete.*standard-work search reached its limit/i);
});

test('Jira release scope: project-owned version IDs select the same work/history while keeping unversioned ancestor containers and Other work', async (t) => {
  const roots = [epic('AE-1'), epic('OPS-1')];
  const descendants = new Map([
    ['AE-1', [child('AE-2', 'AE-1', { ...done, fixVersions: [{ id: '7' }] }), child('AE-3', 'AE-1', { ...done, fixVersions: [{ id: '8' }] })]],
    ['OPS-1', [child('OPS-2', 'OPS-1', { fixVersions: [{ id: '9' }] }), child('OPS-3', 'OPS-1', { fixVersions: [{ id: '10' }] })]],
  ]);
  const standard = [issue('AE-4', { fixVersions: [{ id: '7' }] }), issue('AE-5', { fixVersions: [{ id: '8' }] }), issue('OPS-4', { fixVersions: [{ id: '10' }] })];
  const base = forest(roots, descendants, fieldDefs, typeDefs, standard);
  const mock = await mockJira(t, (request) => request.url.endsWith('/AE/versions') ? { body: [{ id: '7', name: 'AE v1' }, { id: '8', name: 'AE v2' }] } : request.url.endsWith('/OPS/versions') ? { body: [{ id: '9', name: 'OPS v1' }, { id: '10', name: 'OPS v2' }] } : base(request));
  const features = await jiraTracker.collect(mock.context({ releaseVersions: 'AE=7, OPS=9' }));
  assert.deepEqual(features.map((f) => f.key), ['AE-1', 'OPS-1', 'AE-OTHER']);
  assert.deepEqual(features.flatMap((f) => f.tickets).map((ticket) => ticket.id), ['AE-2', 'OPS-2', 'AE-4']);
  assert.equal(count(features).counts.total, 3);
  assert.equal(count(features).counts.done, 1, 'excluded-version completions do not supply release throughput');
  assert.ok(features.every((f) => f.scopeComplete === true && f.historyComplete === true));
  assert.ok(mock.requests.filter((r) => r.body?.jql).every((r) => !r.body.jql.includes('fixVersion')), 'the feature root is not filtered by a version that may live only on its stories');
  const narrowed = await jiraTracker.collect(mock.context({ releaseVersions: 'AE=7|8' }));
  assert.ok(narrowed.every((f) => !f.key.startsWith('OPS')));
  assert.ok(mock.warnings.some((text) => /excludes configured projects.*OPS/.test(text)));
});

test('Jira release scope: leaves retain ancestor context, never turn an excluded child’s parent into counted work, and keep external blockers explicit', async (t) => {
  const roots = [epic('AE-1')];
  const descendants = new Map([
    ['AE-1', [child('AE-2', 'AE-1', { fixVersions: [{ id: '8' }], subtasks: [{ key: 'AE-3' }] }), child('AE-4', 'AE-1', { fixVersions: [{ id: '8' }] }), child('AE-5', 'AE-1', { fixVersions: [{ id: '7' }], subtasks: [{ key: 'AE-6' }] })]],
    ['AE-2', [child('AE-3', 'AE-2', { fixVersions: [{ id: '7' }], issuetype: { id: '10002', name: 'Subtask', hierarchyLevel: -1, subtask: true }, issuelinks: [{ inwardIssue: { key: 'AE-4' }, type: { inward: 'is blocked by' } }] })]],
    ['AE-5', [child('AE-6', 'AE-5', { fixVersions: [{ id: '8' }], issuetype: { id: '10002', name: 'Subtask', hierarchyLevel: -1, subtask: true } })]],
  ]);
  const base = forest(roots, descendants);
  const mock = await mockJira(t, (request) => request.url.endsWith('/versions') ? { body: [{ id: '7', name: 'v1' }, { id: '8', name: 'v2' }] } : base(request));
  const features = await jiraTracker.collect(mock.context({ projects: 'AE', countMode: 'leaves', releaseVersions: 'AE=7' }));
  assert.deepEqual(features[0].tickets.map((t) => [t.id, t.container]), [['AE-2', true], ['AE-3', false]]);
  assert.equal(count(features).counts.total, 1);
  assert.deepEqual(features[0].tickets[1].depends, ['AE-4']);
  assert.equal(features[0].scopeComplete, true);
  assert.equal(features[0].historyComplete, false);
  assert.ok(features[0].warnings?.some((text) => /outside the selected release scope.*AE-4/.test(text)));
});

test('Jira release scope: foreign project mappings or version IDs cannot silently broaden the scope', async (t) => {
  const mock = await mockJira(t, (request) => request.url.endsWith('/versions') ? { body: [{ id: '7', name: 'AE version' }] } : forest([], new Map())(request));
  assert.throws(() => mock.context({ projects: 'AE', releaseVersions: 'OPS=9' }), /configured project/);
  assert.throws(() => mock.context({ projects: 'AE', releaseVersions: 'AE=7 OR project=HIDDEN' }), /Release versions/);
  await assert.rejects(jiraTracker.collect(mock.context({ projects: 'AE', releaseVersions: 'AE=9' })), /does not belong to Jira project AE/);
  assert.ok(!mock.requests.some((r) => r.method === 'POST'), 'foreign versions are rejected before searches');
});

test('Jira scope preview reconciles completed work and estimate scales only from selected project keys', async (t) => {
  const children = [
    child('AE-1','AE-100',{...done,customfield_10016:2.5}),
    child('AE-2','AE-100',{customfield_10016:0}),
    child('AE-3','AE-100'),
    child('OPS-3','AE-100',{customfield_10016:8}),
    child('AE-4','AE-100',{...dropped,customfield_10016:21}),
    child('OTHER-1','AE-100',{...done,customfield_10016:100}),
  ];
  const mock = await mockJira(t, forest([epic('AE-100'), epic('OTHER-100')],new Map([['AE-100',children]])));
  const ctx = mock.context({includeUnparented:'no'});
  const selected = await previewTracker('jira',ctx,undefined,ctx.config,'fixture');
  assert.equal(selected.features,1);
  assert.equal(selected.tickets,5);
  assert.equal(selected.checked?.remaining,3);
  assert.equal(selected.checked?.done,1);
  assert.equal(selected.checked?.dropped,1);
  assert.equal(selected.checked?.estimated,3);
  assert.equal(selected.checked?.estimable,4);
  assert.deepEqual(selected.checked?.scales.map(s=>[s.example,s.done,s.left]),[['AE-1',2.5,0],['OPS-3',0,8]]);
  assert.deepEqual(selected.sample[0].examples.map(t=>[t.key,t.estimate]),[['AE-1',2.5],['AE-2',0],['AE-3',undefined],['OPS-3',8],['AE-4',21]]);
  const narrower = await previewTracker('jira',ctx,undefined,{...ctx.config,projects:'AE'},'fixture');
  assert.equal(narrower.tickets,4);
  assert.equal(narrower.checked?.scales.length,1);
  assert.ok(mock.requests.filter(r=>r.body?.jql.startsWith('parent in')).every(r=>r.body.jql.includes(' AND project in (')));
});

test('Jira keeps the original category for custom review, waiting and discarded work', async t => {
  const custom = (n: number, label: string, category?: string) => child('AE-' + n, 'AE-1', {
    status: { name: label, statusCategory: category ? { key: category } : undefined },
  });
  const mock = await mockJira(t, forest([epic('AE-1')], new Map([['AE-1', [
    custom(2, 'In QA', 'indeterminate'), custom(3, 'Waiting for approval', 'new'),
    custom(4, 'Cancelled', 'done'), custom(5, 'Intake'),
  ]]])));
  const [feature] = await jiraTracker.collect(mock.context({ featureTypes: 'Epic' }));
  assert.deepEqual(feature.tickets.map(t => [t.rawStatus, t.jiraStatusCategory, t.status]), [
    ['In QA','indeterminate','review'], ['Waiting for approval','new','blocked'],
    ['Cancelled','done','dropped'], ['Intake',undefined,'todo'],
  ]);
});

test('Jira dependency directions support custom types and exclude reversed and related links', async t => {
  const type = {id:'10040', name:'Entrega', inward:'necesita', outward:'habilita'};
  const links = [
    {type, inwardIssue:{key:'AE-10'}}, {type, outwardIssue:{key:'AE-20'}},
    {type:{id:'1',inward:'is blocked by',outward:'blocks'},inwardIssue:{key:'AE-30'}},
    {type:{id:'2',inward:'relates to'},inwardIssue:{key:'AE-40'}},
    {type:{id:'3',outward:'depends on'},outwardIssue:{key:'AE-50'}},
    {type:{id:'4',inward:'is not blocked by'},inwardIssue:{key:'AE-60'}},
  ];
  const mock = await mockJira(t, forest([epic('AE-1', {issuelinks:links})], new Map([['AE-1',[child('AE-2','AE-1',{issuelinks:links})]]])));
  const config = {projects:'AE', dependencySides:'10040=inward'};
  const [f] = await jiraTracker.collect(mock.context(config));
  assert.deepEqual(f.tickets[0].depends, ['AE-10','AE-30','AE-50']);
  assert.deepEqual(f.dependsOn, ['jira:AE-10','jira:AE-30','jira:AE-50']);
  assert.throws(() => jiraTracker.validate!({...mock.context(config).config,dependencySides:'10040=maybe'}), /link type/);
});

test('Jira distinguishes an omitted link field from a verified empty array', async t => {
  const mock = await mockJira(t, forest([epic('AE-1'),epic('AE-3')], new Map([
    ['AE-1',[child('AE-2','AE-1',{issuelinks:undefined})]],
    ['AE-3',[child('AE-4','AE-3')]],
  ])));
  const features = await jiraTracker.collect(mock.context({projects:'AE'}));
  assert.equal(features.find(f=>f.key==='AE-1')!.dependencyLinksIncomplete,true);
  assert.equal(features.find(f=>f.key==='AE-3')!.dependencyLinksIncomplete,undefined);
});

test('Jira focus keeps a selected higher parent, filters counted descendants and follows the active sprint on refresh', async t => {
  const a = issue('AE-1', { issuetype: typeDefs[1] });
  const e = epic('AE-2', { parent: { key: a.key } });
  const first = child('AE-3', e.key, { customfield_10016: 0 });
  const next = child('AE-4', e.key, { customfield_10016: 5, ...done });
  const source = forest([a, epic('AE-99')], new Map([[a.key, [e]], [e.key, [first, next]]]));
  let current = [first];
  const mock = await mockJira(t, r => {
    const q = r.body?.jql ?? '';
    if (q.includes('sprint in ')) return { body: { issues: q.includes('openSprints()') ? current : [next], isLast: true } };
    return source(r);
  });
  const ctx = mock.context({ featureKeys: 'ae-1', periods: 'current' });
  const initial = await jiraTracker.collect(ctx);
  assert.deepEqual(initial.map(f => f.key), ['AE-1']);
  assert.equal(initial[0].tickets.find(i => i.id === e.key)?.container, true);
  assert.deepEqual(count(initial).items.map(i => [i.ticket.id, i.ticket.sp]), [['AE-3', 0]]);
  current = [next];
  assert.equal(count(await jiraTracker.collect(ctx)).counts.done, 1);
  current = [];
  assert.deepEqual(await jiraTracker.collect(ctx), []);
  assert.ok(mock.warnings.some(w => w.includes('active sprints')));
  const pinned = await jiraTracker.collect(mock.context({ featureKeys: a.key, issueKeys: next.key, periods: '17,18' }));
  assert.deepEqual(count(pinned).items.map(i => i.ticket.id), ['AE-4']);
  assert.ok(mock.requests.some(r => r.body?.jql?.includes('sprint in (17,18)')));
  assert.deepEqual(await jiraTracker.collect(mock.context({ featureKeys: a.key, issueKeys: first.key, periods: '17' })), []);
  assert.ok(mock.warnings.some(w => w.includes('Not counted')));
  const without = await jiraTracker.collect(mock.context({featureKeys:a.key,issueMode:'exclude',issueKeys:first.key}));
  assert.deepEqual(count(without).items.map(i=>i.ticket.id), ['AE-4']);
  await assert.rejects(jiraTracker.collect(mock.context({ featureKeys: 'AE-90' })), /unavailable/);
  assert.throws(() => mock.context({ periods: 'current,34' }), /specific/);
  assert.throws(() => mock.context({ issueKeys: 'bogus' }), /keys/);
  assert.ok(mock.requests.every(r => r.method === 'GET' || r.url.endsWith('/search/jql')));
});

test('Jira choices list epics and issues even if board access is unavailable, with no write calls', async t => {
  let denied = false;
  const mock = await mockJira(t, r => {
    if (r.url.includes('/project/search')) return { body: { values: [{ id: '101', key: 'AE', name: 'App' }], isLast: true } };
    if (r.url.endsWith('/versions')) return { body: [] };
    if (r.url.includes('/board?')) return denied ? { status: 403, body: {} } : { body: { values: [{ id: 2, name: 'App', type: 'simple' }], isLast: true } };
    if (r.url.includes('/board/2/sprint?')) return { body: { values: [{ id: 17, name: 'Pilot', state: 'future' }], isLast: true } };
    if (r.body?.jql?.includes('not in')) return { body: { isLast: true, issues: [child('AE-4', 'AE-2'), child('ZZ-2', 'AE-2')] } };
    return forest([epic('AE-2')], new Map())(r);
  });
  const ctx = mock.context({ projects: 'AE' });
  const options = await jiraTracker.setupOptions!(ctx, true);
  assert.deepEqual(options.focus?.features?.map(x => x.id), ['AE-2']);
  assert.deepEqual(options.focus?.issues?.map(x => x.id), ['AE-4']);
  assert.deepEqual(options.focus?.periods?.map(x => x.id), ['17']);
  denied = true;
  const restricted = await jiraTracker.setupOptions!(ctx, true);
  assert.ok(restricted.diagnostics.some(d => d.code === 'SPRINT_OPTIONS_UNAVAILABLE'));
  assert.equal(restricted.focus?.issues?.[0]?.id, 'AE-4');
  assert.ok(mock.requests.every(r => r.method === 'GET' || r.url.endsWith('/search/jql')));
});

test('Jira Cloud and Data Center: overlapping pages keep one current issue and flag missing scope', async t => {
  const base = forest([epic('AE-1')], new Map());
  const earlier = { ...child('AE-12', 'AE-1', { ...done, customfield_10016: 8 }), id: '12222' };
  const later = { ...child('AE-12', 'AE-1', {
    updated: '2026-11-17T12:00:00Z', status: { name: 'Unblocked', statusCategory: { key: 'indeterminate' } },
    customfield_10016: 3, resolutiondate: done.resolutiondate,
  }), id: '12222' };
  for (const cloud of [true, false]) {
    const mock = await mockJira(t, request => {
      if (!String(request.body?.jql).startsWith('parent in ')) return base(request);
      const first = cloud ? !request.body.nextPageToken : !request.body.startAt;
      const issues = first ? [earlier] : [later, child('AE-13', 'AE-1')];
      return { body: cloud ? { issues, isLast: !first, nextPageToken: first ? 'next' : undefined } : { issues, total: 3, startAt: first ? 0 : 1 } };
    });
    const ctx = mock.context({ projects: 'AE', email: cloud ? 'test@example.test' : '' });
    const [feature] = await jiraTracker.collect(ctx);
    assert.deepEqual(feature.tickets.map(t => [t.id, t.status, t.doneAt, t.sp]), [
      ['AE-12', 'active', undefined, 3], ['AE-13', 'todo', undefined, undefined],
    ]);
    assert.equal(feature.scopeComplete, false);
    assert.equal(feature.historyComplete, false);
    assert.ok(mock.warnings.some(w => /repeated issues/.test(w)));
    assert.ok(mock.requests.every(r => r.method === 'GET' || r.url.includes('/search')));
  }
});

test('Jira preview: missing status categories withhold totals while retaining the original workflow labels', async t => {
  const mock = await mockJira(t, forest([epic('AE-1')], new Map([['AE-1', [
    child('AE-2', 'AE-1', done), child('AE-3', 'AE-1', { status: { name: 'Released' } }),
  ]]])));
  const ctx = mock.context({projects: 'AE'});
  const preview = await previewTracker('jira', ctx, undefined, ctx.config, 'fixture-only-token');
  assert.equal(preview.tickets, 2);
  assert.equal(preview.complete, false);
  assert.equal(preview.historyComplete, false);
  assert.equal(preview.checked?.done, undefined);
  assert.equal(preview.checked?.remaining, undefined);
  assert.deepEqual(preview.sample[0].examples.map(x => x.state), ['Done', 'Released']);
  assert.ok(preview.diagnostics.some(d => /workflow category/.test(d.message)));
});

test('Jira: a key change during a read cannot count the same issue in two projects', async t => {
  const mock = await mockJira(t, forest([epic('AE-1'), epic('OPS-1')], new Map([
    ['AE-1', [{...child('AE-2', 'AE-1', done), id: '10320'}]],
    ['OPS-1', [{...child('OPS-2', 'OPS-1'), id: '10320'}]],
  ])));
  await assert.rejects(jiraTracker.collect(mock.context()), /changed keys during this read/);
});

test('Jira: a declined resolution with a typographic apostrophe is excluded from delivery', async t => {
  const mock = await mockJira(t, forest([epic('AE-1')], new Map([['AE-1', [
    child('AE-2', 'AE-1', { ...done, resolution: { name: 'Won’t Do' } }),
    child('AE-3', 'AE-1', { status: { name: 'Preview', statusCategory: { key: 'indeterminate' } } }),
  ]]])));
  const [feature] = await jiraTracker.collect(mock.context({projects: 'AE'}));
  assert.deepEqual(feature.tickets.map(t => [t.status, t.doneAt]), [['dropped', undefined], ['active', undefined]]);
});

test('Jira: simultaneous copies that disagree about completion cannot become a verified result', async t => {
  const mock = await mockJira(t, forest([epic('AE-1')], new Map([['AE-1', [
    child('AE-2', 'AE-1', done), child('AE-2', 'AE-1'),
  ]]])));
  await assert.rejects(jiraTracker.collect(mock.context()), /conflicting statuses for AE-2/);
});
