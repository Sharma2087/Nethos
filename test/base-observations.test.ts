// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Coordinator } from '../src/core/coord';
import type { ThreadView } from '../src/core/coord/types';
import type { Engine } from '../src/core/engine';
import type { Branch, Project, Snapshot } from '../src/core/types';

const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-branch-observations-')));
process.env.NETHOS_DATA = path.join(scratch, 'data');

function project(root: string, baseBranch: string): Project {
  const branches = ['main', 'release/mobile'].map((name): Branch => ({
    name, isBase: name === baseBranch, state: name === 'release/mobile' && name !== baseBranch ? 'ready' : 'merged',
    activity: 'idle', exists: true, worktrees: [], sessionIds: [], tools: [], lastActivityAt: 0, features: [], dirty: 0,
  }));
  return {
    root, id: root, name: 'Scratch', slug: 'scratch', commonDir: path.join(root, '.git'), baseBranch,
    branches, remotes: [], sessionIds: [], worktrees: [], signals: [], lastActivityAt: 0,
  };
}

function gitFixture() {
  const root = mkdtempSync(path.join(scratch, 'repo-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Scratch', '-c', 'user.email=scratch@example.org',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Main baseline');
  return { root, git };
}

test('health follows the selected local branch and commit and reflects main-checkout changes', async (t) => {
  const { baseHealth, knownHealth } = await import('../src/core/health');
  const { root, git } = gitFixture();
  git('switch', '-q', '-c', 'release/mobile');
  git('commit', '-q', '--allow-empty', '-m', 'Mobile baseline');
  git('tag', 'release/mobile', 'refs/heads/main');
  const main = project(root, 'main'), mobile = project(root, 'release/mobile');
  mobile.branches[1].head = git('rev-parse', 'refs/heads/release/mobile');
  assert.equal((await baseHealth(main)).head?.subject, 'Main baseline');
  assert.equal(knownHealth(mobile), undefined);
  const result = await baseHealth(mobile);
  assert.equal(result.branch, 'release/mobile');
  assert.equal(result.head?.subject, 'Mobile baseline');
  assert.equal(knownHealth(mobile)?.head?.sha, git('rev-parse', 'refs/heads/release/mobile'));
  git('commit', '-q', '--allow-empty', '-m', 'New mobile commit');
  mobile.branches[1].head = git('rev-parse', 'HEAD');
  assert.equal(knownHealth(mobile), undefined);
  const refreshed = await baseHealth(mobile);
  assert.equal(refreshed.head?.subject, 'New mobile commit');
  mobile.worktrees = [{
    path: root, head: mobile.branches[1].head, branch: 'topic', isMain: true, exists: true, detached: false, owner: 'main',
    status: { staged: 1, unstaged: 0, untracked: 2, conflicted: 0, checkedAt: Date.now() },
  }];
  const checkedOut = await baseHealth(mobile);
  assert.deepEqual(checkedOut.checkout, { path: root, branch: 'topic', dirty: 3 });
  assert.equal(checkedOut.checkedAt, refreshed.checkedAt);
  assert.deepEqual(knownHealth(mobile)?.checkout, checkedOut.checkout);
  // The Health screen and the passive Home summary have different freshness windows.
  let now = refreshed.checkedAt + 89_999;
  t.mock.method(Date, 'now', () => now);
  assert.equal((await baseHealth(mobile)).checkedAt, refreshed.checkedAt);
  now++;
  assert.equal((await baseHealth(mobile)).checkedAt, now);
  now += 60 * 60_000;
  assert.equal(knownHealth(mobile), undefined);
});

test('a slow health check never overwrites a newer forced result', async (t) => {
  const { baseHealth, knownHealth } = await import('../src/core/health');
  const { CI_PROVIDERS } = await import('../src/core/health/ci');
  const { healthRoutes } = await import('../src/core/health/routes');
  t.mock.method(healthRoutes,'route',()=>({via:'direct',id:'direct'} as const));
  const { root, git } = gitFixture();
  const main = project(root, 'main');
  main.branches[0].head = git('rev-parse', 'HEAD');
  main.remotes = [{ name: 'origin', url: 'https://github.com/example/fixture.git' }];
  const token = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'scratch-only';
  t.after(() => { if (token === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = token; });
  let started!: () => void, release!: () => void, count = 0;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const previous = new Promise<void>((resolve) => { release = resolve; });
  t.mock.method(CI_PROVIDERS.find((p) => p.id === 'github')!, 'runs', async () => {
    const order = ++count;
    if (order === 1) { started(); await previous; }
    return [{ id: String(order), status: 'success', at: 1, sha: 'abc' }];
  });
  const first = baseHealth(main);
  await Promise.race([entered,first]);
  assert.equal(count,1);
  const joined = baseHealth(main);
  const newer = await baseHealth(main, true);
  release();
  assert.equal(newer.ci[0].runs[0].id, '2');
  assert.equal((await joined).ci[0].runs[0].id, '1');
  assert.equal((await first).ci[0].runs[0].id, '1');
  assert.equal(knownHealth(main)?.ci[0].runs[0].id, '2');
  assert.equal((await baseHealth(main)).ci[0].runs[0].id, '2');
  assert.equal(count, 2);
});

test('a new base bypasses both completed and in-flight collision comparisons', async () => {
  const { WorkRecord } = await import('../src/core/record');
  const main = project(scratch, 'main'), mobile = project(scratch, 'release/mobile');
  const snap = { projects: [main], sessions: [] } as unknown as Snapshot;
  const engine = { snapshot: snap, current: async () => snap } as unknown as Engine;
  const makeRecord = (threadViews: () => Promise<ThreadView[]>) => new WorkRecord(engine, { threadViews } as unknown as Coordinator);

  const record = makeRecord(async () => []);
  assert.equal((await record.overlaps(scratch)).branchesCompared, 1);
  snap.projects = [mobile];
  assert.equal((await record.overlaps(scratch)).branchesCompared, 0);

  snap.projects = [main];
  let release!: () => void, started!: () => void;
  const previous = new Promise<void>((resolve) => { release = resolve; });
  const entered = new Promise<void>((resolve) => { started = resolve; });
  let reads = 0;
  const concurrent = makeRecord(async () => {
    if (reads++ === 0) { started(); await previous; }
    return [];
  });
  const first = concurrent.overlaps(scratch);
  await entered;
  snap.projects = [mobile];
  const latest = concurrent.overlaps(scratch);
  release();
  assert.equal((await first).branchesCompared, 1);
  assert.equal((await latest).branchesCompared, 0);
  assert.equal((await concurrent.overlaps(scratch)).branchesCompared, 0);
});
