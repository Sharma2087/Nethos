// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { emptyLoop, scopeChoices, type LoopPolicy } from '../src/core/loops/preview';
import { PilotStore, type PilotAdapter, type PilotObservation, type PilotReceipt, type PilotTerminalReceipt } from '../src/core/loops/pilot';
import { runPilotRehearsal } from '../src/core/loops/pilot-rehearsal';
const verifier = 'sha256:' + 'a'.repeat(64);

function fixture(t: { after(fn: () => void): void }, timeout = 1000) {
  const directory = mkdtempSync(path.join(tmpdir(), 'nethos-pilot-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const thread = { id: 'fixture:1', title: 'Importer', tool: 'codex', cwd: path.join(directory, 'checkout'), branch: 'api', feature: 'feature:beta' };
  const question = 'Which header should the beta keep?';
  const policy: LoopPolicy = {
    ...emptyLoop('harbor'),
    goal: 'Maintain compatibility.',
    check: 'Replay passes',
    preview: true,
    revision: 1,
    threads: [thread],
    rules: [{ question, answer: 'Legacy' }],
  };
  const observations: PilotObservation = {
    project: policy.project,
    enrollment: thread,
    turn: 'turn-1',
    head: 'a11ce',
    fresh: true,
    conflict: false,
    humanHasControl: false,
    owner: 'nethos',
    evidence: { kind: 'product-choice', request: 'choice-1', question, options: ['Legacy', 'New'], pending: true },
  };
  let now = 100;
  const clock = () => now,
    store = new PilotStore(directory, () => policy, clock, timeout);
  let n = 0;
  const terminal: PilotTerminalReceipt = {
    tool: thread.tool,
    thread: thread.id,
    turn: observations.turn,
    cwd: thread.cwd,
    request: 'choice-1',
    kind: 'answer',
    status: 'completed',
  };
  const adapter: PilotAdapter = {
    verified: true,
    current: () => observations,
    submitIfCurrent: (_s, _a, key) => {
      n++;
      return { key, status: 'accepted' };
    },
  };
  return {
    directory,
    thread,
    policy,
    store,
    observations,
    adapter,
    terminal,
    clock,
    time: (v: number) => {
      now = v;
    },
    count: () => n,
  };
}

test('one approved reply is durably reserved across competing clients, polls and a new arm', async (t) => {
  const f = fixture(t);
  const run = await f.store.arm('harbor', 1000);
  const outcomes = await Promise.all(Array.from({ length: 8 }, () => f.store.observe('harbor', run, f.adapter)));
  assert.equal(outcomes.filter((o) => o.status === 'answered').length, 1);
  assert.equal(f.count(), 1);
  assert.equal((await f.store.attempts('harbor', run))[0].state, 'accepted');
  await f.store.pause('harbor', run);
  await assert.rejects(f.store.arm('harbor', 1000));
  await f.store.confirmTerminal('harbor', f.terminal);
  const next = await f.store.arm('harbor', 1000);
  assert.equal((await f.store.observe('harbor', next, f.adapter)).status, 'watching');
  assert.equal(f.count(), 1);
});

test('unverified, mismapped, stale, conflicting, permission and interrupted requests stay with the engineer', async (t) => {
  const f = fixture(t);
  const run = await f.store.arm('harbor', 1000);
  for (const patch of [
    { project: 'other' },
    { enrollment: { ...f.thread, cwd: '/other/checkout' } },
    { enrollment: { ...f.thread, tool: 'cursor' } },
    { fresh: false },
    { humanHasControl: true },
    { conflict: true },
    { owner: 'unknown' },
    { evidence: { kind: 'permission' } },
    { evidence: { kind: 'secret' } },
    { evidence: { kind: 'stopped' } },
    { evidence: { ...f.observations.evidence, pending: false } },
    { evidence: { ...f.observations.evidence, question: 'A different question?' } },
    { evidence: { ...f.observations.evidence, options: ['Legacy', 'Legacy'] } },
  ] as Partial<PilotObservation>[]) {
    const result = await f.store.observe('harbor', run, { ...f.adapter, current: () => ({ ...f.observations, ...patch }) });
    assert.equal(result.status, 'needs-you');
    if (patch.project) assert.equal(result.thread, '');
  }
  assert.equal((await f.store.observe('harbor', run, { ...f.adapter, verified: false })).status, 'needs-you');
  assert.equal(f.count(), 0);
  assert.equal((await f.store.attempts('harbor', run)).length, 0);
});

test('an already answered request is rejected at the provider boundary; scope and policy changes are rechecked', async (t) => {
  const f = fixture(t),
    run = await f.store.arm('harbor', 1000);
  let beforeSend = false;
  const humanFirst = await f.store.observe('harbor', run, {
    ...f.adapter,
    submitIfCurrent: (_o, _a, key) => {
      beforeSend = true;
      return { key, status: 'superseded' };
    },
  });
  assert.equal(beforeSend, true);
  assert.equal(humanFirst.status, 'needs-you');
  assert.match(humanFirst.detail, /no longer current/);
  assert.equal((await f.store.attempts('harbor', run))[0].state, 'superseded');
  assert.equal(f.count(), 0);
  const signal = structuredClone(f.observations);
  if (signal.evidence.kind !== 'product-choice') throw Error('fixture');
  signal.evidence.request = 'choice-2';
  let reads = 0;
  const changed = await f.store.observe('harbor', run, {
    ...f.adapter,
    current: () => {
      if (++reads === 2) signal.turn = 'changed';
      return signal;
    },
  });
  assert.equal(changed.status, 'needs-you');
  signal.turn = 'turn-3';
  let policyReads = 0;
  await f.store.observe('harbor', run, {
    ...f.adapter,
    current: () => {
      if (++policyReads === 2) f.policy.revision++;
      return signal;
    },
  });
  assert.equal(f.count(), 0);
});

test('pause, expiry and an in-progress human draft prevent submission immediately before dispatch', async (t) => {
  const f = fixture(t),
    run = await f.store.arm('harbor', 1000);
  let reads = 0,
    pause: Promise<void> | undefined;
  const result = await f.store.observe('harbor', run, {
    ...f.adapter,
    current: () => {
      if (++reads === 2) pause = f.store.pause('harbor', run);
      return f.observations;
    },
  });
  await pause;
  assert.equal(result.status, 'needs-you');
  const later = await f.store.arm('harbor', 1000);
  f.time(1000);
  assert.equal((await f.store.observe('harbor', later, f.adapter)).status, 'needs-you');
  assert.equal(f.count(), 0);
});

test('receipt timeout or wrong receipt is uncertain; restart requires positive reconciliation and a fresh arm', async (t) => {
  const f = fixture(t, 20),
    run = await f.store.arm('harbor', 1000);
  const unknown = await f.store.observe('harbor', run, { ...f.adapter, submitIfCurrent: () => new Promise(() => {}) });
  assert.equal(unknown.status, 'unconfirmed');
  const [[attempt]] = await Promise.all([f.store.attempts('harbor', run)]);
  assert.equal(attempt.state, 'uncertain');
  const restored = new PilotStore(f.directory, () => f.policy, f.clock);
  await restored.recover('harbor');
  await assert.rejects(restored.arm('harbor', 1000));
  await restored.reconcile('harbor', { key: 'other', status: 'accepted' });
  await assert.rejects(restored.arm('harbor', 1000));
  await restored.reconcile('harbor', { key: attempt.key, status: 'accepted' });
  await assert.rejects(restored.arm('harbor', 1000));
  await restored.confirmTerminal('harbor', f.terminal);
  const fresh = await restored.arm('harbor', 1000);
  assert.equal((await restored.observe('harbor', fresh, f.adapter)).status, 'watching');
  assert.equal(f.count(), 0);
});

test('accepted answers and repairs hold both project and checkout until an attributable terminal event, including restart', async (t) => {
  for (const kind of ['answer', 'repair'] as const) {
    const f = fixture(t);
    const checkout = f.thread.cwd;
    const second = { ...f.thread, id: 'fixture:2', tool: 'claude', cwd: checkout };
    const other = { ...f.policy, project: 'other', threads: [second] };
    const neighbor = { ...f.thread, id: 'fixture:neighbor', cwd: checkout + '-neighbor' };
    f.policy.threads.push(neighbor);
    const store = new PilotStore(f.directory, (id) => (id === 'other' ? other : f.policy), f.clock);
    const run = await store.arm('harbor', 1000, verifier),
      secondRun = await store.arm('other', 1000, verifier);
    if (kind === 'repair')
      f.observations.evidence = {
        kind: 'check',
        criterion: f.policy.check,
        head: f.observations.head,
        request: 'choice-1',
        result: 'fail',
        trusted: true,
        verifier,
        resultRef: 'tests/42',
      };
    assert.equal((await store.observe('harbor', run, f.adapter)).status, kind === 'answer' ? 'answered' : 'repair');
    const sameProject = await store.observe('harbor', run, { ...f.adapter, current: () => ({ ...f.observations, enrollment: neighbor }) });
    assert.match(sameProject.detail, /worker owns this project or checkout/);
    const next = { ...f.adapter, current: () => ({ ...f.observations, project: 'other', enrollment: second }) };
    assert.equal((await store.observe('other', secondRun, next)).status, 'needs-you');
    const terminal = { ...f.terminal, kind };
    await store.confirmTerminal('other', terminal);
    for (const patch of [{ turn: 'other' }, { cwd: checkout + '2' }, { thread: 'other' }, { request: 'other' }, { tool: 'other' }])
      await store.confirmTerminal('harbor', { ...terminal, ...patch });
    assert.equal((await store.attempts('harbor', run))[0].state, 'accepted');
    const restarted = new PilotStore(f.directory, (id) => (id === 'other' ? other : f.policy), f.clock);
    await restarted.recover('harbor');
    await restarted.recover('other');
    await assert.rejects(restarted.arm('harbor', 1000));
    const afterRestart = await restarted.arm('other', 1000, verifier);
    assert.equal((await restarted.observe('other', afterRestart, next)).status, 'needs-you');
    await restarted.confirmTerminal('harbor', terminal);
    assert.equal((await restarted.attempts('harbor', run))[0].state, 'finished');
    assert.equal((await restarted.observe('other', afterRestart, next)).status, kind === 'answer' ? 'answered' : 'repair');
    assert.equal(f.count(), 2);
  }
});

test('terminal-first evidence cannot free an uncertain checkout before the matching acceptance receipt', async (t) => {
  const f = fixture(t),
    run = await f.store.arm('harbor', 1000);
  const verdict = await f.store.observe('harbor', run, {
    ...f.adapter,
    submitIfCurrent: async (_o, _a, key) => {
      await f.store.confirmTerminal('harbor', f.terminal);
      return { key, status: 'uncertain' };
    },
  });
  assert.equal(verdict.status, 'unconfirmed');
  const [a] = await f.store.attempts('harbor', run);
  await f.store.pause('harbor', run);
  await assert.rejects(f.store.arm('harbor', 1000));
  await f.store.reconcile('harbor', { key: a.key, status: 'accepted' });
  assert.equal((await f.store.attempts('harbor', run))[0].state, 'finished');
  await f.store.arm('harbor', 1000);
});

test('recovery preserves ambiguity when the provider has received a reserved action', async (t) => {
  const f = fixture(t),
    run = await f.store.arm('harbor', 1000);
  let release!: (value: PilotReceipt) => void;
  let ready!: () => void;
  const sent = new Promise<void>((r) => {
    ready = r;
  });
  const waiting = f.store.observe('harbor', run, {
    ...f.adapter,
    submitIfCurrent: () => {
      ready();
      return new Promise((r) => {
        release = r;
      });
    },
  });
  await sent;
  const restored = new PilotStore(f.directory, () => f.policy, f.clock);
  await restored.recover('harbor');
  const [attempt] = await restored.attempts('harbor', run);
  assert.equal(attempt.state, 'uncertain');
  await assert.rejects(restored.arm('harbor', 1000));
  release({ key: 'not-the-reservation', status: 'accepted' });
  assert.equal((await waiting).status, 'unconfirmed');
});

test('feature scope and checkout scope must agree; provider-owned goals only receive current eligible answers', async (t) => {
  const f = fixture(t),
    run = await f.store.arm('harbor', 1000, verifier);
  const [branch, feature] = scopeChoices([f.thread]);
  f.policy.rules.push({ ...f.policy.rules[0], scope: branch.key, answer: 'New' }, { ...f.policy.rules[0], scope: feature.key, answer: 'Legacy' });
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'needs-you');
  assert.equal(f.count(), 0);
  f.observations.owner = 'provider';
  f.observations.evidence = { kind: 'native-goal' };
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'watching');
  f.observations.evidence = {
    kind: 'check',
    request: 'ci:1',
    criterion: f.policy.check,
    head: 'a11ce',
    result: 'fail',
    trusted: true,
    verifier,
    resultRef: 'tests/42',
  };
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'watching');
  assert.equal(f.count(), 0);
});

