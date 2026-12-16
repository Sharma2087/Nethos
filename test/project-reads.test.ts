// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectReads } from '../ui/src/projectReads';
import type { ProjectData } from '../ui/src/api';

const scan = (base: string, at: number, checkout = 'editing', head = base): ProjectData => ({
  generatedAt: at,
  sessions: [],
  project: {
    id: 'sample', name: 'Sample', slug: 'sample', root: '/sample', commonDir: '/sample/.git', baseBranch: base,
    branches: [{ name: base, isBase: true, head, exists: true, state: 'active', dirty: 0, worktrees: [], sessionIds: [], tools: [], features: [], lastActivityAt: 0, activity: 'active' }],
    worktrees: [{ path: '/sample', isMain: true, branch: checkout, head, detached: false, exists: true, owner: 'main' }],
    remotes: [], sessionIds: [], signals: [], lastActivityAt: 0,
  },
});

test('old project, work and health replies cannot cross a base switch or a switch back', () => {
  const reads = new ProjectReads();
  const first = reads.accept(scan('main', 1))!;
  const check = reads.beginHealth(first, false)!;
  const next = reads.accept(scan('integration', 2))!;
  assert.equal(reads.accept(scan('main', 1)), undefined);
  assert.equal(reads.active, next);
  assert.equal(reads.acceptsHealth(first, check, 'main'), false);
  assert.equal(reads.acceptsWork(first, { branch: 'main', head: 'main' }), false);
  assert.equal(reads.acceptsWork(next, { branch: 'main', head: 'main' }), false);
  assert.equal(reads.acceptsWork(next, { branch: 'integration', head: 'newer-commit' }), false);
  const back = reads.accept(scan('main', 3))!;
  assert.notEqual(back, first);
  assert.equal(reads.acceptsWork(first, undefined), false);
  assert.equal(reads.acceptsWork(back, { branch: 'main', head: 'main' }), true);
  reads.leave();
  assert.equal(reads.acceptsWork(back, undefined), false);
});

test('manual health refresh supersedes background reads and checkout changes invalidate health only', () => {
  const reads = new ProjectReads();
  const first = reads.accept(scan('main', 1))!;
  const background = reads.beginHealth(first, false)!;
  const manual = reads.beginHealth(first, true)!;
  assert.equal(reads.beginHealth(first, false), undefined);
  assert.equal(reads.acceptsHealth(first, background, 'main'), false);
  assert.equal(reads.acceptsHealth(first, manual, 'main'), true);
  assert.equal(reads.acceptsHealth(first, manual, 'integration'), false);
  const changedCheckout = reads.accept(scan('main', 2, 'other'))!;
  assert.equal(changedCheckout, first);
  assert.equal(reads.acceptsHealth(first, manual, 'main'), false);
  assert.equal(reads.acceptsWork(first, { branch: 'main', head: 'main' }), true);
  const fresh = reads.beginHealth(changedCheckout, false)!;
  assert.equal(reads.acceptsHealth(changedCheckout, fresh, 'main'), true);
});

test('changing only the target upstream invalidates the previous history response', () => {
  const reads = new ProjectReads();
  const initial = scan('main', 1);
  initial.project.branches[0].upstream = 'origin/main';
  const scope = reads.accept(initial)!;
  const request = reads.beginHealth(scope, false)!;
  const next = scan('main', 2);
  next.project.branches[0].upstream = 'gitlab/main';
  assert.equal(reads.accept(next), scope);
  assert.equal(reads.acceptsHealth(scope, request, 'main'), false);
  assert.equal(reads.acceptsWork(scope, { branch: 'main', head: 'main' }), true);
  assert.ok(reads.beginHealth(scope, false));
});
