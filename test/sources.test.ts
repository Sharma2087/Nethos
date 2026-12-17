// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Session, Turn } from '../src/core/types';

/**
 * Contract tests for the three session readers, run on hand-written fixtures (see
 * test/fixtures/sources/README.md). They pin down what each reader takes from its tool's store,
 * and prove that a changed format is reported instead of quietly reading as "no threads".
 */
const FIX = path.join(process.cwd(), 'test', 'fixtures', 'sources');
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-sources-')));
const NOW = Date.now();
const DAY = 86_400_000;

const fill = (text: string) =>
  text
    .replace(/@ISO-(\d+)@/g, (_, n) => new Date(NOW - Number(n) * 1000).toISOString())
    .replace(/@MS-(\d+)@/g, (_, n) => String(NOW - Number(n) * 1000))
    .replace(/@S-(\d+)@/g, (_, n) => String(Math.floor(NOW / 1000) - Number(n)))
    .replace(/@PID@/g, String(process.pid))
    .replace(/@ROOT@/g, ROOT);

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    if (e.isDirectory()) copyTree(src, path.join(to, e.name));
    else if (!e.name.endsWith('.sql')) writeFileSync(path.join(to, e.name), fill(readFileSync(src, 'utf8')));
  }
}

function makeDb(sqlFile: string, dbFile: string): void {
  rmSync(dbFile, { force: true });
  mkdirSync(path.dirname(dbFile), { recursive: true });
  execFileSync('sqlite3', [dbFile], { input: fill(readFileSync(sqlFile, 'utf8')) });
}

const CLAUDE = path.join(ROOT, 'claude');
const CODEX = path.join(ROOT, 'codex');
const CURSOR_DB = path.join(ROOT, 'cursor', 'state.vscdb');
copyTree(path.join(FIX, 'claude'), CLAUDE);
copyTree(path.join(FIX, 'codex'), CODEX);
copyTree(path.join(FIX, 'cursor'), path.join(ROOT, 'cursor'));
makeDb(path.join(FIX, 'codex', 'state.sql'), path.join(CODEX, 'state_5.sqlite'));
makeDb(path.join(FIX, 'cursor', 'state.sql'), CURSOR_DB);
mkdirSync(path.join(CODEX, 'thread-writer-locks'), { recursive: true });
writeFileSync(path.join(CODEX, 'thread-writer-locks', 'x1.lock'), '');

// The readers take their roots when they load, so these are set first and the readers imported after.
process.env.NETHOS_DATA = path.join(ROOT, 'data');
process.env.NETHOS_CLAUDE_HOME = CLAUDE;
process.env.NETHOS_CODEX_HOME = CODEX;
process.env.NETHOS_CURSOR_DB = CURSOR_DB;
process.env.NETHOS_CURSOR_PROJECTS = path.join(ROOT, 'cursor', 'projects');

async function load() {
  const { SOURCES } = await import('../src/core/sources');
  const { phaseOf } = await import('../src/core/coord/phase');
  const { DEFAULT_SETTINGS } = await import('../src/core/settings');
  const { judgeScan, explainReadError, FORMAT_CHANGED } = await import('../src/core/record/canary');
  const by = (id: string) => SOURCES.find((s) => s.id === id)!;
  const ctx = { since: NOW - 30 * DAY, settings: DEFAULT_SETTINGS };
  const phase = (s: Session, t: Turn | undefined) => phaseOf(s, t, Date.now(), 3 * DAY);
  return { by, ctx, phase, judgeScan, explainReadError, FORMAT_CHANGED };
}

const map = (list: Session[]) => new Map(list.map((s) => [s.nativeId, s]));
const C = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

