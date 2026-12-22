// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session, Project, Snapshot } from '../src/core/types';
import { threadReferenceIdentity } from '../src/core/project-links';
import { sidebarProjects } from '../ui/src/projectFolders';

const scratch = mkdtempSync(join(tmpdir(), 'members-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

function thread(id: string, updatedAt: number, extra: Partial<Session> = {}): Session {
  return { id: 'codex:' + id, nativeId: id, tool: 'codex', kind: 'main', title: id, cwd: '/demo', updatedAt, ...extra };
}

test('a quiet first scan offers recent projects and lets the user browse the rest', () => {
  const projects = Array.from({length: 9}, (_, i) => ({
    id: String(i), name: 'Quiet', counts: { active: 0 }, lastActivityAt: i,
  }));
  const { visibleProjects, quiet } = sidebarProjects(projects, undefined, false);
  assert.ok(visibleProjects.includes(projects.at(-1)!));
  assert.ok(visibleProjects.length > 1 && quiet > 0);
  assert.equal(visibleProjects.length + quiet, projects.length);
  assert.equal(sidebarProjects(projects, undefined, true).visibleProjects.length, projects.length);
});

test('browse active threads first, filter stopped or unassigned and exclude ambiguous, hidden and background records', async () => {
  const { threadChoices } = await import('../src/core/project-members');
  const projects = [{ id:'here', name:'Alpha' }, { id:'other', name:'Beta' }] as Project[];
  const sessions = [
    thread('here', 25, {projectId:'here'}), thread('away', 15, {projectId:'other', reportedBranch:'work/billing'}),
    thread('private', 17, {projectId:'hidden'}), thread('stopped', 33, {closed:true,projectId:'here'}),
    thread('old', 1, {firstPrompt:'Never in picker'}), thread('ambiguous', 20), thread('ambiguous', 15),
    thread('sub', 19, {kind:'subagent'}),
  ];
  const view = (term = '', filter = 'all', count = 30) => threadChoices({projects, sessions} as Snapshot, 'here', term, count, filter);
  assert.deepEqual(view().rows.map(row => row.title), ['away','old','stopped']);
  assert.equal(view('', 'all', 1).total, 3);
  assert.equal(view('', 'all', 1).rows.length, 1);
  assert.equal(view('billing BETA').rows[0].id, sessions[1].id);
  assert.deepEqual(view('', 'stopped').rows.map(r => r.here), [true]);
  assert.deepEqual(view('', 'unassigned').rows.map(r => r.title), ['old']);
  assert.equal(JSON.stringify(view()).includes('Never in picker'), false);
});

test('one selection moves only the chosen threads, survives a restart and supports returning to folder tracking', async t => {
  const { Engine } = await import('../src/core/engine');
  const { SOURCES } = await import('../src/core/sources');
  const { threadChoices } = await import('../src/core/project-members');
  const { readTracking } = await import('../src/core/tracking');
  const engine = new Engine();
  const from = join(scratch, 'alpha'), into = join(scratch, 'beta');
  const now = Date.now();
  const data = [
    thread('move',now,{cwd:from}), thread('sibling',now-1,{cwd:from}),
    thread('other',now-2,{cwd:join(scratch, 'unassigned')}), thread('restore', now-3, {cwd:into}),
  ];
  const originals = SOURCES.splice(0, SOURCES.length, {
    id:'codex', label:'Codex', color:'black', detect:async () => ({ok:true,detail:''}),
    collect:async () => data.map(row => ({...row})),
  });
  t.after(() => { SOURCES.splice(0, SOURCES.length, ...originals); });
  const defs = [{id:'a',name:'Alpha',folders:[from]}, {id:'b',name:'Beta',folders:[into]}];
  engine.updateSettings({...engine.settings, refreshSeconds:0, myProjects:defs, sources:{codex:true, cursor:false, claude:false}});
  const snap = await engine.refresh();
  const alpha = snap.projects.find(p=>p.def==='a')!, beta = snap.projects.find(p=>p.def==='b')!;
  const restore = snap.sessions.find(s=>s.nativeId==='restore')!;
  await engine.trackThread({project:beta.id, id:restore.id, identity:threadReferenceIdentity(restore,beta),
    updatedAt:restore.updatedAt, expected:'auto', action:'stop'});
  const { key, rows } = threadChoices(snap, beta.id, '', 30);
  const selections = rows.filter(row => row.title !== 'sibling');
  assert.equal(selections.length, 3);
  assert.equal(selections.at(-1)?.stopped, true);
  const change = {project:beta.id, key, selections};
  const before = readTracking();
  await assert.rejects(engine.addThreads({...change, selections:[...selections, selections[0]]}));
  await assert.rejects(engine.addThreads({...change, selections:[selections[0], {...selections[1], identity:'stale'}]}));
  assert.deepEqual(readTracking(), before);
  assert.equal((await engine.addThreads(change)).added, 3);
  await assert.rejects(engine.addThreads(change));
  const fresh = new Engine();
  const updated = await fresh.refresh();
  assert.deepEqual(fresh.project(updated,alpha.id)?.project.sessionIds, ['codex:sibling']);
  assert.equal(updated.unassigned.length, 0);
  const members = fresh.project(updated,beta.id)!.sessions;
  assert.deepEqual(members.map(s => s.id).sort(), selections.map(s => s.id).sort());
  assert.ok(members.every(s=>s.tracking === 'kept' && !s.closed && s.projectId === beta.id));
  assert.equal((await fresh.projectPreview(defs, 'b')).threads, 3);
  assert.equal((await fresh.projectPreview(defs, 'a')).threads, 1);
  assert.ok(data.every(s => !s.projectId && !s.tracking));
  const moved = members.find(s=>s.nativeId==='move')!;
  await fresh.trackThread({id:moved.id, identity:moved.trackingIdentity!, updatedAt:moved.updatedAt, project:beta.id, expected:'kept', action:'auto'});
  assert.ok(fresh.project(await fresh.current(),alpha.id)!.project.sessionIds.includes(moved.id));
});

test('a foreign thread follows its chosen project without entering local Git branch evidence or crossing identities', async () => {
  const { assignProjectThreads, assignedRoots } = await import('../src/core/project-members');
  const s = thread('foreign', 10, {createdAt:4});
  for (const target of ['/app/.git','folder:/app']) {
    const t = {version:1 as const, sessions:{}, branches:{}, preferences:{
      identity:{ owner:'repository:' + target, id:s.id, nativeId:s.nativeId, title:s.title, tool:s.tool,
        mode:'kept' as const, assignment:{source:threadReferenceIdentity(s), root:'/app'} },
    }};
    const folder = target.startsWith('folder:');
    assert.deepEqual(assignedRoots(t)[folder ? 'folders' : 'repos'], ['/app']);
    for (const changed of [false,true]) {
      const candidate = changed ? {...s,createdAt:5} : s;
      const groups = { claimed: new Map(), byCommon: new Map<string, Session[]>([['source',[candidate]], ['/app/.git',[]]]),
        byFolder:new Map<string, Session[]>([['/app',[]]]), unassigned:[] };
      const extras = assignProjectThreads(t,[candidate],groups,()=>false);
      assert.deepEqual(groups.byCommon.get('/app/.git'), []);
      assert.deepEqual(groups.byCommon.get('source'), changed ? [candidate] : []);
      assert.deepEqual(folder ? groups.byFolder.get('/app') : extras.get(target) ?? [], changed ? [] : [candidate]);
    }
  }
});
