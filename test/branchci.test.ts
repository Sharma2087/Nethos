// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchCi, ciTargetKey, compareFailures, directBranchTargets, judgeCommit } from '../src/core/health/branches';
import { gitlab, type CiRun } from '../src/core/health/ci';
import { healthRoutes, type Access } from '../src/core/health/routes';
import { baseHealth, readBaseCi } from '../src/core/health';
import type { Project } from '../src/core/types';

const run = (id: string, status: CiRun['status'], name?: string): CiRun => ({ id, status, sha: 'abc', at: Number(id), name });

function connectedProject(id:string) {
  return {
    id, root:'/fixture', baseBranch:'base',
    branches:[{name:'base',head:'base-tip',isBase:true},{name:'one',head:'one-tip'},{name:'two',head:'two-tip'}],
    remotes:['origin','mirror'].map(name=>({name,url:'https://gitlab.com/example/'+name+'.git'}))
  } as Project;
}

test('automatic checks respect a saved agent source, local only and a primary repository',async t=>{
  const project=connectedProject('preferences');
  let origin:Access={id:'agent',via:'claude'};
  let mirror:Access={id:'direct',via:'direct',implicit:true};
  t.mock.method(healthRoutes,'route',(_p:Project,target:{remote:string})=>target.remote==='origin'?origin:mirror);
  const direct=t.mock.method(gitlab,'runsForSha',async()=>[]);
  const agent=t.mock.method(healthRoutes,'checkBranch',async()=>[]);
  assert.deepEqual(await branchCi(project,['one']),[]);
  origin={via:'local',id:'local'};
  assert.deepEqual(await branchCi(project,['one']),[]);
  origin={via:'codex',id:'codex',primary:true};
  mirror={via:'direct',id:'direct'};
  assert.deepEqual(await branchCi(project,['one']),[]);
  origin={via:'direct',id:'direct',primary:true};
  assert.deepEqual(directBranchTargets(project).map(t=>t.remote),['origin']);
  assert.equal(direct.mock.callCount()+agent.mock.callCount(),0);
});

test('unselected GitLab and GitHub both wait for verified access before probing Direct',async t=>{
  const project=connectedProject('unselected');
  const {WorkRecord}=await import('../src/core/record');
  const record=new WorkRecord({} as never,{} as never);
  t.mock.method(healthRoutes,'route',()=>({id:'direct',via:'direct',implicit:true} as const));
  const bySha=t.mock.method(gitlab,'runsForSha',async()=>[]);
  const byBranch=t.mock.method(gitlab,'runs',async()=>[]);
  const target=gitlab.target('origin',project.remotes[0].url)!;
  const tips=new Map([[ciTargetKey(target),new Map([['one','one-tip']])]]);
  assert.deepEqual(directBranchTargets(project),[]);
  assert.deepEqual(await branchCi(project,['one'],tips,true),[]);
  const review=await record.refreshPipeline(project,'one','one-tip');
  assert.equal(review?.check.state,'unknown');
  assert.deepEqual(review?.ci.sources?.map(s=>s.implicit),[true,true]);
  assert.equal(bySha.mock.callCount()+byBranch.mock.callCount(),0);
  project.remotes.push({name:'hub',url:'https://github.com/team/project.git'});
  assert.deepEqual(directBranchTargets(project),[]);
});

test('base Health lists an implicit sibling without reading it until Direct is chosen explicitly',async t=>{
  const project=connectedProject('base-selection');
  let chosen:Access={via:'local',id:'local'};
  let sibling:Access={via:'direct',id:'direct',implicit:true};
  t.mock.method(healthRoutes,'route',(_p:Project,target:{remote:string})=>target.remote==='origin'?chosen:sibling);
  const reads=t.mock.method(gitlab,'runs',async()=>[]);
  const mirror=gitlab.target('mirror',project.remotes[1].url)!;
  for (const access of [chosen,{via:'claude',id:'selected'},{via:'codex',id:'selected'}] as Access[]) {
    chosen=access;
    const status=await readBaseCi(project,mirror,'base-tip');
    assert.deepEqual(status.target,mirror);
    assert.ok(status.access?.implicit);
    assert.equal(status.connected,false);
  }
  assert.equal(reads.mock.callCount(),0);
  sibling={via:'direct',id:'direct'};
  assert.equal((await readBaseCi(project,mirror,'base-tip')).connected,true);
  assert.equal(reads.mock.callCount(),1);
});