test('Claude reader: every kind of thread it can tell apart', async () => {
  const { by, ctx, phase } = await load();
  const claude = by('claude');
  assert.equal((await claude.detect()).ok, true);
  const s = map(await claude.collect(ctx));
  assert.equal(s.size, 7);

  // Mid-turn: the tool reports it busy, and a tool call has no result yet.
  const c1 = s.get(C(1))!;
  assert.deepEqual([c1.kind, c1.live, c1.busy, c1.reportedBranch, c1.title, c1.model], ['main', true, true, 'feature/uploader', 'Uploader retry', 'claude-test-1']);
  const t1 = await claude.turn!(c1);
  assert.equal(t1?.open, true);
  assert.equal(t1?.pending?.tool, 'Bash');
  assert.equal(phase(c1, t1), 'working');

  // Handed back with a question.
  const c2 = s.get(C(2))!;
  assert.deepEqual([c2.model, c2.meta?.observedModel], ['opus', 'claude-test-1']);
  const t2 = await claude.turn!(c2);
  assert.deepEqual([c2.live, t2?.open], [false, false]);
  assert.match(t2?.reply ?? '', /Which one do you want\?$/);
  assert.equal(phase(c2, t2), 'asked');

  // Holding for a permission prompt, in Claude's own words.
  const c3 = s.get(C(3))!;
  assert.deepEqual([c3.live, c3.waiting], [true, 'a permission prompt']);
  assert.equal(phase(c3, await claude.turn!(c3)), 'approval');

  // Finished; its live file names a process that is gone.
  const c4 = s.get(C(4))!;
  const t4 = await claude.turn!(c4);
  assert.equal(c4.live, false);
  assert.equal(phase(c4, t4), 'finished');
  assert.equal(t4?.lastAsk, 'Fix the typos in the README.');

  // A scripted run and a side chat are not threads of yours.
  assert.equal(s.get(C(5))!.kind, 'automation');
  const c6 = s.get(C(6))!;
  assert.deepEqual([c6.kind, c6.parentId, c6.id], ['side', `claude:${C(4)}`, `claude:${C(6)}`]);

  // A thread that made a branch and moved to it keeps both, and where the second came from.
  const c7 = s.get(C(7))!;
  assert.deepEqual(c7.branches, ['claude/start-ab12', 'feature/retry']);
  assert.equal(c7.branchFrom?.['feature/retry'], 'claude/start-ab12');
  assert.equal(c7.reportedBranch, 'feature/retry');
  assert.equal(c7.stats?.turns, 1);

  assert.deepEqual(claude.report!(), { found: 7, parsed: 7, degraded: [], seenVersion: '2.1.318' });
});

