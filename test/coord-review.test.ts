// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Branch, Project, Session, Snapshot, Turn } from '../src/core/types';
import type { Engine } from '../src/core/engine';
import { reviewDays, reviewThread, threadReview, type ReviewEvidence } from '../src/core/coord/review';
import { stopFromReview } from '../ui/src/threadReviewState';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-coord-review-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 22, 12);
const head = 'a'.repeat(40);
const branch = (extra: Partial<Branch> = {}): Branch => ({ name: 'feature/review', head, ahead: 0, behind: 0, isBase: false, worktrees: [], sessionIds: [], tools: ['claude'], lastActivityAt: NOW - 40 * DAY, activity: 'idle', features: [], exists: true, state: 'merged', dirty: 0, ...extra });
const session = (id = 'claude:review001', extra: Partial<Session> = {}): Session => ({ id, nativeId: id.split(':')[1], tool: 'claude', kind: 'main', title: 'Old scratch thread', cwd: DATA, projectId: 'scratch-project', branch: 'feature/review', updatedAt: NOW - 40 * DAY, activity: 'idle', ...extra });
const project = (extra: Partial<Project> = {}): Project => ({ id: 'scratch-project', slug: 'scratch-project', name: 'Scratch project', root: DATA, commonDir: `${DATA}/.git`, baseBranch: 'main', remotes: [], worktrees: [], branches: [branch()], sessionIds: ['claude:review001'], signals: [], lastActivityAt: NOW - 40 * DAY, landed: [{ branch: 'feature/review', at: NOW - 39 * DAY, how: 'merge', sha: 'b'.repeat(40) }], ...extra });
const done: ReviewEvidence = { turn: { open: false, reply: 'Implemented and checked.', endedAt: NOW - 40 * DAY }, waiting: false, queued: 0 };

test('old-thread review needs positive landing and known inactive status, not age or lifecycle labels', () => {
  const p = project(); const s = session();
  const merged = reviewThread(p, s, done, NOW);
  assert.deepEqual([merged.kind, merged.canHide, merged.phase], ['merged', true, 'finished']);
  assert.match(merged.reasons.join(' '), /does not prove every task/);
  assert.deepEqual([reviewThread(p, s, { waiting: false, queued: 0 }, NOW).kind, reviewThread(p, s, { waiting: false, queued: 0 }, NOW).canHide], ['unknown', false]);
  assert.equal(reviewThread({ ...p, landed: [] }, s, done, NOW).kind, 'unknown');
  assert.equal(reviewThread({ ...p, branches: [branch({ exists: false })] }, s, done, NOW).kind, 'unknown');
  assert.equal(reviewThread({ ...p, branches: [branch({ noCommits: true })] }, s, done, NOW).kind, 'unknown');
  assert.equal(reviewThread({ ...p, commonDir: '' }, s, done, NOW).kind, 'unknown');
});

test('active, open, approval, waiting, queued and uncertain reads never become hide candidates', () => {
  const p = project(); const s = session();
  const cases: [Partial<Session>, Partial<ReviewEvidence>][] = [
    [{ live: true }, {}], [{ busy: true }, {}], [{ activity: 'active' }, {}], [{ waiting: 'an approval in Cursor' }, {}],
    [{}, { waiting: true }], [{}, { queued: 1 }], [{}, { sourceUnknown: true }], [{}, { mailboxUnknown: true }],
    [{ updatedAt: NaN }, {}], [{}, { turn: { open: false, endedAt: NOW - 40 * DAY, reply: 'Should I merge it?' } }],
    [{}, { turn: { open: false, pending: { tool: 'AskUserQuestion', question: { text: 'Which option?', options: [] } } } }],
  ];
  for (const [change, evidence] of cases) {
    const row = reviewThread(p, { ...s, ...change }, { ...done, ...evidence }, NOW);
    assert.equal(row.canHide, false, JSON.stringify([change, evidence]));
    assert.equal(row.trackingIdentity, undefined);
    assert.ok(row.kind === 'protected' || row.kind === 'unknown');
  }
  const asked = reviewThread(p, s, { ...done, turn: { open: false, endedAt: NOW - 40 * DAY, reply: 'Should I merge it?' } }, NOW);
  assert.equal(asked.phase, 'asked', 'the ordinary board lookback must not erase an old unanswered question');
});

test('unmerged, missing checkout, base-branch and multi-branch evidence stay separate from landed work', () => {
  const p = project(); const s = session();
  for (const change of [{ ahead: 2 }, { dirty: 1 }]) {
    const row = reviewThread({ ...p, branches: [branch(change)] }, s, done, NOW);
    assert.deepEqual([row.kind, row.canHide], ['unmerged', false]);
  }
  assert.equal(reviewThread({ ...p, branches: [branch({ worktrees: [DATA] })] }, s, done, NOW).kind, 'unknown');
  assert.equal(reviewThread({ ...p, branches: [branch({ isBase: true })] }, s, done, NOW).kind, 'unknown');
  assert.equal(reviewThread(p, { ...s, reportedBranch: 'deleted-old-branch' }, done, NOW).kind, 'unknown');
  assert.equal(reviewThread(p, { ...s, branches: ['another-branch'] }, done, NOW).kind, 'unknown');
  const tree = { path: DATA, head, branch: 'feature/review', detached: false, isMain: false, owner: 'scratch' as const, exists: true, status: { staged: 0, unstaged: 0, untracked: 0, conflicted: 1, checkedAt: NOW } };
  assert.equal(reviewThread({ ...p, branches: [branch({ worktrees: [DATA] })], worktrees: [tree] }, s, done, NOW).kind, 'unmerged');
});

