// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyLoop, type LoopDecision } from '../src/core/loops/preview';
import { loopReport } from '../src/core/loops/summary';
import { LoopExample } from '../ui/src/views/LoopExample';
import { LoopReview } from '../ui/src/views/LoopReview';

const decision: LoopDecision = {
  id: 'sample:headers',
  title: 'Preserve beta headers',
  tool: 'claude',
  state: 'needs',
  goal: 'Preserve beta compatibility.',
  label: 'Suggested reply',
  question: 'Which header?',
  candidate: 'Legacy',
  reason: 'An exact rule matched.',
  observedAt: 1,
};

function renderRows(rows: LoopDecision[], preview = true, threadIds = new Set(rows.map((r) => r.id))) {
  const view = {
    policy: {
      ...emptyLoop('sample'),
      preview,
      revision: 2,
      threads: rows.map((r) => ({ id: r.id, title: r.title, tool: r.tool, branch: '', cwd: '', feature: '' })),
    },
    rows: preview ? rows : [],
    history: [],
    window: { since: 1, changedThreads: [], ...(preview ? {} : { endedAt: 2, finalRows: rows }) },
  };
  return renderToStaticMarkup(
    createElement(LoopReview, {
      view: { ...view, ...loopReport(view, 2) },
      threadIds,
      openThread: () => {},
      reviewReply: async () => {},
      reviewInAsk: async () => {},
      prepareHandoff: async () => {
        throw new Error('Unexpected automatic handoff');
      },
    }),
  );
}

test('active reviews expose the human reply action for observed project threads and retain full questions', () => {
  const question = 'Which header? '.repeat(20);
  const active = renderRows([{ ...decision, question }]);
  assert.match(active, /Review reply/);
  assert.match(active, /Review in Ask/);
  assert.ok(active.includes(question));
  const missingTime = renderRows([{ ...decision, observedAt: undefined }]);
  assert.doesNotMatch(missingTime, /Review reply/);
  const foreign = renderRows([decision], true, new Set());
  assert.doesNotMatch(foreign, /Review reply|Review in Ask/);
});

test('the last run preserves review evidence while disabling actions that require an active workflow', () => {
  const paused = renderRows([decision], false);
  assert.match(paused, /Last run review/);
  assert.match(paused, /Legacy/);
  assert.doesNotMatch(paused, /Review reply|Review in Ask/);
});

test('large thread groups initially show five rows and offer the remaining threads', () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ ...decision, id: 'sample:' + i, title: 'Sample thread ' + i }));
  const html = renderRows(rows);
  assert.match(html, /Sample thread 4/);
  assert.doesNotMatch(html, /Sample thread 5/);
  assert.match(html, /Show 2 more/);
});

test('the fictional project offers a rehearsal that only starts on request', () => {
  const html = renderToStaticMarkup(
    createElement(LoopExample, {
      rehearse: () => {
        throw new Error('Unexpected sample launch');
      },
    }),
  );
  assert.match(html, /Harbor/);
  assert.match(html, /Run rehearsal/);
  assert.doesNotMatch(html, /Rehearsal results/);
});

test('a finished turn with no verified check lands under Needs you alongside the matching summary count', () => {
  const html = renderRows([{ ...decision, state: 'finished', label: 'Turn finished', question: undefined, candidate: undefined }]);
  assert.match(html, /<b>1<\/b> awaiting input/);
  assert.match(html, /<summary>Needs you <span class="loop-group-count">1<\/span>/);
  assert.match(html, /Turn finished/);
  assert.doesNotMatch(html, /<summary>Ready for review/);
});

test('handoff requires a current verified head and a different visible enrolled recipient', () => {
  const ready: LoopDecision = {
    ...decision,
    state: 'finished',
    label: 'Ready for review',
    question: undefined,
    candidate: undefined,
    evidenceHead: 'b5e1e57',
  };
  const target = { ...decision, id: 'sample:target', tool: 'codex', title: 'Replay fixtures' };
  const hidden = { ...target, id: 'sample:hidden', title: 'Hidden thread' };
  const active = renderRows([ready, target, hidden], true, new Set([ready.id, target.id]));
  assert.match(active, /Review evidence/);
  assert.match(active, /<option value="sample:target">Codex · Replay fixtures<\/option>/);
  assert.doesNotMatch(active, /<option value="sample:(headers|hidden)">/);
  assert.match(active, /<button[^>]*disabled=""[^>]*>Prepare handoff<\/button>/);
  for (const html of [renderRows([ready, target], false), renderRows([ready]), renderRows([{ ...ready, evidenceHead: undefined }, target])])
    assert.doesNotMatch(html, /Prepare handoff/);
});
