// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommitPathCache, changedCommitCache, configureCommitCaches, flushCommitCaches, mergeCommitCache } from '../src/core/commit-cache';
import { changedFiles } from '../src/core/git';
import { conflicts, type Sandbox } from '../src/core/work/integration';

const sha = (i: number) => i.toString(16).padStart(40, '0');
const pair = (i: number) => `${sha(0)}:${sha(i + 1)}`;
const scratch = () => realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-commit-cache-')));

test('commit caches: importing and using an unconfigured cache stays in memory', () => {
  const cache = new CommitPathCache(10);
  cache.set(pair(1), ['a.ts']);
  cache.flush(true);
  const read = cache.get(pair(1))!;
  read.push('caller-mutation.ts');
  assert.deepEqual(cache.get(pair(1)), ['a.ts']);
  assert.equal(cache.size, 1);
  cache.set('main:feature/moving', ['moving-ref.ts']);
  assert.equal(cache.size, 1, 'moving ref names must never become immutable cache keys');
});

test('commit caches: save and lazy reload, ignoring corrupt, malformed and unreadable files', (t) => {
  const dir = scratch();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cache.json');
  const first = new CommitPathCache(10);
  first.configure(file);
  t.after(() => first.configure());
  assert.equal(existsSync(file), false, 'configuration alone writes nothing');
  first.set(pair(1), ['src/a.ts']);
  first.set(pair(2), []);
  assert.equal(existsSync(file), false, 'ordinary saves wait for their interval');
  first.flush(true);
  assert.deepEqual(readdirSync(dir), ['cache.json'], 'atomic save leaves no temporary file');
  const reopened = new CommitPathCache(10);
  reopened.configure(file);
  assert.deepEqual(reopened.get(pair(1)), ['src/a.ts']);
  assert.deepEqual(reopened.get(pair(2)), [], 'a clean result survives a restart');

  const corrupt = new CommitPathCache(10);
  corrupt.configure(file);
  writeFileSync(file, 'not json\n');
  assert.equal(corrupt.size, 0, 'the file is read only on first access');
  writeFileSync(file, JSON.stringify({ v: 1, entries: [[pair(1), ['valid.ts']], [pair(2), 'not a list']] }));
  const malformed = new CommitPathCache(10);
  malformed.configure(file);
  assert.equal(malformed.size, 0, 'a malformed cache starts entirely empty');
  const unreadable = new CommitPathCache(10);
  unreadable.configure(dir);
  assert.equal(unreadable.size, 0, 'reading a directory as a cache is harmless');
});

test('commit caches: entry caps drop the oldest half and changed paths stop at 3,000', () => {
  const changed = new CommitPathCache(2000, 3000);
  for (let i = 0; i <= 2000; i++) changed.set(pair(i), [`file-${i}`]);
  assert.equal(changed.size, 1000);
  assert.equal(changed.get(pair(1000)), undefined);
  assert.deepEqual(changed.get(pair(1001)), ['file-1001']);
  assert.deepEqual(changed.get(pair(2000)), ['file-2000']);
  changed.set(pair(3000), Array.from({ length: 3001 }, (_, i) => `path-${i}`));
  assert.equal(changed.get(pair(3000)), undefined);
  changed.set(pair(3001), Array.from({ length: 3000 }, (_, i) => `path-${i}`));
  assert.equal(changed.get(pair(3001))?.length, 3000);
  const merges = new CommitPathCache(5000);
  for (let i = 0; i <= 5000; i++) merges.set(pair(i), []);
  assert.equal(merges.size, 2500);
  assert.equal(merges.get(pair(2500)), undefined);
  assert.deepEqual(merges.get(pair(2501)), []);
});

test('commit caches: ordinary saves are throttled; forced saves and write failures are harmless', (t) => {
  const dir = scratch();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'saved.json');
  const cache = new CommitPathCache(10);
  t.after(() => cache.configure());
  cache.configure(file);
  cache.set(pair(1), ['one']);
  cache.flush(true);
  const saved = readFileSync(file, 'utf8');
  cache.set(pair(2), ['two']);
  cache.flush();
  assert.equal(readFileSync(file, 'utf8'), saved, 'another ordinary save cannot happen within 30 seconds');
  cache.flush(true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 2);
  const blocker = path.join(dir, 'not-a-directory');
  writeFileSync(blocker, 'file');
  cache.configure(path.join(blocker, 'cache.json'));
  cache.set(pair(3), ['still available in memory']);
  assert.doesNotThrow(() => cache.flush(true));
  assert.deepEqual(cache.get(pair(3)), ['still available in memory']);
});

