// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Project, SourceHealth } from '../src/core/types';
import type { ThreadView } from '../src/core/coord/types';
import { BRANCH_CHECK, decideLoop, emptyLoop, enroll, type LoopView } from '../src/core/loops/preview';
import { acceptWorkflowResponse, verifiedEvidenceBranch } from '../ui/src/workflowEvidence';

const thread: ThreadView = {
  id: 'claude:sample', tool: 'claude', title: 'Retain the header', cwd: '/sample/harbor',
  feature: { id: 'API', title: 'Compatibility', remaining: 1 }, phase: 'finished', live: false,
  since: 10, updatedAt: 11, waitsOn: [], send: { ok: false, why: 'Sample' },
};
const head = '46e9f819b075';
const project = {
  id: 'harbor', sessionIds: [thread.id], branches: [{
    name: 'feature/header', head, sessionIds: [thread.id], worktrees: [thread.cwd], evidence: { verdict: 'ready', summary: 'Reviewed' },
  }],
} as Project;
const policy = { ...emptyLoop(project.id), preview: true, revision: 2, check: BRANCH_CHECK, threads: [enroll(project, thread)] };
const view: LoopView = { policy, history: [], rows: decideLoop(policy, project, [thread], [{ tool: 'claude', ok: true } as SourceHealth]) };

test('a delayed save cannot replace a new revision or a fresh observation at its own revision', () => {
  const changed = { ...view, rows: [] };
  const paused = { ...changed, policy: { ...policy, preview: false, revision: 3 } };
  assert.equal(acceptWorkflowResponse(changed, view, 'save'), changed);
  assert.equal(acceptWorkflowResponse(paused, view, 'save'), paused);
  assert.equal(acceptWorkflowResponse(paused, changed, 'read'), paused);
  assert.equal(acceptWorkflowResponse(view, changed, 'read'), changed);
  assert.equal(acceptWorkflowResponse(view, paused, 'save'), paused);
});

test('the evidence link requires the enrolled tool, feature and unique checkout at the reviewed commit', () => {
  const branch = project.branches[0];
  const link = (p = project, observed = thread, v = view) => verifiedEvidenceBranch(p, [observed], v, thread.id, head);
  assert.equal(link(), branch.name);
  assert.equal(link({ ...project, id: 'other' }), undefined);
  assert.equal(link({ ...project, sessionIds: [] }), undefined);
  for (const branches of [
    [{ ...branch, name: 'feature/neighbor' }], [branch, { ...branch, name: 'feature/neighbor' }],
    [{ ...branch, head: 'another-commit' }], [{ ...branch, worktrees: ['/sample/other'] }],
    [{ ...branch, evidence: undefined }], [{ ...branch, sessionIds: [] }],
  ]) assert.equal(link({ ...project, branches }), undefined);
  assert.equal(link(project, { ...thread, cwd: '/sample/other' }), undefined);
  assert.equal(link(project, { ...thread, feature: undefined }), undefined);
  assert.equal(link(project, { ...thread, tool: 'codex' }), undefined);
  assert.equal(link(project, { ...thread, phase: 'working' }), undefined);
  assert.equal(link(project, thread, { ...view, policy: { ...policy, preview: false } }), undefined);
  assert.equal(link(project, thread, { ...view, rows: [] }), undefined);
});
