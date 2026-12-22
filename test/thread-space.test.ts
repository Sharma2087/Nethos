// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summaryKey, ThreadSummaries } from '../src/core/thread-summaries';
import { ThreadSpace, type SpaceSelection } from '../src/core/thread-space';
import { PeerReviews } from '../src/core/coord/peer-reviews';
import type { Session, Snapshot } from '../src/core/types';
import { cleanupSelection } from '../ui/src/threadStorage';

async function setup(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'space-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = 'test';
  const dir = join(root, 'cache', 'thread-summaries');
  const summaries = new ThreadSummaries(dir);
  const now = Date.now();
  const sessions = ['one','two','three'].map((nativeId,i) => {
    const transcriptPath = join(root, nativeId + '.jsonl');
    writeFileSync(transcriptPath, 'preserve');
    utimesSync(transcriptPath, 1, 1);
    return { id: 'claude:' + nativeId, nativeId, kind:'main', title:nativeId, tool:'claude', cwd:root,
      projectId:project, transcriptPath, updatedAt: now - 20 * 86400000, closed:i===1,
      status:{ status:'quiet', strength:'single', seenAt:now, since:now, reason:'', sources:[] } } satisfies Session;
  }) as Session[];
  const snap = { sessions, windowDays:30, sources:[{tool:'claude', ok:true}],
    projects:[{ name:'Test', slug:'test-123', id:project, sessionIds:sessions.map(s=>s.id) }] } as Snapshot;
  const memory = new Set(sessions.map(s=>s.id));
  const gate = { scanning:false };
  const storage = new ThreadSpace(root, { snapshot:()=>snap, scanning:()=>gate.scanning, writing:(p,id)=>summaries.busy(p,id),
    memory:(s,release)=>Number(release ? memory.delete(s.id) : memory.has(s.id)) });
  const files = [];
  for (const s of sessions) {
    await summaries.get({project, id:s.id, provider:'demo', model:'quick', request:'Test'}, async ()=>'Reviewed.');
    files.push(join(dir, summaryKey(project,s.id) + '.json'));
  }
  const select = (review:string, ...threads:string[]):SpaceSelection => ({ project, review, threads, scope:'all', confirmed:true });
  return { root, dir, sessions, storage, files, memory, select, project, summaries, gate, snap };
}

test('the window API keeps record clients out and rechecks thread ownership after review', async t => {
  const {root, snap, sessions:[first,second], files, project, select} = await setup(t);
  process.env.NETHOS_DATA = root;
  process.env.NETHOS_NO_SECRETS = '1';
  const { Engine } = await import('../src/core/engine');
  const { Follower } = await import('../src/core/follow');
  const { startServer } = await import('../src/server');
  t.mock.method(Engine.prototype,'start',()=>{});
  t.mock.method(Follower.prototype,'start',()=>{});
  const server = await startServer({port:0,uiDir:root,token:'fixture'});
  try {
    server.engine.snapshot = snap;
    const url = 'http://127.0.0.1:' + server.port + '/api/thread/space';
    const headers = {'x-nethos-token':server.token, 'content-type':'application/json'};
    const record = JSON.parse(readFileSync(join(root,'run.json'),'utf8')).recordToken;
    assert.equal((await fetch(url+'?project=test',{headers:{'x-nethos-token':record}})).status,401);
    assert.equal((await fetch(url+'?project=test&token=fixture')).status,401);
    const response = await fetch(url+'?project=test',{headers});
    assert.equal(response.status,200);
    const view = await response.json();
    const request = {method:'POST',headers,body:JSON.stringify(select(view.review,first.id,second.id))};
    first.projectId='different';
    const cleared = await fetch(url,request);
    assert.equal(cleared.status,200);
    assert.deepEqual((await cleared.json()).skipped,[first.id]);
    assert.ok(existsSync(files[0]) && !existsSync(files[1]));
    assert.equal((await fetch(url,request)).status,409);
  } finally {
    await server.close();
  }
});

