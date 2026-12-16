// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Project, Session, Branch } from '../src/core/types';
import type { Attempt } from '../src/core/integration/desk';
import type { LandingView } from '../src/core/landing/store';
import { jiraFacts, jiraComment } from '../src/core/work/jira-facts';

const now = 1_800_000_000_000;
const [head, baseHead, right, result] = ['a', 'b', 'c', 'd'].map(c => c.repeat(40));
const name = 'developer/PRIV-17/private-source';
const base = 'private-target';
const forge = 'https://gitlab.example.invalid/private-team/repo';
const session = { id: 't', kind: 'main', projectId: 'p', branch: name, title: 'private thread',
  lastPrompt: 'All tests passed, reviewed, merged and pushed', worktreePath: '/private' } as Session;

function fixture() {
  const branch = { name, head, ahead: 1, sessionIds: ['t'], state: 'ready', exists: true } as Branch;
  const project = { id: 'p', baseBranch: base, commonDir: '/private', sessionIds: ['t'],
    worktrees: [{ path: '/private', branch: name, exists: true, head }],
    branches: [branch, { name: base, head: baseHead, isBase: true, exists: true },
      { name: 'other', head: right, exists: true }] } as Project;
  const link = { projectId: 7, request: 5, head, branch: name };
  const landing: LandingView = {
    revision: 1, changes: [], targets: [forge], links: { forge, base, requests: [link] },
    policy: { base, forge, order: [name], goal: '', production: '', watch: true, environment: '' },
    observed: { at: now, key: 'k', base, baseHead, production: '', next: '', facts: { 'GitLab project': forge },
      rows: [{ branch: name, head, landed: false, concerns: [], threads: [],
        rehearsal: { state: 'clean', paths: [] }, migrations: { files: [] } }],
      forge: { projectId: 7, targetHead: baseHead,
        gates: [{ ...link, state: 'opened', source: 'success', url: forge + '/-/merge_requests/5' }] },
    },
  };
  const o = landing.observed!;
  const gate = o.forge!.gates[0];
  const read = () => jiraFacts(project, session, branch, { now, landing });
  return { project, branch, landing, o, gate, read, kinds: () => read().map(f => f.kind) };
}

test('only exact local ancestry supports inclusion, with no claims from prompts, status or matching content', () => {
  const { project, branch } = fixture();
  const read = () => jiraFacts(project, session, branch);
  Object.assign(branch, { state: 'merged', matchingPatches: 1, sameTree: true, upstream: 'origin/feature' });
  assert.deepEqual(read().map(f => f.kind), ['commit']);
  branch.ahead = 0;
  assert.equal(read()[0].kind, 'included');
  assert.doesNotMatch(read()[0].text, /merged|passed|approved|done/i);
  branch.inclusion = { merge: result, carrier: 'private integration' };
  assert.match(read()[0].text, /through merge d{12}/);
  delete branch.inclusion;
  branch.noCommits = true;
  assert.deepEqual(read(), []);
});

test('unavailable, ambiguous, stale, or untracked associations publish nothing', () => {
  const { project, branch, read } = fixture();
  for (const change of [{ closed: true }, { tracking: 'stopped' }, { kind: 'subagent' },
    { projectId: 'other' }, { reportedBranch: 'other' }, { worktreePath: '/unknown' }] as Partial<Session>[]) {
    assert.deepEqual(jiraFacts(project, { ...session, ...change }, branch), []);
  }
  assert.deepEqual(jiraFacts(project, session, { ...branch, head: right }), []);
  for (const sha of [right, '', 'a'.repeat(8), '0'.repeat(40)]) {
    branch.head = sha;
    assert.deepEqual(read(), []);
  }
  branch.head = head;
  branch.ahead = undefined;
  assert.deepEqual(read(), []);
  branch.ahead = 1;
  project.branches[2].sessionIds = [session.id];
  assert.deepEqual(read(), []);
});

