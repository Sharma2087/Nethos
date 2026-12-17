// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conflictsForThread, currentProjectSignals, projectSessionTree } from '../ui/src/projectSessions';
import { retainedClause } from '../src/core/sources/types';
import { threadReferenceIdentity } from '../src/core/project-links';
import type { Session, Project } from '../src/core/types';

const now = 1_800_000_000_000, day = 86_400_000;
const thread = (id:string, age = 1): Session => ({
  id, nativeId:id, projectId:'p', tool:'claude', title:id, kind:'main', cwd:'/demo',
  branch:'one', createdAt:now-100*day, updatedAt:now-age*day,
});
const status = (s:Session, state:NonNullable<Session['status']>['status']) => {
  s.status = {status:state, reason:state, seenAt:now, since:s.updatedAt, sources:[], strength:'single'};
  return s;
};

test('focus keeps the exact parent and paused lane, includes kept history, and searches past the recent cutoff', () => {
  const parent = thread('parent',20);
  const child = status(thread('lane',6),'self-waiting');
  child.parentId = parent.id;
  child.meta = {desktopSpawn:true};
  const old = thread('old',10);
  const kept = thread('kept',55);
  kept.tracking = 'kept';
  const running = status(thread('running',5),'working');
  const gone = status(thread('gone'),'working');
  gone.closed = true;
  const list = [parent,child,old,kept,running,gone,thread('recent'),thread('boundary',3)];
  const view = (query='', selected?:string) => projectSessionTree(list,undefined,query,now,selected,3);
  const current = view();
  assert.equal(current.next?.session.id, 'running');
  assert.deepEqual(current.roots.map(r => [r.session.id,r.section]),[
    ['recent','Recent'],['running','Working'],['parent','Paused'],['kept','Kept']]);
  assert.equal(current.roots[2].children[0].session.id,'lane');
  assert.equal(view('old').next?.session.id,'old');
  assert.ok(view('', old.id).roots.find(r => r.selectedPath));
  assert.equal(view('gone').roots.length,0);
  parent.closed = true;
  assert.ok(view().roots.some(r => r.session.id === 'lane'));
});

test('explicit tracking survives activity, rejects stale changes and recovers only the original source', async t => {
  const data = mkdtempSync(join(tmpdir(),'nf-'));
  t.after(() => rmSync(data,{recursive:true,force:true}));
  process.env.NETHOS_DATA = data;
  process.env.NETHOS_NO_SECRETS = '1';
  const { readTracking, retainedIds, changeTracking, applyThreadTracking, changeMissingTracking } = await import('../src/core/tracking');
  const s = thread('lane');
  const p = { id:'p', sessionIds:[s.id] } as Project;
  const identity = threadReferenceIdentity(s,p);
  const change = { id:s.id, project:p.id, updatedAt:s.updatedAt, identity, expected:'auto', action:'keep' } as const;
  const apply = (session?:Session) => applyThreadTracking(p, new Map(session ? [[session.id,session]] : []), readTracking());
  assert.throws(() => changeTracking(p,s,{...change,updatedAt:0}));
  assert.throws(() => changeTracking(p,s,{...change,project:'another'}));
  changeTracking(p,s,change);
  assert.throws(() => changeTracking(p,s,change));
  apply(s);
  assert.equal(s.tracking,'kept');
  assert.deepEqual([...retainedIds(readTracking(),'claude')],['lane']);
  assert.equal(retainedIds(readTracking(),'codex').size,0);
  changeTracking(p,s,{...change,expected:'kept',action:'stop'});
  s.updatedAt += day;
  apply(s);
  assert.equal(s.closed,true);
  assert.equal(retainedIds(readTracking(),'claude').size,0);
  changeTracking(p,s,{...change,expected:'stopped',updatedAt:s.updatedAt,action:'restore'});
  apply(s);
  assert.equal(s.tracking,'kept');
  assert.ok(!s.closed);
  changeTracking(p,s,{...change,expected:'kept',updatedAt:s.updatedAt,action:'stop'});
  apply();
  const recover = {...change, expected:'stopped', action:'recover', updatedAt:0} as const;
  assert.throws(() => changeMissingTracking(p,{...recover,id:'other'}));
  changeMissingTracking(p,recover);
  const recycled = {...s,createdAt:now};
  apply(recycled);
  assert.equal(recycled.tracking,undefined);
  assert.equal(p.missingThreads?.[0].identity,identity);
  apply(s);
  assert.equal(s.tracking,'kept');
  assert.equal(p.missingThreads,undefined);
  assert.throws(() => changeMissingTracking(p,{...change,expected:'kept',action:'forget'}));
  assert.equal(retainedClause('id',new Set(['lane', "x') or 1=1 --"])), " or id in ('lane')");
});

