// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ProjectLoops } from '../src/core/loops/store';
import { BRANCH_CHECK, decideLoop, enroll, scopeChoices, type LoopDraft } from '../src/core/loops/preview';
import { loopExample } from '../ui/src/views/LoopExample';
import { allowed } from '../src/server/auth';
import type { Project, SourceHealth } from '../src/core/types';
import type { ThreadView } from '../src/core/coord/types';

const t: ThreadView = {
  id: 'claude:sample',
  tool: 'claude',
  title: 'Migration',
  cwd: '/throwaway/tree',
  phase: 'asked',
  live: true,
  since: 10,
  updatedAt: 11,
  question: { text: 'Which header?', options: ['Legacy', 'New'] },
  waitsOn: [],
  send: { ok: false, why: 'Preview' },
};
const p = { id: 'project', sessionIds: [t.id], branches: [{ name: 'api', sessionIds: [t.id], worktrees: [t.cwd] }] } as Project;
const health = [{ tool: 'claude', ok: true }] as SourceHealth[];
const draft: LoopDraft = {
  revision: 0,
  goal: 'Keep compatibility',
  check: BRANCH_CHECK,
  preview: true,
  ids: [t.id],
  rules: [{ question: 'Which header?', answer: 'Legacy' }],
  scopes: [],
  referenceIds: [],
};
const dir = () => mkdtempSync(path.join(tmpdir(), 'nethos-loop-unit-'));

test('preview remembers exact rules and evidence, deduplicates repeated observations and persists pause', () => {
  const root = dir(),
    store = new ProjectLoops(root, () => 42);
  assert.equal(store.read(p.id).policy.preview, false);
  const scope = scopeChoices([enroll(p, t)])[0];
  const first = store.save(p, [t], health, { ...draft, scopes: [{ ...scope, goal: 'On the API branch only' }] }, []);
  assert.equal(first.rows[0].candidate, 'Legacy');
  const [closed] = decideLoop(first.policy, p, [{...t, requestClosed:true}], health);
  assert.equal(closed.state, 'watching');
  assert.equal(closed.candidate, undefined);
  assert.match(first.rows[0].goal!, /API branch/);
  assert.deepEqual(store.observe(p, [t], health), first);
  assert.deepEqual(new ProjectLoops(root).read(p.id), first);
  assert.throws(() => store.save(p, [t], health, draft, []), /another window/);
  assert.deepEqual(store.save(p, [t], health, { ...draft, revision: 1, preview: false }, []).rows, []);
  assert.deepEqual(store.observe(p, [t], health).rows, []);
});

test('project, checkout, ambiguous branch, stale source and permission observations withhold a proposal', () => {
  const store = new ProjectLoops(dir());
  const saved = store.save(p, [t], health, draft, []).policy;
  for (const [project, threads, sources] of [
    [{ ...p, sessionIds: [] }, [t], health],
    [p, [{ ...t, cwd: '/another' }], health],
    [{ ...p, branches: [...p.branches, ...p.branches] }, [t], health],
    [p, [t], []],
    [p, [{ ...t, phase: 'approval' }], health],
    [p, [{ ...t, waiting: 'tool permission' }], health],
    [p, [{ ...t, question: { text: 'Another question?', options: ['Legacy'] } }], health],
    [p, [{ ...t, question: { text: 'Which header?', options: ['New'] } }], health],
  ] as [Project, ThreadView[], SourceHealth[]][])
    assert.equal(decideLoop(saved, project, threads, sources)[0].candidate, undefined);
  assert.throws(() => store.save(p, [t], health, { ...draft, revision: 1, ids: ['foreign'] }, []), /in this project/);
  assert.throws(() => store.save(p, [t], health, { ...draft, revision: 1, rules: [...draft.rules, ...draft.rules] }, []), /one rule/);
  assert.deepEqual(store.read('another-project').history, []);
  assert.equal(allowed('/api/project-loop', 'record', 'window', 'record'), false);
});
test('Harbor replay distinguishes a reported finish from verification at the observed head', () => {
  assert.deepEqual(
    loopExample(0).map((r) => r.label),
    ['Suggested reply', 'Last observed working', 'Quiet'],
  );
  assert.equal(loopExample(1)[1].label, 'Turn finished');
  assert.equal(loopExample(2)[1].label, 'Ready for review');
  assert.match(loopExample(2)[1].reason, /ab1243c917ef/);
});

