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
