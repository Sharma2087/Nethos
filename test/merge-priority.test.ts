// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Branch, Project, Session, Snapshot } from '../src/core/types';
import { changePriority, compareThread, heldFor, mergeNotice, priorityFor, recentPeers, reconcilePriority } from '../src/core/merge-priority';
import { WorkRecord } from '../src/core/record';
import { Engine } from '../src/core/engine';
import { isReady } from '../src/core/lifecycle';
import { renderInbox, renderContext } from '../src/cli/render';
import { landedOnBase } from '../src/core/landed';
import { aheadBehind, listBranches } from '../src/core/git';
import { commitStatus } from '../src/core/commit-status';
import { featureStatus } from '../ui/src/featureStatus';
import type { FeatureView } from '../src/core/work';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(),'order-'));
  const git = (...args:string[]) => execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
  git('init','-q','-b','main');
  const commit = (file:string, text:string) => {
    writeFileSync(join(dir,file),text+'\n');
    git('add',file);
    git('commit','-qm',text);
    return git('rev-parse','HEAD');
  };
  const base = commit('shared.txt','base');
  git('switch','-qc','one');
  const a = commit('shared.txt','first');
  git('switch','-qc','two','main');
  const b = commit('shared.txt','second');
  git('switch','-qc','free','main');
  const c = commit('other.txt','different');
  git('switch','-q','one');
  const now = Date.now();
  const sessions = ['one','two'].map((branch,i) => ({
    branch, id:i?'codex:lane-two':'claude:lane-one', projectId:dir, tool:i?'codex':'claude', kind:'main', cwd:dir,
    title:branch, updatedAt:now, reportedBranch:branch, worktreePath:i ? undefined : dir,
  } as Session));
  const branches = ['main','one','two','free'].map((name,i) => ({
    name, head:[base,a,b,c][i], isBase:!i, ahead:i?1:0, sessionIds:sessions.filter(s=>s.branch===name).map(s=>s.id),
    state:'active', activity:'active', features:[], worktrees:i===1?[dir]:[], exists:true, lastActivityAt:now, dirty:0, tools:[],
  } as Branch));
  const project = { id:dir, root:dir, slug:'fixture', name:'Test', commonDir:join(dir,'.git'), baseBranch:'main',
    branches, sessionIds:sessions.map(s=>s.id), worktrees:[{path:dir,branch:'one',exists:true}], signals:[], remotes:[] } as unknown as Project;
  const snap = { projects:[project], sessions, generatedAt:now } as Snapshot;
  const mark = {action:'mark' as const,project:dir, base:'main',thread:sessions[0].id,branch:'one',head:a};
  const clear = (id:string) => changePriority(snap,{action:'clear',id,project:dir,base:'main'},()=>snap);
  t.after(async () => {
    const first = priorityFor(project);
    if (first) await clear(first.id);
    rmSync(dir,{recursive:true,force:true});
  });
  return { project, sessions, snap, branches, git, commit, now, mark, clear };
}

test('a nested merge is visible on a live thread until its tip advances', async t => {
  const {project, snap, branches, git, commit, now, mark} = fixture(t);
  git('switch','-qc','integration/auth','free');
  git('merge','--no-ff','-qm','Combine','one');
  const via = git('rev-parse','HEAD');
  git('switch','-q','main');
  git('merge','--no-ff','-qm','Release','integration/auth');
  const target = branches[0].head = git('rev-parse','HEAD');
  git('switch','-q','one');
  branches.push({...branches[3],name:'integration/auth',head:via,ahead:0,sessionIds:[]});
  const original = branches[1];
  original.ahead = (await aheadBehind(project.root,target,original.head!))?.ahead;
  const check = async () => (await landedOnBase(project.root,project.commonDir!,'main',target,branches,now-86400000,[]))
    .landed.find(x=>x.branch==='one')?.inclusion;
  original.inclusion = await check();
  assert.deepEqual(original.inclusion,{merge:target,via,carrier:'integration/auth'});
  original.state = 'merged';
  const compare = () => compareThread(snap,project.id,mark.thread);
  const row = await compare();
  assert.equal(row?.commits.included,true);
  assert.equal(row?.commits.via,'integration/auth');
  assert.deepEqual(row?.peers,[]);
  assert.equal(row?.markable,false);
  original.state = 'working';
  original.dirty = 1;
  assert.equal((await compare())?.commits.inUse,true);
  assert.equal((await compare())?.commits.dirty,1);
  git('switch','-q','main');
  git('branch','-d','integration/auth');
  git('switch','-q','one');
  branches.pop();
  original.inclusion = await check();
  assert.equal(commitStatus(project,original).via,via.slice(0,8));
  original.head = commit('new.txt','later');
  original.ahead = (await aheadBehind(project.root,target,original.head))?.ahead;
  assert.equal(commitStatus(project,original).included,false);
  assert.equal(commitStatus(project,original).kind,'ahead');
  git('branch','-f','main','two');
  await assert.rejects(compare(),/branch moved/i);
});

