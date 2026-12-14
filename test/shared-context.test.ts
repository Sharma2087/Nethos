// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Project, Session, Snapshot } from '../src/core/types';
import type { SharedAction } from '../src/core/shared-context';

const home = mkdtempSync(path.join(tmpdir(), 'nethos-brief-'));
process.env.NETHOS_DATA = home;
const claude = 'claude:thread01',
  codex = 'codex:thread02';
async function fixture(id: string) {
  const shared = await import('../src/core/shared-context');
  assert.equal((await import('../src/core/settings')).DATA_DIR,home);
  const { WorkRecord } = await import('../src/core/record');
  const p = {
    id,
    name: 'Harbor',
    root: path.join(home, id),
    commonDir: '',
    slug: id,
    sessionIds: [claude, codex],
    worktrees: [],
    branches: [],
    baseBranch: 'main',
    signals: [],
    remotes: [],
    lastActivityAt: Date.now(),
  } as Project;
  const sessions = p.sessionIds.map(
    (thread, i) =>
      ({
        id: thread,
        tool: i ? 'codex' : 'claude',
        kind: 'main',
        projectId: id,
        title: i ? 'API v2' : 'Legacy support',
        branch: i ? 'feature/v2' : 'feature/v1',
        cwd: p.root,
        updatedAt: Date.now(),
      }) as Session
  );
  const snap = { projects: [p], sessions, generatedAt: Date.now(), windowDays: 7 } as Snapshot;
  const record = new WorkRecord(
    { current: async () => snap, snapshot: snap } as any,
    { threadViews: async () => [] } as any
  );
  const get = () => shared.sharedView(snap, p);
  const write = (action: SharedAction, revision = get().revision) =>
    shared.updateShared(snap, p, { ...action, revision });
  const context = (thread?: string) => record.context({ thread, cwd: p.root });
  return { ...shared, snap, p, sessions, write, get, record, context };
}

test('a request goes to one thread. Only a reviewed decision reaches the other agent and workflow', async () => {
  const f = await fixture('two-tools');
  const {renderContext}=await import('../src/cli/render');
  const { p, context, record, write, get } = f;
  assert.equal((await context(claude)).shared, undefined);
  const v = write({ action: 'save', goal: 'Keep v1 available', description: 'Wait for client QA' });
  const first = f.sharedReference(p)[0];
  const q = write({ action: 'ask', text: 'Any blocker?', thread: claude, branch: 'feature/v1' }).questions[0];
  assert.throws(() => write({ action: 'save', goal: 'Outdated draft', description: '' }, v.revision), /changed/);
  const answer = { cwd: p.root, kind: 'handoff', requestId: q.id, text: 'v1 still needed' };
  assert.equal((await record.note({ ...answer, thread: claude })).ok, false);
  const c = await context(codex);
  assert.match(renderContext(c), /Keep v1 available/);
  assert.doesNotMatch(renderContext(c), /Any blocker/);
  assert.equal((await context()).shared, undefined);
  assert.equal((await context('claude:unknown8')).shared, undefined);
  const own = await context(claude);
  assert.match(renderContext(own), new RegExp(q.id));
  assert.equal(get().receipts.length, 2);
  assert.equal((await record.note({ ...answer, thread: codex })).ok, false);
  assert.equal((await record.note({ ...answer, thread: claude })).ok, true);
  assert.equal((await record.note({ ...answer, thread: claude })).ok, true);
  assert.equal((await record.note({ ...answer, thread: claude, text: 'rewritten' })).ok, false);
  assert.deepEqual((await record.agentNotes(p.id)).notes, []);
  assert.equal((await context(claude)).shared?.question, undefined);
  assert.doesNotMatch(renderContext(await context(codex)), /v1 still needed/);
  assert.deepEqual(f.sharedReference(p), [first]);
  const next = write({ action: 'accept', id: q.id, text: 'Keep the old header through QA' });
  assert.equal(next.receipts.length, 0);
  assert.equal(next.questions.length, 0);
  assert.equal(next.pins[0].source.edited, true);
  assert.match(renderContext(await context(codex)), /Keep the old header/);
  assert.equal(get().receipts.length, 1);
  assert.notEqual(f.sharedReference(p)[0].id, first.id);
  assert.doesNotMatch(first.detail!, /Keep the old header/);
  write({ action: 'remove', id: next.pins[0].id });
  assert.doesNotMatch(renderContext(await context(codex)), /Keep the old header/);
  write({ action: 'save', goal: '', description: '' });
  assert.deepEqual(f.sharedReference(p), []);
});