test('review filters one observed project, excludes hidden/subagent/recent work, caps explicitly and validates days', () => {
  const all = Array.from({ length: 503 }, (_, i) => session(`claude:old${String(i).padStart(6, '0')}`));
  const recent = session('claude:recent001', { updatedAt: NOW - DAY });
  const hidden = session('claude:hidden001', { closed: true });
  const side = session('claude:side001', { kind: 'subagent' });
  const p = project({ sessionIds: [...all, recent, hidden, side].map((s) => s.id) });
  const review = threadReview(p, [...all, recent, hidden, side, session('claude:outside001')], new Map(), 30, NOW);
  assert.deepEqual([review.scope, review.days, review.threads.length, review.truncated, review.recent, review.hidden, review.checked], ['observed', 30, 500, 3, 1, 1, 505]);
  assert.ok(review.threads.every((row) => row.kind === 'unknown' && !row.canHide));
  assert.ok(!review.threads.some((row) => /outside|recent|hidden|side/.test(row.id)));
  for (const value of [undefined, NaN, -4, 0, 'invalid']) assert.equal(reviewDays(value), 14);
  assert.equal(reviewDays('14'), 14); assert.equal(reviewDays(4000), 3650); assert.equal(reviewDays(1.6), 2);
  const inWindow = session('claude:within-window', { updatedAt: NOW - 20 * DAY });
  const defaultReview = threadReview(project({ sessionIds: [inWindow.id] }), [inWindow], new Map(), undefined, NOW, 30);
  assert.deepEqual([defaultReview.days, defaultReview.scanWindowDays, defaultReview.threads.length], [14, 30, 1], 'the default review must work within the default thirty-day scan');
});

test('Coordinator review uses cached evidence without opening transcripts or launching agent/git processes', async (t) => {
  const { Coordinator } = await import('../src/core/coord');
  const { claudeSource } = await import('../src/core/sources/claude');
  const p = project(); const s = session();
  const snapshot = { projects: [p], sessions: [s], generatedAt: NOW, sources: [{ tool: 'claude', ok: true }] } as unknown as Snapshot;
  let externalReads = 0;
  const child = createRequire(__filename)('node:child_process') as typeof import('node:child_process');
  t.mock.method(child, 'execFile', () => { externalReads++; throw new Error('No external process expected'); });
  t.mock.method(child, 'spawn', () => { externalReads++; throw new Error('No agent expected'); });
  const turnReader = claudeSource.turn;
  claudeSource.turn = async () => { externalReads++; throw new Error('No transcript read expected'); };
  t.after(() => { claudeSource.turn = turnReader; });
  const engine = { snapshot, current: async () => snapshot, work: async () => { externalReads++; throw new Error('No project-work read expected'); } } as unknown as Engine;
  const coord = new Coordinator(engine);
  coord.record = { projectMessages: async () => [] } as never;
  const internals = coord as unknown as { turns: Map<string, { updatedAt: number; turn?: Turn }> };
  internals.turns.set(s.id, { updatedAt: s.updatedAt, turn: done.turn });
  const result = await coord.review(p.id, 30);
  assert.equal(result.threads[0].canHide, true);
  assert.equal(externalReads, 0);
  s.updatedAt++;
  assert.equal((await coord.review(p.id, 30)).threads[0].kind, 'unknown', 'a newer session invalidates cached completion evidence');
  await assert.rejects(coord.review('outside-project', 30), /Unknown project/);
  coord.record = { projectMessages: async () => { throw new Error('Unreadable scratch mailbox'); } } as never;
  assert.equal((await coord.review(p.id, 30)).threads[0].canHide, false);
});

test('hiding stays reversible in Nethos tracking and new thread activity reopens it', async () => {
  const { readTracking, sessionClosed, setSessionsClosed } = await import('../src/core/tracking');
  const s = session();
  setSessionsClosed([s.id], true);
  const tracking = readTracking();
  assert.equal(sessionClosed(tracking, s), true);
  assert.equal(sessionClosed(tracking, { ...s, updatedAt: Date.now() + 120000 }), false);
  setSessionsClosed([s.id], false);
  assert.equal(sessionClosed(readTracking(), s), false);
});

test('manually stopping an unmerged thread survives activity and rescans, and restores by original identity', async () => {
  const { applyThreadTracking, changeTracking, readTracking } = await import('../src/core/tracking');
  const p = project({ branches: [branch({ ahead: 3 })] });
  const s = session();
  const inspect = () => threadReview(p, [s], new Map([[s.id, done]]), 14, NOW);
  const row = inspect().threads[0];
  assert.equal(row.kind, 'unmerged');
  assert.equal(row.canHide, false);
  const change = stopFromReview(p.id, row, inspect());
  changeTracking(p, s, change);
  s.updatedAt += DAY;
  const rescan = () => applyThreadTracking(p, new Map([[s.id, s]]), readTracking());
  rescan();
  assert.equal(s.tracking, 'stopped');
  assert.equal(inspect().threads.length, 0);
  changeTracking(p, s, { ...change, updatedAt: s.updatedAt, expected: 'stopped', action: 'restore' });
  rescan();
  assert.equal(s.tracking, undefined);
  assert.equal(inspect().threads[0].id, s.id);
});
