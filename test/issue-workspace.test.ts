// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { featureTimeline, recentFeatureActivity } from '../src/core/work/feature-timeline';
import { TrackerCreateUnconfirmedError, type TrackerTicketReceipt } from '../src/core/work/trackers/action-types';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-issue-workspace-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
const input = { title: 'Ship webhook validation', externalProject: 'ENG', description: 'Description kept out of local activity' };
const issue: TrackerTicketReceipt = { provider: 'jira', id: '92412', key: 'ENG-4', title: input.title, url: 'https://example.atlassian.net/browse/ENG-4', verified: true };

test('ticket journal allows one create for a request, persists a receipt, and isolates projects', async () => {
  const { issueActivity, recordIssueCreation, verifyIssueActivity } = await import('../src/core/work/issue-journal');
  const id = randomUUID();
  let resolve!: (value: TrackerTicketReceipt) => void;
  let writes = 0;
  const create = () => { writes++; return new Promise<TrackerTicketReceipt>((done) => { resolve = done; }); };
  const first = recordIssueCreation('alpha', id, 'jira', 'api', input, 'local-epic', create);
  const duplicate = await recordIssueCreation('alpha', id, 'jira', 'api', input, 'local-epic', create);
  assert.equal(duplicate.state, 'pending');
  resolve(issue);
  assert.equal((await first).state, 'created');
  assert.equal((await recordIssueCreation('alpha', id, 'jira', 'api', input, 'local-epic', create)).issue?.key, 'ENG-4');
  assert.equal(writes, 1);
  assert.deepEqual(issueActivity('beta'), []);
  assert.equal(issueActivity('alpha')[0].featureId, 'local-epic');
  assert.ok(!JSON.stringify(issueActivity('alpha')).includes(input.description));
  await assert.rejects(recordIssueCreation('alpha', id, 'jira', 'api', { ...input, title: 'Different' }, 'local-epic', create), /different ticket draft/);
  const blocked = await verifyIssueActivity('alpha', id, async () => ({ ...issue, id: 'someone-else' }));
  assert.equal(blocked.issue?.id, issue.id);
  assert.match(blocked.problem ?? '', /different issue identity/);
  const verified = await verifyIssueActivity('alpha', id, async () => ({ ...issue, status: 'Done' }));
  assert.equal(verified.issue?.status, 'Done');
  assert.equal(verified.problem, undefined);
});

test('ticket journal preserves ambiguity after a transport failure and never repeats the mutation', async () => {
  const { issueActivity, recordIssueCreation } = await import('../src/core/work/issue-journal');
  const id = randomUUID();
  let writes = 0;
  const create = async () => { writes++; throw new TrackerCreateUnconfirmedError('Tracker disconnected during create.'); };
  assert.equal((await recordIssueCreation('uncertain', id, 'jira', 'mcp', input, undefined, create)).state, 'uncertain');
  assert.equal(issueActivity('uncertain')[0].transport, 'mcp');
  assert.equal((await recordIssueCreation('uncertain', id, 'jira', 'mcp', input, undefined, create)).state, 'uncertain');
  assert.equal(writes, 1);
  const rejected = await recordIssueCreation('uncertain', randomUUID(), 'jira', 'api', input, undefined, async () => { throw new Error('Choose a fix version first.'); });
  assert.equal(rejected.state, 'rejected');
  rmSync(scratch, { recursive: true, force: true });
});

test('feature timeline separates tracker completion and git evidence and avoids ambiguous duplicate keys', () => {
  const feature: Parameters<typeof featureTimeline>[0] = { id: 'jira:epic', key: 'ENG-1', tracker: 'jira', branches: [], tickets: ([
    { id: 'ENG-4', title: 'Observed completion', status: 'done', doneAt: 50 },
    { id: 'ENG-5', title: 'Reopened ticket', status: 'todo', doneAt: 55 },
    { id: 'ENG-6', title: 'Container', status: 'done', doneAt: 60, container: true },
  ] as const).map((ticket) => ({ ...ticket, depends: [], rawStatus: ticket.status })) };
  const events = featureTimeline(feature, [feature], [
    { branch: 'feature/ENG-4-webhooks', at: 70, how: 'merge', sha: 'abcde' },
    { branch: 'different/ENG-1', at: 65, how: 'copy' },
    { branch: 'x', at: 75, how: 'merge', subject: 'ENG-40 is a different ticket' },
  ], 80);
  assert.deepEqual(events.map((event) => event.label), ['Landed on base', 'Patch on base · original commit date', 'Completed in tracker']);
  assert.deepEqual(recentFeatureActivity(events, 80), { completed: 1, landed: 1 });
  const other = { ...feature, id: 'linear:other', tracker: 'linear', key: 'ENG-9' };
  assert.equal(featureTimeline(feature, [feature, other], [{ branch: 'feature/ENG-4-webhooks', at: 70, how: 'merge' }], 80).length, 1);
});

test('activity counts dated completions and landings across pages, once each, for the last seven days', () => {
  const day = 86_400_000;
  const now = 10 * day;
  const ticket = { id: 'ENG-1', title: 'Boundary', status: 'done' as const, rawStatus: 'DONE', depends: [], doneAt: now - 7 * day };
  const feature: Parameters<typeof featureTimeline>[0] = {
    id: 'docs:eng', key: 'ENG', tracker: 'docs', branches: ['work'],
    tickets: [
      ticket, ticket, { ...ticket, id: 'ENG-2', doneAt: ticket.doneAt - 1 },
      { ...ticket, id: 'ENG-3', doneAt: undefined }, { ...ticket, id: 'ENG-4', doneAt: now + 1 },
      { ...ticket, id: 'ENG-5', status: 'active', startedAt: now },
    ],
  };
  const git = Array.from({ length: 10 }, (_, i) => ({ branch: 'work', how: 'direct' as const, at: now - i, sha: 'abc' + i }));
  const events = featureTimeline(feature, [feature], [...git, git[0]], now);
  assert.equal(events.length, 13);
  assert.deepEqual(recentFeatureActivity(events, now), { completed: 1, landed: 10 });
  assert.deepEqual(recentFeatureActivity(events, now + 8 * day), { completed: 0, landed: 0 });
  assert.deepEqual(recentFeatureActivity([], now), { completed: 0, landed: 0 });
});