test('preview expiry survives a sleeping app and suppresses later observations', () => {
  const root = dir();
  let clock = 10;
  const store = new ProjectLoops(root, () => clock);
  const saved = store.save(p, [t], health, { ...draft, until: 20 }, []);
  assert.equal(saved.policy.preview, true);
  clock = 50;
  const expired = new ProjectLoops(root, () => clock).observe(p, [t], health);
  assert.equal(expired.policy.preview, false);
  assert.equal(expired.history.at(-1)?.at, 20);
  assert.deepEqual(expired.rows, []);
  assert.deepEqual(store.read(p.id), expired);
});

test('a pinned project document stays on its commit and rejects a repository symlink', async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, symlinkSync } = await import('node:fs');
  const { pinReference } = await import('../src/core/loops/references');
  const root = dir(),
    git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  git('init', '--quiet');
  writeFileSync(path.join(root, 'design.md'), 'Preserve the public contract.');
  symlinkSync('design.md', path.join(root, 'shortcut.md'));
  git('add', 'design.md', 'shortcut.md');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture');
  const revision = git('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(root, 'design.md'), 'Changed working copy.');
  const ref = { id: 'fixture', label: 'Design', source: 'base', revision, doc: 'design.md' };
  const repo = { ...p, root, commonDir: path.join(root, '.git') };
  assert.equal((await pinReference(repo, ref)).detail, 'Preserve the public contract.');
  await assert.rejects(pinReference(repo, { ...ref, doc: 'shortcut.md' }));
  await assert.rejects(pinReference(repo, { ...ref, doc: '../design.md' }));
});

test('a feature-specific answer overrides the default for that feature and conflicting checkout guidance stays in review', () => {
  const featureThread = { ...t, feature: { id: 'beta', title: 'Beta', remaining: 1 } };
  const scopes = scopeChoices([enroll(p, featureThread)]);
  const store = new ProjectLoops(dir());
  const rules = [...draft.rules, { ...draft.rules[0], scope: scopes[1].key, answer: 'New' }];
  const first = store.save(p, [featureThread], health, { ...draft, rules }, []);
  assert.equal(first.rows[0].candidate, 'New');
  const second = store.save(p, [featureThread], health, { ...draft, revision: 1, rules: [...rules, { ...draft.rules[0], scope: scopes[0].key }] }, []);
  assert.equal(second.rows[0].label, 'Conflicting rules');
  assert.equal(second.rows[0].candidate, undefined);
});

test('run review survives restart with the last decisions and unique changes', async () => {
  const { loopReport } = await import('../src/core/loops/summary');
  const root = dir();
  let time = 100;
  const store = new ProjectLoops(root, () => time);
  const saved = store.save(p,[t],health,{...draft,until:200},[]);
  assert.equal(loopReport(saved,time).summary.changed,0);
  time = 130;
  const done = { ...t, phase:'finished' as const, updatedAt:time };
  store.observe(p,[done],health);
  store.observe(p,[done],health);
  time = 140;
  store.observe(p,[{...t,updatedAt:time}],health);
  time = 150;
  store.observe(p,[{...done,updatedAt:time}],health);
  time = 210;
  const report = loopReport(new ProjectLoops(root,()=>time).read(p.id),time);
  assert.equal(report.summary.since,100);
  assert.equal(report.summary.endedAt,200);
  assert.equal(report.summary.changed,1);
  assert.equal(report.summary.needsYou,1);
  assert.equal(report.summary.ready,0);
  assert.equal(report.reviewRows[0].label,'Turn finished');
});

