// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { jiraTracker } from '../src/core/work/trackers/jira';
import { TrackerCreateNotSentError } from '../src/core/work/trackers/action-types';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';
import type { TrackerConfig, TrackerContext } from '../src/core/work/trackers/types';

// Every fetch is intercepted in memory. No Jira/Atlassian endpoint is contacted.
// Primary vendor docs: account API-token guide and public canonical-site tenant lookup.
// https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account
// https://support.atlassian.com/focus/docs/use-the-focus-public-rest-api/
process.env.NETHOS_NO_SECRETS = '1';
const SITE = 'https://tenant-fixture.atlassian.net';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const GATEWAY = `https://api.atlassian.com/ex/jira/`;
interface Request { url: string; method: string; headers: Headers; credentials?: RequestCredentials; redirect?: RequestRedirect; signal?: AbortSignal | null; body?: any }
interface Reply { body?: unknown; status?: number; location?: string; text?: string }
function mockFetch(t: TestContext, handler: (request: Request) => Reply) {
  const requests: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request: Request = { url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), credentials: init?.credentials, redirect: init?.redirect, signal: init?.signal, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
    requests.push(request);
    const reply = handler(request);
    return new Response(reply.text ?? JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: { 'content-type': 'application/json', ...(reply.location ? { location: reply.location } : {}) } });
  });
  return requests;
}
const context = (extra: Partial<TrackerConfig> = {}): TrackerContext => ({ project: { id: 'scoped-jira-fixture' } as Project, baseSha: '', open: [], settings: DEFAULT_SETTINGS, config: jiraTracker.validate!({ enabled: true, site: SITE, email: 'fixture@example.test', projects: 'AE', scopedToken: true, ...extra }), secret: 'fixture-scoped-token' });
const project = { id: 'project-1', key: 'AE', name: 'Fixture product' };
const fields = { project: { required: true }, issuetype: { required: true }, summary: { required: true }, description: {}, parent: {}, fixVersions: {} };
const created = { id: '2', key: 'AE-2', fields: { summary: 'Verify scoped token', project, issuetype: { id: '10001', name: 'Task', hierarchyLevel: 0 }, status: { name: 'To do', statusCategory: { key: 'new' } }, fixVersions: [{ id: '7' }], updated: '2026-11-23T08:00:00Z' } };
function jiraReply(request: Request): Reply {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/ex\/jira\/[\da-f-]+/i, '');
  if (path === '/rest/api/3/project/search') return { body: { values: [project], total: 1, isLast: true } };
  if (path === '/rest/api/3/project/AE/versions') return { body: [{ id: '7', name: 'v1.0' }] };
  if (path === '/rest/api/3/project/AE') return { body: project };
  if (path === '/rest/api/3/myself') return { body: { displayName: 'Fixture user' } };
  if (path === '/rest/api/3/field') return { body: [{ id: 'customfield_10016', name: 'Story Points' }] };
  if (path === '/rest/api/3/issuetype') return { body: [{ id: '10000', name: 'Epic', hierarchyLevel: 1 }, { id: '10001', name: 'Task', hierarchyLevel: 0 }] };
  if (path === '/rest/api/3/search/jql') return { body: { issues: [], isLast: true } };
  if (path === '/rest/api/3/issue/createmeta/AE/issuetypes') return { body: { issueTypes: [{ id: '10001', name: 'Task', hierarchyLevel: 0 }], total: 1 } };
  if (path === '/rest/api/3/issue/createmeta/AE/issuetypes/10001') return { body: { fields: Object.entries(fields).map(([fieldId, value]) => ({ fieldId, ...value })), total: Object.keys(fields).length } };
  if (path === '/rest/api/3/issue' && request.method === 'POST') return { status: 201, body: { id: '2', key: 'AE-2' } };
  if (path === '/rest/api/3/issue/AE-2') return { body: created };
  throw new Error(`Unexpected mocked route ${request.method} ${request.url}`);
}

test('Jira scoped tokens: canonical tenant lookup is unauthenticated and gateway REST uses email/token Basic auth', async (t) => {
  const requests = mockFetch(t, (request) => request.url === `${SITE}/_edge/tenant_info` ? { body: { cloudId: A } } : jiraReply(request));
  const ctx = context();
  const options = await jiraTracker.setupOptions!(ctx);
  assert.equal(options.cloudId, A);
  assert.equal(options.projects[0].key, 'AE');
  assert.equal(options.versionsByProject.AE[0].id, '7');
  const first = requests[0];
  assert.equal(first.url, `${SITE}/_edge/tenant_info`);
  assert.equal(first.headers.get('authorization'), null); assert.equal(first.headers.get('cookie'), null);
  assert.equal(first.credentials, 'omit'); assert.equal(first.redirect, 'manual'); assert.ok(first.signal instanceof AbortSignal);
  const auth = `Basic ${Buffer.from('fixture@example.test:fixture-scoped-token').toString('base64')}`;
  assert.ok(requests.slice(1).every((request) => request.url.startsWith(`${GATEWAY}${A}/rest/api/3/`) && request.headers.get('authorization') === auth && request.redirect === 'manual' && request.credentials === 'omit'));
  await jiraTracker.test!(ctx);
  assert.equal(requests.filter((request) => request.url.endsWith('/_edge/tenant_info')).length, 2, 'a separate operation revalidates the tenant');
});

