// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearLocateCache, locateRepo } from '../src/core/git';
import { clearFolderAccessIssues, folderAccessDenied, folderAccessIssues, folderPresence } from '../src/core/folder-access';
import type { Session } from '../src/core/types';

const scratch = mkdtempSync(path.join(process.env.AETHER_TMP ?? tmpdir(), 'permissions-'));
process.env.NETHOS_DATA = path.join(scratch, 'profile');
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));
const fs = createRequire(__filename)('node:fs') as typeof import('node:fs');
const denied = (code: 'EPERM' | 'EACCES') => Object.assign(new Error(code), { code });
const reset = () => { clearLocateCache(); clearFolderAccessIssues(); };

test('a denied linked-worktree file is recoverable and never cached as a non-repository', t => {
  const checkout = path.join(scratch, 'linked'), common = path.join(scratch, 'main', '.git');
  const gitdir = path.join(common, 'worktrees', 'linked');
  mkdirSync(checkout, {recursive:true}); mkdirSync(gitdir, {recursive:true});
  writeFileSync(path.join(checkout, '.git'), 'gitdir: ' + gitdir + '\n');
  writeFileSync(path.join(gitdir, 'commondir'), '../..\n');
  reset();
  const read = fs.readFileSync;
  let blocked = true;
  t.mock.method(fs, 'readFileSync', (file: string, ...args: unknown[]) => {
    if (blocked && file === path.join(checkout, '.git')) throw denied('EPERM');
    return (read as (...args: unknown[]) => unknown)(file, ...args);
  });
  assert.equal(locateRepo(checkout), undefined);
  assert.equal(folderAccessDenied(checkout), true);
  assert.deepEqual(folderAccessIssues(), [{path:path.join(checkout,'.git'), code:'EPERM', operation:'read'}]);
  blocked = false;
  clearFolderAccessIssues();
  assert.equal(locateRepo(checkout)?.commonDir, fs.realpathSync(common));
  assert.deepEqual(folderAccessIssues(), []);
});

test('a denied nested .git never assigns the accessible parent, while an absent .git still can', t => {
  const parent = path.join(scratch, 'outer'), nested = path.join(parent, 'nested');
  mkdirSync(path.join(parent, '.git'), {recursive:true}); mkdirSync(nested);
  reset();
  const stat = fs.statSync;
  let blocked = true;
  t.mock.method(fs, 'statSync', (file: string, ...args: unknown[]) => {
    if (blocked && file === path.join(nested, '.git')) throw denied('EACCES');
    return (stat as (...args: unknown[]) => unknown)(file, ...args);
  });
  assert.equal(locateRepo(nested), undefined);
  assert.equal(folderAccessDenied(nested), true);
  blocked = false;
  clearFolderAccessIssues();
  assert.equal(locateRepo(nested)?.commonDir, fs.realpathSync(path.join(parent,'.git')));
});

test('denied commondir and realpath probes do not manufacture a new repository identity', t => {
  const checkout = path.join(scratch, 'common-linked'), gitdir = path.join(scratch, 'shared', '.git', 'worktrees', 'linked');
  mkdirSync(checkout, {recursive:true}); mkdirSync(gitdir, {recursive:true});
  writeFileSync(path.join(checkout,'.git'), 'gitdir: ' + gitdir + '\n');
  writeFileSync(path.join(gitdir,'commondir'), '../..\n');
  const read = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', (file: string, ...args: unknown[]) => {
    if (file === path.join(gitdir,'commondir')) throw denied('EPERM');
    return (read as (...args: unknown[]) => unknown)(file, ...args);
  });
  reset();
  assert.equal(locateRepo(checkout), undefined);
  assert.equal(folderAccessDenied(checkout), true);
  assert.equal(folderAccessIssues()[0].path, path.join(gitdir,'commondir'));
  mock.mock.restore();
  const real = fs.realpathSync;
  t.mock.method(fs, 'realpathSync', (file: string, ...args: unknown[]) => {
    if (file === checkout) throw denied('EACCES');
    return (real as (...args: unknown[]) => unknown)(file, ...args);
  });
  reset();
  assert.equal(locateRepo(checkout), undefined);
  assert.equal(folderAccessIssues()[0].operation, 'realpath');
});

test('folder presence distinguishes denied and deleted folders', t => {
  const folder = path.join(scratch, 'protected');
  const stat = fs.statSync;
  t.mock.method(fs, 'statSync', (file: string, ...args: unknown[]) => {
    if (file === folder) throw denied('EPERM');
    return (stat as (...args: unknown[]) => unknown)(file, ...args);
  });
  reset();
  assert.equal(folderPresence(folder), 'blocked');
  assert.equal(folderPresence(path.join(scratch,'deleted')), 'missing');
});