test('only the exact current question can seed a workflow draft and human edits survive', async () => {
  const {reviewContext,reviewSuggestion} = await import('../src/core/loops/review');
  const {createThreadDraftStore} = await import('../ui/src/threadDrafts');
  const state = new ProjectLoops(dir()).save(p,[t],health,draft,[]);
  const guard = {thread:t.id,project:p.id,revision:state.policy.revision,observedAt:t.updatedAt,question:t.question!.text};
  const reply = reviewSuggestion(state.policy,p,[t],health,t.id,guard);
  assert.equal(reply.text,'Legacy');
  assert.throws(()=>reviewSuggestion(state.policy,p,[t],health,t.id,{...guard,thread:'claude:other'}));
  assert.throws(()=>reviewSuggestion(state.policy,p,[{...t,updatedAt:99}],health,t.id,guard));
  assert.throws(()=>reviewSuggestion(state.policy,p,[t],health,t.id,{...guard,project:'other'}));
  assert.throws(()=>reviewSuggestion({...state.policy,preview:false},p,[t],health,t.id,guard));
  assert.throws(()=>reviewContext(state.policy,p,[t],[],t.id,guard.revision));
  assert.equal(JSON.parse(reviewContext(state.policy,p,[t],health,t.id,guard.revision)).proposedReply,'Legacy');
  const drafts = createThreadDraftStore();
  assert.equal(drafts.fromLoop(t.id,reply.text,guard),true);
  const version = drafts.get(t.id).revision;
  drafts.text(t.id,'My answer');
  assert.equal(drafts.submitted(t.id,version),false);
  assert.equal(drafts.fromLoop(t.id,reply.text,guard),false);
  assert.equal(drafts.get(t.id).text,'My answer');
  assert.deepEqual(drafts.get(t.id).loop,guard);
  drafts.detach(t.id);
  assert.equal(drafts.get(t.id).loop,undefined);
  assert.equal(drafts.get(t.id).text,'My answer');
});

test('handoff stays bound to a verified branch head and its selected enrolled recipient', async () => {
  const {reviewHandoff} = await import('../src/core/loops/review');
  const source = {...t,phase:'finished' as const};
  const target = {...t,id:'claude:second',title:'Docs',cwd:'/throwaway/docs'};
  const head = 'a'.repeat(40);
  const branch = {...p.branches[0],head,evidence:{verdict:'ready',summary:'Passed fixtures'}} as Project['branches'][number];
  const project = {...p,name:'Harbor',sessionIds:[source.id,target.id],branches:[branch]};
  const threads = [source,target];
  const {policy} = new ProjectLoops(dir()).save(project,threads,health,{...draft,ids:project.sessionIds},[]);
  const guard = {kind:'handoff' as const,project:p.id,source:source.id,destination:target.id,head,revision:policy.revision};
  const packet = reviewHandoff(policy,project,threads,health,target.id,guard);
  assert.equal(packet.thread,target.id);
  assert.ok(packet.text.includes(head));
  assert.throws(()=>reviewHandoff(policy,project,threads,health,target.id,{...guard,head:'stale'}));
  assert.throws(()=>reviewHandoff(policy,project,threads,health,source.id,guard));
  assert.throws(()=>reviewHandoff(policy,project,threads,[],target.id,guard));
  assert.throws(()=>reviewHandoff(policy,project,[source,{...target,cwd:'/elsewhere'}],health,target.id,guard));
});

test('editing an active workflow retains its observation window', async () => {
  const {loopReport} = await import('../src/core/loops/summary');
  let clock=10;
  const store=new ProjectLoops(dir(),()=>clock);
  store.save(p,[t],health,draft,[]);
  clock=20;
  store.observe(p,[{...t,phase:'stopped'}],health);
  clock=30;
  const revised=store.save(p,[t],health,{...draft,revision:1,goal:'Finish the beta'},[]);
  assert.equal(loopReport(revised,clock).summary.since,10);
  assert.equal(loopReport(revised,clock).summary.changed,1);
});