test('empty branches and missing evidence are never labeled as merges', t => {
  const {project,branches} = fixture(t);
  const b = {...branches[1],ahead:0,noCommits:true,head:branches[0].head};
  assert.equal(commitStatus(project,b).kind,'empty');
  assert.equal(commitStatus(project,{...b,ahead:undefined}).kind,'unknown');
  assert.equal(commitStatus({...project,baseBranch:'release'},b).included,false);
});

test('identical tracked files after a squash do not establish ancestry', async t => {
  const {project, branches, git, commit} = fixture(t);
  const head = commit('extra.txt','second change');
  git('switch','-q','main');
  git('merge','--squash','-q','one');
  git('commit','-qm','squash');
  const refs = await listBranches(project.root,true);
  const target = refs.find(r=>r.name === 'main')!;
  const source = refs.find(r=>r.name === 'one')!;
  assert.ok(source.tree && source.tree === target.tree);
  branches[0].head = target.head;
  const status = commitStatus(project,{...branches[1],head,...await aheadBehind(project.root,target.head,head),sameTree:true});
  assert.equal(status.kind,'matching');
  assert.equal(status.included,false);
  assert.match(status.detail,/2 commits/);
});

test('ledger recommendations remain available when local history changes', t => {
  const {project,branches} = fixture(t);
  const next = 'Merge the reviewed branch.';
  const f = {branches:[], includedBranches:['one'],resume:{active:'none — Review closed.',next,blockers:'None in phase one.'}} as unknown as FeatureView;
  branches[1].ahead = 0;
  const done = featureStatus(f,project);
  assert.equal(done.active,'Review closed.');
  assert.equal(done.savedNext,next);
  assert.equal(done.next,undefined);
  assert.match(done.review!,/another branch/);
  branches[1].dirty = 1;
  assert.match(featureStatus(f,project).review!,/local edits/i);
  branches[1].ahead = 1;
  assert.equal(featureStatus(f,project).next,next);
  assert.equal(featureStatus(f,project).review,undefined);
  assert.equal(featureStatus({...f,branches:['missing']},project).savedNext,undefined);
});

