// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { healthRoutes, type Access } from '../src/core/health/routes';
import { gitLabToolReader } from '../src/core/landing/mcp';
import type { Get } from '../src/core/landing/requests';
import { gitlabSource, gitlabTracker, readGitLabIssues } from '../src/core/work/trackers/gitlab';
import type { TrackerContext } from '../src/core/work/trackers/types';

const target = { provider: 'gitlab', host: 'gitlab.example.invalid', project: 'group/app', remote: 'origin' };
const repo = 'https://' + target.host + '/' + target.project;
const meta = { id: 9, path_with_namespace: target.project, web_url: repo };
const ctx = {
  project: { id: 'fixture', root: '/fixture', remotes: [{ name: 'origin', url: repo + '.git' }] },
  config: { enabled: true },
} as TrackerContext;
const issue = (iid: number) => ({
  iid, project_id: 9, title: 'Issue ' + iid, state: 'opened', web_url: repo + '/-/issues/' + iid, issue_type: 'issue',
});
const workItem = (iid: number) => ({
  iid: String(iid), title: 'Issue ' + iid, state: 'closed', webUrl: repo + '/-/work_items/' + iid,
  workItemType: { name: 'Issue' }, updatedAt: '2025-01-01T12:00:00Z',
});
const direct = (rows: unknown[], project = meta): Get => async <T>(url: string) => (url ? rows : project) as T;

test('GitLab Issues respects the exact saved remote and does not auto-select between multiple repositories', async t => {
  const other = repo + '-two';
  const project = { ...ctx.project, remotes: [...ctx.project.remotes, { name: 'upstream', url: other }] };
  const route: Access = { via: 'codex', id: 'f'.repeat(64) };
  t.mock.method(healthRoutes, 'route', () => route);
  assert.equal(gitlabSource(project, ctx.config).repo, undefined);
  assert.equal(gitlabSource(project, { ...ctx.config, repository: other }).repo, other);
  assert.equal(gitlabSource(project, { ...ctx.config, repository: repo + '/stale' }).repo, undefined);
  assert.equal(gitlabSource(ctx.project, ctx.config).via, 'codex');
  assert.equal(gitlabTracker.secret, undefined);
  for (const repository of ['http://gitlab.com/o/r', repo + '/../bad', repo + '?admin', repo + '#42']) {
    assert.throws(() => gitlabTracker.validate!({ ...ctx.config, repository }), /exact GitLab/);
  }
});

test('a local choice, unselected reader or passive Claude refresh never contacts an account', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected network request'); });
  let route: Access = { via: 'claude', id: '1'.repeat(64) };
  t.mock.method(healthRoutes, 'route', () => route);
  const gitlab = gitlabSource(ctx.project, ctx.config);
  await assert.rejects(gitlabTracker.collect({ ...ctx, gitlab }), /Refresh GitLab Issues/);
  route = { via: 'local', id: 'local' };
  await assert.rejects(gitlabTracker.collect({ ...ctx, gitlab, explicit: true }), /access changed/);
  await assert.rejects(gitlabTracker.collect({ ...ctx, explicit: true }), /Connected tools/);
  route = { via: 'direct', id: 'direct', implicit: true };
  const unselected = gitlabSource(ctx.project, ctx.config);
  assert.equal(unselected.implicit, true);
  assert.equal(unselected.choices[0].implicit, true);
  await assert.rejects(gitlabTracker.collect({ ...ctx, gitlab: unselected }), /Choose a GitLab source/);
  assert.equal(calls.mock.callCount(), 0);
});

test('Direct paginates one project, verifies identity and uses only recorded completion dates', async () => {
  let pages = 0;
  const get: Get = async <T>(url: string) => {
    if (!url) return meta as T;
    const q = new URLSearchParams(url.split('?')[1]);
    assert.equal(q.get('scope'), 'all');
    assert.equal(q.get('issue_type'), 'issue');
    assert.equal(q.get('page'), String(++pages));
    return (pages === 1 ? Array.from({length: 100}, (_, i) => issue(i + 1)) :
      [{ ...issue(101), state: 'closed', closed_at: '2025-01-01T12:00:00Z' },
       { ...issue(102), weight: 3, labels: ['workflow::blocked'] }]) as T;
  };
  const [feature] = await readGitLabIssues(ctx, target, 'direct', get);
  assert.equal(pages, 2);
  assert.equal(feature.tickets[100].doneAt, Date.parse('2025-01-01T12:00:00Z'));
  assert.equal(feature.tickets[101].status, 'blocked');
  assert.equal(feature.tickets[101].sp, 3);
  assert.equal(feature.historyComplete, true);
  for (const bad of [[issue(1), issue(1)], [{ ...issue(1), project_id: 10 }], [{ ...issue(1), web_url: repo + '-two/-/issues/1' }],
    [{ ...issue(1), issue_type: 'incident' }], [{ ...issue(1), state: 'unknown' }]]) {
    await assert.rejects(readGitLabIssues(ctx, target, 'direct', direct(bad)), /conflicting/);
  }
  await assert.rejects(readGitLabIssues(ctx, target, 'direct', direct([], { ...meta, web_url: repo + '-two' })), /conflicting/);
});

test('native Issue calls use project-only read arguments, label partial results and never infer closure from last edit', async () => {
  for (const paginate of [false, true]) {
    const warnings: string[] = [];
    let calls = 0;
    const get = gitLabToolReader(target, async (name, args) => {
      assert.equal(name, 'list_work_items');
      assert.equal(args.project_id, target.project);
      assert.deepEqual(args.types, ['ISSUE']);
      assert.equal(args.after, calls ? 'next' : undefined);
      return { workItems: { nodes: [workItem(++calls)], pageInfo: { hasNextPage: calls < 2, endCursor: 'next' } } };
    }, paginate);
    const [feature] = await readGitLabIssues({ ...ctx, scopeIncomplete: m => warnings.push(m) }, target, paginate ? 'codex' : 'claude', get);
    assert.equal(calls, paginate ? 2 : 1);
    assert.equal(feature.scopeComplete, paginate);
    assert.equal(warnings.length, paginate ? 0 : 1);
    assert.equal(feature.tickets[0].canonicalId, 'gitlab:' + repo + '#1');
    assert.equal(feature.tickets[0].status, 'done');
    assert.equal(feature.tickets[0].doneAt, undefined);
    assert.equal(feature.historyComplete, false);
  }
});

test('an empty nested page with more results never reports a complete backlog', async () => {
  const warnings: string[] = [];
  const get = gitLabToolReader(target, async () => ({ data: { workItems: [], pageInfo: { hasNextPage: true } } }));
  await readGitLabIssues({ ...ctx, scopeIncomplete: m => warnings.push(m) }, target, 'claude', get);
  assert.match(warnings[0], /partial/);
  const bad = gitLabToolReader(target, async () => ({ workItems: [], pageInfo: { hasNextPage: 'true' } }));
  await assert.rejects(readGitLabIssues(ctx, target, 'claude', bad), /incomplete/);
});
