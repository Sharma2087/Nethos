// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NotificationJournal } from '../src/core/notifications';
import type { Snapshot, Session, SourceHealth } from '../src/core/types';
import { allowed } from '../src/server/auth';

const file = () => path.join(mkdtempSync(path.join(tmpdir(),'cross-notices-')),'journal.json');
const source = (warn=false): SourceHealth => ({ tool:'claude',label:'Claude',ok:true,sessions:1,detail:'',durationMs:1,...(warn ? {unknown:{total:11,kinds:{fiction:11}}} : {}) });
function thread(at: number, since: number, confirmed=true, id='claude:one'): Session {
  return {id,nativeId:id,tool:'claude',kind:'main',title:'Review cache policy',cwd:'/example',updatedAt:at,projectId:'test',
    status:{status:'needs-you',reason:'approval',since,seenAt:at,sources:[],strength:confirmed?'confirmed':'single'}};
}
const snap = (at: number, sessions: Session[] = [], sources=[source()]): Snapshot =>
  ({generatedAt:at,sessions,sources,projects:[],windowDays:30,folders:[],unassigned:[],durationMs:1});
test('startup imports existing waits quietly, read history and mute survive restarts',() => {
  const path = file(), j = new NotificationJournal(path,true);
  j.observe(snap(100,[thread(100,1)],[source(true)]),100);
  assert.equal(j.view().items.length,1); assert.deepEqual(j.due(60000),[]);
  const entry = j.view().items.find(n=>n.thread)!;
  j.change({action:'read',ids:[entry.id]}); j.change({action:'preferences',popups:false,desktop:true});
  const reopened = new NotificationJournal(path,true);
  reopened.observe(snap(200,[thread(200,1)],[source(true)]),200);
  assert.equal(reopened.view().items.length,1); assert.equal(reopened.view().items.find(n=>n.thread)?.read,true);
  assert.equal(reopened.view().popups,false); assert.equal(reopened.view().desktop,true); assert.deepEqual(reopened.due(60000),[]);
});
test('transient and already-read notices never interrupt; resolved unread stays in history',() => {
  const j = new NotificationJournal(file());
  j.observe(snap(1),1); j.observe(snap(2,[thread(2,2)]),2); j.observe(snap(9000,[{...thread(9000,2),status:undefined}]),9000);
  assert.deepEqual(j.due(30000),[]); assert.equal(j.view().items[0].active,false); assert.equal(j.view().items[0].read,false);
  j.observe(snap(40000,[thread(40000,40000)]),40000);
  const id = j.view().items[0].id; j.change({action:'read',ids:[id]}); assert.deepEqual(j.due(70000),[]);
});
test('only openable conversations notify, even when a reader reports thousands of unfamiliar records',() => {
  const j = new NotificationJournal(file());
  const diagnostic = {...source(true),unknown:{total:25772,kinds:{'api-request-blob':6666}},unknownUpdate:true};
  j.observe(snap(1),1);
  j.observe(snap(2,[],[diagnostic]),2);
  assert.deepEqual(j.view().items,[]); assert.deepEqual(j.due(20002),[]);
  const sessions = [thread(3,3),{...thread(3,3,true,'codex:two'),tool:'codex'}];
  j.observe(snap(3,sessions,[diagnostic]),3); assert.deepEqual(j.due(20002),[]);
  assert.equal(j.due(20003).length,2);
  assert.deepEqual(j.view().items.map(n => n.thread).sort(),['claude:one','codex:two']);
  j.observe(snap(30000,sessions),30000); assert.deepEqual(j.due(80000),[]);
});
test('upgrade drops old reader warnings but preserves actionable history, read flags and delivery preferences',() => {
  const path = file(), j = new NotificationJournal(path,true);
  const s = thread(100,1);
  j.observe(snap(100,[s]),100);
  const original = j.view().items[0]; j.change({action:'read',ids:[original.id]}); j.change({action:'preferences',popups:false,desktop:true});
  const stored=JSON.parse(readFileSync(path,'utf8'));
  stored.items.unshift({id:'legacy',kind:'reader',episode:'reader',active:true,read:false,records:{total:25772,kinds:{ignored:12}}});
  writeFileSync(path,JSON.stringify(stored));
  const updated = new NotificationJournal(path,true);
  updated.observe(snap(200,[s],[source(true)]),200);
  assert.deepEqual(updated.view().items,[original]); assert.equal(updated.view().popups,false); assert.equal(updated.view().desktop,true);
  assert.deepEqual(updated.due(40000),[]); assert.doesNotMatch(readFileSync(path,'utf8'),/legacy|25772/);
});
test('a single reading needs corroboration and a failed source does not manufacture a new episode',() => {
  const j = new NotificationJournal(file());
  j.observe(snap(1),1);j.observe(snap(2,[thread(2,2,false)]),2);assert.deepEqual(j.due(25000),[]);
  j.observe(snap(30000,[thread(30000,2,false)]),30000); assert.equal(j.due(50001).length,1);
  const id=j.view().items[0].id;
  j.observe(snap(60000,[],[{...source(),ok:false}]),60000); assert.deepEqual(j.view().items,[]);
  j.observe(snap(70000,[thread(70000,2)]),70000); assert.equal(j.view().items[0].id,id); assert.deepEqual(j.due(99999),[]);
});
test('quiet mode still collects unread items, turning it back on does not replay them',() => {
  const j = new NotificationJournal(file());
  j.observe(snap(1),1); j.change({action:'preferences',popups:false});
  j.observe(snap(2,[thread(2,2)]),2); j.change({action:'preferences',popups:true});
  assert.deepEqual(j.due(30000),[]); assert.equal(j.view().items[0].read,false);
  assert.equal(allowed('/api/notifications','agent','window','agent'),false);
});
