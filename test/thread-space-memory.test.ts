// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'nethos-thread-memory-'));
process.env.NETHOS_DATA = join(root, 'data');
process.env.NETHOS_CLAUDE_HOME = root;
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(root, { recursive: true, force: true }));

test('a thread releases only its rebuildable lookups and keeps its current observation', async t => {
  const { Engine } = await import('../src/core/engine');
  const { scanObservation } = await import('../src/core/status-scan');
  const { claudeThreadContext } = await import('../src/core/sources/threadContext');
  t.mock.timers.enable({ apis: ['setTimeout'] }); // Skip the deferred trail save.
  const dir = join(root, 'projects', 'sample');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'sessions'));
  for (const sessionId of ['a', 'b']) {
    const line = JSON.stringify({ sessionId, cwd: root, type: 'user', message: { content: 'Read the sample' } });
    writeFileSync(join(dir, sessionId + '.jsonl'), line + '\n');
  }
  const engine = new Engine();
  engine.settings.sources = { claude: true, codex: false, cursor: false };
  const snap = await engine.refresh();
  const [a, b] = snap.sessions;
  assert.equal(snap.sessions.length, 2);
  const context = await claudeThreadContext(a);
  const current = scanObservation(a);
  const file = join(root, 'data', 'coord', 'thread-status-v1.json');
  const saved = readFileSync(file);
  assert.equal(engine.threadMemory(a), 3);
  assert.equal(engine.threadMemory(a, true), 3);
  assert.equal(engine.threadMemory(a, true), 0);
  assert.equal(engine.threadMemory(b), 2);
  assert.ok(current?.turn);
  assert.equal(scanObservation(a), current);
  assert.deepEqual(readFileSync(file), saved);
  assert.deepEqual(await claudeThreadContext(a), context);
  assert.equal(engine.threadMemory(a), 1);

  // A second thread now refers to the same file. Neither owns its lookup exclusively.
  const sharing = { ...b, transcriptPath: a.transcriptPath };
  engine.snapshot = { ...snap, sessions: [a, sharing] };
  assert.equal(engine.threadMemory(a, true), 0);
  assert.equal(engine.threadMemory(sharing), 1); // Just its own status lookup.
  assert.equal(engine.threadMemory(b, true), 0); // No longer current.
  engine.snapshot = snap;
  assert.equal(engine.threadMemory(a), 1);
  assert.equal(engine.threadMemory(b), 2);
});

test('Claude drops metadata outside the scan while retaining live, pinned and child transcripts', async t => {
  const { claudeSource, claudeMetadataCached } = await import('../src/core/sources/claude');
  const { loadSettings } = await import('../src/core/settings');
  const settings = loadSettings();
  settings.sources = { claude: true, codex: false, cursor: false };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const parent = '00000000-0000-4000-8000-000000000001';
  const dir = join(root, 'projects', 'aging');
  const children = join(dir, parent, 'subagents');
  mkdirSync(children, { recursive: true });
  mkdirSync(join(root, 'sessions'), { recursive: true });
  writeFileSync(join(root, 'sessions', process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: 'active' }));
  const line = (sessionId: string) => JSON.stringify({ sessionId, cwd: root, type: 'user', message: { content: 'Sample' } }) + '\n';
  for (const id of ['expired', 'active', parent]) {
    const file = join(dir, id + '.jsonl');
    writeFileSync(file, line(id));
    utimesSync(file, 1, 1);
  }
  writeFileSync(join(children, 'agent-abcdef.jsonl'), line(parent));
  const before = await claudeSource.collect({ settings, since: 0 });
  const expired = before.find(s => s.nativeId === 'expired')!;
  assert.ok(claudeMetadataCached(expired));
  const after = await claudeSource.collect({ settings, since: 2000, retained: new Set([parent]) });
  assert.equal(claudeMetadataCached(expired), false);
  assert.ok(after.some(s => s.nativeId === 'active' && s.live));
  assert.ok(after.some(s => s.nativeId === parent));
  assert.ok(after.some(s => s.kind === 'subagent' && s.parentId === 'claude:' + parent));
  for (const session of after) assert.ok(claudeMetadataCached(session));
});
