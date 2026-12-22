// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { comparePriority, type Priority } from '../../src/core/coord/priority';
import { activityCopy, activityGroup, activityStatus, plain, sessionActivity, type Activity } from './overviewFocus';
import type { Session, CoordView, Project } from './api';
import type { ReaderActivity } from './codexDisplay';
import { sessionHierarchy } from '../../src/core/session-hierarchy';
import { conflictFileLabel } from '../../src/core/record/overlap-format';
import type { ConflictPair } from '../../src/core/record/conflict-review';
import { recordedClient } from '../../src/core/sources/recorded-client';

export interface SessionRow {
  session: Session;
  entry: Activity;
  live?: ReaderActivity;
  client?: string;
  status: string;
  group: 'Needs you' | 'Working' | 'Paused' | 'Kept' | 'Recent';
  location?: string;
  disambiguation?: string;
}

export function sessionClient(session: Session) {
  const { tool, meta } = session;
  return recordedClient(tool, tool === 'claude' ? meta?.entrypoint : meta?.originator, meta?.desktopRecord);
}

// The open reader can observe a reply before the next project scan. Its
// evidence belongs to one exchange and must never cover a fresh approval.
function currentReader(entry: Activity, reader?: ReaderActivity) {
  const { session, thread, request, pending } = entry;
  if (!reader || reader.id !== session.id || session.waiting || thread?.phase === 'approval') return;
  if (thread?.claudeDelivery && thread.claudeDelivery.at > (reader.at ?? 0)) return;
  if (reader.at && (thread?.lastAskAt ?? 0) > reader.at) return;
  if (request || pending) {
    if (request?.id && reader.item !== request.id) return;
    if (reader.previousAskAt !== undefined && thread?.lastAskAt !== undefined &&
        reader.previousAskAt !== thread.lastAskAt) return;
    if (!request && (reader.previousAskAt === undefined || reader.previousAskAt !== thread?.lastAskAt)) return;
    if (!reader.at || (request?.at ?? thread?.since ?? 0) > reader.at || (thread?.replyAt ?? 0) > reader.at) return;
  }
  return reader;
}

