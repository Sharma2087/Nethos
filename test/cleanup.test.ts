// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, shellQuote } from '../src/core/cleanup';
import { listWorktrees } from '../src/core/git';
import type { Branch, Project, Session } from '../src/core/types';

const DAY = 86_400_000;

test('cleanup: offers only clean, landed checkouts; flags old uncommitted work; leaves busy ones alone', async () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-clean-')));
  const root = path.join(dir, 'repo');
  mkdirSync(root);
  const g = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();
  const wt = (name: string, ...args: string[]) => {
    g(root, 'worktree', 'add', '-q', ...args, path.join(dir, name));
    return path.join(dir, name);
  };
  try {
    g(root, 'init', '-q', '-b', 'base');
    writeFileSync(path.join(root, 'a.txt'), 'a\n');
    g(root, 'add', 'a.txt');
    g(root, 'commit', '-q', '-m', 'start');

    const landed = wt('landed', '-b', 'landed');
    const ahead = wt('ahead', '-b', 'ahead');
    writeFileSync(path.join(ahead, 'b.txt'), 'b\n');
    g(ahead, 'add', 'b.txt');
    g(ahead, 'commit', '-q', '-m', 'own work');
    const detached = wt('detached', '--detach');
    writeFileSync(path.join(detached, 'c.txt'), 'c\n');
    g(detached, 'add', 'c.txt');
    g(detached, 'commit', '-q', '-m', 'work on no branch');
    const dirty = wt('dirty', '-b', 'dirty');
    writeFileSync(path.join(dirty, 'notes.md'), 'half done\n');
    const busy = wt('busy', '-b', 'busy');
    writeFileSync(path.join(busy, 'wip.md'), 'wip\n');
    const gone = wt('gone', '-b', 'gone');
    rmSync(gone, { recursive: true, force: true });

    const project = {
      root,
      worktrees: await listWorktrees(root),
      branches: [{ name: 'base', isBase: true, head: g(root, 'rev-parse', 'base') } as Branch],
    } as Project;
    const later = Date.now() + 5 * DAY;
    const thread = { id: 'claude:x', worktreePath: busy, cwd: busy, updatedAt: later - 10 * 60_000, live: false, title: 't' } as Session;
    const v = await cleanup(project, [thread], later);

    assert.deepEqual(v.remove.map((i) => i.path), [landed]);
    assert.equal(v.remove[0].command, `git -C ${shellQuote(root)} worktree remove ${shellQuote(landed)}`);
    assert.deepEqual(v.forgotten.map((i) => i.path), [dirty]);
    assert.equal(v.forgotten[0].dirty?.untracked, 1);
    assert.deepEqual(v.missing.map((i) => i.path), [gone]);
    assert.equal(v.prune, `git -C ${shellQuote(root)} worktree prune`);
    // The busy checkout has a thread on it; ahead and detached hold commits base lacks.
    assert.equal(v.inUse, 1);
    for (const p of [ahead, detached, busy]) assert.ok(![...v.remove, ...v.forgotten].some((i) => i.path === p), p);

    // Checkouts that changed today are never offered.
    const today = await cleanup(project, [], Date.now());
    assert.equal(today.remove.length + today.forgotten.length, 0);
    const waiting = {...thread,worktreePath:landed,cwd:landed,updatedAt:later-4*DAY,status:{status:'needs-you',since:later-4*DAY}} as Session;
    assert.equal((await cleanup(project,[waiting,thread],later)).remove.length,0);
    writeFileSync(path.join(landed,'new.txt'),'local edits');
    assert.equal((await cleanup(project,[thread],later)).remove.length,0);
    g(landed,'add','new.txt');
    g(landed,'commit','-qm','moved');
    assert.equal((await cleanup(project,[thread],later)).remove.length,0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shellQuote survives quotes and spaces', () => {
  assert.equal(shellQuote(`/a b/it's`), `'/a b/it'\\''s'`);
});
