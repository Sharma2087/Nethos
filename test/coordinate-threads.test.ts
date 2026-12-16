// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decisionCopy, type DecisionEntry, groupWorkingThreads, threadsForReview } from '../ui/src/coordinateThreads';
import type { Branch, Decision, InboxItem, RecordNote, ThreadView } from '../ui/src/api';

const thread = (id: string, details: Partial<ThreadView> = {}): ThreadView => ({
  id, tool: 'claude', title: id, cwd: '/fixture/repo', live: true, phase: 'working', since: 1, updatedAt: 2,
  waitsOn: [], send: { ok: false, why: 'Fixture' }, ...details,
});

test('a live approval still reaches the queue before an inbox item exists', () => {
  const approval = thread('live', { phase: 'approval', status: {
    status: 'needs-you', strength: 'single', reason: 'approval', sources: [], since: 1, seenAt: 10,
  } });
  assert.deepEqual(threadsForReview([approval, { ...approval, id: 'inactive', live: false }], 12, []), [approval]);
});

test('a parent reporting a child question does not create a second recipient', () => {
  const question = { text: 'Keep the legacy route?', options: ['Keep', 'Remove'] };
  const child = thread('child', { phase: 'asked', question, item: 'prompt',
    status: { status: 'needs-you', strength: 'single', reason: 'question', sources: [], since: 1, seenAt: 10 } });
  const parent = { ...child, id: 'parent', question: undefined, item: 'report', reply: 'The child asks: ' + question.text };
  const item: InboxItem = { id: 'prompt', threadId: child.id, title: 'Migration', tool: child.tool,
    kind: 'asked', question: question.text, options: question.options, at: 1, status: 'open' };
  const report: InboxItem = { ...item, id: 'report', threadId: parent.id, question: parent.reply };
  const list = (items: InboxItem[]) => threadsForReview([parent, child], 12, items);
  assert.deepEqual(list([report, item]), [child]);
  for (const change of [
    { question: 'Old prompt' }, { status: 'handed' }, { kind: 'approval' },
    { id: 'replacement' }, { threadId: parent.id }, { tool: 'codex' },
  ] as const) assert.deepEqual(list([report, { ...item, ...change }]), []);
});

test('working groups preserve the order of their first thread and join features only by stable identity', () => {
  const featureA = { id: 'feature:a', title: 'Same label', remaining: 1 };
  const featureB = { id: 'feature:b', title: 'Same label', remaining: 2 };
  const list = [thread('a', { feature: featureA, branch: 'a' }), thread('b'),
    thread('c', { feature: featureA, branch: 'c' }), thread('d', { feature: featureB }), thread('e')];
  const groups = groupWorkingThreads(list, []);
  assert.deepEqual(groups.map((group) => group.label), ['Same label', 'No feature or branch', 'Same label']);
  assert.deepEqual(groups.map((group) => group.threads.map((row) => row.id)), [['a', 'c'], ['b', 'e'], ['d']]);
  assert.equal(new Set(groups.map((group) => group.key)).size, 3);
  assert.deepEqual(list.map((row) => row.id), ['a', 'b', 'c', 'd', 'e']);
});

test('working branch groups join observed membership across worktrees without joining another repo’s branch name', () => {
  const branch = 'feature/retry';
  const branches = [{ name: branch, sessionIds: ['a', 'b'] }] as Branch[];
  const list = [thread('a', { branch, cwd: '/fixture/worktree-a' }), thread('c', { branch, cwd: '/fixture/other-repo' }),
    thread('b', { branch, cwd: '/fixture/worktree-b' }), thread('d', { branch, cwd: '/fixture/other-repo' }),
    thread('e', { branch, cwd: '/fixture/third-repo' })];
  const groups = groupWorkingThreads(list, branches);
  assert.deepEqual(groups.map((group) => group.threads.map((row) => row.id)), [['a', 'b'], ['c', 'd'], ['e']]);
  assert.deepEqual(groups.map((group) => group.checkout), [undefined, '/fixture/other-repo', '/fixture/third-repo']);
});

const answer = (id: string): Decision => ({
  id, at: 42, threadId: 'thread', branch: 'feature/api', tool: 'codex', thread: 'Port the API',
  question: 'What must stay?', answer: 'Keep the legacy route.', via: 'tool',
});
const note: RecordNote = {
  id: 'note', at: 11, source: 'agent', kind: 'handoff', text: 'Check mobile.', verified: false,
};

test('a rescan keeps exactly the picked items, even when the search hides one', () => {
  const a = answer('a'), b = answer('b');
  const selected = new Map<string, DecisionEntry>([[a.id, a], [note.id, note]]);
  assert.deepEqual(decisionCopy(selected, [b, { ...a }, { ...note }], [b], [note]), {
    ids: ['a', 'note'], hidden: 1, issue: '',
  });
});

test('a changed or missing selection never falls back to copying the other answers', () => {
  const a = answer('a'), b = answer('b');
  const selected = new Map([[a.id, a]]);
  for (const items of [[b], [{ ...a, answer: 'Remove it.' }, b], [{ ...a, branch: 'other' }, b]]) {
    const copy = decisionCopy(selected, items, items, []);
    assert.ok(copy.issue);
    assert.deepEqual(copy.ids, []);
  }
  assert.ok(decisionCopy(new Map([[note.id, note]]), [{ ...note, text: 'Changed' }], [], [note]).issue);
});

test('default copy is bounded to 25 matching answers and explicit selections cannot silently truncate', () => {
  const rows = Array.from({length: 201}, (_, i) => answer(String(i)));
  assert.deepEqual(decisionCopy(new Map(), [...rows, note], [], [note]).ids, []);
  assert.deepEqual(decisionCopy(new Map(), [...rows, note], rows, [note]).ids, rows.slice(0, 25).map(r => r.id));
  const selected = new Map(rows.map(r => [r.id, r]));
  assert.deepEqual(decisionCopy(selected, rows, rows, []).ids, []);
  selected.delete('0');
  assert.equal(decisionCopy(selected, rows, rows, []).ids.length, 200);
});