test('Codex reader: threads, subagents, reviews and scripted runs', async () => {
  const { by, ctx, phase } = await load();
  const codex = by('codex');
  assert.equal((await codex.detect()).ok, true);
  const s = map(await codex.collect(ctx));
  assert.deepEqual([...s.keys()].sort(), ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']);

  // Mid-turn: it holds its writer lock and a tool call has no output yet.
  const x1 = s.get('x1')!;
  assert.deepEqual([x1.kind, x1.live, x1.reportedBranch, x1.model, x1.effort], ['main', true, 'feature/importer', 'gpt-test', 'medium']);
  const t1 = await codex.turn!(x1);
  assert.deepEqual([t1?.open, t1?.pending?.tool, t1?.lastAsk], [true, 'shell', 'Speed up the importer.']);
  assert.equal(phase(x1, t1), 'working');

  // Handed back with a question; a name you gave the thread wins over its first message.
  const x2 = s.get('x2')!;
  const t2 = await codex.turn!(x2);
  assert.equal(x2.title, 'Config rename');
  assert.equal(phase(x2, t2), 'asked');

  // Finished. The answer you gave its question form earlier is kept with the question it answered.
  const t3 = await codex.turn!(s.get('x3')!);
  assert.equal(phase(s.get('x3')!, t3), 'finished');
  assert.deepEqual([t3?.lastAsk, t3?.prior?.question?.text], ['Postgres', 'Which database should the queue use?']);

  assert.deepEqual([s.get('x4')!.kind, s.get('x4')!.parentId], ['subagent', 'codex:x1']);
  assert.deepEqual([s.get('x5')!.kind, s.get('x5')!.parentId], ['review', 'codex:x1']);
  assert.equal(s.get('x6')!.kind, 'automation');

  assert.deepEqual(codex.report!(), { found: 6, parsed: 6, degraded: [], seenVersion: '0.166.0' });
  assert.deepEqual(await codex.projectHints!(), [{ root: path.join(ROOT, 'work', 'alpha'), name: 'Alpha', tool: 'codex' }]);
});

test('Cursor reader: chats, a subagent, and a stale approval flag', async () => {
  const { by, ctx, phase } = await load();
  const cursor = by('cursor');
  assert.equal((await cursor.detect()).ok, true);
  const s = map(await cursor.collect(ctx));
  assert.deepEqual([...s.keys()].sort(), ['u1', 'u2', 'u3', 'u4', 'u5', 'u8']);

  // Mid-turn: a run it has not finished. Its branch is the one it touched last.
  const u1 = s.get('u1')!;
  assert.deepEqual([u1.live, u1.busy, u1.reportedBranch, u1.stats?.filesChanged], [true, true, 'feature/router', 2]);
  assert.equal(phase(u1, await cursor.turn!(u1)), 'working');

  const u2 = s.get('u2')!;
  const t2 = await cursor.turn!(u2);
  assert.equal(t2?.lastAsk, 'Choose a date library for the reports.');
  assert.equal(t2?.lastAskAt, Date.UTC(2026, 10, 3, 3, 52));
  assert.equal(phase(u2, t2), 'asked');

  const u3 = s.get('u3')!;
  assert.deepEqual([u3.live, u3.waiting], [true, 'an approval in Cursor']);
  assert.equal(phase(u3, await cursor.turn!(u3)), 'approval');

  assert.equal(phase(s.get('u4')!, await cursor.turn!(s.get('u4')!)), 'finished');

  // A subagent with no folder of its own is placed by its repository.
  const u5 = s.get('u5')!;
  assert.deepEqual([u5.kind, u5.parentId, u5.title, u5.cwd], ['subagent', 'cursor:u1', 'explore subagent', path.join(ROOT, 'work', 'alpha')]);

  // Cursor leaves the flag set on chats abandoned weeks ago: it only counts while the chat is open.
  const u8 = s.get('u8')!;
  assert.deepEqual([u8.live, u8.waiting], [false, 'an approval in Cursor']);
  assert.notEqual(phase(u8, await cursor.turn!(u8)), 'approval');

  assert.deepEqual(cursor.report!(), { found: 6, parsed: 6, degraded: [] });
});

test('each reader can retain one chosen inactive conversation without widening the scan', async () => {
  const { by, ctx } = await load();
  for (const [tool,id] of [['claude',C(2)],['codex','x2'],['cursor','u2']]) {
    const source = by(tool);
    const future = { ...ctx, since: NOW + DAY };
    const before = map(await source.collect(future));
    assert.ok(!before.has(id), tool + ' thread falls outside the cutoff');
    const after = map(await source.collect({...future, retained:new Set([id])}));
    assert.deepEqual([...after.keys()].filter(k => !before.has(k)),[id],tool);
    assert.equal(after.get(id)?.id,tool + ':' + id);
    assert.ok(!map(await source.collect(future)).has(id),tool + ' forgets the exception when removed');
  }
});

test('child logs get independent read-only identities even if they repeat their parent session ID', async t => {
  const { by, ctx } = await load();
  const childDir = path.join(CLAUDE, 'projects', '-work-alpha', C(1), 'subagents');
  mkdirSync(childDir, {recursive:true});
  t.after(() => rmSync(childDir, {recursive:true,force:true}));
  const event = {sessionId:C(1), cwd:path.join(ROOT,'work','alpha'), type:'user', message:{role:'user', content:'Check the mobile importer.'}};
  writeFileSync(path.join(childDir,'agent-a012345.jsonl'),JSON.stringify(event)+'\n');
  const rows = await by('claude').collect(ctx);
  const child = rows.find(s => s.parentId === 'claude:' + C(1) && s.kind === 'subagent');
  assert.ok(child);
  assert.notEqual(child.nativeId,C(1));
  assert.ok(!child.live && !child.busy);
  assert.equal(rows.filter(s => s.id === 'claude:' + C(1)).length,1);
  assert.equal((await by('claude').messages!(child))[0].text, 'Check the mobile importer.');
});

test('Claude sidechain turns appear only in the matching dedicated child log', async t => {
  const { by, ctx } = await load();
  const source = by('claude');
  const dir = path.join(CLAUDE, 'projects', 'dedicated-child');
  const children = path.join(dir, C(8), 'subagents');
  mkdirSync(children, { recursive: true });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = { sessionId: C(8), cwd: path.join(ROOT, 'work', 'alpha') };
  const parent = { ...base, type: 'user', message: { content: 'Review the importer.' } };
  const task = { ...base, isSidechain: true, type: 'user', message: { content: 'Check mobile support.' } };
  const reply = { ...base, isSidechain: true, agentId: 'a012345', type: 'assistant', timestamp: new Date(NOW - 5000).toISOString(),
    message: { content: [{ type: 'text', text: 'Mobile support is ready.' }] } };
  const sibling = { ...reply, agentId: 'b012345', timestamp: new Date(NOW).toISOString(),
    message: { content: [{ type: 'text', text: 'Another task.' }] } };
  const records = [task, reply, sibling].map(r => JSON.stringify(r)).join('\n') + '\n';
  writeFileSync(path.join(dir, C(8) + '.jsonl'), JSON.stringify(parent) + '\n' + records);
  writeFileSync(path.join(children, 'agent-a012345.jsonl'), records);

  const rows = map(await source.collect(ctx));
  const main = rows.get(C(8))!;
  const child = rows.get(C(8) + '-agent-a012345')!;
  assert.equal(child.parentId, main.id);
  assert.equal(child.kind, 'subagent');
  assert.equal(child.updatedAt, NOW - 5000);
  assert.ok(!child.live && !child.busy);
  assert.equal(child.title, 'Check mobile support.');
  assert.deepEqual((await source.messages!(child)).map(m => m.text), ['Check mobile support.', 'Mobile support is ready.']);
  assert.equal((await source.turn!(child))?.reply, 'Mobile support is ready.');
  assert.equal(main.lastPrompt, 'Review the importer.');
  assert.deepEqual((await source.messages!(main)).map(m => m.text), ['Review the importer.']);
  assert.equal((await source.turn!(main))?.reply, undefined);
});

test('Desktop spawn links resolve current CLI IDs within one organization, independent of title or branch', async t => {
  const { by, ctx } = await load();
  const source = by('claude');
  const records = path.join(CLAUDE, 'desktop-sessions', 'family');
  const logs = path.join(CLAUDE, 'projects', 'demo');
  mkdirSync(logs);
  t.after(() => { for (const dir of [logs, records]) rmSync(dir, {recursive:true, force:true}); });
  const record = (org: string, key: string, n: number, parent?: string) => {
    const dir = path.join(records, org);
    mkdirSync(dir, {recursive:true});
    const sessionId = 'local_' + key;
    const cliSessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(n).padStart(12, '0');
    writeFileSync(path.join(dir, sessionId + '.json'), JSON.stringify({ sessionId, cliSessionId,
      spawnedFrom: parent && {sessionId: 'local_' + parent, sideSession:true},
      priorCliSessionIds: key === 'parent' ? ['aaaaaaaa-aaaa-4aaa-8aaa-000000000009'] : [] }));
    const base = { sessionId:cliSessionId, cwd:logs, type:'user', entrypoint:'desktop', gitBranch:'change/' + n };
    writeFileSync(path.join(logs, cliSessionId + '.jsonl'), [
      {...base, message:{ content:'Same title' }},
      {...base, isMeta:true, message:{ content:'A message from another session. <cross-session-message>Update</cross-session-message>' }},
      {...base, type:'assistant', message:{content:[{type:'tool_use', name:'AskUserQuestion', id:'choice',
        input:{ questions:[{question:'Which mode?', options:[{label:'Fast (Recommended)',description:'Skip the cache.'},{label:'Full'}]}] }}]}},
    ].map(e => JSON.stringify(e)).join('\n')+'\n');
    return 'claude:' + cliSessionId;
  };
  const parent = record('one','parent',1, 'root');
  const root = record('one','root',2);
  const lanes = ['a','b','c'].map((name,i) => record('one',name,i+3,'parent'));
  const wrong = record('two','d',6,'parent');
  const loop = record('one','x',7,'y');
  record('one','y',8,'x');
  const previous = record('one','old',9);
  rmSync(path.join(records,'one','local_old.json'));
  const rows = new Map((await source.collect(ctx)).map(s => [s.id, s]));
  assert.equal(rows.get(parent)?.parentId,root);
  for (const [i,id] of lanes.entries()) {
    const s = rows.get(id)!;
    assert.deepEqual([s.parentId,s.meta?.desktopSpawn,s.kind,s.reportedBranch],[parent,true,'main','change/'+(i+3)]);
  }
  assert.equal(rows.get(previous)?.meta?.previousFor,parent);
  assert.equal(rows.get(wrong)?.parentId,undefined);
  assert.equal(rows.get(loop)?.parentId,undefined);
  assert.deepEqual(await source.messages!(rows.get(parent)!),[{who:'you',text:'Same title'}]);
  assert.deepEqual((await source.turn!(rows.get(parent)!))?.pending?.question, {
    text:'Which mode?',options:['Fast (Recommended)','Full'], descriptions:['Skip the cache.',''], recommended:0 });
  rmSync(path.join(records,'one','local_parent.json'));
  assert.equal((await source.collect(ctx)).find(s => s.id === lanes[0])?.parentId,undefined);
});

test('Codex parent edges work when no parent is attached to the review row', async t => {
  const {by,ctx} = await load();
  const query = (sql: string) => execFileSync('sqlite3',[path.join(CODEX,'state_5.sqlite'),sql]);
  query("create table thread_spawn_edges (parent_thread_id text, child_thread_id text primary key); insert into thread_spawn_edges values ('x2','x5'); update threads set attached_thread_parent_id=null where id='x5';");
  t.after(() => { query("drop table thread_spawn_edges; update threads set attached_thread_parent_id='x1' where id='x5';"); });
  const s = map(await by('codex').collect(ctx));
  assert.equal(s.get('x5')?.parentId,'codex:x2');
  assert.equal(s.get('x5')?.kind,'review');
});

test('Codex reads a large unindexed spawn table once, ignoring ambiguous parents', async t=>{
  const {by,ctx}=await load();
  const query=(sql:string)=>execFileSync('sqlite3',[path.join(CODEX,'state_5.sqlite'),sql]);
  query(`create table thread_spawn_edges(parent_thread_id text,child_thread_id text);
    with recursive ids(n) as (values(1) union all select n+1 from ids where n<10000)
    insert into threads(id,rollout_path,created_at,updated_at,source,cwd,title,archived,thread_source)
    select 'bulk-'||n,rollout_path,created_at,updated_at,source,cwd,title,archived,thread_source from ids,threads where id='x5';
    insert into thread_spawn_edges select 'x1',id from threads where id like 'bulk-%';
    insert into thread_spawn_edges values ('x2','bulk-1'),('x2','x5');`);
  t.after(()=>{query("drop table thread_spawn_edges; delete from threads where id like 'bulk-%';");});
  const s=map(await by('codex').collect(ctx));
  assert.equal(s.size,10006);
  assert.equal(s.get('bulk-1')?.parentId,undefined);
  assert.equal(s.get('bulk-10000')?.parentId,'codex:x1');
  assert.equal(s.get('x5')?.parentId,'codex:x1');
});

test('readers say which part they could not read', async () => {
  const { by, ctx } = await load();
  rmSync(path.join(CLAUDE, 'sessions'), { recursive: true });
  rmSync(path.join(CODEX, 'thread-writer-locks'), { recursive: true });
  rmSync(path.join(ROOT, 'cursor', 'projects'), { recursive: true });
  const claude = await by('claude').collect(ctx);
  // The threads are still listed; only what depends on the missing part is gone.
  assert.equal(claude.length, 7);
  assert.equal(claude.some((s) => s.live), false);
  assert.deepEqual(by('claude').report!()?.degraded, ['live state']);
  await by('codex').collect(ctx);
  assert.deepEqual(by('codex').report!()?.degraded, ['live state']);
  await by('cursor').collect(ctx);
  assert.deepEqual(by('cursor').report!()?.degraded, ['turn']);
});

test('a changed format is reported, not read as "no threads"', async () => {
  const { by, ctx, judgeScan, explainReadError, FORMAT_CHANGED } = await load();
  const B = path.join(FIX, 'broken');

  // Claude: the records are there, with every field renamed.
  rmSync(path.join(CLAUDE, 'projects'), { recursive: true });
  copyTree(path.join(B, 'claude'), CLAUDE);
  assert.deepEqual(await by('claude').collect(ctx), []);
  const claude = by('claude').report!()!;
  assert.deepEqual([claude.found, claude.parsed], [1, 0]);
  const verdict = judgeScan(claude, 7);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.detail?.startsWith(FORMAT_CHANGED));

  // Codex: a column the reader asks for is gone, so the query itself fails.
  makeDb(path.join(B, 'codex', 'state.sql'), path.join(CODEX, 'state_5.sqlite'));
  const err = await by('codex')
    .collect(ctx)
    .then(() => undefined, (e: Error) => e);
  assert.ok(err, 'the read fails rather than returning nothing');
  assert.ok(explainReadError(err!.message).startsWith(FORMAT_CHANGED));

  // Cursor: rows are listed, none has a folder where the reader looks.
  makeDb(path.join(B, 'cursor', 'state.sql'), CURSOR_DB);
  assert.deepEqual(await by('cursor').collect(ctx), []);
  assert.equal(judgeScan(by('cursor').report!(), undefined).ok, false);
});

