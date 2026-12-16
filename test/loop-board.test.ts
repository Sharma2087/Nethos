// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LoopBoard } from '../src/core/loops/board';
import type { Snapshot } from '../src/core/types';
import type { RecordRoutes } from '../src/server/record';
import type { Params } from '../src/cli/client';

const now = Date.UTC(2026, 11, 16, 3);
const until = now + 8 * 60 * 60 * 1000;
const first = {id: 'codex:sessionA', cwd: '/work/a', branch: 'feature/a', title: 'Old clients'};
const second = {id: 'claude:sessionB', cwd: '/work/b', branch: 'feature/b', title: 'Retry tests'};
const third = {id: 'codex:sessionC', cwd: '/work/c', branch: 'feature/c', title: 'Docs'};
function fixture() {
  const members = [first, second, third];
  return {
    generatedAt: now,
    projects: [{id: 'alpha', root: '/work', slug: 'alpha', commonDir: '/work/.git', sessionIds: members.map(m => m.id),
      worktrees: members.map(m => ({path: m.cwd, branch: m.branch, exists: true, detached: false}))}],
    sources: ['codex', 'claude'].map(tool => ({tool, ok: true})),
    sessions: members.map(m => ({...m, tool:m.id.split(':')[0], nativeId:m.id.split(':')[1], kind:'main', projectId:'alpha', worktreePath:m.cwd})),
  } as unknown as Snapshot;
}

test('board isolates concurrent runs, drops stale membership and never substitutes a checkout owner', () => {
  const board = new LoopBoard(() => now);
  const snap = fixture();
  const read = () => board.brief(snap, first.cwd, first.id);
  assert.equal(read(), undefined);
  board.sync('alpha', 'one', until, [first, second]);
  board.sync('alpha', 'two', until, [third]);
  board.post('alpha', 'one', second.id, 'Tests running');
  board.post('alpha', 'two', third.id, 'Private update');
  const id = read()!.boardId;
  assert.deepEqual(read()!.peers.map(p => p.text), ['Tests running']);
  assert.equal(board.brief(snap, first.cwd), undefined);
  assert.equal(board.brief(snap, second.cwd, first.id), undefined);
  assert.throws(() => board.update(snap, second.cwd, second.id, id, 'Spoofed update'));
  board.sync('alpha', 'two', until, [third, first]);
  assert.equal(read(), undefined, 'an ambiguous participant must not pick a run');
  board.stop('alpha', 'two');
  board.sync('alpha', 'one', until, [first, second]);
  assert.equal(read()!.boardId, id, 'a scan must preserve unchanged membership');
  snap.sessions[0].closed = true;
  assert.equal(read(), undefined);
  snap.sessions[0].closed = false;
  snap.projects[0].worktrees[0].branch = 'other';
  assert.throws(() => board.update(snap, first.cwd, first.id, id, 'After checkout moved'));
  snap.projects[0].worktrees[0].branch = first.branch;
  snap.projects.push({...snap.projects[0], id: 'beta'});
  assert.equal(read(), undefined, 'the same thread is mapped to two projects');
  snap.projects.pop();
  board.stop('alpha', 'one');
  board.sync('alpha', 'new', until, [first, second]);
  assert.throws(() => board.update(snap, first.cwd, first.id, id, 'Late reply'));
  assert.deepEqual(read()!.peers, []);
});

