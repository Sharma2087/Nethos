// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { emptyLoop, type Enrollment } from './preview';
import { PilotStore, type PilotEvent, type PilotObservation, type PilotReceipt } from './pilot';

export type PilotRehearsalEvent = PilotEvent;
export interface PilotRehearsal {
  project: string;
  startedAt: number;
  endedAt: number;
  summary: { answered: number; needsYou: number; ready: number; repairs: number; unconfirmed: number };
  events: PilotRehearsalEvent[];
}

/** All fixtures, times and destinations are owned by this rehearsal. No provider process is launched. */
export async function runPilotRehearsal(directory: string): Promise<PilotRehearsal> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(path.join(directory, 'harbor-'));
  // Relative to local midnight so a sample morning still reads naturally in the viewer's time zone.
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const endedAt = day.getTime() + 7 * 3600_000;
  let clock = endedAt - 8 * 3600_000;
  const startedAt = clock;
  const threads: Enrollment[] = [
    ['headers', 'Keep the beta headers', 'claude'],
    ['fixtures', 'Replay compatibility fixtures', 'codex'],
    ['access', 'Review staging access', 'cursor'],
    ['migration', 'Choose a migration date', 'claude'],
    ['docs', 'Update the upgrade guide', 'codex'],
    ['review', 'Check the release notes', 'cursor'],
    ['checkout', 'Reconcile the checkout', 'codex'],
    ['receipt', 'Confirm API behavior', 'claude'],
  ].map(([id, title, tool]) => ({ id: 'sample:' + id, title, tool, cwd: path.join(dir, id), branch: id, feature: 'harbor-beta' }));
  const question = 'Which compatibility header should the beta keep?';
  const policy = {
    ...emptyLoop('sample:harbor'),
    goal: 'Keep the beta compatible',
    check: 'Compatibility replay passes',
    preview: true,
    revision: 1,
    threads,
    rules: [{ question, answer: 'Legacy' }],
  };
  const store = new PilotStore(
    dir,
    () => policy,
    () => clock,
  );
  const verifierSource = JSON.stringify({ criterion: policy.check, expectedHeader: 'Legacy' });
  const verifier = 'sha256:' + createHash('sha256').update(verifierSource).digest('hex');
  await writeFile(path.join(dir, 'approved-verifier.json'), verifierSource, { mode: 0o600 });
  const run = await store.arm(policy.project, endedAt, verifier);
  const events: PilotEvent[] = [];
  const product: PilotObservation['evidence'] = { kind: 'product-choice', request: 'choice', pending: true, question, options: ['Legacy', 'New'] };
  async function recordCheck(head: string, observedHeader: string): Promise<PilotObservation['evidence']> {
    const result = observedHeader === JSON.parse(verifierSource).expectedHeader ? 'pass' : 'fail';
    const resultRef = 'compatibility-' + head + '.json';
    await writeFile(path.join(dir, resultRef), JSON.stringify({ source: 'Harbor sample', head, observedHeader, verifier, result }) + '\n', {
      mode: 0o600,
    });
    return { kind: 'check', request: 'fixture-replay', criterion: policy.check, head, result, trusted: true, verifier, resultRef };
  }
  const observe = async (
    index: number,
    evidence: PilotObservation['evidence'],
    patch: Partial<PilotObservation> = {},
    receipt: PilotReceipt['status'] = 'accepted',
  ) => {
    const o: PilotObservation = {
      project: policy.project,
      enrollment: threads[index],
      turn: 'turn-1',
      fresh: true,
      head: 'bf3959c',
      owner: 'nethos',
      humanHasControl: false,
      conflict: false,
      evidence,
      ...patch,
    };
    events.push(
      await store.observe(policy.project, run, { verified: true, current: () => o, submitIfCurrent: (_o, _a, key) => ({ key, status: receipt }) }),
    );
    const status = events.at(-1)?.status;
    if ((status === 'answered' || status === 'repair') && 'request' in evidence) {
      await store.confirmTerminal(policy.project, {
        tool: o.enrollment.tool,
        thread: o.enrollment.id,
        cwd: o.enrollment.cwd,
        turn: o.turn,
        request: evidence.request,
        kind: status === 'answered' ? 'answer' : 'repair',
        status: 'completed',
      });
    }
    clock += 7 * 60_000;
  };
  await observe(0, product);
  await observe(1, await recordCheck('bf3959c', 'New'));
  await observe(2, { kind: 'permission' });
  await observe(3, { ...product, question: 'When should the migration start?' });
  await observe(4, { kind: 'native-goal' }, { owner: 'provider' });
  await observe(5, product, {}, 'superseded');
  await observe(6, product, { conflict: true });
  await observe(1, await recordCheck('d136cab', 'Legacy'), { head: 'd136cab' });
  await observe(7, product, {}, 'uncertain');
  clock = endedAt;
  await observe(0, { ...product, request: 'after-expiry' });
  const final = new Map(events.map((e) => [e.thread, e.status]));
  const last = [...final.values()];
  return {
    project: 'Harbor',
    startedAt,
    endedAt,
    events,
    summary: {
      answered: events.filter((e) => e.status === 'answered').length,
      repairs: events.filter((e) => e.status === 'repair').length,
      needsYou: last.filter((s) => s === 'needs-you').length,
      ready: last.filter((s) => s === 'ready').length,
      unconfirmed: last.filter((s) => s === 'unconfirmed').length,
    },
  };
}
