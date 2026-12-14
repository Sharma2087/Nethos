// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { collectTrackers, forgetTrackers, trackerSetupOptions, TRACKERS } from '../src/core/work/trackers';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';

process.env.NETHOS_NO_SECRETS = '1';
const base = { project: { id: 'setup-fixture' } as Project, baseSha: '', open: [], settings: DEFAULT_SETTINGS };
interface Request { url: string; method: string; body?: any; auth?: string }
async function mock(t: TestContext, reply: (request: Request) => { body: unknown; status?: number }) {
  const requests: Request[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (part) => body += part).on('end', () => {
      const request = { url: req.url ?? '', method: req.method ?? '', body: body ? JSON.parse(body) : undefined, auth: req.headers.authorization };
      requests.push(request);
      try { const result = reply(request); res.writeHead(result.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(result.body)); }
      catch (error) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ errorMessages: [String(error)] })); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));
  return { site: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}
const AE = { id: '1', key: 'AE', name: 'Harbor product' };
const OPS = { id: '2', key: 'OPS', name: 'Operations' };

test('tracker setup: Jira Cloud discovers readable keys before configuration and reads only submitted projects’ version metadata', async (t) => {
  const f = await mock(t, (r) => {
    if (r.url.startsWith('/rest/api/3/project/search?')) return { body: { values: r.url.includes('startAt=0') ? [AE] : [OPS], total: 2, isLast: !r.url.includes('startAt=0') } };
    if (r.url === '/rest/api/3/project/AE/versions') return { body: [{ id: '7', name: 'Version 1' }, { id: '8', name: 'Version 0', released: true }, { id: '9', name: 'Old archive', archived: true }] };
    if (r.url === '/rest/api/3/field') return { body: [
      { id: 'customfield_10016', name: 'Story Points' },
      { id: 'customfield_10017', name: 'Points planifiés', untranslatedName: 'Story point estimate', schema: { type: 'number' } },
      { id: 'customfield_10018', name: 'Effort', schema: { type: 'number' } },
      { id: 'customfield_10019', name: 'Notes', schema: { type: 'string' } },
    ] };
    throw new Error(`A read-only setup must not call ${r.method} ${r.url}`);
  });
  const draft = { site: f.site, email: 'fixture@example.test', projects: '' };
  const keyless = await trackerSetupOptions('jira', base, undefined, draft, 'fixture-read-token');
  assert.equal(keyless.complete, true);
  assert.deepEqual(keyless.projects, [{ id: '1', key: 'AE', label: 'Harbor product' }, { id: '2', key: 'OPS', label: 'Operations' }]);
  assert.deepEqual(keyless.versionsByProject, {});
  assert.deepEqual(keyless.estimateFields, [
    { id: 'customfield_10016', label: 'Story Points', unit: 'points' },
    { id: 'customfield_10017', label: 'Points planifiés', unit: 'points' },
    { id: 'customfield_10018', label: 'Effort', unit: undefined },
  ]);
  assert.ok(!f.requests.some((r) => r.url.endsWith('/versions')));
  const selected = await trackerSetupOptions('jira', base, undefined, { ...draft, projects: 'ae' }, 'fixture-read-token');
  assert.equal(selected.complete, true);
  assert.deepEqual(selected.versionsByProject.AE, [{ id: '7', label: 'Version 1' }, { id: '8', label: 'Version 0 (released)' }, { id: '9', label: 'Old archive (archived)' }]);
  assert.ok(f.requests.every((r) => r.method === 'GET' && !r.url.includes('createmeta')));
  assert.ok(f.requests.every((r) => r.auth === `Basic ${Buffer.from('fixture@example.test:fixture-read-token').toString('base64')}`));
  assert.equal(draft.projects, '', 'draft configuration is not mutated');
});

test('tracker setup: Data Center uses read-only project listing and can verify a submitted key beyond the displayed list', async (t) => {
  const f = await mock(t, (r) => {
    if (r.url === '/rest/api/2/project') return { body: [AE] };
    if (r.url === '/rest/api/2/project/OPS') return { body: OPS };
    if (r.url === '/rest/api/2/project/OPS/versions') return { body: [{ id: '10', name: 'Ops release' }] };
    throw new Error(`Unexpected ${r.url}`);
  });
  const result = await trackerSetupOptions('jira', base, undefined, { site: f.site, email: '', projects: 'OPS' }, 'fixture-dc-token');
  assert.equal(result.complete, true);
  assert.equal(result.projects.find((p) => p.key === 'OPS')?.label, 'Operations');
  assert.deepEqual(result.versionsByProject.OPS, [{ id: '10', label: 'Ops release' }]);
  assert.ok(f.requests.every((r) => r.method === 'GET' && r.auth === 'Bearer fixture-dc-token'));
});

test('tracker setup: repeated Jira pages and unreadable versions remain partial, with token text redacted', async (t) => {
  const f = await mock(t, (r) => r.url.includes('/project/search?') ? { body: { values: [AE], total: 1000, isLast: false } } : { status: 403, body: { errorMessages: ['Versions denied fixture-read-token'] } });
  const result = await trackerSetupOptions('jira', base, undefined, { site: f.site, email: 'fixture@example.test', projects: 'AE' }, 'fixture-read-token');
  assert.equal(result.complete, false);
  assert.equal(f.requests.filter((r) => r.url.includes('/project/search?')).length, 2);
  assert.ok(result.diagnostics.some((d) => d.code === 'PROJECT_LIST_INCOMPLETE'));
  assert.ok(result.diagnostics.some((d) => d.code === 'VERSION_OPTIONS_UNAVAILABLE'));
  assert.ok(!JSON.stringify(result).includes('fixture-read-token'));
});