test('commit, MR and pipeline facts deduplicate across refreshes and never include private text', () => {
  const { read, kinds, o, gate, branch, project } = fixture();
  assert.deepEqual(kinds(), ['commit', 'mr', 'ci']);
  const facts = read();
  assert.equal(jiraComment(facts),'GitLab MR !5 is open at commit aaaaaaaaaaaa. The pipeline passed for this commit.');
  assert.equal(jiraComment([facts[2]]),'GitLab MR !5 pipeline passed for commit aaaaaaaaaaaa.');
  assert.doesNotMatch(JSON.stringify(facts), /PRIV|private|gitlab\.example|tests passed|reviewed|pushed/i);
  assert.equal(new Set(facts.map(f => f.fingerprint)).size, 3);
  o.at -= 20_000;
  assert.deepEqual(read(), facts);
  gate.source = 'skipped';
  gate.draft = true;
  assert.deepEqual(kinds(), ['commit', 'mr']);
  assert.match(read()[1].text, /draft/);
  assert.notEqual(read()[1].fingerprint, facts[1].fingerprint);
  branch.head = project.worktrees[0].head = 'a'.repeat(39) + 'b';
  assert.deepEqual(kinds(), ['commit']);
  assert.notEqual(read()[0].fingerprint, facts[0].fingerprint);
});

test('reject stale, future, ambiguous, or differently scoped GitLab evidence', () => {
  const changes: ((f: ReturnType<typeof fixture>) => void)[] = [
    f => f.o.at -= 300_001, f => f.o.at++, f => f.landing.error = 'unavailable',
    f => f.o.forge!.targetHead = right, f => f.o.rows[0].head = right, f => f.gate.head = right,
    f => f.landing.links!.requests[0].projectId++, f => f.landing.links!.base = 'other',
    f => f.landing.targets = [], f => f.gate.issue = 'ambiguous', f => f.o.forge!.gates.push(f.gate),
    f => f.gate.url += '5', f => f.gate.state = 'closed', f => f.gate.state = 'merged',
  ];
  for (const change of changes) {
    const f = fixture();
    change(f);
    assert.deepEqual(f.kinds(), ['commit'], String(change));
  }
});

test('a verified squash merge proves MR landing separately from source commit inclusion', () => {
  const { gate, o, kinds } = fixture();
  gate.state = 'merged';
  gate.mergedSha = result;
  o.rows[0].landed = true;
  o.rows[0].landedRevision = right;
  assert.deepEqual(kinds(), ['commit']);
  o.rows[0].landedRevision = result;
  assert.deepEqual(kinds(), ['commit', 'mr-merged']);
});

test('only a recorded merge order review applies, never the review text or assumed approval', () => {
  const { landing, o, read } = fixture();
  landing.review = { key: o.key, at: now, note: 'private approval', facts: o.facts };
  assert.match(read()[1].text, /merge order review/);
  assert.doesNotMatch(read()[1].text, /private|approval/);
  o.key = 'changed';
  assert.equal(read().some(f => f.kind === 'review'), false);
});

test('both source and candidate test receipts must match the current pair', () => {
  const { project, branch } = fixture();
  const pair = { project: 'p', left: { branch: name, head }, right: { branch: 'other', head: right } };
  const receipts = (['left', 'right'] as const).flatMap(side =>
    ['source', 'combined'].map(phase => ({ side, phase, sha: phase === 'source' ? pair[side].head : result,
      file: side, passed: true, count: 2 })));
  const a = { updated: now, expires: now + 5000, base, baseHead, pair, receipts, candidate: { sha: result },
    plan: { mode: 'auto', tests: { left: 'left', right: 'right' } }, challenge: { pass: true }, stage: 'verified' } as Attempt;
  const passed = () => jiraFacts(project, session, branch, { now, attempts: [a] }).some(f => f.kind === 'tests');
  assert.ok(passed());
  a.receipts[1].passed = false;
  assert.ok(!passed());
  a.receipts[1].passed = true;
  project.branches[2].head = result;
  assert.ok(!passed());
});