test('meeting notes remain project-scoped review evidence across restarts, edits and removal', async () => {
  const { reviewContext } = await import('../src/core/loops/review');
  const root = dir();
  let time = 100;
  const store = new ProjectLoops(root, () => time);
  const note = { title: 'Migration sync', text: 'Which header? Legacy' };
  const first = store.save(p, [t], health, { ...draft, rules: [], meetingNotes: [note] }, []);
  const pinned = first.policy.references[0];
  assert.deepEqual(pinned.note, { version: 1, createdAt: time, updatedAt: time });
  assert.equal(first.rows[0].candidate, undefined);
  assert.equal(first.history.filter(event => event.title === 'Meeting note added').length, 1);
  assert.deepEqual(new ProjectLoops(root, () => time).read(p.id), first);
  assert.deepEqual(store.read('elsewhere').policy.references, []);

  const review = (policy: typeof first.policy) => JSON.parse(reviewContext(policy, p, [t], health, t.id, policy.revision));
  assert.deepEqual(review(first.policy).references, [{
    label: note.title, source: 'Meeting note', revision: 'v1', excerpt: note.text,
    provenance: 'Entered by the user in this project workflow', updatedAt: 100, createdAt: 100,
  }]);
  const priorEditor = { ...draft, rules: [], revision: 1, referenceIds: [pinned.id] };
  const unchanged = store.save(p, [t], health, priorEditor, []);
  assert.deepEqual(unchanged.policy.references, [pinned]); // Old editor does not know about note fields.
  assert.equal(unchanged.history.filter(event => event.title.startsWith('Meeting note')).length, 1);

  time = 200;
  const edit = { ...priorEditor, revision: 2, meetingNotes: [{ ...note, id: pinned.id, text: 'Both clients use v1.' }] };
  const revised = store.save(p, [t], health, edit, []);
  assert.deepEqual(revised.policy.references[0].note, { version: 2, createdAt: 100, updatedAt: 200 });
  assert.equal(revised.policy.references[0].id, pinned.id);
  assert.equal(review(revised.policy).references[0].excerpt, edit.meetingNotes[0].text);
  assert.equal(review(first.policy).references[0].excerpt, note.text);
  assert.throws(() => reviewContext(revised.policy, p, [t], health, t.id, first.policy.revision), /changed/);
  assert.throws(() => store.save(p, [t], health, { ...edit, meetingNotes: [] }, []), /another window/);
  assert.deepEqual(store.read(p.id), revised);
  const removed = store.save(p, [t], health, { ...edit, revision: 3, meetingNotes: [] }, []);
  assert.deepEqual(review(removed.policy).references, []);
  assert.equal(removed.history.findLast(event => event.title === 'Meeting note removed')?.detail, 'Migration sync · v2');
  assert.throws(() => store.save(p, [t], health, { ...edit, revision: 4, referenceIds: [] }, []), /from this project/);
});

test('only one version of shared context can be pinned to a workflow', () => {
  const store = new ProjectLoops(dir());
  const refs = ['before', 'after'].map(revision => ({id:'memory:shared:'+revision, label:'Project brief', revision, source:'Brief'}));
  const prior = store.save(p, [t], health, { ...draft, referenceIds:[refs[0].id] }, refs);
  assert.deepEqual(prior.policy.references, [refs[0]]);
  assert.throws(() => store.save(p, [t], health, { ...draft, revision:1, referenceIds:refs.map(r=>r.id) }, refs), /only one version/);
  const latest = store.save(p, [t], health, { ...draft, revision:1, referenceIds:[refs[1].id] }, refs);
  assert.deepEqual(latest.policy.references, [refs[1]]);
});

