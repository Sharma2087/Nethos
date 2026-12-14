// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Branch, Session } from './types';
import { DATA_DIR, ensureDataDir } from './settings';
import { MINUTE } from './util';

/**
 * What you closed in Nethos. Closing only stops tracking here; Claude, Codex
 * and Cursor keep their threads. New activity on a closed thread or branch
 * (a new message, a new commit) brings it back.
 */
export interface Tracking {
  version: 1;
  sessions: Record<string, { at: number }>;
  /** Keyed by `${projectId}::${branch}`; `head` is the commit it was closed at. */
  branches: Record<string, { at: number; head?: string }>;
}

const file = () => path.join(DATA_DIR, 'tracking.json');

export const branchKey = (projectId: string, branch: string) => `${projectId}::${branch}`;

export function readTracking(): Tracking {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as Tracking;
  } catch {
    return { version: 1, sessions: {}, branches: {} };
  }
}

function write(t: Tracking): void {
  ensureDataDir();
  writeFileSync(file(), JSON.stringify(t, null, 1));
}

export function setSessionsClosed(ids: string[], closed: boolean): void {
  const t = readTracking();
  for (const id of ids) {
    if (closed) t.sessions[id] = { at: Date.now() };
    else delete t.sessions[id];
  }
  write(t);
}

export function setBranchesClosed(projectId: string, branches: { name: string; head?: string }[], closed: boolean): void {
  const t = readTracking();
  for (const b of branches) {
    const k = branchKey(projectId, b.name);
    if (closed) t.branches[k] = { at: Date.now(), head: b.head };
    else delete t.branches[k];
  }
  write(t);
}

export function sessionClosed(t: Tracking, s: Session): boolean {
  const rec = t.sessions[s.id];
  return !!rec && s.updatedAt <= rec.at + MINUTE;
}

export function branchClosedAt(t: Tracking, projectId: string, b: Branch): number | undefined {
  const rec = t.branches[branchKey(projectId, b.name)];
  if (!rec || rec.head !== b.head || b.lastActivityAt > rec.at + MINUTE) return;
  return rec.at;
}
