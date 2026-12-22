// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProjectThreadLinks } from '../src/core/project-links';
import { threadEvidence } from '../src/core/coord/thread-evidence';
import type { Project, Session, Snapshot } from '../src/core/types';
import type { ThreadDetail, ThreadView, Decision } from '../src/core/coord/types';
import type { WorkView } from '../src/core/work';
import { projectChat, threadChat } from '../ui/src/projectChat';

test('the open link picker browses recent eligible threads, including older pages, before typing', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'project-links-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ProjectThreadLinks(dir);
  const session = (n: number, extra: Partial<Session> = {}): Session => ({
    id: 'codex:' + n, nativeId: String(n), kind: 'main', tool: 'codex', cwd: '/fixture',
    title: 'Review ' + n, updatedAt: n, ...extra,
  });
  const eligible = Array.from({ length: 36 }, (_, i) => session(i));
  eligible.push(session(37, { projectId: 'beta', branch: 'api' }));
  const snap = { projects: [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }],
    sessions: [...eligible, session(38, { closed: true }), session(39, { projectId: 'alpha' }), session(40, { projectId: 'absent' }),
      session(41, { kind: 'subagent' }), session(42), session(42), session(43, { tracking: 'stopped' })] } as Snapshot;
  assert.deepEqual(store.view(snap, 'alpha').choices, []);
  const first = store.view(snap, 'alpha', '');
  assert.equal(first.choices[0].origin, 'Beta');
  assert.equal(first.choices[1].id, 'codex:35');
  assert.equal(first.moreChoices, true);
  const ids = first.choices.map(row => row.id);
  let page = first;
  for (let i = 1; page.moreChoices && i <= eligible.length; i++) {
    page = store.view(snap, 'alpha', '', undefined, i);
    ids.push(...page.choices.map(row => row.id));
  }
  assert.deepEqual(ids, eligible.map(row => row.id).reverse());
  assert.deepEqual(store.view(snap, 'alpha', 'BETA api codex /fixture').choices, [first.choices[0]]);
  assert.deepEqual(store.view(snap, 'alpha', '', undefined, 999).choices, page.choices);
  const last = page.choices.at(-1)!;
  assert.deepEqual(store.view(snap, 'alpha', undefined, last.id).choices, [last]);
  assert.deepEqual(store.view(snap, 'alpha', undefined, 'codex:42').choices, []);

  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { ThreadLinkChoices } = await import('../ui/src/views/ProjectThreadLinks');
  const html = renderToStaticMarkup(createElement(ThreadLinkChoices, { view: first, term: '', busy: false, go() {}, link() {} }));
  assert.match(html, /Review 37/);
  assert.match(html, /Beta/);
  assert.doesNotMatch(html, /Review (0|42)\b/);
});

test('a shared folder contributes exactly one reference across restart and a changed owner invalidates it', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'project-links-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ProjectThreadLinks(dir);
  const threads = ['first', 'second'].map(id => ({ id: 'codex:' + id, nativeId: id, kind: 'main', tool: 'codex', cwd: '/shared', title: 'Review ' + id }));
  const project = { id: 'alpha', def: 'alpha', name: 'Alpha', sessionIds: [] };
  const snap = { projects: [project, { id: 'beta', name: 'Beta' }], sessions: threads } as unknown as Snapshot;
  const view = store.view(snap, project.id, 'Review');
  assert.equal(view.choices.length, 2);
  const first = view.choices[0];
  const change = { project: 'alpha', revision: 0, key: view.key, id: first.id, identity: first.identity, action: 'link' as const };
  assert.equal(store.change(snap, change).links.length, 1);
  assert.deepEqual(project.sessionIds, []);
  assert.deepEqual(snap.sessions, threads);
  assert.throws(() => store.change(snap, change), /changed/);
  const reopened = new ProjectThreadLinks(dir);
  assert.equal(reopened.view(snap, 'alpha').links[0].available, true);
  assert.deepEqual(reopened.view(snap, 'alpha', '').choices, [view.choices[1]]);
  snap.sessions[0].projectId = 'alpha';
  assert.equal(reopened.view(snap, 'alpha').links.length, 0, 'a project member must not appear twice');
  snap.sessions[0].projectId = undefined;
  assert.equal(reopened.view(snap, 'alpha').links[0].available, true);
  assert.deepEqual([...reopened.retained(new Set([view.key]))],[first.id]);
  assert.equal(reopened.retained(new Set(['mapping:other'])).size,0);
  snap.sessions[0].closed = true;
  assert.equal(reopened.view(snap, 'alpha').links[0].available, false);
  snap.sessions[0].closed = undefined;
  snap.sessions[0].projectId = 'beta';
  assert.equal(reopened.view(snap, 'alpha').links[0].available, false);
  assert.equal(reopened.view(snap, 'beta').links.length, 0);
  assert.equal(reopened.change(snap, { ...change, revision: 1, action: 'unlink' }).links.length, 0);
});

