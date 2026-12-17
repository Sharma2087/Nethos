// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import { HARBOR_NIGHT, HARBOR_THREADS, finishSampleTurn, sampleWorkflow } from '../ui/src/sampleWorkflow';
import assert from 'node:assert/strict';
import { SAMPLE_PROJECTS, SAMPLE_THREADS, sampleReceipt, sampleRelease } from '../ui/src/sampleWorkspace';
import { populationOf } from '../src/core/work/population';
import { groupWork } from '../src/core/work/groups';
import { issueFilters, matchesIssue, sprintRows } from '../ui/src/views/jira-issues';
import { SAMPLE_DAYS, SAMPLE_NOW, sampleAnswer, sampleSprint } from '../ui/src/sampleWorkspace';

test('sample workspace source views keep equivalent canonical scope and honest forecast limits', () => {
  const views = (['jira', 'linear', 'docs'] as const).map(sampleRelease);
  for (const view of views) {
    assert.deepEqual([view.population.counts.total, view.population.counts.done, view.population.counts.remaining], [12, 7, 5]);
    assert.deepEqual([view.population.estimates.mixed, view.population.estimates.total], [true, undefined]);
    assert.match(view.pace.reason ?? '', /three completed tickets/);
    assert.deepEqual(view.pace.cohorts?.map((c) => [c.id, c.remaining, c.daily.reduce((a, b) => a + b, 0)]), [['sample:team:api', 3, 6], ['sample:team:platform', 2, 1]]);
  }
  assert.equal(populationOf(views.map((v) => v.feature)).counts.total, 12, 'equivalent fictional source mirrors have explicit shared identities');
  const groups = groupWork([views[1].feature], SAMPLE_DAYS, SAMPLE_NOW);
  assert.equal(groups.length, 2, 'one Linear project belongs to two initiatives');
  assert.ok(groups.every((g) => g.total === 12 && g.left === 5 && !g.forecast));
  views[0].feature.tickets[0].title = 'Changed in one view';
  assert.notEqual(sampleRelease('jira').feature.tickets[0].title, 'Changed in one view', 'reset starts with clean independent fixtures');
});

test('sample receipts simulate queue, cancellation and check-in without inventing acknowledgement', () => {
  assert.equal(sampleReceipt(undefined, 'check-in'), undefined);
  assert.equal(sampleReceipt(undefined, 'queue'), 'queued');
  assert.equal(sampleReceipt('queued', 'queue'), 'queued');
  assert.equal(sampleReceipt('queued', 'cancel'), 'canceled');
  assert.equal(sampleReceipt('canceled', 'check-in'), 'canceled');
  assert.equal(sampleReceipt('canceled', 'queue'), 'queued');
  assert.equal(sampleReceipt('queued', 'check-in'), 'returned');
  assert.equal(sampleReceipt('returned', 'queue'), 'returned');
  assert.equal(sampleReceipt('returned', 'cancel'), 'returned');
  assert.deepEqual(SAMPLE_PROJECTS.map((p) => p.name), ['Harbor', 'Spruce', 'Northstar']);
  assert.deepEqual(SAMPLE_THREADS.map((t) => t.tool), ['Codex', 'Claude', 'Cursor']);
  assert.ok(SAMPLE_THREADS.every((t) => t.checkout.startsWith('/sample/')));
});

test('Harbor’s workflow joins the same sample recipients and keeps a meeting decision separate from delivery', () => {
  const start = SAMPLE_NOW;
  const before = sampleWorkflow(start);
  const after = finishSampleTurn(before, start + 90_000);
  assert.equal(finishSampleTurn(after, start + 95_000), after);

  assert.deepEqual(before.policy.threads.map(thread => thread.id), HARBOR_THREADS.map(thread => thread.id));
  assert.deepEqual(before.policy.threads.map(thread => thread.tool), ['codex', 'claude', 'cursor']);
  assert.ok(before.policy.threads.every(thread => thread.cwd.startsWith('/sample/harbor/')));
  assert.deepEqual(before.policy.references, after.policy.references);
  assert.equal(after.policy.references[0]?.source, 'Meeting note');
  assert.equal(after.policy.rules.length, 0);
  assert.equal(after.rows[0]?.question, SAMPLE_THREADS[0].question);
  assert.equal(after.rows[0]?.candidate, undefined);

  const finished = after.rows.find(row => row.tool === 'claude');
  assert.equal(before.rows.find(row => row.tool === 'claude')?.label, 'Last observed working');
  assert.equal(finished?.label, 'Turn finished');
  assert.equal(finished?.observedAt, start + 90_000);
  assert.equal(finished?.evidenceHead, undefined);
  assert.deepEqual(after.rows.filter(row => row.tool !== 'claude'), before.rows.filter(row => row.tool !== 'claude'));
  assert.equal(after.history.at(-1)?.threadId, finished?.id);
});

test('the tour connects overnight evidence to each question and leaves the sprint blocker for the user', () => {
  const [fixture, decision] = HARBOR_NIGHT;
  assert.deepEqual(HARBOR_NIGHT.map(row => row.at), ['1:13 AM', '2:18 AM']);
  assert.equal(fixture.thread.tool, 'Claude');
  assert.match(fixture.reply, /fixture/);
  assert.ok(fixture.evidence.includes(fixture.thread.branch));
  assert.match(fixture.evidence, /Exit code 0.*matching message/);
  assert.deepEqual(HARBOR_NIGHT.filter(row => !row.reply).map(row => row.question), [SAMPLE_THREADS[0].question]);
  const blocker = sprintRows(sampleSprint().items).find(row => row.blocks.length);
  assert.equal(decision.thread.ticket, blocker?.ticket.id);
  assert.ok(decision.evidence.includes(decision.thread.ticket));
});

test('the Harbor tutorial follows a dependency outside To do without shrinking sprint totals', () => {
  const sprint = sampleSprint();
  const rows = sprintRows(sprint.items);
  const filtered = rows.filter(row => row.stage === 'new' && matchesIssue(row, {...issueFilters, relation:'blocked'}));
  assert.deepEqual(filtered.map(row => row.ticket.id), ['HARBOR-7']);
  assert.deepEqual(filtered[0].waits.map(t => [t.id,t.rawStatus,t.sp]), [['HARBOR-8','In progress',2]]);
  assert.equal(rows[0].ticket.id, 'HARBOR-8');
  assert.deepEqual(rows[0].blocks.map(t => t.id), ['HARBOR-7']);
  assert.deepEqual([sprint.counts.done, sprint.counts.total, sprint.estimates.done, sprint.estimates.total], [1,3,3,8]);
  assert.match(sampleAnswer(), /7 of 12 items done/);
  assert.match(sampleAnswer('queued'), /waiting for the next Codex check-in/);
  assert.match(sampleAnswer('returned'), /received your reply/);
  assert.doesNotMatch(sampleAnswer('returned'), /Open the Codex thread/);
});