test('an unassigned thread cannot inherit a project cache or a bulk review', async t => {
  const { storage, snap, files, sessions:[s], project } = await setup(t);
  s.projectId = undefined;
  snap.unassigned = [s.id];
  await assert.rejects(storage.view(''));
  await assert.rejects(storage.view(project, s.id));
  const view = await storage.view('',s.id);
  assert.equal(view.rows[0].conversation,8);
  assert.equal(view.rows[0].files,0);
  const receipt = await storage.clear({project:'',threads:[s.id],scope:'memory',review:view.review,confirmed:true});
  assert.equal(receipt.entries,1);
  assert.ok(existsSync(files[0]));
});

test('scans and pending model writes keep ownership of their caches', async t => {
  const { project, sessions:[s], summaries, storage, files, select, gate } = await setup(t);
  const before = await storage.view(project, s.id);
  gate.scanning = true;
  const result = await storage.clear(select(before.review, s.id));
  assert.deepEqual(result.skipped, [s.id]);
  assert.ok(existsSync(files[0]));
  gate.scanning = false;
  await summaries.get({project, id:s.id, provider:'demo', model:'quick', request:'Changed'}, async () => {
    const during = await storage.view(project, s.id);
    assert.equal(during.rows[0].hold,'writing');
    await assert.rejects(storage.clear(select(during.review,s.id)));
    return 'Updated.';
  });
  assert.equal(summaries.busy(project,s.id), false);
});

test('bulk cleanup keeps conversation, reviews, logs, shared state and unselected threads', async t => {
  const { root, sessions:[a,b,c], storage, files, memory, select, project } = await setup(t);
  const reviews = new PeerReviews(join(root, 'peer-reviews'));
  reviews.save(a.id, { action:'prepare', reviewer:'codex', brief:'Keep', id:randomUUID() });
  mkdirSync(join(root, 'coord','test-123'),{recursive:true});
  const log = join(root,'coord','test-123','send-one.log');
  writeFileSync(log, 'history');
  utimesSync(log, 1, 1);
  const shared = join(root,'cache','claude-trails.json');
  writeFileSync(shared, 'shared');
  const view = await storage.view(project);
  assert.equal(view.rows.length, 3);
  assert.equal(view.rows[0].conversation, 8);
  assert.ok(view.rows[0].saved > 7);
  assert.equal(view.rows[1].closed, true);
  assert.ok(!JSON.stringify(view).includes(root));
  const request = select(view.review, a.id, b.id);
  const result = await storage.clear(request);
  assert.deepEqual(result.skipped, []);
  assert.equal(result.files, 2);
  assert.equal(result.bytes, view.rows[0].summary + view.rows[1].summary);
  assert.equal(result.entries, 2);
  assert.deepEqual([...memory], [c.id]);
  assert.deepEqual(files.map(f => existsSync(f)), [false,false,true]);
  for (const s of [a,b,c]) assert.equal(readFileSync(s.transcriptPath!, 'utf8'), 'preserve');
  assert.equal(readFileSync(shared, 'utf8'), 'shared');
  assert.equal(readFileSync(log, 'utf8'), 'history');
  assert.equal(reviews.list(a.id)[0].brief, 'Keep');
  await assert.rejects(storage.clear(request));
});

test('only a complete matching selection can spend a single-thread review', async t => {
  const { storage, sessions:[a,b], files, project, select } = await setup(t);
  const {review} = await storage.view(project,a.id);
  const ok = select(review,a.id);
  for (const input of [{...ok,confirmed:false}, {...ok,project:'other'}, {...ok,scope:undefined}, select(review,b.id), select(review,'../file'), select(review,a.id,a.id)])
    await assert.rejects(storage.clear(input as SpaceSelection));
  assert.ok(files.every(f=>existsSync(f)));
  t.mock.timers.enable({ apis:['Date'], now:Date.now() });
  t.mock.timers.tick(300001);
  await assert.rejects(storage.clear(ok));
});

