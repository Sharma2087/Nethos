// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { MAX_BRIEF, MAX_FINDINGS, type PeerReview } from './types';

function read<T>(file: string): T | undefined {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

/** Publish once, so two windows cannot replace each other's brief or findings. */
function publish(file: string, value: unknown) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  try { linkSync(tmp, file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  finally { unlinkSync(tmp); }
}

export const reviewFolder = (root: string, thread: string) => path.join(root, createHash('sha256').update(thread).digest('hex'));

export class PeerReviews {
  constructor(private root: string) {}
  private dir(thread: string) { return reviewFolder(this.root, thread); }
  list(thread: string): PeerReview[] {
    const dir = this.dir(thread);
    let files: string[];
    try { files = readdirSync(dir); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    return files.filter(f => f.endsWith('.brief')).map(f => {
      const base = path.join(dir, f.slice(0, -6));
      const item = read<PeerReview>(base + '.brief')!;
      return { ...item, ...read<Pick<PeerReview, 'findings' | 'attachedAt'>>(base + '.reply') };
    }).sort((a,b) => b.preparedAt - a.preparedAt || a.id.localeCompare(b.id));
  }
  save(thread: string, body: {id?: unknown; reviewer?: unknown; brief?: unknown; findings?: unknown; action?: unknown}): void {
    if (typeof body.id !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.id)) throw new Error('Invalid review reference.');
    const dir = this.dir(thread);
    const base = path.join(dir, body.id);
    if (body.action === 'prepare') {
      if (body.reviewer !== 'claude' && body.reviewer !== 'codex') throw new Error('Choose a reviewer.');
      if (typeof body.brief !== 'string' || !body.brief.trim() || body.brief.length > MAX_BRIEF) throw new Error('Enter a brief of up to 16,000 characters.');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      publish(base + '.brief', { id: body.id, reviewer: body.reviewer, brief: body.brief, preparedAt: Date.now() });
      const saved = read<PeerReview>(base + '.brief')!;
      if (saved.brief !== body.brief || saved.reviewer !== body.reviewer) throw new Error('This review already has a different brief. Start a new review.');
      return;
    }
    if (body.action !== 'attach') throw new Error('Unknown review action.');
    if (!read<PeerReview>(base + '.brief')) throw new Error('Reopen the saved brief for this thread.');
    if (typeof body.findings !== 'string' || !body.findings.trim() || body.findings.length > MAX_FINDINGS) throw new Error('Enter findings of up to 32,000 characters.');
    publish(base + '.reply', { findings: body.findings, attachedAt: Date.now() });
    if (read<PeerReview>(base + '.reply')!.findings !== body.findings) throw new Error('A different review was already attached. Reopen it to see the saved findings.');
  }
}
