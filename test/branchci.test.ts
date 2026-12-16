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
  let jobsVisible = false;
  const fake = {
    id: 'fake',
    label: 'FakeCI',
    tokenHelp: '',
    target: (remote: string, url: string) => (url.startsWith('fake:') ? { provider: 'fake', host: 'fake.invalid', project: 'p', remote } : undefined),
    runs: async (_t: unknown, ref: string) => (ref === 'base' ? [{ id: 'b1', status: 'failed' as const, sha: shas.base, at: 1 }] : []),
    runsForSha: async (_t: unknown, sha: string) =>
      sha === shas.a ? [{ id: 'a1', status: 'failed' as const, sha, at: 2 }] : sha === shas.b ? [{ id: 'b2', status: 'success' as const, sha, at: 3 }] : [],
    failedJobs: async (_t: unknown, r: CiRun) => {
      if (!jobsVisible && r.id === 'a1') throw new Error('private provider response');
      return r.id === 'b1' ? ['lint'] : ['lint', 'test: api'];
    },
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
    const [limited] = await branchCi(project, ['a']);
    const { ciCheck } = await import('../src/core/record/ready');
    assert.equal(limited.verdict, 'failing');
    assert.match(limited.comparisonIssue!, /job read access/);
    assert.doesNotMatch(limited.comparisonIssue!, /private provider/);
    assert.equal(ciCheck([limited]).state, 'unknown');
    jobsVisible = true;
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

test('SSH transport ports and scp paths are distinct from the project web address', async () => {
  const {parseRemote}=await import('../src/core/health/ci');
  assert.deepEqual(parseRemote('ssh://git@gitlab.example.org:2222/team/sub/app.git'),{host:'gitlab.example.org',path:'team/sub/app'});
  assert.deepEqual(parseRemote('git@gitlab.example.org:2222/team/app.git'),{host:'gitlab.example.org',path:'2222/team/app'});
  assert.deepEqual(parseRemote('https://gitlab.example.org:8443/team/app.git'),{host:'gitlab.example.org:8443',path:'team/app'});
});

test('base CI shares the branch verdict when a workflow reruns or another workflow is pending',async()=>{
  const {judgeRuns}=await import('../src/core/health');
  assert.equal(judgeRuns('github',[run('4','success','docs'),run('3','running','tests'),run('2','success','tests')]).verdict,'running');
  assert.equal(judgeRuns('gitlab',[run('4','canceled'),run('3','success')]).verdict,'unknown');
  assert.equal(judgeRuns('gitlab',[run('4','running'),run('3','failed')]).verdict,'running');
  assert.equal(judgeRuns('github',[]).verdict,'unknown');
});

test('pipeline setup verifies the web project before saving and reports inaccessible projects',async t=>{
  const {gitlab,verifyCiProject,explainCiError}=await import('../src/core/health/ci');
  const target=gitlab.target('origin','ssh://git@gitlab.example.org:12501/group/sub/app.git')!;
  let status=200;
  let name='group/sub/app';
  t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
    assert.equal(url,'https://gitlab.example.org/api/v4/projects/group%2Fsub%2Fapp');
    assert.equal(options.redirect,'manual');
    return Response.json({path_with_namespace:name},{status});
  });
  await verifyCiProject(target,'fixture');
  name='group/different';
  await assert.rejects(verifyCiProject(target,'fixture'),/does not match/);
  status=404;
  await assert.rejects(verifyCiProject(target,'fixture'),error=>/repository path and account access/.test(explainCiError(error,true)));
});