test('the canary: a steep drop is flagged, an ordinary one is not', async () => {
  const { judgeScan, FORMAT_CHANGED } = await load();
  assert.equal(judgeScan(undefined, 50).ok, true);
  assert.equal(judgeScan({ found: 0, parsed: 0, degraded: [] }, undefined).ok, true, 'nothing in the window is not a format change');
  assert.equal(judgeScan({ found: 40, parsed: 30, degraded: [] }, 40).ok, true);
  assert.equal(judgeScan({ found: 6, parsed: 1, degraded: [] }, 8).ok, true, 'too few threads to judge a drop');
  const drop = judgeScan({ found: 40, parsed: 3, degraded: [] }, 40);
  assert.equal(drop.ok, false);
  assert.equal(drop.detail, `${FORMAT_CHANGED}: 3 read, 40 on the last scan.`);
});

test('the documented second signal: Claude Code’s own list wins where it lists a session, and never hides one', async () => {
  const { applyListed } = await import('../src/core/sources/claude');
  const entry = (sessionId: string, status: string, alive: boolean): { pid: number; sessionId: string; status: string; alive: boolean; name?: string; cwd?: string } => ({ pid: 1, sessionId, status, alive });
  const live = new Map([entry('agree', 'busy', true), entry('stale-status', 'idle', true), entry('thought-dead', 'idle', false), entry('unlisted', 'busy', true)].map((e) => [e.sessionId, e]));
  const result = applyListed(live, [
    { sessionId: 'agree', status: 'busy', pid: 1, kind: 'interactive' },
    { sessionId: 'stale-status', status: 'busy' },
    { sessionId: 'thought-dead', status: 'idle', pid: 77, name: 'Still here' },
    { sessionId: 'brand-new', status: 'waiting', pid: 78, cwd: '/w' },
    { sessionId: 'odd', status: 'exploded' },
    'not a row',
  ]);
  // Four valid rows; it disagreed on three of them, and on one session the files call alive that it did not list.
  assert.deepEqual(result, { checked: 4, differed: 4 });
  assert.deepEqual([live.get('stale-status')!.status, live.get('thought-dead')!.alive, live.get('thought-dead')!.name], ['busy', true, 'Still here']);
  assert.deepEqual([live.get('brand-new')!.alive, live.get('brand-new')!.status, live.get('brand-new')!.cwd], [true, 'waiting', '/w']);
  assert.equal(live.get('unlisted')!.alive, true, 'a session the list leaves out is left as the files have it');
  assert.equal(live.has('odd'), false);
  assert.deepEqual(applyListed(new Map(), { not: 'a list' }), { checked: 0, differed: 0 });
});