test('notes have separate limits from document references and never drop the last review excerpt', async () => {
  const { reviewContext } = await import('../src/core/loops/review');
  const store = new ProjectLoops(dir());
  const docs = Array.from({ length: 32 }, (_, i) => ({ id: 'doc' + i, label: 'Spec ' + i, revision: 'fixture', source: 'main' }));
  const notes = Array.from({ length: 8 }, (_, i) => ({ title: 'Meeting ' + i, text: 'x'.repeat(1799) + String(i) }));
  const selected = { ...draft, referenceIds: docs.map(d => d.id), meetingNotes: notes };
  for (const invalid of [
    [...notes, notes[0]], [{ title: '', text: 'ok' }], [{ title: 'x'.repeat(101), text: 'ok' }],
    [{ title: 'Meeting', text: ' ' }], [{ title: 'Meeting', text: 'x'.repeat(1801) }],
    [{ id: 'foreign', ...notes[0] }],
  ]) assert.throws(() => store.save(p, [t], health, { ...selected, meetingNotes: invalid }, docs));
  assert.equal(store.read(p.id).policy.revision, 0);
  const saved = store.save(p, [t], health, selected, docs);
  const refs = saved.policy.references;
  assert.equal(refs.length, 40);
  const review = JSON.parse(reviewContext(saved.policy, p, [t], health, t.id, saved.policy.revision));
  assert.equal(review.references.at(-1).excerpt, notes.at(-1)?.text);
  const existing = refs.filter(r => r.note).map(ref => ({ id: ref.id, title: ref.label, text: ref.detail! }));
  assert.throws(() => store.save(p, [t], health, { ...selected, revision: 1, meetingNotes: [existing[0], existing[0]] }, []), /once/);
  const resaved = store.save(p, [t], health, { ...selected, revision: 1, meetingNotes: existing, referenceIds: refs.map(r => r.id) }, []);
  assert.deepEqual(resaved.policy.references, refs);
});

test('terminal workflow status separates active, paused and retained evidence without persisting expiry', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { recordWorkflow } = await import('../src/core/record/workflow');
  const { renderWorkflow } = await import('../src/cli/render');
  const project = { ...p, id: '/private/hidden/checkout/.git', slug: 'sample-product', name: 'Harbor' };
  const root = dir();
  let now = 100;
  const store = new ProjectLoops(root, () => now);
  const active = store.save(project, [t], health, { ...draft, until: 200 }, []);
  const preview = recordWorkflow(project, active, [t], health, now);
  assert.equal(preview.threads[0].branch, 'api');
  assert.equal(preview.project.id, project.slug);
  assert.equal(preview.until, 200);
  assert.equal(preview.needsReview, 1);
  assert.doesNotMatch(JSON.stringify(preview), /hidden\/checkout|Which header|Legacy|throwaway\/tree/);
  const text = renderWorkflow(preview);
  assert.match(text, /Needs review now  1/);
  assert.match(text, /claude · Migration · branch api — Suggested reply/);
  assert.match(text, /1970-01-01 00:00:00 UTC/);

  const partial = recordWorkflow(project, active, [t], [{ ...health[0], degraded: ['turn'] }], now);
  assert.equal(partial.threads[0].status, 'Partial scan');
  assert.equal(recordWorkflow(project, active, [], health, now).threads[0].status, 'Outside current scan');

  const file = path.join(root, readdirSync(root)[0]);
  const before = readFileSync(file);
  now = 250;
  const retained = recordWorkflow(project, store.read(project.id, { persistExpiry: false }), [], [], now);
  assert.deepEqual(before, readFileSync(file), 'a terminal read cannot persist or restart an expired preview');
  assert.equal(retained.mode, 'retained');
  assert.equal(retained.needsReview, 0);
  assert.equal(retained.threads[0].status, 'Not observing');
  assert.equal(retained.retained?.needsReview, 1);
  assert.equal(retained.retained?.endedAt, 200);
  assert.equal(retained.retained?.threads[0].status, 'Suggested reply');
  assert.equal(retained.retained?.threads[0].branch, undefined);
  assert.match(renderWorkflow(retained), /Last review .*1 needed review then/);

  const changed = store.save(project, [t], health, { ...draft, revision: 2, preview: false, ids: [], goal: 'The next release' }, []);
  const after = recordWorkflow(project, changed, [], [], now);
  assert.deepEqual(after.threads, []);
  assert.equal(after.goal, 'The next release');
  assert.deepEqual(after.retained, retained.retained);
  assert.equal(recordWorkflow(project, new ProjectLoops(dir()).save(project, [], [], { ...draft, preview: false, ids: [] }, []), [], []).mode, 'off');
});

