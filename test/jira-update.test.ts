// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';
import { TrackerCreateNotSentError, TrackerCreateUnconfirmedError } from '../src/core/work/trackers/action-types';
import { finishUpdateIssue, postUpdateComment, readUpdateIssue } from '../src/core/work/trackers/jira-update';
import type { TrackerContext, TrackerTicket } from '../src/core/work/trackers/types';

const cloudId = '11111111-1111-4111-8111-111111111111';
const done = { id: '9', name: 'Done', statusCategory: { key: 'done' } };
const finish = { id: '38', name: 'Mark as done', to: done, hasScreen: false, fields: {} };
const initial = { id: '2', name: 'In progress', statusCategory: { key: 'indeterminate' } };
const first = '2026-12-01T10:11:12Z';
const second = '2026-12-02T10:11:12Z';

function setup(t: TestContext, mode: 'cloud' | 'scoped' | 'dc' = 'cloud') {
  const site = mode === 'dc' ? 'https://fixture.example/jira' : 'https://fixture.atlassian.net';
  const root = mode === 'scoped' ? 'https://api.atlassian.com/ex/jira/' + cloudId : site;
  const api = root + (mode === 'dc' ? '/rest/api/2' : '/rest/api/3');
  const path = api + '/issue/1001';
  const ctx: TrackerContext = {
    project: { id: 'fixture' } as Project, baseSha: '', open: [], settings: DEFAULT_SETTINGS,
    secret: 'test-token', config: {
      enabled: true, projects: 'DEMO', site, ticketAccess: 'manage',
      email: mode === 'dc' ? '' : 'engineer@example.test', scopedToken: mode === 'scoped'
    },
  };
  const ticket: TrackerTicket = {
    id: 'DEMO-1', title: 'API', jiraIssueId: '1001', canonicalId: 'jira:' + site + ':DEMO-1',
    url: site + '/browse/DEMO-1', status: 'active', rawStatus: initial.name, depends: [], updatedAt: Date.parse(first)
  };
  const current = {
    id: '1001', key: 'DEMO-1', fields: { project: { key: 'DEMO' }, status: initial, updated: first, resolution: null as null | { name: string } },
  };
  const state = {
    cloudId, transitions: [finish] as unknown[] | null, actor: 'actor-id', finishResult: true,
    posted: undefined as unknown, changedText: false, timeout: false, redirect: false,
  };
  const requests: { url: string; init: RequestInit }[] = [];
  const posts: { url: string; body: unknown }[] = [];
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === site + '/_edge/tenant_info') return reply({ cloudId: state.cloudId });
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body));
      posts.push({ url, body });
      if (state.timeout) throw new Error('No reply');
      if (state.redirect) return new Response(null, { status: 307, headers: { location: 'https://other.example/' } });
      if (url === path + '/comment') {
        state.posted = body.body;
        return reply({ id: '56' }, 201);
      }
      if (url === path + '/transitions') {
        if (state.finishResult) Object.assign(current.fields, { status: done, updated: second });
        return new Response(null, { status: 204 });
      }
    }
    if (url === path + '/comment/56') return reply({ id: '56', body: state.changedText ? 'unrelated comment' : state.posted });
    if (url === path + '/transitions?expand=transitions.fields')
      return state.transitions ? reply({ transitions: state.transitions }) : reply({}, 403);
    if (url === api + '/myself')
      return state.actor ? reply(mode === 'dc' ? { key: state.actor } : { accountId: state.actor }) : reply({}, 403);
    if (url.startsWith(path + '?fields=')) return reply(current);
    throw new Error('Unrecognized request');
  });
  return { ctx, ticket, current, state, requests, posts, path, api };
}

