// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-trail-')));
process.env.NETHOS_DATA = DATA;

// eslint-disable-next-line import/first
import { advance, scanText, type Trail } from '../src/core/sources/claudeTrail';

const rec = (branch: string, extra = '') => JSON.stringify({ parentUuid: null, isSidechain: false, type: 'user', gitBranch: branch, message: { content: extra } });
const side = (branch: string) => `{"parentUuid":"x","isSidechain":true,"type":"assistant","gitBranch":"${branch}","message":{}}`;
const tool = (branch: string, out: string) => JSON.stringify({ isSidechain: false, type: 'user', gitBranch: branch, toolUseResult: { stdout: out } });

test('a thread’s branches and where each came from', () => {
  const t: Trail = { size: 0, seq: [], from: {} };
  scanText(
    t,
    [
      rec('claude/fix-login-a1b2'),
      rec('claude/fix-login-a1b2', 'make a branch'),
      tool('claude/fix-login-a1b2', "Switched to a new branch 'feature/login-retry'"),
      rec('feature/login-retry'),
      side('worktree-agent-abc123'),
      tool('feature/login-retry', "Preparing worktree (new branch 'fix/login-copy')"),
      tool('feature/login-retry', "Switched to and reset branch 'integrate/login-into-main-stable'"),
      rec('integrate/login-into-main-stable'),
      rec('HEAD'),
      rec('feature/login-retry'),
    ].join('\n'),
  );
  assert.deepEqual(t.seq, ['claude/fix-login-a1b2', 'feature/login-retry', 'worktree-agent-abc123', 'fix/login-copy', 'integrate/login-into-main-stable']);
  assert.deepEqual(t.from, {
    'feature/login-retry': 'claude/fix-login-a1b2',
    'worktree-agent-abc123': 'feature/login-retry',
    'fix/login-copy': 'feature/login-retry',
    'integrate/login-into-main-stable': 'feature/login-retry',
  });
  assert.equal(t.current, 'feature/login-retry', 'going back to a branch moves the thread, not the family');
});

test('transcripts are read from where the last read stopped', async () => {
  const file = path.join(DATA, 't.jsonl');
  writeFileSync(file, `${rec('claude/a-1')}\n${tool('claude/a-1', "Switched to a new branch 'feature/b'")}\n${rec('feature/b')}`); // last line still being written
  let t = await advance(file, statSync(file).size);
  assert.deepEqual(t.seq, ['claude/a-1', 'feature/b']);
  assert.ok(t.size < statSync(file).size, 'a half-written line is read again next time');
  appendFileSync(file, `\n${tool('feature/b', "Switched to a new branch 'fix/c'")}\n`);
  t = await advance(file, statSync(file).size, t);
  assert.deepEqual(t.seq, ['claude/a-1', 'feature/b', 'fix/c']);
  assert.equal(t.from['fix/c'], 'feature/b');
  assert.equal(t.size, statSync(file).size);

  writeFileSync(file, `${rec('main')}\n`); // replaced with something shorter: start over
  t = await advance(file, statSync(file).size, t);
  assert.deepEqual(t.seq, ['main']);
});

test('a side chat is known by its own "Side chat" title, not its parent’s copied records', async () => {
  const own = '11111111-2222-3333-4444-555555555555';
  const parent = '99999999-8888-7777-6666-555555555555';
  const file = path.join(DATA, `${own}.jsonl`);
  const copied = `{"type":"custom-title","customTitle":"Side chat","sessionId":"${parent}"}`;
  writeFileSync(file, `${rec('claude/a-1')}\n${copied}\n`);
  let t = await advance(file, statSync(file).size);
  assert.equal(t.sideChat, undefined, 'the parent’s own side chats, copied in, are not this one');
  appendFileSync(file, `{"type":"custom-title","customTitle":"Side chat","sessionId":"${own}"}\n`);
  t = await advance(file, statSync(file).size, t);
  assert.equal(t.sideChat, true);
});

test('your turns are counted by prompt id, tool results and subagents aside', () => {
  const t: Trail = { size: 0, seq: [], from: {} };
  const line = (side: boolean, prompt: string) => `{"parentUuid":"p","isSidechain":${side},"promptId":"${prompt}","type":"user","gitBranch":"claude/a-1"}`;
  const a = '11111111-1111-1111-1111-111111111111';
  const b = '22222222-2222-2222-2222-222222222222';
  scanText(t, [line(false, a), line(false, a), line(true, b), line(false, b), line(false, b), line(false, a)].join('\n'));
  assert.equal(t.turns, 3, 'a, b, then a again');
});
