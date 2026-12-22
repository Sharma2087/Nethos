// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createThreadScratch, threadScratchBytes } from '../src/core/agent/thread-scratch';

function scratch(t: TestContext, id: string) {
  const run = createThreadScratch(id);
  t.after(() => {
    run.unregister();
    rmSync(run.cwd, { recursive: true, force: true });
  });
  return run;
}

test('scratch counts only active runs per thread and unregistering never removes files', async t => {
  const first = scratch(t, 'codex:a'), second = scratch(t, 'codex:a'), other = scratch(t, 'claude:b');
  writeFileSync(path.join(first.cwd, 'buffer'), 'abc');
  writeFileSync(path.join(second.cwd, 'buffer'), 'de');
  writeFileSync(path.join(other.cwd, 'buffer'), 'f');
  assert.equal(await threadScratchBytes('codex:a'), 5);
  assert.equal(await threadScratchBytes('claude:b'), 1);
  first.unregister();
  assert.equal(await threadScratchBytes('codex:a'), 2);
  second.unregister();
  assert.equal(await threadScratchBytes('codex:a'), 0);
  assert.equal(await threadScratchBytes('claude:b'), 1);
});

test('scratch reports unknown for unexpected directories and linked files', async t => {
  const source = scratch(t, 'source');
  const file = path.join(source.cwd, 'record');
  writeFileSync(file, 'kept');
  symlinkSync(file, path.join(scratch(t, 'symbolic').cwd, 'link'));
  linkSync(file, path.join(scratch(t, 'hard').cwd, 'link'));
  mkdirSync(path.join(scratch(t, 'nested').cwd, 'unknown'));
  for (const id of ['symbolic', 'hard', 'nested']) assert.equal(await threadScratchBytes(id), undefined);
});