for (const mode of ['cloud', 'scoped', 'dc'] as const) {
  test('Jira ' + mode + ' posts one comment to the immutable ID and verifies the saved text', async t => {
    const { ctx, ticket, requests, posts, path, api } = setup(t, mode);
    const issue = await readUpdateIssue(ctx, ticket, false);
    assert.equal(issue.accountId, 'actor-id');
    assert.equal(issue.cloudId, mode === 'scoped' ? cloudId : undefined);
    assert.deepEqual(issue.transitions, []);
    assert.deepEqual(await postUpdateComment(ctx, ticket, issue, 'MR opened.\nChecks passed.'), { id: '56' });
    const content = ['MR opened.', 'Checks passed.'].map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }));
    const body = mode === 'dc' ? 'MR opened.\nChecks passed.' : { type: 'doc', version: 1, content };
    assert.deepEqual(posts, [{ url: path + '/comment', body: { body } }]);
    assert.equal(requests.at(-1)?.url, path + '/comment/56');
    assert.ok(!requests.some(r => r.url.includes('transitions')));
    for (const { url, init } of requests) {
      assert.equal(init.redirect, 'manual');
      assert.equal(init.credentials, 'omit');
      const auth = new Headers(init.headers).get('authorization');
      if (url.endsWith('/_edge/tenant_info')) assert.equal(auth, null);
      else {
        assert.ok(url.startsWith(api + '/'));
        assert.match(auth ?? '', mode === 'dc' ? /^Bearer / : /^Basic /);
      }
    }
  });
}

test('a 204 transition succeeds only after the exact Jira status is seen', async t => {
  const { ctx, ticket, posts, path } = setup(t);
  const issue = await readUpdateIssue(ctx, ticket);
  assert.deepEqual(issue.transitions, [{ id: '38', name: 'Mark as done', to: 'Done', toId: '9' }]);
  assert.deepEqual(await finishUpdateIssue(ctx, ticket, issue, '38'), { status: 'Done' });
  assert.deepEqual(posts, [{ url: path + '/transitions', body: { transition: { id: '38' } } }]);
  await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38'), TrackerCreateNotSentError);
  await assert.rejects(postUpdateComment(ctx, ticket, issue, 'Duplicate'), TrackerCreateNotSentError);
  assert.equal(posts.length, 1);
});

test('an issue without transition access can still receive a verified comment', async t => {
  const { ctx, ticket, state, posts } = setup(t);
  state.transitions = null;
  const issue = await readUpdateIssue(ctx, ticket);
  assert.deepEqual(issue.transitions, []);
  await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38'), TrackerCreateNotSentError);
  assert.deepEqual(await postUpdateComment(ctx, ticket, issue, 'Review requested.'), { id: '56' });
  assert.equal(posts.length, 1);
});

test('unavailable, unclear, non-completion and form-dependent transitions are not offered', async t => {
  const { ctx, ticket, state, posts } = setup(t);
  const issue = await readUpdateIssue(ctx, ticket);
  for (const transitions of [null, [], [finish, { ...finish, id: '39' }], [{ ...finish, name: 'Reject' }],
    [{ ...finish, to: { ...done, name: 'Cancelled' } }], [{ ...finish, to: initial }],
    [{ ...finish, hasScreen: true }], [{ ...finish, fields: { resolution: { required: true } } }],
    [{ ...finish, isAvailable: false }], [{ ...finish, id: '../38' }]]) {
    state.transitions = transitions;
    assert.deepEqual((await readUpdateIssue(ctx, ticket)).transitions, []);
    await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38'), TrackerCreateNotSentError);
  }
  state.actor = '';
  assert.equal((await readUpdateIssue(ctx, ticket)).accountId, undefined);
  assert.equal(posts.length, 0);
});

test('updates require an explicitly managed API connection and the tracked canonical issue', async t => {
  const { ctx, ticket, requests } = setup(t);
  const { ticketAccess, ...readOnly } = ctx.config;
  await assert.rejects(readUpdateIssue({ ...ctx, config: readOnly }, ticket), TrackerCreateNotSentError);
  const disabled: Record<string, string | boolean>[] = [{ ticketAccess: 'read' }, { ticketAccess: 'create' }, { jiraSource: 'codex' }, { enabled: false }, { projects: 'OTHER' }];
  for (const delta of disabled)
    await assert.rejects(readUpdateIssue({ ...ctx, config: { ...ctx.config, ...delta } }, ticket), TrackerCreateNotSentError);
  for (const delta of [{ canonicalId: 'other' }, { url: 'https://other.example/browse/DEMO-1' }, { jiraIssueId: undefined }, { jiraIssueId: '001' }, { container: true }])
    await assert.rejects(readUpdateIssue(ctx, { ...ticket, ...delta }), TrackerCreateNotSentError);
  assert.deepEqual(requests, []);
});

