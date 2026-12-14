// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { githubRepo, githubTracker } from '../src/core/work/trackers/github';
import { loadSettings } from '../src/core/settings';
import type { Project } from '../src/core/types';

test('githubRepo reads owner/name from the usual remote forms', () => {
  assert.equal(githubRepo('https://github.com/acme/app.git'), 'acme/app');
  assert.equal(githubRepo('git@github.com:acme/app.git'), 'acme/app');
  assert.equal(githubRepo('ssh://git@github.com/acme/my.app'), 'acme/my.app');
  assert.equal(githubRepo('git@gitlab.com:acme/app.git'), undefined);
});

const issue = (n: number, extra: Record<string, unknown>) => ({
  number: n,
  title: `Issue ${n}`,
  html_url: `https://github.com/acme/app/issues/${n}`,
  state: 'open',
  updated_at: '2026-10-01T00:00:00Z',
  labels: [],
  repository_url: 'https://api.github.com/repos/acme/app',
  ...extra,
});

test('GitHub tracker: milestones, labels and parents become features; pages are followed; tokens stay home', async () => {
  const seen: { url: string; auth?: string }[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url!, auth: req.headers.authorization });
    const url = new URL(req.url!, 'http://x');
    const send = (body: unknown, next?: string) => {
      res.writeHead(200, { 'content-type': 'application/json', ...(next ? { link: `<${base}${next}>; rel="next"` } : {}) });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/repos/acme/app/milestones') return send([{ number: 1, title: 'Offline mode', html_url: 'https://github.com/acme/app/milestone/1', state: 'open', updated_at: '2026-10-01T00:00:00Z' }]);
    if (url.pathname === '/repos/acme/app/issues' && url.searchParams.get('page') !== '2')
      return send(
        [
          issue(1, { milestone: { number: 1 }, state: 'closed', state_reason: 'completed', closed_at: '2026-10-03T12:00:00Z', labels: [{ name: 'epic/sync' }, { name: 'sp: 3' }] }),
          issue(2, { milestone: { number: 1 }, labels: [{ name: 'in progress' }, { name: 'epic/sync' }] }),
          issue(9, { pull_request: {}, milestone: { number: 1 } }),
        ],
        '/repos/acme/app/issues?page=2',
      );
    if (url.pathname === '/repos/acme/app/issues')
      return send([
        issue(3, { milestone: { number: 1 }, state: 'closed', state_reason: 'not_planned', closed_at: '2026-10-04T00:00:00Z' }),
        issue(4, { title: 'Teams', sub_issues_summary: { total: 1 } }),
      ]);
    if (url.pathname === '/repos/acme/app/issues/4/sub_issues') return send([issue(5, { repository_url: 'https://api.github.com/repos/acme/web', html_url: 'https://github.com/acme/web/issues/5' })]);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ctx = (group: string) => ({
    project: { remotes: [] } as unknown as Project,
    baseSha: '',
    open: [],
    settings: loadSettings(),
    // With an API address of its own, only that host's remotes count, so name the repository.
    config: githubTracker.validate!({ enabled: true, group, api: base, repo: 'acme/app' }),
    secret: 'tok',
  });
  try {
    const [m] = await githubTracker.collect(ctx('milestones'));
    assert.equal(m.key, 'OFFLINE-MODE');
    assert.deepEqual(
      m.tickets.map((t) => [t.id, t.status, t.sp]),
      [
        ['#1', 'done', 3],
        ['#2', 'active', undefined],
        ['#3', 'dropped', undefined],
      ],
    );
    assert.equal(new Date(m.tickets[0].doneAt!).toISOString(), '2026-10-03T12:00:00.000Z');

    const labels = await githubTracker.collect(ctx('label:epic/'));
    assert.deepEqual(
      labels.map((f) => [f.title, f.tickets.length]),
      [['sync', 2]],
    );

    const [parent] = await githubTracker.collect(ctx('parents'));
    assert.equal(parent.title, 'Teams');
    assert.deepEqual(
      parent.tickets.map((t) => t.id),
      ['acme/web#5'],
    );
    assert.ok(seen.every((s) => s.auth === 'Bearer tok'));
  } finally {
    server.close();
  }
});

test('GitHub tracker: settings are checked before they are saved', () => {
  const v = githubTracker.validate!;
  assert.equal(v({ enabled: true, repo: 'https://github.com/acme/app.git' }).repo, 'acme/app');
  assert.throws(() => v({ enabled: true, repo: 'acme' }), /owner\/name/);
  assert.throws(() => v({ enabled: true, group: 'epics' }), /Features are/);
  assert.throws(() => v({ enabled: true, api: 'http://github.example.com/api/v3' }), /https/);
  assert.equal(v({ enabled: true, api: 'https://api.github.com/' }).api, '');
});
