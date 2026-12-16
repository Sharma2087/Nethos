// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterWorkstreams, matchCheckoutPanes, workstreams } from '../ui/src/workstreams';
import type { Branch, FeatureView, MergeItem, Project, ThreadView, TmuxPane, WorkView } from '../ui/src/api';

const thread = (id: string, fields: Partial<ThreadView> = {}): ThreadView => ({
  id, tool: 'claude', title: id, cwd: '/fixture/main', live: true, phase: 'working', since: 10, updatedAt: 20,
  waitsOn: [], send: { ok: false, why: 'Fixture' }, ...fields,
});
const branch = (name: string, fields: Partial<Branch> = {}): Branch => ({
  name, isBase: false, worktrees: [], sessionIds: [], tools: [], lastActivityAt: 20,
  activity: 'active', features: [], exists: true, state: 'active', dirty: 0, ...fields,
});
const feature = (fields: Partial<FeatureView> = {}): FeatureView => ({
  id: 'F-10', key: 'F-10', title: 'Improve checkout', tracker: 'jira', lane: 'now', laneAuto: true,
  status: 'active', hasStatus: true,
  tickets: [{ id: 'H-81', title: 'Child work', status: 'todo', rawStatus: 'To Do', depends: [] }],
  counts: { total: 1, remaining: 1, todo: 1, active: 0, review: 0, blocked: 0, done: 0, dropped: 0 },
  sp: { total: 0, remaining: 0, done: 0 }, branches: [], tools: [], dependsOn: [], criticalPath: [], lastActivityAt: 20, ...fields,
});
const project = (fields: Partial<Project> = {}): Project => ({
  id: 'sandbox', name: 'Sandbox', slug: 'sandbox', root: '/fixture/main', commonDir: '/fixture/main/.git',
  baseBranch: 'main', remotes: [], worktrees: [], branches: [], sessionIds: [], signals: [], lastActivityAt: 20, ...fields,
});
const mergeItem = (branch: Branch, fields: Partial<MergeItem> = {}): MergeItem => ({
  branch: branch.name, state: branch.state, ahead: branch.ahead, behind: branch.behind, files: 1, overlaps: [], after: [],
  reasons: [], tickets: [], lastActivityAt: branch.lastActivityAt, tools: [], ...fields,
});
const work = (features: FeatureView[], ready: MergeItem[] = []): Pick<WorkView, 'features' | 'merge'> => ({
  features, merge: { ready, inProgress: [], stalled: [], checked: false },
});

test('workstreams only attach a thread through observed membership and leave uncertain threads actionable', () => {
  const a = branch('feature/shared', { sessionIds: ['mapped', 'ambiguous'], worktrees: ['/fixture/main'] });
  const b = branch('feature/other', { sessionIds: ['ambiguous'] });
  const p = project({ sessionIds: ['mapped', 'foreign-checkout', 'ambiguous', 'quiet', 'queued'], branches: [a, b] });
  const f = feature({ branches: [a.name] });
  const rows = workstreams(p, {
    threads: [
      thread('mapped', { branch: undefined, cwd: '/fixture/main/src' }),
      thread('foreign-checkout', { branch: a.name, cwd: '/fixture/other', feature: { id: f.id, title: f.title, remaining: 1 } }),
      thread('ambiguous', { branch: a.name, cwd: '/fixture/other' }),
      thread('stale-membership', { branch: a.name }),
      thread('quiet', { phase: 'quiet' }),
      thread('queued', { phase: 'quiet', queued: 1 }),
    ],
  }, work([f]));
  assert.equal(rows[0].feature?.id, 'F-10');
  assert.deepEqual(rows[0].branches[0].threads.map((value) => value.id), ['mapped']);
  assert.deepEqual(rows[1].threads.map((value) => value.id), ['foreign-checkout', 'ambiguous', 'queued']);
  assert.ok(rows[1].branches.some((row) => row.branch.name === b.name));
});

