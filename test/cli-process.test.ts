// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-cli-process-test-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';

test('CLI cancellation kills only its own throwaway child after a one-second TERM grace', { timeout: 7000 }, async (t) => {
  const { runLines } = await import('../src/core/agent/cli');
  const fixture = path.join(DATA, 'ignores-term.cjs');
  writeFileSync(fixture, `process.on('SIGTERM', () => process.stdout.write('ignored TERM\\n'));
process.stdout.write('ready:' + process.pid + '\\n');
setInterval(() => {}, 1000);
`);
  const controller = new AbortController();
  t.after(() => controller.abort());
  let pid = 0;
  let abortedAt = 0;
  const lines: string[] = [];
  const result = await runLines(process.execPath, [fixture], '', DATA, controller.signal, (line) => {
    lines.push(line);
    if (line.startsWith('ready:')) {
      pid = Number(line.slice('ready:'.length));
      abortedAt = Date.now();
      controller.abort();
    }
  });
  assert.ok(pid > 0 && pid !== process.pid);
  assert.ok(lines.includes('ignored TERM'), 'the fixture received TERM and deliberately stayed alive');
  const elapsed = Date.now() - abortedAt;
  assert.ok(elapsed >= 900 && elapsed < 4000, `the one-second grace must bound cancellation (observed ${elapsed}ms)`);
  assert.equal(result.code, 1, 'a signal exit remains an unsuccessful CLI result');
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'the known fixture child is gone');
  assert.ok(existsSync(fixture), 'termination never modifies the fixture or any repository');
});

test('CLI normal completion still preserves its output and a pre-aborted run starts no child', async () => {
  const { runLines } = await import('../src/core/agent/cli');
  const fixture = path.join(DATA, 'normal.cjs');
  const marker = path.join(DATA, 'pre-aborted-must-not-run');
  writeFileSync(fixture, `process.stdout.write('complete without trailing newline');`);
  const lines: string[] = [];
  const result = await runLines(process.execPath, [fixture], '', DATA, new AbortController().signal, (line) => lines.push(line));
  assert.equal(result.code, 0);
  assert.deepEqual(lines, ['complete without trailing newline']);
  const controller = new AbortController(); controller.abort();
  const cancelled = await runLines(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'should not exist')`], '', DATA, controller.signal, () => { throw new Error('No output expected'); });
  assert.equal(cancelled.code, 1);
  assert.equal(existsSync(marker), false);
  rmSync(DATA, { recursive: true, force: true });
});