test('thread review shows the two Git conflicts once and drops a changed pair or moved checkout', async t => {
  const {mergeResult} = await import('../src/core/landing/git');
  const dir = mkdtempSync(join(tmpdir(),'nf-git-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const git = (...args:string[]) => execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
  git('init','-q','-b','main');
  git('config','user.name','Test');
  git('config','user.email','test@example.invalid');
  const files = ['client.js','server.js'];
  const commit = (name:string) => {
    for (const file of files) writeFileSync(join(dir,file), 'export const handlers = [\n  "base",\n' +
      (name === 'base' ? '' : '  "'+name+'",\n') + '];\n');
    git('add',...files);
    git('commit','-q','-m',name);
    return git('rev-parse','HEAD');
  };
  commit('base');
  git('checkout','-qb','one');
  const a = { branch:'one', head:commit('one') };
  git('checkout','-qb','two','main');
  const b = { branch:'two', head:commit('two') };
  const run = spawnSync('git',['-C',dir,'merge-tree','--write-tree','--name-only','--no-messages','-z',a.head,b.head],{encoding:'utf8'});
  assert.equal(run.status,1,run.stderr);
  const verdict = mergeResult({code:run.status,stdout:run.stdout});
  assert.deepEqual(verdict?.paths,files);
  const s = thread('lane');
  const overlap = {a,b,merge:'conflict',conflictFiles:verdict!.paths};
  const p = {id:'p', branches:[a,b].map(r => ({name:r.branch,head:r.head,exists:true,state:'active',sessionIds:r===a?[s.id]:[]})),
    signals:[{overlap},{overlap:{...overlap,a:b,b:a}}]} as unknown as Project;
  const check = () => conflictsForThread(p,s,'one');
  const risk = {id:'behind',rule:'behind-base',severity:'warn',title:'Behind base',detail:'one'} as const;
  p.signals.push(risk);
  assert.deepEqual(currentProjectSignals(p), [p.signals[0],risk]);
  assert.deepEqual(check().map(c => [c.peer,c.count]),[['two','2 files']]);
  assert.deepEqual(conflictsForThread(p,s,'two'),[]);
  assert.deepEqual(conflictsForThread(p,{...s,reportedBranch:'other'},'one'),[]);
  p.branches[1].sessionIds = [s.id];
  assert.deepEqual(check(),[]);
  p.branches[1].sessionIds = [];
  p.branches[1].head = git('rev-parse','main');
  assert.deepEqual(currentProjectSignals(p), [risk]);
  assert.deepEqual(check(),[]);
  p.branches[1].head = b.head;
  p.signals.length = 1;
  overlap.merge = 'clean';
  assert.deepEqual(check(),[]);
  assert.equal(git('status','--porcelain'),'');
  assert.equal(git('rev-parse','one'),a.head);
  assert.equal(git('rev-parse','two'),b.head);
});

test('provider notices cannot become the latest user answer', async () => {
  const { claudeTurn } = await import('../src/core/sources/claude');
  const { codexTurn } = await import('../src/core/sources/codex');
  const claude = (content:string) => ({type:'user',message:{content}});
  const codex = (text:string) => ({type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text}]}});
  const ask = 'Review the change.';
  assert.equal(claudeTurn([claude(ask),claude('None of the sessions you started is working now; their notes are above.'),
    claude('This came from another Claude session — not typed by your user, but very likely working on their behalf.')]).lastAsk,ask);
  assert.equal(codexTurn([codex(ask),codex('Continue working toward the active thread goal. Use the current goal_objective context as the task to pursue.')]).lastAsk,ask);
});
