// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { combineUnknown } from './sources/unknown-records';
import { STATUS_LIMITS } from './status';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './settings';
import { sourceById } from './sources';
import { threadStatus, type ThreadStatus } from './status';
import type { Session, SourceHealth, Turn } from './types';
import { pool } from './util';

interface Saved {
  session: Pick<Session, 'id' | 'nativeId' | 'tool' | 'title' | 'kind' | 'cwd' | 'reportedBranch' | 'updatedAt' | 'transcriptPath' | 'live'>;
  status: ThreadStatus;
  lastGood?: ThreadStatus;
}
const observed = new WeakMap<Session, { turn?: Turn }>();
export const scanObservation = (s: Session) => observed.get(s);

export class StatusScan {
  private previous?: Map<string, Saved>;
  private cache = new Map<string, { key: string; turn: Turn }>();
  constructor(private file = path.join(DATA_DIR, 'coord', 'thread-status-v1.json')) {}

  /** Drop only the next scan's lookup. The current observation and last good status stay intact. */
  turnCached(id: string, release = false): boolean {
    return release ? this.cache.delete(id) : this.cache.has(id);
  }

  async publish(sessions: Session[], health: SourceHealth[], now: number, since: number, lookbackMs: number, scanMs: number = STATUS_LIMITS.scanMs): Promise<void> {
    if (!this.previous) {
      let rows: Saved[] = [];
      try {
        const stored = JSON.parse(await readFile(this.file, 'utf8'));
        if (Array.isArray(stored)) rows = stored.filter(r => r?.session?.id && r?.status?.seenAt && Array.isArray(r.status.sources));
      } catch { /* First run or an incomplete cache. The readers remain authoritative. */ }
      this.previous = new Map(rows.map(r => [r.session.id, r]));
    }
    const previous = this.previous;
    const byTool = new Map(health.map(h => [h.tool, h]));
    const present = new Set(sessions.map(s => s.id));
    const missing = new Set<string>();
    for (const { session } of previous.values()) {
      const h = byTool.get(session.tool);
      if (!h || h.disabled || present.has(session.id) || session.updatedAt < since) continue;
      const unavailable = !h.ok || session.tool === 'claude' || (session.transcriptPath && !await stat(session.transcriptPath).then(() => true, () => false));
      if (unavailable) {
        missing.add(session.id);
        sessions.push({ ...session });
      }
    }
    const next = new Map<string, Saved>();
    await pool(sessions, 6, async s => {
      const h = byTool.get(s.tool);
      const degraded = [...(h?.degraded ?? [])];
      const last = previous.get(s.id);
      const prior = last?.status;
      // Cursor discovers the transcript by id on its first read. Stat it even
      // when the index timestamp is unchanged so deletion invalidates the cache.
      if (s.tool === 'cursor' && !s.transcriptPath) s.transcriptPath = last?.session.transcriptPath;
      if (degraded.includes('live state') && last?.session.live) s.live = true;
      let writeAt = s.updatedAt;
      let turn: Turn | undefined;
      if (!h?.ok || missing.has(s.id)) degraded.push('turn');
      else if (s.kind === 'main' && (s.live || s.busy || now - s.updatedAt <= lookbackMs)) {
        try {
          const info = s.transcriptPath ? await stat(s.transcriptPath) : undefined;
          writeAt = info?.mtimeMs ?? s.updatedAt;
          const key = JSON.stringify([s.transcriptPath, writeAt, info?.size, info?.ino, info?.ctimeMs, s.updatedAt]);
          const hit = this.cache.get(s.id);
          turn = hit?.key === key ? hit.turn : await sourceById(s.tool)?.turn?.(s);
          if (turn) this.cache.set(s.id, { key, turn });
          else if (info || prior?.sources.some(x => x.kind === 'session-file')) degraded.push('turn');
        } catch { degraded.push('turn'); }
      }
      if (!turn?.open && !turn?.endedAt && !turn?.reply && !turn?.pending && turn?.unknown) turn.unreadable = true;
      // A live approval dialog is direct evidence even if its transcript format has changed.
      const toolWait = s.live && s.waiting && !degraded.includes('live state');
      if (turn?.unreadable && !toolWait) degraded.push('turn');
      observed.set(s, { turn });
      s.status = threadStatus({ session: s, turn: turn?.unreadable ? undefined : turn, writeAt, now, lookbackMs, previous: degraded.includes('turn') || degraded.includes('live state') ? last?.lastGood ?? prior : prior, degraded });
      if (scanMs !== STATUS_LIMITS.scanMs && s.status.strength !== 'stale') s.status.scanMs = scanMs;
      const { id, nativeId, title, kind, cwd, tool, reportedBranch, transcriptPath, updatedAt, live } = s;
      next.set(id, { session: { id, nativeId, title, kind, cwd, tool, reportedBranch, transcriptPath, updatedAt, live }, status: s.status, lastGood: s.status.status === 'unknown' || s.status.strength === 'stale' ? last?.lastGood : undefined });
    });
    for (const source of health) {
      const members = sessions.filter(s => s.tool === source.tool);
      // The metadata sample includes the tail on Claude. Count overlapping reads once.
      const unknownOf = (s: Session) => s.readerUnknown ?? observed.get(s)?.turn?.unknown;
      const unknown = combineUnknown(members.flatMap(s => unknownOf(s) ?? []));
      source.unknown = unknown;
      source.unknownUpdate = undefined;
      for (const s of members) {
        // Unknown metadata elsewhere in the file or in another session cannot invalidate a readable turn.
        const turn = observed.get(s)?.turn;
        if (!turn?.unreadable || !turn.unknown || s.status?.strength === 'confirmed' || s.status?.status === 'needs-you' && s.status.strength !== 'stale') continue;
        if (turn.unknown.total <= STATUS_LIMITS.unknownRecords && s.status?.status !== 'unknown') continue;
        source.unknownUpdate = true;
        const prior = previous.get(s.id);
        next.get(s.id)!.lastGood = prior?.lastGood ?? (prior?.status.status !== 'unknown' ? prior?.status : undefined);
        s.status = threadStatus({ session: s, now, lookbackMs, degraded: ['unknown records'] });
        next.get(s.id)!.status = s.status;
      }
    }
    this.previous = next;
    for (const id of this.cache.keys()) if (!next.has(id)) this.cache.delete(id);
    // A read-only or full data directory must not discard a successful scan.
    try {
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.' + process.pid + '.tmp';
      await writeFile(tmp, JSON.stringify([...next.values()]), { mode: 0o600 });
      await rename(tmp, this.file);
    } catch (error) {
      console.warn('[nethos] Could not save thread status for restart:', (error as NodeJS.ErrnoException).code);
    }
  }
}
