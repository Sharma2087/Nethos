// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BRANCH_CHECK, type LoopView } from '../../src/core/loops/preview';
import { SAMPLE_THREADS } from './sampleWorkspace';

/** All three contributors belong to Harbor. The sample never resolves these IDs in the local workspace. */
export const HARBOR_THREADS = [
  SAMPLE_THREADS[0],
  { id: 'contract', project: 'Harbor', tool: 'Claude', title: 'Legacy client contract tests', branch: 'test/legacy-contract', checkout: '/sample/harbor/worktrees/legacy-contract', ticket: 'HARBOR-4', question: 'I’m checking that older clients still receive the legacy error response.', action: 'copy' },
  { id: 'migration-guide', project: 'Harbor', tool: 'Cursor', title: 'Client migration guide', branch: 'docs/client-migration', checkout: '/sample/harbor/worktrees/client-migration', ticket: 'HARBOR-7', question: 'The migration guide is ready for a branch review. It documents both response formats.', action: 'copy' },
] as const;

export const SAMPLE_THREAD_IDS = new Set<string>(HARBOR_THREADS.map(t => t.id));

// The tour follows each question from the overnight loop into its morning entry.
export const HARBOR_NIGHT = [
  { at: '1:13 AM', thread: HARBOR_THREADS[1], question: 'Which fixture should I use for older clients?',
    reply: 'Use the legacy error fixture.',
    evidence: 'Docker ran the contract test on test/legacy-contract. Exit code 0. A matching message appeared in Claude at 1:14 AM.' },
  { at: '2:18 AM', thread: HARBOR_THREADS[0], question: HARBOR_THREADS[0].question,
    reply: undefined,
    evidence: 'The test rule doesn’t cover API behavior. Check HARBOR-8 before replying to Codex.' },
] as const;

/** A fixed, fictional release with one decision, one active turn and one verified branch. */
export function sampleWorkflow(startedAt: number): LoopView {
  const goal = 'Ship API v2 while preserving the response format for existing clients.';
  const threads = HARBOR_THREADS.map(t => ({
    id: t.id, title: t.title, tool: t.tool.toLowerCase(), cwd: t.checkout, branch: t.branch, feature: 'API v2',
  }));
  const [migration, tests, guide] = threads;
  const note = {
    id: 'meeting:harbor-api-rollout', label: 'Client compatibility review', source: 'Meeting note', revision: 'v1',
    detail: 'Existing clients keep the legacy error envelope. Clients that send the API v2 header receive the new format. Cover both paths with contract tests before rollout.',
    note: { version: 1, createdAt: startedAt - 3_600_000, updatedAt: startedAt - 3_600_000 },
  };
  return {
    policy: {
      project: 'sample-harbor', revision: 1, preview: true, goal, check: BRANCH_CHECK,
      threads, references: [note], scopes: [], rules: [],
    },
    rows: [
      { ...migration, state: 'needs', goal, label: 'Question for you', reason: 'The last observed question needs a decision.', observedAt: startedAt - 180_000, question: HARBOR_THREADS[0].question },
      { ...tests, state: 'watching', goal, label: 'Last observed working', reason: 'The provider owns this turn. Nethos is observing.', observedAt: startedAt - 30_000 },
      { ...guide, state: 'finished', goal, label: 'Ready for review', reason: 'Checks passed. A local comparison found no conflicts with the base. The branch still needs review.', evidenceHead: '19e6bc4d01a114d1281c79fda3455b8764520e78', observedAt: startedAt - 90_000 },
    ],
    window: { since: startedAt - 600_000, changedThreads: [migration.id, guide.id] },
    history: [],
  };
}

export function finishSampleTurn(view: LoopView, at: number): LoopView {
  const row = view.rows.find(item => item.id === 'contract');
  if (!row || row.state !== 'watching') return view;
  const reason = 'The contract tests passed in this turn. The branch still needs a review check.';
  const finished = { ...row, state: 'finished' as const, label: 'Turn finished', reason, observedAt: at };
  return {
    ...view,
    rows: view.rows.map(item => item.id === row.id ? finished : item),
    window: view.window && { ...view.window, changedThreads: [...new Set([...view.window.changedThreads, row.id])] },
    history: [...view.history, { at, revision: view.policy.revision, threadId: row.id, title: row.title, detail: reason }],
  };
}