test('tracker setup: changed-site discovery never reuses an existing credential and endpoint validation precedes requests', async (t) => {
  const f = await mock(t, () => ({ body: {} }));
  const result = await trackerSetupOptions('jira', base, { jira: { enabled: true, site: 'https://previous.example.test', projects: 'AE', email: 'fixture@example.test' } }, { site: f.site, projects: '' });
  assert.equal(result.complete, false); assert.equal(result.diagnostics[0].code, 'SETUP_READ_FAILED');
  assert.equal(f.requests.length, 0);
  await assert.rejects(trackerSetupOptions('jira', base, undefined, { site: 'http://not-local.example.test', email: '', projects: '' }, 'fixture-token'), /https/);
  await assert.rejects(trackerSetupOptions('jira', base, undefined, { site: `${f.site}?token=fixture`, email: '', projects: '' }, 'fixture-token'), /without credentials/);
  assert.equal(f.requests.length, 0);
});

const page = <T>(nodes: T[], after?: string) => ({ nodes, pageInfo: { hasNextPage: !!after, endCursor: after } });
const eng = { id: 'team-eng', key: 'ENG', name: 'Engineering' };
const ops = { id: 'team-ops', key: 'OPS', name: 'Operations' };
const project = (id: string, name: string, teams: typeof eng[]) => ({ id, name, teams: page(teams), initiatives: page([]) });
async function linearMock(t: TestContext, handler: (r: Request) => unknown) {
  const f = await mock(t, (request) => ({ body: { data: handler(request) } }));
  const previous = process.env.NETHOS_LINEAR_URL;
  process.env.NETHOS_LINEAR_URL = `${f.site}/graphql`;
  t.after(() => { if (previous === undefined) delete process.env.NETHOS_LINEAR_URL; else process.env.NETHOS_LINEAR_URL = previous; });
  return f;
}
test('tracker setup: Linear discovers paged teams and named projects with queries only, keeping team choices available', async (t) => {
  const initiative = { id: '10000000-0000-0000-0000-000000000001', name: 'API reliability' };
  const f = await linearMock(t, (r) => {
    if (r.body.query.startsWith('query SetupTeams')) return { teams: r.body.variables.after ? page([ops]) : page([eng], 'teams-2') };
    if (r.body.query.startsWith('query Projects')) return { projects: r.body.variables.after ? page([project('p2', 'Operations project', [ops])]) : page([{ ...project('p1', 'Shared product', [eng, ops]), initiatives: page([initiative]) }], 'projects-2') };
    throw new Error('Setup should not read issues or create metadata.');
  });
  const result = await trackerSetupOptions('linear', base, undefined, { teams: 'ENG' }, 'fixture-linear-token');
  assert.equal(result.complete, true);
  assert.deepEqual(result.teams, [{ id: 'team-eng', key: 'ENG', label: 'Engineering' }, { id: 'team-ops', key: 'OPS', label: 'Operations' }]);
  assert.deepEqual(result.projects, [{ id: 'p1', label: 'Shared product' }]);
  assert.deepEqual(result.initiatives, [{ id: initiative.id, label: initiative.name }]);
  assert.deepEqual(result.versionsByProject, {});
  assert.ok(f.requests.every((r) => r.body.query.startsWith('query ') && r.auth === 'fixture-linear-token'));
});

test('tracker setup: incomplete Linear metadata is reported instead of an empty successful selection', async (t) => {
  await linearMock(t, (r) => r.body.query.startsWith('query SetupTeams') ? { teams: page([eng]) } : { projects: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'stuck' } } });
  const result = await trackerSetupOptions('linear', base, undefined, {}, 'fixture-linear-token');
  assert.equal(result.complete, false);
  assert.deepEqual(result.projects, []);
  assert.ok(result.diagnostics.some((d) => d.code === 'SETUP_OPTIONS_INCOMPLETE'));
});

test('a failed explicit tracker refresh keeps the previous scope visible with forecasts withheld', async (t) => {
  const index = TRACKERS.findIndex((tracker) => tracker.id === 'jira');
  const original = TRACKERS[index];
  let unavailable = false;
  TRACKERS[index] = { ...original, async collect() {
    if (unavailable) throw new Error('Tracker unavailable');
    return [{ id: 'jira:AE-5', key: 'AE-5', title: 'Sample epic', hasStatus: true, scopeComplete: true, historyComplete: true, tickets: [] }];
  } };
  t.after(() => { TRACKERS[index] = original; });
  const scoped = { ...base, project: { ...base.project, id: 'last-good-scope-fixture' } };
  const settings = { docs: { enabled: false }, jira: { enabled: true } };
  const initial = await collectTrackers(scoped, settings);
  const lastRead = initial.status.find((source) => source.id === 'jira')?.fetchedAt;
  assert.ok(lastRead);
  unavailable = true;
  forgetTrackers(scoped.project.id);
  const result = await collectTrackers(scoped, settings);
  const status = result.status.find((source) => source.id === 'jira');
  assert.equal(result.features[0]?.id, 'jira:AE-5');
  assert.equal(result.features[0]?.historyComplete, false);
  assert.equal(status?.fetchedAt, lastRead);
  assert.equal(status?.complete, false);
  assert.match(status?.error ?? '', /Tracker unavailable/);
});