test('one recent update per thread, immutable retries, cleanup of finished entries only, automatic expiry', () => {
  let time = now;
  const board = new LoopBoard(() => time);
  const snap = fixture();
  board.sync('alpha', 'one', until, [first, second]);
  const id = board.brief(snap, first.cwd, first.id)!.boardId;
  const write = (text: unknown, done?: unknown) => board.update(snap, first.cwd, first.id, id, text, done);
  for (const value of ['', 3, 'x'.repeat(241), 'a\nb\nc\nd', 'x\u001b[0m']) assert.throws(() => write(value));
  assert.throws(() => write('Testing', 'false'));
  write('Checking');
  write('Lint passed\nUnit tests passed', true);
  time++;
  write('Lint passed\nUnit tests passed', true);
  assert.equal(board.rows('alpha', 'one')[0].at, now);
  board.post('alpha', 'one', second.id, 'Waiting for the shared fixture');
  assert.equal(board.rows('alpha', 'one').length, 2);
  assert.equal(board.clearFinished('alpha', 'one'), 1);
  assert.throws(() => write('Cannot restore a removed update'));
  assert.deepEqual(board.rows('alpha', 'one').map(e => e.thread), [second.id]);
  time += 4 * 60 * 60 * 1000;
  assert.deepEqual(board.rows('alpha', 'one'), []);
  board.post('alpha', 'one', first.id, 'New status');
  time = until;
  assert.equal(board.brief(snap, first.cwd, first.id), undefined);
  assert.throws(() => board.post('alpha', 'one', first.id, 'Expired'));
});

test('MCP supplies caller identity, shares scoped plain-text updates and logs only call metadata', async t => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'loop-board-test-'));
  const previous = process.env.NETHOS_DATA;
  process.env.NETHOS_DATA = scratch;
  t.after(() => {
    if (previous === undefined) delete process.env.NETHOS_DATA;
    else process.env.NETHOS_DATA = previous;
    rmSync(scratch, {recursive: true, force: true});
  });
  const { recordRoute } = await import('../src/server/record');
  const { answer } = await import('../src/cli/mcp');
  const snap = fixture();
  const board = new LoopBoard(() => now);
  board.sync('alpha', 'one', until, [first, second]);
  const ctx = {
    board, engine:{snapshot:snap, current:async () => snap},
    record:{context:async ({thread}: {thread:string}) => ({
      project:{id:'alpha', name:'Alpha'}, you: snap.sessions.find(s => s.id === thread), others:[], overlaps:[],
      landed:{count:0}, decisions:[], notes:[], messages:[],
    })},
  } as unknown as RecordRoutes;
  async function ask<T>(method: string, what: string, params: Params = {}, body?: unknown): Promise<T> {
    const req = {method, headers:{'x-nethos-via':'mcp'}} as unknown as http.IncomingMessage;
    const url = new URL('http://localhost/api/record/' + what);
    for (const [k,v] of Object.entries(params)) if (v) url.searchParams.set(k,String(v));
    let seen: T;
    await recordRoute(ctx, req, {} as http.ServerResponse, url, async () => body, (_res, status, value) => {
      assert.equal(status, 200, JSON.stringify(value));
      seen = value as T;
    });
    return seen!;
  }
  async function call(name: string, args = {}) {
    const response = await answer({id:1, method:'tools/call', params:{name, arguments:args, _meta:{threadId:'sessionA'}}},
      {scope:'worker', client:'codex', version:'test', cwd:first.cwd}, ask) as {result:{isError:boolean; content:{text:string}[]}};
    assert.equal(response.result.isError, false, response.result.content[0].text);
    return response.result.content[0].text;
  }
  const boardId = (await call('my_context')).match(/boardId="([\w-]+)"/)![1];
  await call('loop_status', {boardId, text:'Waiting on the importer', thread:second.id, cwd:second.cwd});
  assert.deepEqual(board.rows('alpha', 'one').map(e => e.thread), [first.id]);
  board.post('alpha', 'one', second.id, 'Retry tests running\nExpect 5 min.');
  const brief = await call('my_context');
  assert.match(brief, /Unverified peer updates/);
  assert.match(brief, /03:00:00 UTC/);
  assert.match(brief, /Retry tests running/);
  assert.deepEqual(readdirSync(path.join(scratch, 'record')), ['calls.jsonl']);
  const log = readFileSync(path.join(scratch, 'record', 'calls.jsonl'), 'utf8');
  assert.match(log, /loop-status/);
  assert.ok(!log.includes('Waiting on the importer') && !log.includes(boardId));
});