test('resumed thread, new transcript bytes and replaced cache are skipped independently', async t => {
  const { storage, sessions:[a,b,c], files, project, select, memory } = await setup(t);
  const { review } = await storage.view(project);
  a.live = true;
  writeFileSync(b.transcriptPath!, 'next message');
  renameSync(files[2],files[2]+'.old');
  writeFileSync(files[2],readFileSync(files[2]+'.old'));
  const result = await storage.clear(select(review,a.id,b.id,c.id));
  assert.deepEqual(result.skipped, [a.id,b.id,c.id]);
  assert.equal(result.files + result.entries, 0);
  assert.equal(memory.size,3);
  assert.ok(files.every(f=>existsSync(f)));
});

test('unknown activity, waiting for input and shared files are excluded', async t => {
  const { storage, sessions:[a,b,c], project, select } = await setup(t);
  a.status!.strength='stale';
  b.waiting='approval';
  c.transcriptPath=a.transcriptPath;
  const {review,rows} = await storage.view(project);
  assert.equal(rows[0].conversation, undefined);
  assert.equal(rows[2].conversation, undefined);
  assert.ok(rows.every(row=>row.hold));
  await assert.rejects(storage.clear(select(review,c.id)));
});

test('linked, edited, or redirected records cannot be cleared', async t => {
  const { storage, root, sessions:[a,b,c], files, project, select, dir } = await setup(t);
  const view = await storage.view(project);
  unlinkSync(files[0]);
  symlinkSync(c.transcriptPath!,files[0]);
  linkSync(files[1],join(root,'alias'));
  writeFileSync(files[2], 'user notes');
  const result = await storage.clear(select(view.review,a.id,b.id,c.id));
  assert.equal(result.files,0);
  assert.ok((await storage.view(project)).rows.every(r=>r.hold));
  renameSync(dir,dir+'-other');
  symlinkSync(dir+'-other',dir);
  assert.ok((await storage.view(project)).rows.every(r=>r.hold));
  assert.equal(readFileSync(c.transcriptPath!, 'utf8'),'preserve');
});

test('only stale Nethos temporary writes with the right key are offered', async t => {
  const { storage, sessions:[a,b], files, project, select, dir } = await setup(t);
  const old = files[0]+'.'+randomUUID()+'.tmp';
  const recent = files[1]+'.'+randomUUID()+'.tmp';
  const other = join(dir,'something.tmp');
  for (const f of [old,recent,other]) writeFileSync(f,readFileSync(files[0]));
  utimesSync(old,1,1);
  const { review,rows }=await storage.view(project);
  assert.equal(rows[0].temporary,rows[0].summary);
  assert.ok(rows[1].hold);
  const result = await storage.clear(select(review,a.id));
  assert.equal(result.files,2);
  assert.ok(!existsSync(old) && existsSync(other) && existsSync(recent));
  assert.ok((await storage.view(project,b.id)).rows[0].hold);
});

test('memory-only release leaves summaries and abandoned writes intact', async t => {
  const { storage, sessions:[a,b], files, project, select, memory } = await setup(t);
  const old = files[0]+'.'+randomUUID()+'.tmp';
  writeFileSync(old,readFileSync(files[0]));
  utimesSync(old,1,1);
  const { review } = await storage.view(project);
  const request = select(review,a.id);
  await assert.rejects(storage.clear({ ...request, scope:'unknown' } as unknown as SpaceSelection));
  const result = await storage.clear({ ...request, scope:'memory' });
  assert.deepEqual([result.entries,result.files,result.bytes,result.skipped], [1,0,0,[]]);
  assert.ok(!memory.has(a.id) && memory.has(b.id));
  assert.ok(files.every(f=>existsSync(f)) && existsSync(old));
  const next = await storage.view(project,a.id);
  assert.equal(next.rows[0].files,2);
  assert.equal(next.rows[0].memory,0);
  assert.deepEqual((await storage.clear({ ...select(next.review,a.id), scope:'memory' })).skipped,[a.id]);
  assert.ok(existsSync(old) && existsSync(files[0]));
});