test('commit caches: conflict paths survive reconfiguration without retaining sandbox tree objects', async (t) => {
  const dir = scratch();
  t.after(() => { changedCommitCache.configure(); mergeCommitCache.configure(); rmSync(dir, { recursive: true, force: true }); });
  configureCommitCaches(dir);
  const tree = sha(999);
  let calls = 0;
  const sb: Sandbox = { git: async () => { calls++; return { code: 1, stdout: `${tree}\0src/conflict.ts\0`, stderr: '' }; }, done: async () => {} };
  assert.deepEqual(await conflicts(sb, sha(100), sha(101)), ['src/conflict.ts']);
  flushCommitCaches();
  const saved = readFileSync(path.join(dir, 'merges.json'), 'utf8');
  assert.ok(!saved.includes(tree), 'sandbox tree objects are never persisted');
  configureCommitCaches(dir);
  const unavailable: Sandbox = { git: async () => { throw new Error('The old sandbox is gone.'); }, done: async () => {} };
  assert.deepEqual(await conflicts(unavailable, sha(100), sha(101)), ['src/conflict.ts']);
  assert.equal(calls, 1);
});

test('commit caches: failed or malformed merge checks are retried instead of remembered as clean', async (t) => {
  const dir = scratch();
  t.after(() => { changedCommitCache.configure(); mergeCommitCache.configure(); rmSync(dir, { recursive: true, force: true }); });
  configureCommitCaches(dir);
  let calls = 0;
  const sb: Sandbox = { git: async () => {
    calls++;
    return calls === 1 ? { code: 128, stdout: '', stderr: 'git failed' } : calls === 2 ? { code: 0, stdout: '', stderr: '' } : { code: 0, stdout: `${sha(999)}\0`, stderr: '' };
  }, done: async () => {} };
  assert.equal(await conflicts(sb, sha(200), sha(201)), undefined);
  assert.equal(await conflicts(sb, sha(200), sha(201)), undefined);
  assert.deepEqual(await conflicts(sb, sha(200), sha(201)), []);
  assert.deepEqual(await conflicts(sb, sha(200), sha(201)), []);
  assert.equal(calls, 3);
});

test('an ambiguous Git result never becomes a cached conflict or a clean bill of health', async t => {
  mergeCommitCache.configure();
  t.after(() => mergeCommitCache.configure());
  for (const [code, suffix] of [[1, '\0'], [1, '\0truncated'], [0, '\0unexpected\0'], [1, '\0\ufffd\0']] as const) {
    const git = async () => ({ code, stdout: sha(3) + suffix, stderr: '' });
    assert.equal(await conflicts({ git }, sha(1), sha(2)), undefined);
  }
  const git = async () => ({ code: 1, stdout: sha(3) + '\0one\0one\0two\0', stderr: '' });
  assert.deepEqual(await conflicts({ git }, sha(1), sha(2)), ['one', 'two']);
});

test('commit caches: a failed changed-files lookup does not poison a later valid repository', async (t) => {
  const dir = scratch();
  t.after(() => { changedCommitCache.configure(); mergeCommitCache.configure(); rmSync(dir, { recursive: true, force: true }); });
  const repo = path.join(dir, 'repo');
  const notRepo = path.join(dir, 'empty');
  mkdirSync(repo);
  mkdirSync(notRepo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '--no-optional-locks', '-c', 'user.name=Cache Test', '-c', 'user.email=cache@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'file.txt'), 'base\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(path.join(repo, 'file.txt'), 'changed\n');
  git('commit', '-qam', 'change');
  const head = git('rev-parse', 'HEAD');
  configureCommitCaches(path.join(dir, 'cache'));
  assert.deepEqual(await changedFiles(notRepo, base, head), []);
  assert.equal(changedCommitCache.get(`${base}:${head}`), undefined, 'a git failure was not cached');
  assert.deepEqual(await changedFiles(repo, base, head), ['file.txt']);
  flushCommitCaches();
  configureCommitCaches(path.join(dir, 'cache'));
  assert.deepEqual(await changedFiles(notRepo, base, head), ['file.txt'], 'a saved immutable result needs no repository access');
});
