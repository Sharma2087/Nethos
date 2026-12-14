// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFailures, judgeCommit } from '../src/core/health/branches';
import type { CiRun } from '../src/core/health/ci';

const run = (id: string, status: CiRun['status'], name?: string): CiRun => ({ id, status, sha: 'abc', at: Number(id), name });

test('branch CI: one verdict per commit, newest run per GitHub workflow, newest pipeline on GitLab', () => {
  assert.equal(judgeCommit('gitlab', []).verdict, 'none');
  assert.equal(judgeCommit('gitlab', [run('2', 'success'), run('1', 'failed')]).verdict, 'passing', 'a rerun that passed wins');
  assert.equal(judgeCommit('gitlab', [run('2', 'running'), run('1', 'success')]).verdict, 'running');
  const gh = judgeCommit('github', [run('3', 'success', 'lint'), run('2', 'failed', 'tests'), run('1', 'failed', 'lint')]);
  assert.equal(gh.verdict, 'failing');
  assert.deepEqual(
    gh.decisive.map((r) => r.id),
    ['2'],
  );
  assert.equal(judgeCommit('github', [run('2', 'success', 'lint'), run('1', 'skipped', 'deploy')]).verdict, 'passing');
});

test('branch CI: failures base has too are told apart from new ones', () => {
  assert.deepEqual(compareFailures(['test: backend', 'lint: ruff', 'test: ui'], ['lint: ruff', 'deploy: docs']), { sameAsBase: ['lint: ruff'], newHere: ['test: backend', 'test: ui'] });
  assert.deepEqual(compareFailures(['a::b'], []), { sameAsBase: [], newHere: ['a::b'] });
});

test('branch CI: reads each tip commit, compares failures with base, notices unpushed commits', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, realpathSync, rmSync, writeFileSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { CI_PROVIDERS } = await import('../src/core/health/ci');
  const { branchCi } = await import('../src/core/health/branches');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-bci-')));
  const g = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const fake = {
    id: 'fake',
    label: 'FakeCI',
    tokenHelp: '',
    target: (remote: string, url: string) => (url.startsWith('fake:') ? { provider: 'fake', host: 'fake.invalid', project: 'p', remote } : undefined),
    runs: async (_t: unknown, ref: string) => (ref === 'base' ? [{ id: 'b1', status: 'failed' as const, sha: shas.base, at: 1 }] : []),
    runsForSha: async (_t: unknown, sha: string) =>
      sha === shas.a ? [{ id: 'a1', status: 'failed' as const, sha, at: 2 }] : sha === shas.b ? [{ id: 'b2', status: 'success' as const, sha, at: 3 }] : [],
    failedJobs: async (_t: unknown, r: CiRun) => (r.id === 'b1' ? ['lint'] : ['lint', 'test: api']),
  };
  const shas: Record<string, string> = {};
  CI_PROVIDERS.push(fake);
  try {
    g('init', '-q', '-b', 'base');
    writeFileSync(path.join(root, 'f'), '1\n');
    g('add', 'f');
    g('commit', '-q', '-m', 'start');
    shas.base = g('rev-parse', 'HEAD');
    for (const b of ['a', 'b', 'c']) {
      g('switch', '-q', '-c', b, 'base');
      writeFileSync(path.join(root, b), b);
      g('add', b);
      g('commit', '-q', '-m', b);
      shas[b] = g('rev-parse', 'HEAD');
      // a and b are pushed as they are; c's remote copy is behind.
      g('update-ref', `refs/remotes/ci/${b}`, b === 'c' ? shas.base : shas[b]);
    }
    const project = {
      id: root,
      name: 'r',
      slug: 'r',
      root,
      commonDir: path.join(root, '.git'),
      baseBranch: 'base',
      remotes: [{ name: 'ci', url: 'fake:p' }],
      worktrees: [],
      branches: [{ name: 'base', head: shas.base, isBase: true }, ...['a', 'b', 'c'].map((n) => ({ name: n, head: shas[n] }))],
      sessionIds: [],
      signals: [],
      lastActivityAt: 0,
    } as unknown as import('../src/core/types').Project;
    const rows = await branchCi(project, ['a', 'b', 'c']);
    assert.deepEqual(
      rows.map((r) => [r.branch, r.verdict, r.pushed, r.sameAsBase, r.newHere]),
      [
        ['a', 'failing', true, ['lint'], ['test: api']],
        ['b', 'passing', true, [], []],
        ['c', 'none', false, [], []],
      ],
    );
  } finally {
    CI_PROVIDERS.splice(CI_PROVIDERS.indexOf(fake), 1);
    rmSync(root, { recursive: true, force: true });
  }
});