test('one repair may follow verified same-revision failure; later failures and stale passing checks need review', async (t) => {
  const f = fixture(t),
    run = await f.store.arm('harbor', 1000, verifier);
  const check = {
    kind: 'check' as const,
    request: 'ci:1',
    criterion: f.policy.check,
    head: f.observations.head,
    result: 'fail' as const,
    trusted: true,
    verifier,
    resultRef: 'tests/42',
  };
  f.observations.evidence = check;
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'repair');
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'needs-you');
  f.observations.evidence = { ...check, request: 'ci:2' };
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'needs-you');
  f.observations.evidence = { ...check, head: 'older', result: 'pass' };
  assert.equal((await f.store.observe('harbor', run, f.adapter)).status, 'needs-you');
  f.observations.evidence = { ...check, result: 'pass' };
  const ready = await f.store.observe('harbor', run, f.adapter);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.proof, { head: f.observations.head, verifier, resultRef: 'tests/42' });
  assert.equal(f.count(), 1);
});

test('a changed verifier, unpinned verifier or missing result reference cannot prove readiness or justify repair', async (t) => {
  const f = fixture(t);
  await assert.rejects(f.store.arm('harbor', 1000, 'branch:test'), /fingerprint/);
  const unpinned = await f.store.arm('harbor', 1000);
  const check = {
    kind: 'check' as const,
    request: 'ci:1',
    criterion: f.policy.check,
    head: f.observations.head,
    result: 'pass' as const,
    trusted: true,
    verifier,
    resultRef: 'tests/42',
  };
  f.observations.evidence = check;
  assert.equal((await f.store.observe('harbor', unpinned, f.adapter)).status, 'needs-you');
  await f.store.pause('harbor', unpinned);
  const pinned = await f.store.arm('harbor', 1000, verifier);
  for (const result of ['pass', 'fail'] as const) {
    for (const patch of [{ verifier: 'sha256:' + 'b'.repeat(64) }, { resultRef: '' }]) {
      f.observations.evidence = { ...check, result, ...patch };
      const e = await f.store.observe('harbor', pinned, f.adapter);
      assert.equal(e.status, 'needs-you');
      assert.equal(e.proof, undefined);
    }
  }
  assert.equal(f.count(), 0);
});

test('two synthetic nights replay the same decisions without provider processes', async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nethos-harbor-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const [day1, day2] = await Promise.all([runPilotRehearsal(directory), runPilotRehearsal(directory)]);
  assert.deepEqual(day1, day2);
  assert.deepEqual(day1.summary, { answered: 1, repairs: 1, needsYou: 5, ready: 1, unconfirmed: 1 });
  assert.ok(day1.events.every((e, i) => !i || e.at >= day1.events[i - 1].at));
  assert.equal(day1.events.at(-1)?.at, day1.endedAt);
});