test('matching keys and IDs on a different site cannot reuse a preview', async t => {
  const { ctx, ticket, requests } = setup(t);
  const issue = await readUpdateIssue(ctx, ticket);
  const before = requests.length;
  const site = 'https://other.atlassian.net';
  const other = { ...ctx, config: { ...ctx.config, site } };
  const matching = { ...ticket, canonicalId: 'jira:' + site + ':DEMO-1', url: site + '/browse/DEMO-1' };
  await assert.rejects(postUpdateComment(other, matching, issue, 'Change'), TrackerCreateNotSentError);
  await assert.rejects(finishUpdateIssue(other, matching, issue, '38'), TrackerCreateNotSentError);
  assert.equal(requests.length, before);
});

test('issue, account, site or status drift invalidates an approval before POST', async t => {
  const { ctx, ticket, current, state, posts } = setup(t, 'scoped');
  const issue = await readUpdateIssue(ctx, ticket);
  async function stale() {
    await assert.rejects(postUpdateComment(ctx, ticket, issue, 'Change'), TrackerCreateNotSentError);
    await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38'), TrackerCreateNotSentError);
  }
  current.id = '1002';
  await stale();
  current.id = '1001';
  current.key = 'DEMO-2';
  await stale();
  current.key = 'DEMO-1';
  current.fields.project.key = 'OTHER';
  await stale();
  current.fields.project.key = 'DEMO';
  current.fields.updated = second;
  await stale();
  current.fields.updated = first;
  current.fields.status = { ...initial, id: '101' };
  await stale();
  current.fields.status = initial;
  state.actor = 'other';
  await stale();
  state.actor = 'actor-id';
  state.cloudId = '22222222-2222-4222-8222-222222222222';
  await stale();
  assert.deepEqual(posts, []);
});

test('a late change to tracking or evidence can stop both actions', async t => {
  const { ctx, ticket, requests, posts, path } = setup(t);
  const issue = await readUpdateIssue(ctx, ticket);
  const checks: string[] = [];
  const stop = async () => {
    checks.push(requests.at(-1)!.url);
    throw new Error('Stopped tracking');
  };
  await assert.rejects(postUpdateComment(ctx, ticket, issue, 'Change', stop), TrackerCreateNotSentError);
  await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38', stop), TrackerCreateNotSentError);
  assert.equal(checks.length, 2);
  assert.ok(checks.every(url => url.startsWith(path + '?fields=')));
  assert.deepEqual(posts, []);
});

for (const scenario of ['timeout', 'redirect', 'changedText'] as const) {
  test('a ' + scenario + ' after posting leaves the comment unconfirmed with no retry', async t => {
    const { ctx, ticket, state, posts } = setup(t);
    const issue = await readUpdateIssue(ctx, ticket, false);
    state[scenario] = true;
    await assert.rejects(postUpdateComment(ctx, ticket, issue, 'Progress'), TrackerCreateUnconfirmedError);
    assert.equal(posts.length, 1);
  });
}

test('a missing status change or a dropped resolution cannot confirm completion', async t => {
  const { ctx, ticket, current, state, posts } = setup(t, 'dc');
  const issue = await readUpdateIssue(ctx, ticket);
  state.finishResult = false;
  await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38'), TrackerCreateUnconfirmedError);
  assert.equal(posts.length, 1);
  state.finishResult = true;
  current.fields.resolution = { name: 'Duplicate' };
  await assert.rejects(finishUpdateIssue(ctx, ticket, issue, '38'), TrackerCreateUnconfirmedError);
  assert.equal(posts.length, 2);
});
