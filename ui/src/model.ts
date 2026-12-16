// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { workingAt, isReady } from './format';
import type { Branch, Project, Session } from './api';
import { OPEN_STATES, type Show } from './format';
import { commitsIncluded, localTargetHead } from '../../src/core/commit-status';

export interface Filters {
  tools: string[];
  /** A deliberate subset, even when it includes every built-in tool. */
  explicitTools?: boolean;
  show: Show;
  q: string;
  /** Include subagents, reviews and automated runs. */
  everything: boolean;
}

export const DEFAULT_FILTERS: Filters = { tools: ['claude', 'codex', 'cursor'], show: 'open', q: '', everything: false };

export function projectTools(sessions: Session[]) {
  return [...new Set([...DEFAULT_FILTERS.tools, ...sessions.map(s => s.tool).filter(Boolean)])];
}

export function resolveTools(filters: Filters, choices: string[]) {
  // Older preferences saved the three built-ins for "all".
  return !filters.explicitTools && DEFAULT_FILTERS.tools.every(t => filters.tools.includes(t)) ? choices : filters.tools;
}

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

function toolFilter(sessions: Session[], f: Filters) {
  const choices = projectTools(sessions);
  const tools = resolveTools(f, choices);
  const allTools = choices.every(t => tools.includes(t));
  const kindOk = (s: Session) => tools.includes(s.tool) && (f.everything || s.kind === 'main');
  return {allTools, kindOk};
}

export function buildView(project: Project, sessions: Session[], f: Filters): ViewModel {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const branchOf = new Map(project.branches.map((b) => [b.name, b]));
  const {allTools, kindOk} = toolFilter(sessions, f);
  // A thread is open work unless you closed it or its branch is finished (and nobody is in it).
  const sessionShows = (s: Session) => {
    const b = s.branch ? branchOf.get(s.branch) : undefined;
    if (f.show === 'done') return !!s.closed || (!!b && isDone(b) && !s.live);
    if (s.closed) return false;
    if (f.show === 'working') return workingAt(s.status, Date.now());
    if (f.show === 'open' && (s.tracking === 'kept' || s.status?.status === 'needs-you' || s.status?.status === 'working' || s.status?.status === 'self-waiting')) return true;
    if (!b) return f.show === 'open' && s.activity !== 'idle';
    if (f.show === 'open') return branchShows(b, 'open') || s.live;
    return branchShows(b, f.show);
  };
  const visible = sessions
    .filter((s) => kindOk(s) && sessionShows(s) && matches(f.q, s.title, s.branch, s.firstPrompt, s.lastPrompt, s.note, s.cwd))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const rows = branchRows(project, byId, f, {allTools, kindOk}, b => f.show === 'working' || branchShows(b, f.show));
  return { project, byId, visible, rows, allTools };
}

/** Inventory uses Git evidence for inclusion. A missing ref only belongs in the unavailable list. */
export function inventoryRows(project: Project, byId: Map<string, Session>, filters: Omit<Filters,'show'> & {show: Show | 'included'}) {
  const target = localTargetHead(project);
  const f: Filters = {...filters, show:filters.show === 'included' ? 'done' : filters.show};
  return branchRows(project, byId, f, toolFilter([...byId.values()], f), b => {
    if (b.isBase) return false;
    if (filters.show === 'included') return !b.detached && b.state !== 'closed' && commitsIncluded(b, target);
    if (f.show === 'done') return b.state === 'closed' || !b.exists || !b.head || (!!b.detached && b.state === 'merged');
    return !!b.head && b.exists && b.state !== 'closed' && (f.show === 'working' || branchShows(b, f.show));
  });
}

function branchRows(project: Project, byId: Map<string, Session>, f: Filters, {allTools,kindOk}: ReturnType<typeof toolFilter>, include: (b: Branch) => boolean) {
  const rows: BranchRow[] = [];
  for (const b of project.branches) {
    if (!include(b)) continue;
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
  return rows;
}

export const rowTime = (r: BranchRow) => Math.max(r.b.lastCommitAt ?? 0, r.sessions[0]?.updatedAt ?? 0);