function sessionRows(sessions: Session[], coord: CoordView | undefined, term: string, now: number, matches?: Set<string>, reader?: ReaderActivity): SessionRow[] {
  const byId = sessionActivity(sessions, coord, now);
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows: SessionRow[] = [];
  const similar = new Map<string, SessionRow[]>();
  for (const entry of byId.values()) {
    const session = entry.session;
    if (session.closed || (!matches && !words.length && session.kind !== 'main')) continue;
    const { thread } = entry;
    const reading = currentReader(entry, reader);
    const evidence = reading ?? activityStatus(entry, now);
    const days = coord?.settings?.lookbackDays || 3;
    const group = activityGroup(entry, evidence.kind, now, days, !coord);
    const live = reading ?? (thread?.claudeDelivery && group !== 'Needs you'
      ? { id:session.id, label:evidence.label, kind:evidence.kind, at:thread.claudeDelivery.at } : undefined);
    const status = live ? live.label
      : group === 'Needs you' ? (entry.request?.kind ?? entry.pending) === 'asked' ? 'Question' : 'Approval'
      : group === 'Paused' ? evidence.kind === 'stopped' ? 'Interrupted' : evidence.label
      : evidence.kind === 'unknown' ? '' : evidence.label;
    const client = sessionClient(session);
    const location = thread?.feature?.title || session.branch;
    if (words.length) {
      const haystack = [session.title, session.id, session.cwd, session.branch, session.reportedBranch, location, client, client === 'terminal' ? 'cli' : '', session.tool, session.kind, group, status, evidence.label, entry.request?.question].join(' ').toLowerCase();
      if (words.every(word => haystack.includes(word))) matches?.add(session.id);
      else if (!matches) continue;
    }
    const row: SessionRow = { session, entry, client, group, status, location, live };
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

export function projectSessions(sessions: Session[], coord: CoordView | undefined, term: string, now = Date.now()) {
  return sessionRows(sessions, coord, term, now);
}

export interface ThreadNode extends SessionRow {
  children: ThreadNode[];
  history: ThreadNode[];
  section: SessionRow['group'];
  latest: number;
  selectedPath: boolean;
  pendingChildren: number;
  reviewPriority?: Priority;
  earlier?: boolean;
}

export const threadGroups = ['Needs you', 'Working', 'Paused', 'Kept', 'Recent'] as const;
const rank = (group: SessionRow['group']) => threadGroups.indexOf(group);

/** Group by recorded ancestry, never by title or branch. A parent's section
 * reflects the most urgent descendant, but its own status and recipient stay local. */
export function projectSessionTree(sessions: Session[], coord: CoordView | undefined, term: string, now: number, selected?: string, recentDays?: number, needsOnly = false, reader?: ReaderActivity) {
  const matches = new Set<string>();
  const rows = sessionRows(sessions, coord, term, now, matches, reader?.id === selected ? reader : undefined);
  const searching = !!term.trim();
  const byId = new Map(rows.map(row => [row.session.id, row]));
  const { children, nested } = sessionHierarchy(new Map(rows.map(({session}) => [session.id, session])), byId);
  const history = new Map<string, Session[]>();
  for (const {session} of rows) {
    const id = session.meta?.previousFor;
    if (typeof id !== 'string' || session.live || nested.has(session.id) || session.kind !== 'main' || children.get(session.id)?.some(child => child.kind === 'main')) continue;
    const owner = byId.get(id)?.session;
    if (!owner || owner.meta?.previousFor || owner.tool !== session.tool || owner.projectId !== session.projectId || owner.kind !== 'main') continue;
    const earlier = history.get(id) ?? [];
    earlier.push(session);
    history.set(id, earlier);
    nested.add(session.id);
  }
  const visible = new Set<string>();
  // A pinned request brings its family with it. Leave other conversations in recency order.
  const priorityFirst = (a: ThreadNode, b: ThreadNode) => {
    if (a.reviewPriority && b.reviewPriority) return comparePriority(a.reviewPriority, b.reviewPriority);
    return Number(!!b.reviewPriority) - Number(!!a.reviewPriority);
  };
  function build(session: Session, earlier = false): ThreadNode | undefined {
    const row = byId.get(session.id)!;
    const lanes = (children.get(session.id) ?? []).map(s => build(s)).filter((n): n is ThreadNode => !!n);
    const prior = (history.get(session.id) ?? []).map(s => build(s, true)).filter((n): n is ThreadNode => !!n);
    const related = lanes.sort(priorityFirst).concat(prior.sort(priorityFirst));
    // Keep each recipient's ancestors and the conversation just answered.
    // Only rows still waiting for input contribute to the request count.
    const following = session.id === selected && (row.live || row.entry.thread?.awaitingReceipt);
    if (needsOnly && !following && (!coord || row.group !== 'Needs you') && !related.length) return;
    if (searching && !matches.has(session.id) && !related.length) return;
    visible.add(session.id);
    let section = row.group, latest = Math.max(session.updatedAt, row.live?.at ?? 0);
    let reviewPriority = row.group === 'Needs you' && row.entry.priority?.tier ? row.entry.priority : undefined;
    for (const node of related) {
      if (node.reviewPriority && (!reviewPriority || comparePriority(node.reviewPriority, reviewPriority) < 0))
        reviewPriority = node.reviewPriority;
      if (rank(node.section) < rank(section)) section = node.section;
      latest = Math.max(latest, node.latest);
    }
    const selectedPath = session.id === selected || related.some(node => node.selectedPath);
    if (recentDays && !searching && !selectedPath && section === 'Recent' &&
        (!Number.isFinite(latest) || latest <= 0 || now - latest >= recentDays * 86_400_000)) {
      visible.delete(session.id);
      return;
    }
    const pendingChildren = related.reduce((n, child) => n + child.pendingChildren + Number(child.group === 'Needs you'), 0);
    return { ...row, children: lanes, history: prior, section, latest, earlier, selectedPath, pendingChildren, reviewPriority };
  }
  const roots: ThreadNode[] = [];
  for (const {session} of rows) {
    if (nested.has(session.id) || (!searching && session.kind !== 'main' && session.id !== selected)) continue;
    const root = build(session);
    if (root) roots.push(root);
  }
  roots.sort((a, b) => priorityFirst(a, b) || b.latest - a.latest);
  const results = rows.filter(row => visible.has(row.session.id) && (!searching || matches.has(row.session.id)));
  const waiting = results.filter(row => row.group === 'Needs you').sort((a,b) => {
    const x = a.entry.priority, y = b.entry.priority;
    if (x?.tier && y?.tier) return comparePriority(x,y);
    return (y?.tier ?? 0) - (x?.tier ?? 0);
  });
  // A new background log is useful inside its conversation, never as a reply target.
  const next = needsOnly ? waiting[0] : searching ? results[0] : waiting[0] ?? threadGroups.map(group => results.find(row =>
    row.group === group && row.session.kind === 'main' && !row.session.meta?.previousFor)).find(Boolean);
  const parent = next && nested.has(next.session.id) && next.session.parentId
    ? byId.get(next.session.parentId)?.session : undefined;
  return { roots, waiting, next, parent };
}

/** The empty reader previews only the exact turn that will open. Never use
 * a parent's explanation as the question in a child thread. */
export function threadPreview(row: SessionRow) {
  const {entry, session, group, status} = row;
  const copy = activityCopy(entry);
  const prompt = group === 'Needs you' && (entry.request || entry.pending) && !entry.possible;
  const pendingQuestion = entry.pending === 'asked' && plain(entry.thread?.question?.text);
  const title = prompt ? pendingQuestion || copy.headline : copy.title;
  const line = prompt && entry.request?.kind === 'approval' ? 'Waiting for ' + copy.question
    : !prompt && (!row.live || entry.thread?.claudeDelivery?.state === 'completed') &&
      copy.source === 'Agent reply' && copy.line !== title ? copy.line : undefined;
  const label = session.kind === 'subagent' ? 'Subagent log' : session.kind === 'side' ? 'Side chat'
    : session.kind === 'review' ? 'Review' : session.meta?.previousFor ? 'Earlier transcript'
    : group === 'Working' ? 'Working' : status || 'Recent thread';
  return { title, line, label, source: prompt && title !== copy.title ? copy.title : undefined };
}

/** An urgent path reveals the recipient without expanding every sibling.
 * Selecting, searching or explicitly expanding a group restores its context. */
export function threadChildren(node: ThreadNode, searching: boolean, toggle?: boolean) {
  const all = node.children.concat(node.history);
  const relevant = all.filter(child => child.section === 'Needs you' || child.selectedPath);
  const showAll = toggle === true || searching || (!node.pendingChildren && node.section !== node.group);
  const expanded = !!all.length && (toggle ?? (showAll || !!relevant.length));
  const shown = showAll || !relevant.length ? all : relevant;
  return { expanded, shown, remaining: all.length - shown.length };
}

/** All tabs use the same verified pairs. Leave other risks and notes intact. */
export function currentProjectSignals(project: Project) {
  const tips = new Map<string,string | undefined>();
  for (const b of project.branches) {
    if (!b.exists || b.detached || b.state === 'closed' || b.state === 'merged' || b.ahead === 0 && !b.isBase) continue;
    tips.set(b.name, tips.has(b.name) ? undefined : b.head);
  }
  const seen = new Set<string>();
  return project.signals.filter(({overlap:o}) => {
    if (o?.merge !== 'conflict') return true;
    if (!o.a.head || !o.b.head || o.a.branch === o.b.branch ||
        tips.get(o.a.branch) !== o.a.head || tips.get(o.b.branch) !== o.b.head ||
        !o.conflictFiles?.length || (o.conflictFileCount ?? o.conflictFiles.length) < o.conflictFiles.length) return false;
    const key = JSON.stringify([o.a.branch,o.b.branch].sort());
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function currentProjectConflicts(project: Project) {
  return currentProjectSignals(project).filter(s => s.overlap?.merge === 'conflict');
}

/** No inference from a shared name or path. Both branch tips must still match the Git check. */
export function conflictsForThread(project: Project, session: Session, verifiedBranch?: string) {
  const results: { pair: ConflictPair; peer: string; count: string }[] = [];
  if (!verifiedBranch || session.projectId !== project.id || session.closed ||
    (session.reportedBranch && session.reportedBranch !== verifiedBranch) ||
    (session.branch && session.branch !== verifiedBranch)) return [];
  const members = project.branches.filter(b => b.sessionIds.includes(session.id));
  if (members.length !== 1 || members[0].name !== verifiedBranch) return [];
  for (const {overlap:o} of currentProjectConflicts(project)) {
    if (!o?.a.head || !o.b.head) continue;
    const peer = o.a.branch === verifiedBranch ? o.b.branch : o.b.branch === verifiedBranch ? o.a.branch : undefined;
    const count = conflictFileLabel(o);
    if (!peer || !count) continue;
    results.push({ peer, count, pair: { project: project.id,
      left: { branch: o.a.branch, head: o.a.head }, right: { branch: o.b.branch, head: o.b.head },
      mergeFirst: o.mergeFirst ?? o.a.branch } });
  }
  return results;
}