test('a readiness check sends each branch SHA only to its verified repository',async t=>{
  const project=connectedProject('verified');
  t.mock.method(healthRoutes,'route',()=>({id:'direct',via:'direct'}));
  const [origin,mirror]=directBranchTargets(project);
  const direct=t.mock.method(gitlab,'runsForSha',async(_t:unknown,sha:string)=>[{id:'1',sha,at:1,status:'success'}]);
  const runs=t.mock.method(gitlab,'runs',async()=>[]);
  const rows=await branchCi(project,['one','two'],new Map([
    [ciTargetKey(origin),new Map([['one','one-tip']])],
    [ciTargetKey(mirror),new Map([['two','two-tip']])],
  ]));
  assert.deepEqual(rows.map(r=>r.verdict),['passing','passing']);
  // Independent repository checks may start in either order.
  assert.equal(direct.mock.callCount(),2);
  assert.deepEqual(new Set(direct.mock.calls.map(c=>c.arguments.slice(0,2))),
    new Set([[origin,'one-tip'],[mirror,'two-tip']]));
  assert.equal(runs.mock.callCount(),0);
});

test('changing to local only mid-read blocks the next CI request and drops stale evidence',async t=>{
  const project=connectedProject('changed');
  let local=false;
  t.mock.method(healthRoutes,'route',()=>local?{via:'local',id:'local'}:{via:'direct',id:'direct'});
  const [origin]=directBranchTargets(project);
  const jobs=t.mock.method(gitlab,'failedJobs',async()=>[]);
  const fallback=t.mock.method(gitlab,'runs',async()=>{local=true;return [{id:'2',status:'failed',sha:'base-tip',at:5}];});
  t.mock.method(gitlab,'runsForSha',async()=>{local=true;return [];});
  const verified=new Map([[ciTargetKey(origin),new Map([['one','one-tip']])]]);
  assert.deepEqual(await branchCi(project,['one'],verified),[]);
  assert.equal(fallback.mock.callCount(),0);
  local=false;
  const status=await readBaseCi(project,origin,'base-tip');
  assert.equal(status.access?.via,'local');
  assert.equal(status.connected,false);
  assert.equal(jobs.mock.callCount(),0);
});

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