test('blocker evidence requires verified ownership, unambiguous branches, exact ticket IDs and a matching comparison base', () => {
  const session = { id: 'claude:work', projectId: 'alpha', kind: 'main', tool: 'claude', updatedAt: 9 } as Session;
  const related = { ...session, id: 'cursor:dep', tool: 'cursor' };
  const project = { id: 'alpha', baseBranch: 'trunk', sessionIds: [session.id, related.id], branches: [
    { name: 'trunk', isBase: true, head: 'aa', sessionIds: [] }, { name: 'feat/ABC-12-cache', sessionIds: [session.id] }, { name: 'api', sessionIds: [related.id] }] } as unknown as Project;
  const detail = { session, phase: 'asked', question: { text: 'Ship the cache?', options: [] } } as unknown as ThreadDetail;
  const cache = { id: 'f', title: 'Cache', tracker: 'jira', hasStatus: true, branches: ['feat/ABC-12-cache'], tickets: [
    { id: 'ABC-1', title: 'Unrelated', status: 'done' }, { id: 'ABC-12', title: 'Cache migration', status: 'doing' }],
    dependsOn: [{ id: 'dep', why: 'tracker' }, { id: 'unknown', why: 'tickets' }] };
  const dep = { ...cache, id: 'dep', title: 'API', branches: ['api'], status: 'active' };
  const work = { plan: { branches: { 'feat/ABC-12-cache': 'f', api: 'dep' } }, comparison: { branch: 'trunk', head: 'aa' }, features: [cache, dep], trackers: [{ id: 'jira', label: 'Jira', fetchedAt: 7, complete: false }] } as unknown as WorkView;
  const decisions = [{ threadId: session.id, tool: 'claude', question: 'Which format?', answer: 'Use v2.', at: 8 },
    { threadId: 'codex:other', tool: 'codex', answer: 'Other project/private.' }] as Decision[];
  const threads = [{ id: related.id, tool: related.tool, updatedAt: 9, phase: 'working', title: 'API fix' }] as ThreadView[];
  const build = () => threadEvidence(project, detail, work, decisions, threads, [session, related]);
  const evidence = build();
  assert.equal(evidence.question, 'Ship the cache?');
  assert.deepEqual(evidence.tickets.map(t => t.id), ['ABC-12']);
  assert.deepEqual(evidence.dependencies.map(e => [e.reason, e.status]), [['Tracker dependency','Open'], ['Ticket dependency','Status unknown']]);
  assert.deepEqual(evidence.dependencies[0].threads.map(t => t.id), [related.id]);
  assert.equal(evidence.feature?.source.partial, true);
  assert.equal(evidence.feature?.source.at, 7);
  assert.doesNotMatch(JSON.stringify(evidence), /private/);
  delete work.plan.branches.api;
  assert.equal(build().dependencies[0].threads.length, 0, 'A name-only feature guess cannot establish a related thread');
  work.plan.branches.api = 'dep';
  related.updatedAt++;
  assert.equal(build().dependencies[0].threads.length, 0);
  assert.notEqual(build().key, evidence.key);
  work.comparison!.head = 'old';
  assert.equal(build().feature, undefined);
  assert.equal(build().decisions.length, 1);
  work.comparison!.head = 'aa';
  project.branches[0].sessionIds.push(session.id);
  assert.equal(build().tickets.length, 0);
  detail.question = { text: 'Can we ship ABC-12?', options: [] };
  assert.equal(build().tickets.length, 0, 'A shared ticket key without a verified feature is ambiguous');
  work.features[1].tickets = [];
  assert.deepEqual(build().tickets.map(t => t.id), ['ABC-12'], 'A unique ticket named in the question works without a branch mapping');
  session.projectId = 'elsewhere';
  assert.throws(build, /current project/);
});

test('evidence conversations are isolated from ordinary Ask, other revisions and project history', () => {
  const review = threadChat('p','t',undefined,'sources-1');
  assert.equal(review, threadChat('p','t',undefined,'sources-1'));
  for (const other of [projectChat('p'), threadChat('p','t'),threadChat('p','t',1),threadChat('p','t',undefined,'sources-2'),threadChat('q','t',undefined,'sources-1')]) assert.notEqual(review, other);
});
