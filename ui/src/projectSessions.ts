// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { workingAt } from './format';
import type { Session, ThreadView } from './api';
import { recordedClient } from '../../src/core/sources/recorded-client';

export interface SessionRow {
  session: Session;
  client?: string;
  status: string;
  group: 'Needs you' | 'Working' | 'Recent';
  location?: string;
  disambiguation?: string;
}

export function projectSessions(sessions: Session[], threads: ThreadView[], term: string): SessionRow[] {
  const byId = new Map(threads.map(thread => [thread.id, thread]));
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows: SessionRow[] = [];
  const similar = new Map<string, SessionRow[]>();
  for (const session of sessions) {
    if (session.closed || (!words.length && session.kind !== 'main')) continue;
    const thread = byId.get(session.id);
    const phase = thread?.phase ?? (session.live && session.waiting ? 'approval' : session.busy ? 'working' : undefined);
    const group = session.status ? (session.status.status === 'needs-you' ? 'Needs you' : workingAt(session.status, Date.now()) ? 'Working' : 'Recent') : phase === 'asked' || phase === 'approval' ? 'Needs you' : phase === 'working' ? 'Working' : 'Recent';
    const status = phase === 'asked' ? 'Question' : phase === 'approval' ? 'Approval' : phase === 'stopped' ? 'Interrupted' : '';
    const client = recordedClient(session.tool, session.tool === 'claude' ? session.meta?.entrypoint : session.meta?.originator, session.meta?.desktopRecord);
    const location = thread?.feature?.title || session.branch;
    if (words.length) {
      const haystack = [session.title, session.id, session.cwd, session.branch, location, client, client === 'terminal' ? 'cli' : '', session.tool, session.kind, group, status].join(' ').toLowerCase();
      if (!words.every(word => haystack.includes(word))) continue;
    }
    const row: SessionRow = { session, client, group, status, location };
    rows.push(row);
    const key = JSON.stringify([session.title, session.tool, client, group, status, location]);
    const siblings = similar.get(key);
    if (siblings) siblings.push(row);
    else similar.set(key, [row]);
  }
  for (const siblings of similar.values()) {
    if (siblings.length < 2) continue;
    const paths = siblings.map(row => row.session.cwd.split('/').filter(Boolean).slice(-2).join('/'));
    const uniquePaths = new Set(paths).size === siblings.length;
    siblings.forEach((row, i) => { row.disambiguation = uniquePaths ? paths[i] : row.session.id.slice(-8); });
  }
  return rows.sort((a, b) => b.session.updatedAt - a.session.updatedAt || a.session.id.localeCompare(b.session.id));
}
