// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { LoopProvider } from './providers';

export type CheckPhase =
  'connecting' | 'stopping' | 'stopped' | 'working' | 'question' | 'submitted' | 'resolved' | 'finished' | 'unconfirmed' | 'failed';

export interface CheckEvidence {
  questionAt?: number;
  reservedAt?: number;
  closedAt?: number;
  matchedAt?: number;
  finishedAt?: number;
}

export interface CheckView {
  run: string;
  phase: CheckPhase;
  detail: string;
  request?: string;
  output: string;
  at: number;
  evidence: CheckEvidence;
  version?: string;
}

export function newCheckView(detail: string): CheckView {
  return { run: randomUUID(), phase: 'connecting', detail, output: '', at: Date.now(), evidence: {} };
}

export function transitionCheck(previous: CheckView, phase: CheckPhase, detail: string, request?: string, matched = false): CheckView {
  const at = Date.now();
  const evidence = { ...previous.evidence };
  if (phase === 'question') evidence.questionAt ??= at;
  if (phase === 'submitted') evidence.reservedAt ??= at;
  if (phase === 'resolved') evidence.closedAt ??= at;
  if (matched) evidence.matchedAt ??= at;
  if (phase === 'finished') evidence.finishedAt ??= at;
  return { ...previous, phase, detail, request, at, evidence };
}

export interface SavedCheck extends Omit<CheckView, 'output' | 'request'> {
  provider: LoopProvider;
  startedAt: number;
}

export interface PublishedCheck extends CheckView {
  provider: LoopProvider;
  previous: SavedCheck[];
}

export const finishedCheck = (phase: CheckPhase) => phase === 'finished' || phase === 'failed' || phase === 'unconfirmed' || phase === 'stopped';

function detached(receipt: SavedCheck): SavedCheck {
  if (finishedCheck(receipt.phase)) return receipt;
  if (receipt.evidence.reservedAt !== undefined)
    return {
      ...receipt,
      phase: 'unconfirmed',
      detail:
        receipt.evidence.closedAt !== undefined
          ? 'The question closed. The final turn result is unavailable after reconnecting.'
          : 'An answer was reserved. Its delivery is unknown after reconnecting.',
    };
  return { ...receipt, phase: 'failed', detail: 'The scratch connection ended before this check reserved an answer.' };
}

/** Persist only diagnostic facts, never answer handles or live assistant output. */
export class CheckReceipts {
  constructor(private readonly dir: string) {}
  private folder(project: string) {
    return path.join(this.dir, createHash('sha256').update(project).digest('hex'));
  }

  private files(project: string): string[] {
    try {
      return readdirSync(this.folder(project))
        .filter((file) => file.endsWith('.json'))
        .sort()
        .reverse();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  begin(project: string, provider: LoopProvider) {
    const folder = this.folder(project);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const initial = newCheckView('Preparing the scratch check.');
    const files = this.files(project);
    const next = Math.max(initial.at, Number(files[0]?.split('-')[0] || 0) + 1);
    const file = path.join(folder, next + '-' + initial.run + '.json');
    const save = (view: CheckView) => {
      if (view.run !== initial.run) throw new Error('This receipt belongs to another scratch check.');
      const receipt: SavedCheck = {
        run: view.run,
        startedAt: initial.at,
        at: view.at,
        phase: view.phase,
        detail: view.detail,
        evidence: view.evidence,
        version: view.version,
        provider,
      };
      writeFileSync(file + '.tmp', JSON.stringify(receipt), { mode: 0o600, flush: true });
      renameSync(file + '.tmp', file);
    };
    save(initial);
    for (const old of files.slice(7)) {
      try {
        unlinkSync(path.join(folder, old));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    const identify = (version: string | undefined) => {
      if (!version) return;
      initial.version = version;
      save(initial);
    };
    return { initial, save, identify };
  }

  view(project: string, live?: { provider: LoopProvider; view: CheckView }): PublishedCheck | null {
    const saved = this.files(project).map((file) => JSON.parse(readFileSync(path.join(this.folder(project), file), 'utf8')) as SavedCheck);
    if (live) return { ...live.view, provider: live.provider, previous: saved.filter((s) => s.run !== live.view.run).map(detached) };
    if (!saved.length) return null;
    const [latest, ...previous] = saved.map(detached);
    return { ...latest, output: '', previous };
  }
}

export type CheckRecording = ReturnType<CheckReceipts['begin']>;