test('one priority per base, no replacement or stale release, check-in notice stays separate from replies', async t => {
  const { project, sessions, snap, mark, clear } = fixture(t);
  const results = await Promise.allSettled([1,2].map(()=>changePriority(snap,mark,()=>snap)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const saved = priorityFor(project)!;
  assert.equal(saved.branch, 'one');
  assert.equal(priorityFor({...project, baseBranch:'release'}),undefined);
  await assert.rejects(clear('old'),/changed/);
  project.mergePriority = saved;
  assert.match(heldFor(project,'two')!,/Waiting for one/);
  assert.equal(heldFor(project,'one'),undefined);
  assert.match(mergeNotice(project,'one')!, /not permission/);
  const record = new WorkRecord({current:async()=>snap} as never, {} as never);
  const check = () => record.inbox({cwd:project.root,thread:sessions[1].id});
  for (let i=0;i<2;i++) {
    const inbox = await check();
    assert.equal(inbox.messages.length,0);
    assert.match(renderInbox(inbox),/Continue your work. Do not merge/);
    const context = { ...inbox, others:[], overlaps:[], landed:{count:0,newest:[]}, notes:[], decisions:[], cwd:project.root };
    assert.match(renderContext(context), /Do not merge/);
  }
  await clear(saved.id);
  assert.equal((await check()).mergeOrder,undefined);
});

test('a hold overrides existing and refreshed readiness without clearing open requests, and is reversible', async t => {
  const {project,snap,mark,branches,now,sessions} = fixture(t);
  const engine = new Engine();
  engine.snapshot = snap;
  const peer = branches[3];
  peer.lastActivityAt = now-3*3600000;
  sessions[1].status = {status:'needs-you', since:now} as Session['status'];
  const evidence = new Map([[peer.name,{ head:peer.head, verdict:'ready' as const, summary:'Ready' }]]);
  engine.applyRecord(project.id,{evidence});
  assert.equal(isReady(peer),true);
  const first = await engine.setMergePriority(mark);
  assert.equal(isReady(peer),false);
  assert.match(peer.evidence!.summary,/Waiting for one/);
  engine.applyRecord(project.id,{evidence});
  assert.equal(isReady(peer),false);
  assert.equal(branches[2].needsYou?.count,1);
  await engine.setMergePriority({action:'clear',project:project.id,base:'main',id:first!.id});
  assert.equal(isReady(peer),true);
  assert.equal(branches[2].needsYou?.count,1);
});

test('a peer marked first is compared from the receiving thread and invalid checkouts cannot take priority', async t => {
  const {project,sessions,snap,mark,branches,git} = fixture(t);
  sessions[0].worktreePath = '/unknown';
  await assert.rejects(changePriority(snap,mark,()=>snap),/unmerged/);
  sessions[0].worktreePath = project.root;
  await changePriority(snap,mark,()=>snap);
  const other = await compareThread(snap, project.id, sessions[1].id);
  assert.equal(other?.priority?.branch,'one');
  assert.deepEqual(other?.peers.find(p=>p.branch==='one')?.paths,['shared.txt']);
  git('update-ref','refs/heads/main',mark.head);
  branches[0].head = mark.head;
  await reconcilePriority(project);
  assert.equal(priorityFor(project),undefined);
  await assert.rejects(changePriority(snap,mark,()=>snap),/still needs merging/);
});

test('active comparisons check actual committed files, preserve refs and exclude merged, closed and stale branches', async t => {
  const {project:p, snap, branches, git, now, mark} = fixture(t);
  const before = git('show-ref');
  const result = await compareThread(snap,p.id,mark.thread);
  assert.deepEqual(result?.peers.find(r=>r.branch==='two')?.paths,['shared.txt']);
  assert.deepEqual(result?.peers.find(r=>r.branch==='free')?.paths,[]);
  assert.equal(git('show-ref'),before);
  assert.equal(git('status','--porcelain'),'');
  branches[2].lastActivityAt = now - 48 * 3_600_000;
  branches[3].state = 'merged';
  assert.deepEqual(recentPeers(p,branches[1],now).map(b=>b.name),['two']);
  assert.deepEqual(recentPeers(p,branches[1],now+1),[]);
  branches[2].state='closed';
  assert.deepEqual(recentPeers(p,branches[1],now),[]);
  branches[2].sessionIds.push(mark.thread);
  assert.equal(await compareThread(snap,p.id,mark.thread),undefined);
  await assert.rejects(changePriority(snap,mark,()=>snap),/unmerged/);
});

test('a moved checkout, wrong base or stale tip cannot be marked and a hold clears only after landing', async t => {
  const {project, snap, mark, git, commit, branches} = fixture(t);
  await assert.rejects(changePriority(snap,{...mark,base:'other'},()=>snap),/base/);
  await assert.rejects(changePriority(snap,mark,()=>undefined),/changed/);
  git('switch','-q','two');
  await assert.rejects(changePriority(snap,mark,()=>snap),/checkout/);
  git('switch','-q','one');
  await changePriority(snap,mark,()=>snap);
  const next = commit('more.txt','more');
  git('update-ref','refs/heads/main',mark.head);
  branches[0].head = mark.head;
  await reconcilePriority(project);
  assert.equal(priorityFor(project)?.head,mark.head);
  git('update-ref','refs/heads/main',next);
  branches[0].head = next;
  await reconcilePriority(project);
  assert.equal(priorityFor(project),undefined);
  await assert.rejects(changePriority(snap,mark,()=>snap),/moved/);
});