test('stop at moved heads, remapped and closed sessions, duplicate projects and stale responses', async () => {
  const f = await fixture('scope');
  const { p, snap, sessions, context, write, get } = f;
  p.branches.push({ name: sessions[0].branch, head: 'a'.repeat(40), exists: true } as Project['branches'][number]);
  write({ action: 'save', goal: 'Local only', description: '' });
  const q = write({ action: 'ask', thread: claude, branch: 'feature/v1', head: 'a'.repeat(40), text: 'Ready?' })
    .questions[0];
  assert.throws(() => write({ action: 'ask', thread: claude, text: 'Again?' }), /existing/);
  const other = { ...p, id: 'different', sessionIds: [] as string[] };
  snap.projects.push(other);
  assert.equal(f.sharedBrief(other), undefined);
  other.sessionIds.push(claude);
  assert.equal((await context(claude)).shared, undefined);
  other.sessionIds = [];
  sessions[0].closed = true;
  assert.equal((await context(claude)).shared, undefined);
  sessions[0].closed = false;
  sessions[0].projectId = other.id;
  assert.equal((await context(claude)).shared, undefined);
  sessions[0].projectId = p.id;
  assert.equal((await context(claude)).shared?.question?.id, q.id);
  assert.ok(f.answerShared(snap, p, claude, q.id, 'Check both clients'));
  p.branches[0].head = 'b'.repeat(40);
  assert.equal(get().questions[0].unavailable, 'Branch changed');
  assert.throws(() => write({ action: 'accept', id: q.id, text: 'Stale' }), /again/);
  write({ action: 'dismiss', id: q.id });
  assert.equal(f.answerShared(snap, p, claude, q.id, 'Late'), false);
});

test('a reply belongs to the version first seen, even after a later check-in', async () => {
  const { write, get, context, snap, p, answerShared } = await fixture('changing-brief');
  write({ action: 'save', goal: 'Plan the rollout', description: '' });
  const ask = { action: 'ask' as const, thread: claude, branch: 'feature/v1', text: 'Can we retire v1?' };
  const q = write(ask).questions[0];
  // A change before pickup is fine. The thread has seen only the new version.
  write({ action: 'save', goal: 'Check parity', description: '' });
  assert.equal((await context(claude)).shared?.question?.id, q.id);
  const first = get();
  assert.equal(first.questions[0].earlierBrief, false);
  const unchanged = write({ action: 'save', goal: 'Check parity  ', description: ' ' });
  assert.deepEqual(unchanged, first);
  assert.throws(() => write({ ...ask, replaces: q.id }), /current request/);
  write({ action: 'save', goal: 'Keep v1', description: 'Mobile needs it' });
  const latest = (await context(claude)).shared;
  assert.equal(latest?.question, undefined);
  assert.match(latest!.brief!, /Keep v1/);
  assert.ok(answerShared(snap, p, claude, q.id, 'Retire v1'));
  assert.equal(get().questions[0].earlierBrief, true);
  const accept = { action: 'accept' as const, id: q.id, text: 'Retain v1 until mobile QA' };
  assert.throws(() => write(accept), /brief changed/);
  const confirmed = { ...accept, reviewedEarlier: true };
  const earlier = get().revision;
  write({ action: 'save', goal: 'Support v1', description: '' });
  assert.throws(() => write(confirmed, earlier), /changed/);
  assert.equal(write(confirmed).pins[0].text, accept.text);
});

test('asking again binds to the displayed branch and commit and retires the previous request', async () => {
  const { write, get, context, snap, p, answerShared } = await fixture('reissue');
  const old = 'a'.repeat(40),
    next = 'b'.repeat(40);
  const ask = { action: 'ask' as const, thread: claude, branch: 'feature/v1', head: old, text: 'Anything pending?' };
  p.branches.push({ name: ask.branch, head: old, exists: true } as Project['branches'][number]);
  assert.throws(() => write({ ...ask, branch: 'feature/incorrect' }), /branch changed/);
  const original = write(ask).questions[0];
  await context(claude);
  p.branches[0].head = next;
  const replace = { ...ask, replaces: original.id };
  assert.throws(() => write(replace), /branch changed/);
  assert.throws(() => write({ ...replace, head: next, text: '' }), /one line/);
  assert.equal(get().questions[0].id, original.id);
  const replaced = write({ ...replace, head: next });
  assert.equal(replaced.questions.length, 1);
  assert.notEqual(replaced.questions[0].id, original.id);
  assert.equal(answerShared(snap, p, claude, original.id, 'Late reply'), false);
  const fresh = (await context(claude)).shared!.question!;
  assert.ok(answerShared(snap, p, claude, fresh.id, 'Recheck contract'));
  p.branches[0].head = old;
  assert.throws(
    () => write({ action: 'accept', id: fresh.id, text: 'Use old answer', reviewedEarlier: true }),
    /again/
  );
});