test('merge order stays separate from review evidence and stale plan assessments are withheld', () => {
  const a = branch('candidate-a', { state: 'ready', evidence: { verdict: 'ready', summary: 'Checks passed' } });
  const b = branch('candidate-b', { state: 'ready' });
  const c = branch('candidate-c', { state: 'ready', lastActivityAt: 100 });
  const d = branch('candidate-d', { state: 'ready', evidence: { verdict: 'ready', summary: 'Complete' } });
  const p = project({ branches: [a, b, c, d] });
  const rows = workstreams(p, { threads: [] }, work([], [
    mergeItem(a, { check: { base: ['payroll.ts'], pairs: [] } }),
    mergeItem(b),
    mergeItem(c, { lastActivityAt: 20, check: { base: ['old.txt'], pairs: [] } }),
    mergeItem(d, { after: ['candidate-a'] }),
  ]))[0].branches;
  assert.equal(rows[0].mergeRank, 1);
  assert.equal(rows[0].review?.label, 'Conflicts with base');
  assert.equal(rows[1].mergeRank, 2);
  assert.equal(rows[1].review?.label, 'Merge readiness unverified');
  assert.equal(rows[2].mergeRank, 4);
  assert.equal(rows[2].review?.label, 'Waiting on a branch');
  assert.equal(rows[3].mergeRank, undefined);
  assert.equal(rows[3].review?.label, 'Merge readiness unverified');
});

test('workstream filters combine tool, status and ticket key while preserving unassigned threads', () => {
  const a = branch('feature/planned', { sessionIds: ['asked', 'busy'] });
  const p = project({ sessionIds: ['asked', 'busy', 'unmapped'], branches: [a] });
  const rows = workstreams(p, { threads: [
    thread('asked', { tool: 'codex', phase: 'asked' }), thread('busy'), thread('unmapped', { tool: 'cursor', title: 'Retry a webhook' }),
  ] }, work([feature({ branches: [a.name] })]));
  const matching = filterWorkstreams(rows, 'attention', 'codex', ' H-81 ');
  assert.deepEqual(matching[0].branches[0].threads.map((value) => value.id), ['asked']);
  assert.equal(filterWorkstreams(rows, 'working', 'codex', '').length, 0);
  assert.deepEqual(filterWorkstreams(rows, 'all', '', 'WEBHOOK')[0].threads.map((value) => value.id), ['unmapped']);
});

test('workstream badges match confirmed recipients and keep branch-only warnings', async () => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  let workstreamAttention: typeof import('../ui/src/views/Workstreams').workstreamAttention;
  try {
    ({ workstreamAttention } = await import('../ui/src/views/Workstreams'));
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
  const status: ThreadView['status'] = { status: 'needs-you', strength: 'single', reason: 'question', sources: [], since: 10, seenAt: 20 };
  const parent = thread('parent', { phase: 'asked', reply: 'The child needs a decision.', status });
  const child = thread('child', { phase: 'approval', status: { ...status, reason: 'approval' } });
  const old = thread('old', { phase: 'asked', question: { text: 'Continue?', options: [] }, item: 'missing', status });
  const threads = [parent, child, old];
  const attention = workstreamAttention({ threads, items: [] }, 22);
  assert.deepEqual(threads.filter(attention.waiting), [child]);
  const warning = branch('work', { needsYou: { count: 2, since: 10 } });
  assert.equal(attention.needsYou({ branch: warning, threads: [parent, old] }), false);
  assert.equal(attention.needsYou({ branch: branch('child'), threads: [child] }), true);
  assert.equal(attention.needsYou({ branch: warning, threads: [] }), true);
});

test('tmux results prove only exact, existing checkout matches and never a particular agent', () => {
  const a = branch('main', { worktrees: ['/fixture/main/'] });
  const p = project({ branches: [a], worktrees: [
    { path: '/fixture/main', head: 'abc', detached: false, isMain: true, owner: 'scratch', exists: true },
    { path: '/fixture/gone', head: 'def', detached: false, isMain: false, owner: 'scratch', exists: false },
  ] });
  const pane = (id: string, path: string): TmuxPane => ({ id, path, session: 'Fixture', window: 'Build' });
  const matches = matchCheckoutPanes(p, [
    pane('%1', '/fixture/main/./'), pane('%2', '/fixture/main/src'), pane('%3', '/fixture/gone'),
    pane('%1', '/fixture/main'), pane('%4', '/fixture/other'), pane('%5', '/fixture/link/../main'),
  ]);
  assert.deepEqual(matches.map(({ branch, path, panes }) => [branch?.name, path, panes.map((pane) => pane.id)]), [['main', '/fixture/main', ['%1']]]);
  const ambiguous = matchCheckoutPanes({ ...p, branches: [a, branch('other', { worktrees: ['/fixture/main'] })] }, [pane('%1', '/fixture/main')]);
  assert.equal(ambiguous[0].branch, undefined);
});