test('Jira scoped tokens: invalid tenant responses or redirects fail closed before any authenticated request', async (t) => {
  for (const reply of [{ body: { cloudId: '../other-tenant' } }, { body: null }, { text: '<html>sign in</html>' }, { status: 302, location: 'https://unrelated.example.test', body: {} }, { status: 401, body: {} }]) {
    const requests = mockFetch(t, (request) => {
      assert.equal(request.url, `${SITE}/_edge/tenant_info`);
      assert.equal(request.headers.get('authorization'), null);
      return reply;
    });
    await assert.rejects(jiraTracker.setupOptions!(context()), /Cloud ID|No token was sent|no token was sent/);
    assert.equal(requests.length, 1);
    t.mock.restoreAll();
  }
});

test('Jira scoped tokens: a gateway redirect never forwards credentials or falls back to direct-site REST', async (t) => {
  const requests = mockFetch(t, (request) => request.url === `${SITE}/_edge/tenant_info` ? { body: { cloudId: A } } : { status: 302, location: 'https://unrelated.example.test', body: {} });
  await assert.rejects(jiraTracker.setupOptions!(context()), /redirected/);
  assert.equal(requests.length, 2);
  assert.ok(requests.every((request) => request.url === `${SITE}/_edge/tenant_info` || request.url.startsWith(`${GATEWAY}${A}/`)));
});

test('Jira scoped tokens: re-discovered tenant, changed account and changed token do not share cached field metadata', async (t) => {
  let cloudId = A; let fieldReads = 0;
  const requests = mockFetch(t, (request) => {
    if (request.url === `${SITE}/_edge/tenant_info`) return { body: { cloudId } };
    if (request.url.endsWith('/field')) fieldReads++;
    return jiraReply(request);
  });
  const ctx = context();
  await jiraTracker.collect(ctx);
  cloudId = B;
  await jiraTracker.collect(ctx);
  assert.equal(fieldReads, 2);
  assert.ok(requests.some((request) => request.url.startsWith(`${GATEWAY}${B}/rest/api/3/field`)));
  ctx.config = { ...ctx.config, email: 'another-fixture@example.test' };
  await jiraTracker.collect(ctx);
  ctx.secret = 'another-fixture-token';
  await jiraTracker.collect(ctx);
  assert.equal(fieldReads, 4);
});

test('Jira scoped tokens: explicit creation and verification stay on the gateway while the receipt uses the canonical site', async (t) => {
  const requests = mockFetch(t, (request) => request.url === `${SITE}/_edge/tenant_info` ? { body: { cloudId: A } } : jiraReply(request));
  const receipt = await jiraTracker.createTicket!(context(), { externalProject: 'AE', issueType: '10001', title: 'Verify scoped token', releaseVersion: '7' });
  assert.equal(receipt.verified, true); assert.equal(receipt.releaseVersion, '7');
  assert.equal(receipt.url, `${SITE}/browse/AE-2`);
  assert.equal(requests.filter((request) => request.method === 'POST' && request.url.endsWith('/issue')).length, 1);
  assert.ok(requests.filter((request) => request.headers.has('authorization')).every((request) => request.url.startsWith(`${GATEWAY}${A}/`)));
});

test('Jira scoped tokens: a tenant binding change during preflight prevents the mutation', async (t) => {
  let probes = 0;
  const requests = mockFetch(t, (request) => request.url === `${SITE}/_edge/tenant_info` ? { body: { cloudId: ++probes === 1 ? A : B } } : jiraReply(request));
  await assert.rejects(jiraTracker.createTicket!(context(), { externalProject: 'AE', issueType: '10001', title: 'Verify scoped token' }), (error: unknown) => error instanceof TrackerCreateNotSentError && /tenant binding changed/.test(error.message));
  assert.ok(!requests.some((request) => request.method === 'POST' && request.url.endsWith('/issue')));
});

test('Jira scoped tokens: validation requires Cloud email and a canonical Atlassian origin; classic and DC remain direct', async (t) => {
  for (const invalid of [{ email: '' }, { site: 'https://jira.example.test' }, { site: `${SITE}/jira` }, { site: 'https://tenant.atlassian.net.unrelated.test' }, { site: 'http://127.0.0.1:43210' }, { site: 'https://localhost' }, { scopedToken: 'invented' }]) assert.throws(() => context(invalid));
  assert.equal(context({ scopedToken: 'true' }).config.scopedToken, true);
  const requests = mockFetch(t, (request) => {
    if (request.url === `${SITE}/rest/api/3/myself`) return { body: { displayName: 'Classic' } };
    if (request.url === `${SITE}/rest/api/3/project/AE`) return { body: project };
    if (request.url === 'https://dc.example.test/jira/rest/api/2/myself') return { body: { displayName: 'Data Center' } };
    if (request.url === 'https://dc.example.test/jira/rest/api/2/project/AE') return { body: project };
    throw new Error('Classic/DC should not probe tenant metadata or use the gateway.');
  });
  await jiraTracker.test!(context({ scopedToken: false }));
  await jiraTracker.test!(context({ scopedToken: false, site: 'https://dc.example.test/jira', email: '' }));
  assert.equal(requests.length, 4);
  assert.ok(requests.slice(2).every((request) => request.headers.get('authorization') === 'Bearer fixture-scoped-token'));
});