test('reviewed scope repairs are atomic and never transfer a scoped answer rule', () => {
  const root = dir();
  const store = new ProjectLoops(root);
  const original = enroll(p, t);
  const rule = { ...draft.rules[0], scope: scopeChoices([original])[0].key };
  const first = store.save(p, [t], health, { ...draft, rules: [rule], newSelections: [original] }, []);
  const moved = { ...p, branches: [{ ...p.branches[0], name: 'next' }] };
  const current = enroll(moved, t);
  assert.equal(store.observe(moved, [t], health).rows[0].label, 'Scope changed');
  const edit: LoopDraft = { ...draft, revision: first.policy.revision, newSelections: [], scopeUpdates: [current], rules: [] };
  assert.throws(() => store.save(moved, [t], health, { ...edit, rules: [rule] }, []), /scope/);
  const before = store.read(p.id);
  const cases: [Project, ThreadView[], SourceHealth[], LoopDraft][] = [
    [p, [t], health, edit],
    [{ ...moved, branches: [...moved.branches, ...p.branches] }, [t], health, edit],
    [{ ...moved, sessionIds: [] }, [t], health, edit],
    [moved, [t], [{ tool: t.tool, ok: true, degraded: ['threads'] } as SourceHealth], edit],
    [moved, [t], health, { ...edit, scopeUpdates: [{ ...current, tool: 'cursor' }] }],
    [moved, [t], health, { ...edit, scopeUpdates: [{ ...current, cwd: '/elsewhere' }] }],
    [moved, [t], health, { ...edit, ids: [] }],
  ];
  for (const [project, threads, sources, body] of cases) {
    assert.throws(() => store.save(project, threads, sources, body, []), /scope/);
    assert.deepEqual(store.read(p.id), before);
  }
  const fresh = store.save(moved, [t], health, edit, []);
  assert.equal(fresh.policy.threads[0].branch, 'next');
  assert.equal(fresh.rows[0].label, 'Question for you');
  assert.ok(fresh.history.some(h => h.title === 'Thread scope updated' && h.threadId === t.id && h.detail.includes('api') && h.detail.includes('next')));
  assert.deepEqual(new ProjectLoops(root).read(p.id), fresh);
});

test('every newly selected scope must still match when saving a group', () => {
  const store = new ProjectLoops(dir());
  const other = { ...t, id: 'codex:other', tool: 'codex' as const };
  const mixed = { ...p, sessionIds: [t.id, other.id], branches: [{ ...p.branches[0], sessionIds: [t.id, other.id] }] };
  const selected = [t, other].map(thread => enroll(mixed, thread));
  const newGroup = { ...draft, preview: false, ids: [t.id, other.id], newSelections: selected };
  assert.throws(() => store.save(mixed, [t, { ...other, cwd: '/moved' }], health, newGroup, []), /select it again/);
  assert.throws(() => store.save(mixed, [t], health, newGroup, []), /select it again/);
  assert.throws(() => store.save(mixed, [t, other], health, { ...newGroup, newSelections: [] }, []), /select it again/);
  assert.equal(store.read(mixed.id).policy.revision, 0);
  assert.deepEqual(store.save(mixed, [t, other], health, newGroup, []).policy.threads, selected);
});
