// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Branch, Project, Session, ThreadTrackingChange } from './types';
import { projectKey, threadReferenceIdentity } from './project-links';
import { DATA_DIR, ensureDataDir } from './settings';
import { MINUTE } from './util';

/**
 * Explicit thread preferences survive new activity. Legacy temporary hides
 * and branch hides expire on activity. None of these change the provider.
 */
export interface Tracking {
  version: 1;
  sessions: Record<string, { at: number }>;
  preferences?: Record<string, {
    owner: string; id: string; nativeId: string; title: string; tool: Session['tool'];
    mode: 'kept' | 'stopped'; wasKept?: boolean;
    /** Explicit membership follows this exact conversation even outside the project's folders. */
    assignment?: { source: string; root: string };
  }>;
  /** Keyed by `${projectId}::${branch}`; `head` is the commit it was closed at. */
  branches: Record<string, { at: number; head?: string }>;
}

const file = () => path.join(DATA_DIR, 'tracking.json');

export const branchKey = (projectId: string, branch: string) => `${projectId}::${branch}`;

export function readTracking(): Tracking {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as Tracking;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { version: 1, sessions: {}, branches: {} };
  }
}

export function writeTracking(t: Tracking): void {
  ensureDataDir();
  const temp = file() + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(t, null, 1), { mode: 0o600 });
  renameSync(temp, file());
}

export function retainedIds(t: Tracking, tool: Session['tool']) {
  return new Set(Object.values(t.preferences ?? {}).filter(p => p.tool === tool && p.mode === 'kept').map(p => p.nativeId));
}

export function changeTracking(project: Project, session: Session, change: ThreadTrackingChange) {
  const identity = threadReferenceIdentity(session, project);
  if (change.project !== project.id || session.projectId !== project.id || !project.sessionIds.includes(session.id) ||
      session.kind !== 'main' || session.id !== change.id || change.identity !== identity || change.updatedAt !== session.updatedAt)
    throw new Error('This conversation changed. Reopen it before changing tracking.');
  const t = readTracking();
  const preferences = t.preferences ??= {};
  const old = preferences[identity];
  if ((old?.mode ?? 'auto') !== change.expected) throw new Error('Tracking changed. Refresh this thread.');
  const ref = { owner: projectKey(project), id: session.id, nativeId: session.nativeId, title: session.title, tool: session.tool, assignment: old?.assignment };
  switch (change.action) {
    case 'restore':
      if (old?.mode !== 'stopped') throw new Error('This thread is no longer stopped.');
      if (old.wasKept) preferences[identity] = { ...ref, mode: 'kept' };
      else delete preferences[identity];
      break;
    case 'keep': preferences[identity] = { ...ref, mode: 'kept' }; break;
    case 'auto': delete preferences[identity]; break;
    case 'stop': preferences[identity] = { ...ref, mode: 'stopped', wasKept: old?.mode === 'kept' }; break;
    default: throw new Error('Unknown tracking action.');
  }
  delete t.sessions[session.id];
  writeTracking(t);
  return old?.assignment && change.action === 'auto';
}

/** When a thread ages out, manage only its original preference. A new scan
 * can find it by native ID, but only the original identity can inherit it. */
export function changeMissingTracking(project: Project, change: ThreadTrackingChange) {
  const t = readTracking();
  const ref = t.preferences?.[change.identity];
  if (project.id !== change.project || !ref || ref.owner !== projectKey(project) || ref.id !== change.id ||
      ref.mode !== change.expected || !project.missingThreads?.some(m => m.identity === change.identity && m.mode === ref.mode))
    throw new Error('Tracking changed. Refresh this project.');
  if (change.action === 'recover' && ref.mode === 'stopped') {
    ref.mode = 'kept';
    delete ref.wasKept;
  } else if (change.action === 'forget' && ref.mode === 'kept') {
    delete t.preferences![change.identity];
  } else throw new Error('This tracking action is unavailable.');
  writeTracking(t);
}

export function applyThreadTracking(project: Project, sessions: Map<string, Session>, t: Tracking) {
  const owner = projectKey(project);
  const missing = new Map(Object.entries(t.preferences ?? {}).filter(([,p]) => p.owner === owner));
  const preferred = new Set([...missing.values()].map(p => p.id));
  for (const id of project.sessionIds) {
    const s = sessions.get(id);
    if (!s) continue;
    const identity = s.kind === 'main' && preferred.has(id) ? threadReferenceIdentity(s, project) : undefined;
    const saved = identity ? missing.get(identity) : undefined;
    s.tracking = saved?.mode;
    s.trackingIdentity = saved ? identity : undefined;
    s.closed = (saved ? saved.mode === 'stopped' : sessionClosed(t, s)) || undefined;
    if (identity) missing.delete(identity);
  }
  project.missingThreads = missing.size ? Array.from(missing, ([identity,{id,title,tool,mode}]) => ({identity,id,title,tool,mode})) : undefined;
}

export function setSessionsClosed(ids: string[], closed: boolean): void {
  const t = readTracking();
  for (const id of ids) {
    if (closed) t.sessions[id] = { at: Date.now() };
    else delete t.sessions[id];
  }
  writeTracking(t);
}

export function setBranchesClosed(projectId: string, branches: { name: string; head?: string }[], closed: boolean): void {
  const t = readTracking();
  for (const b of branches) {
    const k = branchKey(projectId, b.name);
    if (closed) t.branches[k] = { at: Date.now(), head: b.head };
    else delete t.branches[k];
  }
  writeTracking(t);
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
