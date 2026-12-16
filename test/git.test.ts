// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aheadBehind, detectBaseBranch, listBranches } from '../src/core/git';
import { sqliteJson } from '../src/core/util';

test('aheadBehind distinguishes commit identity, equivalent patches and reworked changes with identical metadata', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-git-'));
  const g = (...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();
  const commit = (file: string, text: string, msg: string, date?: string) => {
    writeFileSync(path.join(dir, file), text);
    g('add', file);
    g('commit', '-q', '-m', msg, ...(date ? ['--date', date] : []));
  };
  const ahead = async () => (await aheadBehind(dir, g('rev-parse', 'base'), g('rev-parse', 'feat')))?.ahead;
  try {
    g('init', '-q', '-b', 'base');
    commit('a.txt', 'a\n', 'start');
    g('checkout', '-q', '-b', 'feat');
    commit('b.txt', 'b\n', 'add b');
    commit('c.txt', 'c\n', 'add c');
    g('checkout', '-q', 'base');
    commit('x.txt', 'x\n', 'other work');
    assert.equal(await ahead(), 2);

    // One copy has the same patch; the other was reworked while keeping its author and time, as a rebase does.
    g('cherry-pick', 'feat~1');
    g('cherry-pick', 'feat');
    writeFileSync(path.join(dir, 'c.txt'), 'c, reworked\n');
    g('commit', '-q', '-a', '--amend', '--no-edit');
    assert.equal(await ahead(), 2, 'neither original commit is in the target history');
    assert.equal((await aheadBehind(dir, g('rev-parse','base'),g('rev-parse','feat')))?.matchingPatches, 1,
      'only the identical patch matches, even with the same author, timestamp and subject');

    // A new commit is still to merge, even when base has an older one with the same subject.
    g('checkout', '-q', 'feat');
    commit('d.txt', 'd\n', 'add d');
    g('checkout', '-q', 'base');
    commit('e.txt', 'e\n', 'add d', '2020-01-01T00:00:00');
    assert.equal(await ahead(), 3);

    // A branch that is only a merge keeps it: its conflict resolution may be what base lacks.
    g('checkout', '-q', '-b', 'side', 'base~1');
    commit('s.txt', 's\n', 'side work');
    g('checkout', '-q', 'base');
    g('merge', '-q', '--no-edit', 'side');
    g('checkout', '-q', '-B', 'feat', 'base~1');
    g('merge', '-q', '--no-edit', 'side');
    assert.equal(await ahead(), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a write-ahead database whose app has quit is still read', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-wal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = path.join(dir, 'state.sqlite');
  execFileSync('sqlite3', [db, 'pragma journal_mode=wal; create table t(x); insert into t values (7); pragma wal_checkpoint(truncate);']);
  // What an app leaves when it quits cleanly: the database alone, still marked write-ahead.
  rmSync(`${db}-wal`, { force: true });
  rmSync(`${db}-shm`, { force: true });
  // SQLite builds differ on whether a plain read-only open can succeed here.
  assert.deepEqual(await sqliteJson<{ x: number }>(db, 'select x from t'), [{ x: 7 }]);
});

test('SQLite retries a failed read as immutable only when no WAL is present', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-sqlite-cli-'));
  const previous = process.env.PATH!;
  t.after(() => {
    process.env.PATH = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const db = path.join(dir, 'state.sqlite');
  const calls = path.join(dir, 'calls');
  writeFileSync(db, '');
  // Exercise both CLI behaviours independently of the system sqlite3 version.
  writeFileSync(path.join(dir, 'sqlite3'), `#!/bin/sh
set -eu
test "$1" = -readonly
printf '%s\\n' "$5" >> "$(dirname "$0")/calls"
case "$6" in
  'select 1') echo '[{"x":1}]' ;;
  'invalid') echo 'syntax error' >&2; exit 1 ;;
  'private query') exit 1 ;;
  *) case "$5" in
       *'&immutable=1') echo '[{"x":7}]' ;;
       *) echo 'unable to open database file' >&2; exit 1 ;;
     esac ;;
esac
`, { mode: 0o755 });
  process.env.PATH = dir + path.delimiter + previous;
  assert.deepEqual(await sqliteJson(db, 'select 1'), [{ x: 1 }]);
  assert.deepEqual(await sqliteJson(db, 'select x from t'), [{ x: 7 }]);
  await assert.rejects(sqliteJson(db, 'invalid'), /syntax error/);
  writeFileSync(db + '-wal', '');
  await assert.rejects(sqliteJson(db, 'select x from t'), /unable to open database file/);
  const uri = `file:${encodeURI(db)}?mode=ro`;
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [uri, uri, uri + '&immutable=1', uri, uri]);
  await assert.rejects(sqliteJson(db, 'private query'), e=>{
    assert.doesNotMatch(String(e), /Command failed|private query|file:/);
    return true;
  });
});

test('Automatic prefers an available remote default, then a conventional branch before a feature checkout', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-base-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args]);
  git('init', '-q', '-b', 'feature/checkout');
  git('commit', '--allow-empty', '-qm', 'Initial');
  const detect = async () => detectBaseBranch(dir, 'feature/checkout', await listBranches(dir));
  assert.equal(await detect(), 'feature/checkout');
  git('branch', 'trunk');
  assert.equal(await detect(), 'trunk');
  git('branch', 'main');
  assert.equal(await detect(), 'main');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  assert.equal(await detect(), 'trunk');
});