test('damaged local memory stays intact and ordinary check-ins still work', async () => {
  const f = await fixture('bad-storage');
  const state = f.write({ action: 'save', goal: 'Private draft', description: '' });
  const filename = path.join(home, 'memory', 'shared', createHash('sha256').update(f.p.id).digest('hex') + '.json');
  for (const data of ['{"goal":"Private draft', JSON.stringify({ ...state, pins: [{ id: 'bad', source: null }] })]) {
    writeFileSync(filename, data);
    assert.throws(() => f.get(), /left unchanged/);
    assert.throws(() => f.write({ action: 'save', goal: 'new', description: '' }, state.revision), /left unchanged/);
    assert.deepEqual(f.sharedReference(f.p), []);
    assert.equal(f.sharedBrief(f.p), undefined);
    const response = await f.context(claude);
    assert.equal(response.shared, undefined);
    assert.equal(response.you?.id, claude);
    assert.equal(readFileSync(filename, 'utf8'), data);
  }
});

test('an expired request cannot be collected, answered or promoted', async (t) => {
  const f = await fixture('expiry');
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const q = f.write({ action: 'ask', thread: claude, branch: 'feature/v1', text: 'Release timing?' }).questions[0];
  const other = f.write({ action: 'ask', thread: codex, branch: 'feature/v2', text: 'What remains?' }).questions[0];
  assert.ok(f.checkInShared(f.snap, f.p, claude)?.question);
  assert.ok(f.answerShared(f.snap, f.p, claude, q.id, 'Friday'));
  assert.ok(f.checkInShared(f.snap, f.p, codex)?.question);
  now += 7 * 86400000;
  assert.equal(f.get().questions[0].unavailable, 'Expired');
  assert.equal(f.checkInShared(f.snap, f.p, codex), undefined);
  assert.equal(f.answerShared(f.snap, f.p, codex, other.id, 'Done'), false);
  assert.throws(() => f.write({ action: 'accept', id: q.id, text: 'Friday' }), /again/);
  assert.equal(f.sharedBrief(f.p), undefined);
});

test('decisions retain provenance, brief limits and isolation from private drafts', async () => {
  const f = await fixture('answers');
  const { p, write } = f;
  const { appendDecision } = await import('../src/core/coord/store');
  const { buildDigest } = await import('../src/core/agent/digest');
  for (let n = 0; n < 4; n++)
    appendDecision(p, {
      id: String(n),
      threadId: codex,
      thread: 'API v2',
      question: 'Internal draft',
      at: Date.now(),
      branch: 'feature/v2',
      tool: 'codex',
      via: 'tool',
      answer: 'Answer ' + n,
    });
  assert.throws(() => write({ action: 'pin', id: 'absent', text: 'new' }), /no longer/);
  assert.throws(() => write({ action: 'pin', id: '0', text: 'x'.repeat(241) }), /one line/);
  assert.throws(() => write({ action: 'ask', thread: 'claude:unknown8', text: 'hello' }), /Choose/);
  const pinned = write({ action: 'pin', id: '0', text: 'Preserve the old route' });
  assert.equal(pinned.pins[0].source.thread, codex);
  assert.doesNotMatch(f.sharedBrief(p)!, /Internal draft|Answer 0/);
  assert.throws(() => write({ action: 'pin', id: '1', text: 'Preserve the old route' }), /already/);
  for (let n = 1; n <= 2; n++) write({ action: 'pin', id: String(n), text: 'Answer ' + n });
  assert.throws(() => write({ action: 'pin', id: '3', text: 'Answer 3' }), /Remove/);
  assert.doesNotMatch(buildDigest(f.snap, p), /Preserve the old route/);
  assert.doesNotMatch(buildDigest(f.snap, p, { includeLanding: true }), /Preserve the old route/);
  assert.match(buildDigest(f.snap, p, { includeShared: true }), /Preserve the old route/);
});

test('MCP forwards the exact request id without modifying ordinary notes', async () => {
  const {runTool}=await import('../src/cli/mcp');
  const payloads: unknown[] = [];
  const who = { cwd: home, thread: codex, scope: 'worker' as const };
  const send = async <T>(_m: string, _w: string, _p: unknown, body?: unknown) => {
    payloads.push(body);
    return { message: 'ok' } as T;
  };
  const note = { kind: 'handoff', text: 'Keep the old client' };
  await runTool('note', note, who, send);
  await runTool('note', { ...note, requestId: 'reference' }, who, send);
  assert.deepEqual(payloads, [
    { cwd: home, thread: codex, ...note },
    { cwd: home, thread: codex, ...note, requestId: 'reference' },
  ]);
});