test('a newer transcript or send log overrides an earlier idle observation', async t => {
  const { storage, sessions:[a,b,c], root, project, select, files } = await setup(t);
  const dir = join(root,'coord','test-123');
  mkdirSync(dir,{recursive:true});
  const log = join(dir,'send-two.log');
  writeFileSync(log,'Sending');
  const newer = new Date(Date.now()+1000);
  for (const file of [log, a.transcriptPath!]) utimesSync(file,newer,newer);
  const { review,rows } = await storage.view(project);
  assert.deepEqual(rows.map(r=>r.hold),['unverified','unverified',undefined]);
  await assert.rejects(storage.clear(select(review,b.id)));
  const sent = join(dir,'send-three.log');
  writeFileSync(sent,'late log');
  utimesSync(sent,1,1);
  assert.deepEqual((await storage.clear(select(review,c.id))).skipped,[c.id]);
  assert.ok(files.every(f=>existsSync(f)));
});

test('a focused read checks duplicate paths and identities outside its project', async t => {
  const { storage, sessions, project, root } = await setup(t);
  const [a,b,c] = sessions;
  sessions.push({ ...a, id:'other', projectId:'elsewhere', transcriptPath:root+'/nested/../one.jsonl' });
  sessions.push({ ...b, projectId:'elsewhere', transcriptPath:undefined });
  sessions.push({ ...c, id:'other:three', transcriptPath:undefined });
  assert.equal((await storage.view(project,a.id)).rows[0].hold,'unverified');
  await assert.rejects(storage.view(project,b.id));
  assert.equal((await storage.view(project,c.id)).rows[0].hold,'unverified');
});

test('passive reads with no cleanup do not displace a pending project review', async t => {
  const { storage, sessions:[a,b], project, select } = await setup(t);
  b.live = true;
  const { review } = await storage.view(project);
  for (let i=0; i<15; i++) await storage.view(project,a.id);
  assert.equal((await storage.view(project,b.id)).rows[0].hold,'active');
  assert.equal((await storage.clear(select(review,a.id))).entries,1);
});

test('the review and submitted selection agree across mixed, hidden and active threads', async t => {
  const { storage, sessions:[a,b,c], files, project, select, memory } = await setup(t);
  memory.delete(b.id);
  c.live = true;
  const { rows, review } = await storage.view(project);
  const ids = new Set(rows.map(row => row.id));
  const ram = cleanupSelection(rows, ids, false);
  assert.equal(ram.memoryOnly,true);
  assert.equal(ram.memory,1);
  assert.deepEqual(ram.selected,[rows[0]]);
  assert.deepEqual(cleanupSelection(rows,ids,true).selected,[rows[0],rows[1]]);
  const filtered = cleanupSelection(rows.slice(1),ids,false);
  assert.deepEqual(filtered.selected,[rows[1]]);
  assert.equal(filtered.memoryOnly,false);
  assert.deepEqual(cleanupSelection(rows, ids, true, c.id).selected,[]);
  const result = await storage.clear({ ...select(review,...ram.selected.map(r=>r.id)), scope:'memory' });
  assert.equal(result.entries,1);
  assert.ok(files.every(f=>existsSync(f)) && memory.has(c.id) && !memory.has(a.id));
});

test('excessive interrupted writes are held and a cancelled inspection makes no changes', async t => {
  const { storage, files, project, sessions:[s] } = await setup(t);
  for (let i=0;i<20;i++) {
    const file = files[0]+'.'+randomUUID()+'.tmp';
    writeFileSync(file,'');
    utimesSync(file,1,1);
  }
  await assert.rejects(storage.view(project,undefined,AbortSignal.abort()));
  const { rows } = await storage.view(project,s.id);
  assert.equal(rows[0].hold,'unverified');
  assert.equal(rows[0].partial,true);
  assert.ok(files.every(f=>existsSync(f)));
});
