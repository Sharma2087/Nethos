// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyLoop, type Enrollment, type LoopDecision, type LoopView } from '../src/core/loops/preview';
import { changedObservations, mapSelection, observationFrame, visibleNodes, workflowThreads } from '../ui/src/workflowMap';
import { WorkflowMap } from '../ui/src/views/WorkflowMap';

const now = 1700000600000;
const original: Enrollment = { id: 'codex:one', tool: 'codex', title: 'Compatibility', cwd: '/sample/work', branch: 'feature/headers', feature: '' };
const question: LoopDecision = {
  id: original.id,
  tool: original.tool,
  title: original.title,
  state: 'needs',
  label: 'Question for you',
  reason: 'The provider asked a question.',
  question: 'Keep the old header?',
  goal: 'Keep clients compatible.',
  observedAt: now - 1000,
};
function view(): LoopView {
  return {
    policy: { ...emptyLoop('sample'), preview: true, revision: 3, goal: question.goal!, threads: [original] },
    rows: [question],
    history: [],
    window: { since: now - 90_000, changedThreads: [] },
  };
}
const ids = new Set([original.id]);
const frame = (v: LoopView, stale = false) => observationFrame(v, workflowThreads(v, ids, stale), stale);

test('map only shows linked identities and reserves loop actions for observed threads', () => {
  const source = view();
  source.rows.push({ ...question, id: 'codex:other', title: 'Other project' });
  const html = (threadIds: Set<string>, stale = false) =>
    renderToStaticMarkup(
      createElement(WorkflowMap, {
        view: source,
        threadIds,
        stale,
        openThread() {},
        reviewInAsk() {},
        copyBriefing() {},
        reviewReply: async () => {},
      }),
    );
  assert.match(html(ids), /Keep the old header/);
  assert.match(html(ids), /Review in Ask/);
  assert.match(html(ids), /Prepare briefing/);
  source.rows[0] = { ...question, candidate: 'Keep it.' };
  assert.match(html(ids), /Review reply/);
  assert.doesNotMatch(html(ids), /Other project|class="wf-event"/);
  assert.match(html(new Set()), /Outside current scan/);
  assert.doesNotMatch(html(new Set()), /Open thread|Review in Ask|Review reply|Prepare briefing|Keep the old header/);
  assert.match(html(ids, true), /Updates interrupted/);
  assert.doesNotMatch(html(ids, true), /Review in Ask|Review reply|Prepare briefing/);
  source.policy.preview = false;
  source.window!.finalRows = source.rows;
  assert.doesNotMatch(html(ids), /Keep the old header|Review in Ask|Review reply/);
});

test('only a newer observed event in the same healthy preview can drive motion', () => {
  const base = view();
  const before = frame(base);
  const updated = { ...base, rows: [{ ...question, observedAt: now }] };
  const after = frame(updated);
  assert.deepEqual([...changedObservations(before, after, now)], [[original.id, now]]);
  for (const prior of [undefined, after, frame({ ...base, policy: { ...base.policy, revision: 4 } }), frame(base, true)]) {
    assert.deepEqual([...changedObservations(prior, after, now)], []);
  }
  assert.deepEqual([...changedObservations(after, before, now)], []);
  assert.deepEqual([...changedObservations(before, after, now - 1)], []);
  assert.deepEqual([...changedObservations(before, after, now + 60_001)], []);
  const partial = frame({ ...updated, rows: [{ ...updated.rows[0], goal: undefined, label: 'Partial scan' }] });
  assert.deepEqual([...changedObservations(before, partial, now)], []);
  assert.equal(frame({ ...base, policy: { ...base.policy, preview: false } }), undefined);
});

test('equal display names remain distinguishable and a selected hidden thread is reachable without expanding the map', () => {
  const source = view();
  const twin = { ...original, id: 'codex:two', branch: 'feature/other' };
  source.policy.threads.push(twin);
  const links = new Set(source.policy.threads.map((t) => t.id));
  assert.deepEqual(
    workflowThreads(source, links, false).map((t) => t.identity),
    ['feature/headers', 'feature/other'],
  );
  twin.branch = original.branch;
  assert.deepEqual(
    workflowThreads(source, links, false).map((t) => t.identity),
    [original.id, twin.id],
  );
  const threads = Array.from({ length: 64 }, (_, i) => ({ id: 'codex:' + i }));
  assert.deepEqual(visibleNodes(threads, 4, threads[63]), [threads[0], threads[1], threads[2], threads[63]]);
  assert.deepEqual(visibleNodes(threads, 4, undefined), threads.slice(0, 4));
});

test('a removed selection cannot silently retarget the inspector and re-enrollment cannot restore its actions', () => {
  const current = view();
  const threads = workflowThreads(current, ids, false);
  const initial = mapSelection(undefined, threads, []);
  assert.deepEqual(initial, { kind: 'thread', id: original.id });
  const other = { ...threads[0], enrollment: { ...original, id: 'claude:next' } };
  const afterRemoval = mapSelection(initial, [other], []);
  assert.deepEqual(afterRemoval, { kind: 'goal' });
  assert.equal(mapSelection(afterRemoval, [...threads, other], []), afterRemoval);
  assert.deepEqual(mapSelection({ kind: 'reference', id: 'removed' }, [other], []), { kind: 'goal' });
});

test('branch evidence action requires a currently observed enrolled ready result at a specific head', () => {
  const current = view();
  const verified = { ...question, state: 'finished' as const, label: 'Ready for review', evidenceHead: 'a'.repeat(40) };
  current.rows = [verified];
  const html = (activeIds: Set<string>, stale = false) =>
    renderToStaticMarkup(createElement(WorkflowMap, { view: current, threadIds: activeIds, stale, openThread() {}, openEvidence() {} }));
  assert.match(html(ids), /View branch evidence/);
  assert.doesNotMatch(html(ids, true), /View branch evidence/);
  assert.doesNotMatch(html(new Set()), /View branch evidence/);
  current.rows = [{ ...verified, evidenceHead: undefined }];
  assert.doesNotMatch(html(ids), /View branch evidence/);
  current.rows = [{ ...verified, label: 'Turn finished' }];
  assert.doesNotMatch(html(ids), /View branch evidence/);
  current.policy.preview = false;
  assert.doesNotMatch(html(ids), /View branch evidence/);
});

test('current questions and approvals outside the first four come before retained questions and completed work', () => {
  const source = view();
  const labels = ['Quiet', 'Quiet', 'Last observed working', 'Partial scan', 'Ready for review', 'Question for you', 'Needs your approval'];
  source.policy.threads = labels.map((_, i) => ({ ...original, id: 'fixture:' + i }));
  source.rows = labels.map((label, i) => ({
    ...question, label, id: 'fixture:' + i, state: i < 3 ? 'watching' : i === 4 ? 'finished' : 'needs',
  }));
  const ids = new Set(source.policy.threads.map(t => t.id));
  const threads = workflowThreads(source, ids, false);
  assert.deepEqual(threads.slice(0, 4).map(t => t.enrollment.id), ['fixture:5','fixture:6','fixture:3','fixture:4']);
  assert.deepEqual(mapSelection(undefined, threads, []), { kind:'thread', id:'fixture:5' });
  assert.deepEqual(workflowThreads(source, ids, true).map(t => t.enrollment.id), [...ids]);
  assert.deepEqual(source.policy.threads.map(t => t.id), [...ids]);
});
