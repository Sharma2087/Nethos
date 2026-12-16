// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { FeatureView } from '../../src/core/work';
import type { TrackerTicket } from '../../src/core/work/trackers/types';
import type { ToolModels } from './api';
import { populationOf, populationPace } from '../../src/core/work/population';

export type SampleSource = 'jira' | 'linear' | 'docs';
export const SAMPLE_NOW = Date.UTC(2026, 10, 22, 12);
export const SAMPLE_DAYS = Array.from({ length: 30 }, (_, i) => { const date = new Date(SAMPLE_NOW); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - 29 + i); return date.getTime(); });
const TITLES = ['Define response schema', 'Version the endpoint', 'Add client negotiation', 'Test old clients', 'Document error codes', 'Add compatibility telemetry', 'Roll out API v2', 'Confirm compatibility contract', 'Remove deprecated client shim', 'Provision release environment', 'Exercise rollback', 'Review production access'];
export const SAMPLE_TICKETS: TrackerTicket[] = TITLES.map((title, i) => {
  const platform = i >= 9;
  const done = i < 6 || i === 9;
  return { id: `${platform ? 'PLAT' : 'HARBOR'}-${i + 1}`, canonicalId: `sample:release:issue-${i + 1}`, title, status: done ? 'done' : i === 7 ? 'active' : 'todo', rawStatus: done ? 'Done' : i === 7 ? 'In progress' : 'To do', depends: i === 6 ? ['HARBOR-8'] : [], container: false, sp: [1, 2, 2, 3, 5, 3, 3, 2, 3, 2, 3, 2, 3, 5][i], capacityGroup: platform ? 'sample:team:platform' : 'sample:team:api', estimateUnit: platform ? 'Platform points' : 'API points', ...(done ? { startedAt: SAMPLE_DAYS[15] + 1000, doneAt: SAMPLE_DAYS[20 + (i === 9 ? 6 : i)] + 1000 } : {}) };
});
export function sampleRelease(source: SampleSource) {
  const tickets = SAMPLE_TICKETS.map((ticket) => ({ ...ticket, depends: [...ticket.depends] }));
  const sourceFeature = { id: `sample:${source}:api-v2`, tracker: source, hasStatus: true, tickets, scopeComplete: true, historyComplete: true, historyFrom: SAMPLE_DAYS[0] };
  const population = populationOf([sourceFeature]);
  const feature: FeatureView = { ...sourceFeature, key: 'API v2', title: 'API v2', area: 'Customer onboarding', areaId: `sample:${source}:onboarding`, groups: [{ id: `sample:${source}:onboarding`, label: 'Customer onboarding' }, ...(source === 'linear' ? [{ id: 'sample:linear:platform-readiness', label: 'Platform readiness' }] : [])], lane: 'now', laneAuto: false, status: 'active', counts: population.counts, sp: { total: 0, done: 0, remaining: 0 }, estimates: population.estimates, branches: ['feature/api-compat'], tools: ['codex'], dependsOn: [], criticalPath: ['HARBOR-8', 'HARBOR-7'], lastActivityAt: SAMPLE_NOW };
  return { feature, population, pace: populationPace([feature], SAMPLE_DAYS, SAMPLE_NOW) };
}

export const SAMPLE_PROJECTS = [
  { id: 'harbor', name: 'Harbor', description: 'Shipping API v2', need: 'Compatibility decision', count: '1 waiting question', tool: 'Codex' },
  { id: 'spruce', name: 'Spruce', description: 'Cleaning up flaky tests', need: 'A reviewer found overlapping changes', count: '1 review finding', tool: 'Claude' },
  { id: 'northstar', name: 'Northstar', description: 'A patch is ready to review', need: 'Null cursor patch passed its sample checks', count: '1 ready patch', tool: 'Cursor' },
];
export const SAMPLE_THREADS = [
  { id: 'compat', project: 'Harbor', tool: 'Codex', title: 'API compatibility migration', branch: 'feature/api-compat', checkout: '/sample/harbor/worktrees/api-compat', ticket: 'HARBOR-8', question: 'Should API v2 preserve the legacy error envelope for old clients, or require the new compatibility header?', action: 'queue' },
  { id: 'overlap', project: 'Spruce', tool: 'Claude', title: 'Flaky test review', branch: 'review/retry-tests', checkout: '/sample/spruce/worktrees/retry-tests', ticket: 'SPRUCE-14', question: 'The test migration and reviewer both touch tests/retry.test.ts. Review the overlapping assertions before landing either change.', action: 'review' },
  { id: 'cursor', project: 'Northstar', tool: 'Cursor', title: 'Null cursor patch', branch: 'fix/null-cursor', checkout: '/sample/northstar/worktrees/null-cursor', ticket: 'NORTH-6', question: 'The sample checks pass. Open the checkout and choose this conversation in Cursor to review the patch.', action: 'checkout' },
] as const;
export type SampleReceipt = 'queued' | 'returned' | 'canceled';
export function sampleReceipt(state: SampleReceipt | undefined, action: 'queue' | 'check-in' | 'cancel'): SampleReceipt | undefined {
  if (action === 'queue' && state !== 'queued' && state !== 'returned') return 'queued';
  if (action === 'check-in' && state === 'queued') return 'returned';
  if (action === 'cancel' && state === 'queued') return 'canceled';
  return state;
}
export const SAMPLE_MODEL_CATALOG: ToolModels = { tool: 'codex', source: 'Fictional choices for the offline sample', efforts: ['low', 'medium', 'high'], models: [{ id: 'sample-model', label: 'Sample model', from: 'catalog', contextWindow: { defaultTokens: 300_000, maxTokens: 500_000 }, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }] };
export function sampleDelivery(receipt?: SampleReceipt) {
  if (receipt === 'queued') return { label: 'Answer queued', reason: 'Your reply is waiting for the next Codex check-in.' };
  if (receipt === 'returned') return { label: 'Answer picked up', reason: 'Codex received your reply. Check for a change and a passing test before closing the issue.' };
}

export function sampleAnswer(receipt?: SampleReceipt) {
  const next = sampleDelivery(receipt)?.reason ??
    'Open the Codex thread on `feature/api-compat` and confirm which error format older clients should receive.';
  return '**HARBOR-8** is holding up the API v2 rollout. ' + next +
    '\n\nThe full release has **7 of 12 items done**. The Platform team has only one recorded completion, so there is too little history to predict a release date.';
}

// Exercise the real sprint filters and dependency links with a subset of the
// release. No site, ticket URL, credentials or remote reader in the sample.
export function sampleSprint() {
  const {feature} = sampleRelease('jira');
  const tickets: TrackerTicket[] = feature.tickets.slice(5,8).map((t,i) => ({
    ...t,
    jiraStatusCategory: (['done','new','indeterminate'] as const)[i],
    type: i === 2 ? 'Bug' : 'Story',
    estimateField: { id:'sample-points', label:'Story points', unit:'points' },
    assignee: ['Ari','Sam','Rae'][i],
  }));
  return populationOf([{...feature, tickets}]);
}