test('mixed repository scans retain known identity on denial, keep new blocked threads visible, and recover on retry', async t => {
  const { Engine } = await import('../src/core/engine');
  const { SOURCES } = await import('../src/core/sources');
  const repos = path.join(scratch, 'scan');
  mkdirSync(repos);
  const g = (root: string, ...args: string[]) => execFileSync('git', ['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args], {encoding:'utf8'}).trim();
  const makeRepo = (name: string) => {
    const root = path.join(repos,name); mkdirSync(root);
    g(root,'init','-q','-b','main'); writeFileSync(path.join(root,'file.txt'),'base\n');
    g(root,'add','file.txt'); g(root,'commit','-q','-m','base');
    return root;
  };
  const primary = makeRepo('primary'), healthy = makeRepo('healthy'), linked = path.join(primary,'.claude','worktrees','fixture');
  g(primary,'worktree','add','-q','-b','feature',linked);
  writeFileSync(path.join(linked,'feature.txt'),'feature\n');
  g(linked,'add','feature.txt'); g(linked,'commit','-q','-m','feature');
  const now = Date.now();
  let data: Session[] = [
    {id:'codex:known', nativeId:'known', tool:'codex',kind:'main',title:'Known',cwd:linked,reportedBranch:'feature',updatedAt:now},
    {id:'codex:healthy',nativeId:'healthy',tool:'codex',kind:'main',title:'Healthy',cwd:healthy,updatedAt:now},
  ];
  const originals = SOURCES.splice(0,SOURCES.length,{
    id:'codex',label:'Codex',color:'black',detect:async()=>({ok:true,detail:''}),collect:async()=>data.map(s=>({...s})),
  });
  t.after(()=>{SOURCES.splice(0,SOURCES.length,...originals);});
  const engine = new Engine();
  engine.settings = {...engine.settings,refreshSeconds:0,pinnedRepos:[],myProjects:[],projects:{},sources:{codex:true,claude:false,cursor:false}};
  const first = await engine.refresh();
  const known = first.sessions.find(s=>s.nativeId==='known')!;
  const original = first.projects.find(p=>p.id===known.projectId)!;
  assert.ok(original.commonDir && original.branches.some(b=>b.name==='feature'));
  const read = fs.readFileSync;
  let blocked = true;
  t.mock.method(fs,'readFileSync',(file:string,...args:unknown[])=>{
    if(blocked && file===path.join(linked,'.git')) throw denied('EPERM');
    return (read as (...args:unknown[])=>unknown)(file,...args);
  });
  data = [...data,{id:'codex:new',nativeId:'new',tool:'codex',kind:'main',title:'Newly discovered',cwd:linked,updatedAt:now}];
  const second = await engine.rescan();
  const retained = second.projects.find(p=>p.id===original.id)!;
  assert.equal(retained.access?.state,'blocked');
  assert.equal(retained.access?.lastReadAt,first.generatedAt);
  assert.deepEqual(retained.branches,[]);
  assert.equal(retained.mergePriority,undefined);
  assert.ok(retained.sessionIds.includes('codex:known'));
  assert.equal(second.sessions.find(s=>s.id==='codex:known')?.meta?.cwdMissing,undefined);
  assert.equal(second.sessions.find(s=>s.id==='codex:known')?.meta?.cwdAccessDenied,true);
  assert.ok(second.unassigned.includes('codex:new'));
  assert.equal(second.projects.find(p=>p.root===fs.realpathSync(healthy))?.access,undefined);
  assert.ok(second.accessIssues?.some(issue=>issue.path===path.join(linked,'.git')));
  assert.equal(engine.summaries(second).find(p=>p.id===original.id)?.counts.ready,0);
  await assert.rejects(engine.cleanup(original.id),/folder access/i);

  const fresh = new Engine(); fresh.settings = engine.settings;
  const startup = await fresh.refresh();
  assert.ok(startup.unassigned.includes('codex:known'));
  assert.equal(startup.projects.some(p=>p.id===original.id),false,'initial denial provides no repository identity');
  assert.ok(startup.projects.some(p=>p.root===fs.realpathSync(healthy)));

  blocked = false;
  const recovered = await engine.rescan();
  assert.deepEqual(recovered.accessIssues,[]);
  assert.equal(recovered.projects.find(p=>p.id===original.id)?.access,undefined);
  assert.ok(recovered.projects.find(p=>p.id===original.id)?.branches.some(b=>b.name==='feature'));
  assert.equal(recovered.sessions.find(s=>s.id==='codex:known')?.meta?.cwdAccessDenied,undefined);
  assert.equal(recovered.sessions.find(s=>s.id==='codex:new')?.projectId,original.id);

  const stat = fs.statSync;
  t.mock.method(fs,'statSync',(file:string,...args:unknown[])=>{
    if(file===linked) throw denied('EACCES');
    return (stat as (...args:unknown[])=>unknown)(file,...args);
  });
  const folderBlocked = await engine.rescan();
  assert.equal(folderBlocked.sessions.find(s=>s.id==='codex:known')?.meta?.cwdAccessDenied,true);
  assert.equal(folderBlocked.sessions.find(s=>s.id==='codex:known')?.meta?.cwdMissing,undefined);
  assert.equal(folderBlocked.projects.find(p=>p.id===original.id)?.access?.state,'blocked');
});
