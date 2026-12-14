// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { workingAt, isReady } from './format';
import type { Branch, Project, Session } from './api';
import { OPEN_STATES, type Show } from './format';

export interface Filters {
  tools: string[];
  show: Show;
  q: string;
  /** Include subagents, reviews and automated runs. */
  everything: boolean;
}

export const DEFAULT_FILTERS: Filters = { tools: ['claude', 'codex', 'cursor'], show: 'open', q: '', everything: false };

export interface BranchRow {
  b: Branch;
  /** Sessions on this branch that pass the filters, newest first. */
  sessions: Session[];
  dirty: number;
}

export interface ViewModel {
  project: Project;
  byId: Map<string, Session>;
  visible: Session[];
  rows: BranchRow[];
  allTools: boolean;
}

function matches(q: string, ...texts: (string | undefined)[]): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return texts.some((t) => t?.toLowerCase().includes(needle));
}

export const isDone = (b: Branch) => b.state === 'merged' || b.state === 'closed';

export function branchShows(b: Branch, show: Show): boolean {
  if (show === 'done') return !b.isBase && isDone(b);
  if (show === 'open') return b.isBase || OPEN_STATES.includes(b.state);
  return !b.isBase && (show === 'ready' ? isReady(b) : b.state === show);
}

export function buildView(project: Project, sessions: Session[], f: Filters): ViewModel {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const branchOf = new Map(project.branches.map((b) => [b.name, b]));
  const allTools = ['claude', 'codex', 'cursor'].every((t) => f.tools.includes(t));
  const kindOk = (s: Session) => f.tools.includes(s.tool) && (f.everything || s.kind === 'main');
  // A thread is open work unless you closed it or its branch is finished (and nobody is in it).
  const sessionShows = (s: Session) => {
    const b = s.branch ? branchOf.get(s.branch) : undefined;
    if (f.show === 'done') return !!s.closed || (!!b && isDone(b) && !s.live);
    if (s.closed) return false;
    if (f.show === 'working') return workingAt(s.status, Date.now());
    if (!b) return f.show === 'open' && s.activity !== 'idle';
    if (f.show === 'open') return branchShows(b, 'open') || s.live;
    return branchShows(b, f.show);
  };
  const visible = sessions
    .filter((s) => kindOk(s) && sessionShows(s) && matches(f.q, s.title, s.branch, s.firstPrompt, s.lastPrompt, s.note, s.cwd))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const rows: BranchRow[] = [];
  for (const b of project.branches) {
    if (f.show !== 'working' && !branchShows(b, f.show)) continue;
    const onBranch = b.sessionIds.map((id) => byId.get(id)!).filter((s) => s && kindOk(s) && (f.show === 'done' || !s.closed) && (f.show !== 'working' || workingAt(s.status, Date.now())));
    if (f.show === 'working' && !onBranch.length) continue;
    const nameHit = matches(f.q, b.name, b.near, ...b.features);
    const shown = f.q && !nameHit ? onBranch.filter((s) => matches(f.q, s.title, s.firstPrompt, s.lastPrompt)) : onBranch;
    // The base branch only shows when someone is on it; other branches show for their own commits
    // too, unless a tool filter asks for that tool's sessions.
    const keep = b.isBase ? shown.some((s) => s.live || s.activity === 'active') : shown.length > 0 || (allTools && nameHit);
    if (!keep) continue;
    rows.push({ b, sessions: shown.sort((x, y) => y.updatedAt - x.updatedAt), dirty: b.dirty });
  }
  rows.sort((x, y) => Number(y.b.isBase) - Number(x.b.isBase) || rowTime(y) - rowTime(x));
  return { project, byId, visible, rows, allTools };
}

export const rowTime = (r: BranchRow) => Math.max(r.b.lastCommitAt ?? 0, r.sessions[0]?.updatedAt ?? 0);