test('branch CI: reads each tip commit, compares failures with base, notices unpushed commits', async t => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, realpathSync, rmSync, writeFileSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { CI_PROVIDERS } = await import('../src/core/health/ci');
  const { branchCi } = await import('../src/core/health/branches');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-bci-')));
  const g = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  let jobsVisible = false, rerun = false, hasTests = false;
  let baseRuns: CiRun[] = [];
  const fake = {
    id: 'fake',
    label: 'FakeCI',
    tokenHelp: '',
    target: (remote: string, url: string) => (url.startsWith('fake:') ? { provider: 'fake', host: 'fake.invalid', project: 'p', remote } : undefined),
    runs: async (_t: unknown, ref: string) => (ref === 'base' ? baseRuns : []),
    runsForSha: async (_t: unknown, sha: string) =>
      sha === shas.a ? [{ id: 'a1', status: 'failed' as const, sha, at: 2 }] : sha === shas.b ? [{ id: 'b2', status: rerun ? 'running' as const : 'success' as const, sha, at: 3 }] : [],
    failedTests: async () => hasTests ? ['shared test'] : [],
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
    const baseRun: CiRun = { id: 'b1', status: 'failed', sha: shas.base, at: 1 };
    baseRuns = [baseRun];
    const [limited] = await branchCi(project, ['a']);
    const { ciCheck } = await import('../src/core/record/ready');
    assert.equal(limited.verdict, 'failing');
    assert.match(limited.comparisonIssue!, /job read access/);
    assert.doesNotMatch(limited.comparisonIssue!, /private provider/);
    assert.equal(ciCheck([limited]).state, 'unknown');
    jobsVisible = true;
    const verified = new Map([[ciTargetKey(directBranchTargets(project)[0]), new Map([['a', shas.a]])]]);
    // An accessible host may still have no final result for this exact base.
    const unresolved: CiRun[][] = [
      [], [{ ...baseRun, sha: 'older' }], [{ ...baseRun, status: 'running' }], [{ ...baseRun, status: 'canceled' }],
    ];
    for (const results of unresolved) {
      baseRuns = results;
      const [row] = await branchCi(project, ['a'], verified);
      assert.equal(row.verdict, 'failing');
      assert.deepEqual(row.failing, ['lint', 'test: api']);
      assert.deepEqual([row.sameAsBase, row.newHere], [[], []]);
      assert.ok(row.comparisonIssue);
      assert.equal(ciCheck([row]).state, 'unknown');
    }
    // A rerun on the same base commit can change which failures are new.
    baseRuns = [{ ...baseRun, status: 'success' }];
    const [againstGreen] = await branchCi(project, ['a'], verified);
    assert.deepEqual(againstGreen.newHere, ['lint', 'test: api']);
    assert.equal(ciCheck([againstGreen]).state, 'fail');
    baseRuns = [baseRun];
    const rows = await branchCi(project, ['a', 'b', 'c']);
    assert.deepEqual(
      rows.map((r) => [r.branch, r.verdict, r.pushed, r.sameAsBase, r.newHere]),
      [
        ['a', 'failing', true, ['lint'], ['test: api']],
        ['b', 'passing', true, [], []],
        ['c', 'none', false, [], []],
      ],
    );

    // A matching test name must never hide a separate failing job without a test report.
    hasTests = true;
    const [extraJob] = await branchCi(project,['a'],verified);
    assert.equal(extraJob.unit,'jobs');
    assert.deepEqual(extraJob.newHere,['test: api']);
    const {WorkRecord}=await import('../src/core/record');
    const record=new WorkRecord({} as never,{} as never);
    const denied=await record.refreshPipeline(project,'b',shas.b);
    assert.equal(denied?.check.state,'unknown');
    assert.ok(denied?.ci.sources?.[0].setup);
    assert.equal(await record.refreshPipeline(project,'b',shas.a),undefined);
    assert.equal((await record.refreshPipeline(project,'c',shas.c))?.ci.pushed,false);
    // A manual refresh under a fresh Health snapshot replaces the older cached green.
    const health=await baseHealth(project,true);
    rerun=true;
    const updated=await record.refreshPipeline(project,'b',shas.b);
    assert.equal(updated?.ci.verdict,'running');
    t.mock.method(Date,'now',()=>health.checkedAt + 91_000);
    assert.equal((await branchCi(project,['b']))[0].verdict,'running');

    // An explicit branch check is shared by Health and readiness. Passive reads
    // only consume the result for the same project, source and published SHA.
    const lab = {...project, remotes: [{name:'ci',url:'https://gitlab.com/team/project.git'}],
      branches:project.branches.map(b=>({...b,exists:true}))};
    let access:Access = {via:'codex',id:'fixture'};
    t.mock.method(healthRoutes,'route',()=>access);
    const direct=t.mock.method(gitlab,'runsForSha',async()=>{throw Error('Unexpected Direct read')});
    let fail = false;
    const reader=t.mock.method(healthRoutes,'checkBranch',async()=>{
      if (fail) throw Error('Connection unavailable');
      return [{id:'1',sha:shas.b,at:4,status:'success' as const,url:'https://gitlab.com/team/project/-/pipelines/1'}];
    });
    const review = () => record.refreshPipeline(lab,'b',shas.b);
    const source=(await review())!.ci.sources![0];
    assert.equal(source.agent?.via,'codex');
    assert.equal(reader.mock.callCount(),0);
    const check = () => healthRoutes.previewBranch(lab,source.agent!.target,'b',shas.b,access.id);
    await check();
    assert.equal((await review())!.check.state,'pass');
    assert.equal((await branchCi(lab,['a','b']))[0].url,'https://gitlab.com/team/project/-/pipelines/1');
    assert.equal(reader.mock.callCount(),1);
    assert.equal((await record.refreshPipeline(lab,'c',shas.c))!.ci.sources![0].agent,undefined);
    fail = true;
    await assert.rejects(check(),/unavailable/);
    assert.equal((await review())!.check.state,'unknown');
    fail = false;
    await check();
    healthRoutes.invalidate(lab);
    assert.equal((await review())!.check.state,'unknown');
    access = {...access, noPipelines:true};
    const limitedSource=(await review())!.ci.sources![0];
    assert.ok(limitedSource.setup);
    assert.equal(limitedSource.agent,undefined);
    assert.equal(direct.mock.callCount(),0);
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

test('explicit refresh bypasses a settled result and preserves pending workflows on the exact commit',async t=>{
  const project=connectedProject('manual-refresh');
  project.remotes=project.remotes.slice(0,1);
  t.mock.method(healthRoutes,'route',()=>({id:'direct',via:'direct'} as const));
  const [target]=directBranchTargets(project);
  const verified=new Map([[ciTargetKey(target),new Map([['one','one-tip']])]]);
  let first=true;
  const reads=t.mock.method(gitlab,'runsForSha',async()=>first?[{...run('1','success'),sha:'one-tip'}]:[]);
  t.mock.method(gitlab,'runs',async()=>[{...run('2','pending'),sha:'one-tip'},{...run('1','success'),sha:'other-tip'}]);
  assert.equal((await branchCi(project,['one'],verified))[0].verdict,'passing');
  first=false;
  assert.equal((await branchCi(project,['one'],verified))[0].verdict,'passing');
  assert.equal(reads.mock.callCount(),1);
  const [updated]=await branchCi(project,['one'],verified,true);
  assert.equal(updated.verdict,'running');
  assert.ok(!updated.stale);
  assert.equal(reads.mock.callCount(),2);
});
