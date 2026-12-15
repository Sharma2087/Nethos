// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Engine } from './engine';
import type { Coordinator } from './coord';
import { EVERYWHERE, type Follower, type FollowSource, type SourceStatus } from './follow';
import { knownHealth } from './health';
import { locateRepo } from './git';
import { DATA_DIR } from './settings';
import type { Activity, BranchState, ProjectSummary, Session, ToolId } from './types';
import { comparePriority, reviewPriorities, type Priority } from './coord/priority';

/**
 * Home: every project at once. What needs you (agents waiting on an answer, and Slack, email or
 * tracker threads waiting on a reply) merged into one list, and a card per project with its numbers.
 * Cheap by design: it only reads what the scanner, coordinator and followers already hold.
 */

export interface HomeItem {
  type: 'agent' | 'message';
  id: string;
  projectId: string;
  project: string;
  title: string;
  /** Agent: the tool; message: where it lives ("#dev", "Gmail"). */
  where: string;
  from?: string;
  snippet?: string;
  url?: string;
  at: number;
  /** Someone is waiting on you (an agent's question, a mention, a reply after yours). */
  ask: boolean;
  why?: string;
  /** Set only if the waiting item still resolves to a unique, open session in this project. */
  threadId?: string;
  branch?: string;
  reportedBranch?: string;
  checkoutBranch?: string;
  /** Messages: the source that found it. */
  sourceId?: string;
  /** Messages: the thread, the same whichever source found it. */
  thread?: string;
  /** Another source found this thread too and lists it; the merged list and the counts skip this copy. */
  also?: boolean;
  /** An agent's question that other threads are waiting behind: it comes first. */
  blocking?: boolean;
}

/** A branch with work still open, in any project on Home. */
export interface HomeBranch {
  workingSeenAt?: number;
  projectId: string;
  project: string;
  name: string;
  state: BranchState;
  activity: Activity;
  tools: ToolId[];
  lastActivityAt: number;
  ahead?: number;
  behind?: number;
  dirty: number;
  /** What it's for: the first thread title on it. */
  feature?: string;
  /** A Codex checkout with no branch, named after the closest one. */
  detached?: boolean;
  /** For a branch the lifecycle calls ready: what the evidence says. */
  evidence?: { verdict: 'ready' | 'not-ready' | 'unverified'; summary: string };
}

/** One moment on Home's timeline: something an agent did or asked, or a message that came in. */
export interface HomeEvent {
  at: number;
  /** Agent events use the coordinator's kinds; messages are `message`. */
  kind: 'approval-handled' | 'asked' | 'approval' | 'answered' | 'resumed' | 'finished' | 'stopped' | 'unblocked' | 'feature-done' | 'merged' | 'sent' | 'queued' | 'delivered' | 'message';
  text: string;
  projectId: string;
  project: string;
  tool?: string;
  branch?: string;
  /** Saved Inbox item to open, even when several messages have the same subject. */
  messageId?: string;
  /** Messages: where it lives, who wrote last, the link, and whether someone is waiting on you. */
  where?: string;
  from?: string;
  url?: string;
  ask?: boolean;
}

/** A followed source, for a Home section of its own. */
export interface HomeSource extends FollowSource {
  projectId: string;
  /** '' for sources that belong to no project (Everywhere). */
  project: string;
  status: SourceStatus;
}

export interface HomeProject extends ProjectSummary {
  /** Agent questions waiting on you. */
  waiting: number;
  /** Messages waiting on your reply, and of those, the ones where someone asked you. */
  replies: number;
  asks: number;
  /** Sources followed, and how many failed their last check. */
  following: number;
  followErrors: number;
  health?: 'healthy' | 'failing' | 'running' | 'unknown';
}

export interface HomeView {
  generatedAt: number;
  projects: HomeProject[];
  needs: HomeItem[];
  branches: HomeBranch[];
  sources: HomeSource[];
  /** Set when no agent source could supply a current observation. */
  threadCoverage?: 'off' | 'unavailable';
  /** A tool whose store could not be read in full this scan, one line each: threads from it may be missing or stale. */
  trouble: string[];
  /** The last week, newest first. */
  timeline: HomeEvent[];
  totals: {
    waiting: number;
    replies: number;
    asks: number;
    working: number;
    needsYou: number;
    openIdle: number;
    live: number;
    active: number;
    ready: number;
    /** Projects with something ready to merge. */
    readyIn: number;
    failing: number;
    checked: number;
    projects: number;
    /** Sources followed anywhere, Everywhere included. */
    following: number;
  };
}

const OPEN = new Set<BranchState>(['ready', 'working', 'active', 'stalled']);
const OPEN_RANK: Record<string, number> = { ready: 0, working: 1, active: 2, stalled: 3 };

/** Markdown to one line of text: no emphasis marks, code ticks, headings or list bullets. */
export const plainText = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*|`/g, '')
    .replace(/^\s*(?:#+|>|[-•])\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

type WaitingItem = Awaited<ReturnType<Coordinator['waitingEverywhere']>>[number]['items'][number];
type Followed = Awaited<ReturnType<Follower['everywhere']>>[number];

/** Keep a choice intelligible on Home without copying the whole turn into the queue. */
export function decisionSnippet(question: string, options: string[], reply?: string): string {
  const limit = 220;
  const ask = plainText(question);
  const clip = (text: string) => text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + '…';
  if (options.length) return clip([ask, options.map(plainText).filter(Boolean).join(' · ')].filter(Boolean).join(' '));
  if (!reply || !/\b(which|prefer|it|this|that|those|these|them|both|proceed|go ahead)\b/i.test(ask)) return clip(ask);
  const paragraphs = reply.trim().split(/\n\s*\n/);
  // Only use the paragraph immediately before this exact question in the same turn.
  const index = paragraphs.lastIndexOf(question.trim());
  if (index > 0) {
    const context = plainText(paragraphs[index - 1]);
    if (context && context.length + ask.length + 1 <= limit) return context + ' ' + ask;
  }
  return clip(ask);
}

export async function home(engine: Engine, coord: Coordinator, follower: Follower): Promise<HomeView> {
  const snap = await engine.current();
  const summaries = engine.summaries(snap);
  const health = new Map(snap.projects.map((p) => [p.id, knownHealth(p)?.verdict]));
  // A clone's threads and messages belong to the project it is a clone of.
  const leads = new Map(summaries.filter((s) => !s.group).map((s) => [s.name, s.id]));
  const owner = new Map(summaries.map((s) => [s.id, (s.group && leads.get(s.group)) || s.id]));
  const own = (id: string) => owner.get(id) ?? id;
  const pinned = new Set((engine.settings?.pinnedRepos ?? []).flatMap(folder => {
    const repo = locateRepo(folder);
    return repo ? [own(repo.commonDir)] : [];
  }));
  const names = new Map(snap.projects.map((p) => [p.id, p.name]));
  const waiting = new Map<string, (WaitingItem & { snippet: string })[]>();
  const priorities = new Map<WaitingItem,Priority>();
  const ranks = new Map<HomeItem,Priority>();
  for (const w of await coord.waitingEverywhere(snap)) {
    const ownerId = own(w.projectId);
    const turns = new Map(w.threads.map(thread => [thread.item, thread]));
    const items = w.items.map(item => ({
      ...item,
      snippet: item.kind === 'asked'
        ? decisionSnippet(item.question, item.options ?? [], turns.get(item.id)?.reply)
        : plainText(item.question).slice(0, 220),
    }));
    waiting.set(ownerId, [...(waiting.get(ownerId) ?? []), ...items]);
    const order=reviewPriorities(w.threads);
    for (const i of items) {const rank=order.get(i.threadId); if(rank) priorities.set(i,rank);}
  }
  const follows = new Map<string, Followed>();
  const followed = await follower.everywhere();
  for (const f of followed) {
    const prev = follows.get(own(f.projectId));
    follows.set(own(f.projectId), prev ? { ...f, items: [...prev.items, ...f.items], sources: prev.sources + f.sources, errors: prev.errors + f.errors } : f);
  }

  const projects: HomeProject[] = summaries
    .filter((s) => !s.group)
    .map((s) => {
      const f = follows.get(s.id);
      return {
        ...s,
        waiting: waiting.get(s.id)?.length ?? 0,
        replies: f?.items.length ?? 0,
        asks: f?.items.filter((i) => i.kind === 'ask').length ?? 0,
        following: f?.sources ?? 0,
        followErrors: f?.errors ?? 0,
        health: health.get(s.id),
      };
    })
    // Keep explicitly pinned repositories available even between agent sessions.
    .filter((p) => p.def || pinned.has(p.id) || p.counts.active > 0 || p.waiting > 0 || p.replies > 0 || p.following > 0)
    .sort((a, b) => Number(!!b.def) - Number(!!a.def) || b.waiting + b.asks - (a.waiting + a.asks) || b.lastActivityAt - a.lastActivityAt);

  const needs: HomeItem[] = [];
  const sessions = new Map<string, Session | undefined>();
  for (const session of snap.sessions) sessions.set(session.id, sessions.has(session.id) ? undefined : session);
  const projectById = new Map(snap.projects.map(project => [project.id, project]));
  for (const [projectId, items] of waiting) {
    for (const i of items) {
      const candidate = sessions.get(i.threadId);
      const session = candidate?.projectId && own(candidate.projectId) === projectId && candidate.tool === i.tool && !candidate.closed ? candidate : undefined;
      const checkout = session?.worktreePath ? projectById.get(session.projectId!)?.worktrees?.find(w => w.path === session.worktreePath && w.exists && !w.detached) : undefined;
      const rank = priorities.get(i);
      const held = !!rank?.tier;
      needs.push({
        type: 'agent',
        id: i.id,
        projectId,
        project: names.get(projectId) ?? '',
        title: i.title,
        where: i.tool,
        snippet: i.snippet,
        at: i.at,
        ask: true,
        why: held ? rank!.reason : i.kind === 'approval' ? 'waiting for your approval' : 'asked you a question',
        threadId: session?.id,
        branch: session?.reportedBranch ?? checkout?.branch ?? i.branch,
        reportedBranch: session?.reportedBranch,
        checkoutBranch: checkout?.branch,
        ...(held ? { blocking: true } : {}),
      });
      if(rank) ranks.set(needs[needs.length-1],rank);
    }
  }
  // A thread two sources both find (a channel you follow, and mentions anywhere) counts once: under its project first.
  const seen = new Set<string>();
  const ordered = [...follows].sort(([a], [b]) => Number(a === EVERYWHERE) - Number(b === EVERYWHERE));
  for (const [projectId, f] of ordered) {
    for (const i of f.items) {
      const thread = i.id.startsWith(`${i.sourceId}:`) ? i.id.slice(i.sourceId.length + 1) : i.id;
      const also = seen.has(thread);
      seen.add(thread);
      needs.push({
        type: 'message',
        id: i.id,
        projectId,
        project: names.get(projectId) ?? '',
        title: i.title,
        where: i.where,
        from: i.from,
        snippet: i.snippet,
        url: i.url,
        at: i.at,
        ask: i.kind === 'ask',
        why: i.why,
        sourceId: i.sourceId,
        thread,
        ...(also ? { also } : {}),
      });
    }
  }
  // What holds up other work first; then asks, the longest wait on top; then unanswered threads, newest first.
  // Give inbox items and unmapped asks the same tie-break rules so the
  // comparison stays transitive even when the two sources are interleaved.
  const rankFor=(x:HomeItem):Priority=>ranks.get(x)??{tier:0,count:0,since:x.at,id:x.id,reason:''};
  needs.sort((a,b)=>Number(b.ask)-Number(a.ask)
    || (a.ask?comparePriority(rankFor(a),rankFor(b)):b.at-a.at)
    || a.projectId.localeCompare(b.projectId) || a.id.localeCompare(b.id));

  // Branches with open work, in the projects Home shows (a clone's under its lead's name).
  const shown = new Set(projects.map((p) => p.id));
  const branches: HomeBranch[] = [];
  for (const p of snap.projects) {
    const lead = own(p.id);
    if (!shown.has(lead)) continue;
    for (const b of p.branches) {
      if (b.isBase || !OPEN.has(b.state)) continue;
      branches.push({
        projectId: p.id,
        project: names.get(lead) ?? p.name,
        name: b.name,
        state: b.state,
        workingSeenAt: b.workingSeenAt,
        activity: b.activity,
        tools: b.tools,
        lastActivityAt: b.lastActivityAt,
        ahead: b.ahead,
        behind: b.behind,
        dirty: b.dirty,
        feature: b.features[0],
        detached: b.detached,
        evidence: b.evidence,
      });
    }
  }
  branches.sort((a, b) => OPEN_RANK[a.state] - OPEN_RANK[b.state] || b.lastActivityAt - a.lastActivityAt);

  const sources: HomeSource[] = [];
  for (const f of followed) for (const src of f.list) sources.push({ ...src, projectId: f.projectId, project: f.projectId === EVERYWHERE ? '' : (names.get(own(f.projectId)) ?? '') });

  // The last week across projects and sources, newest first.
  const weekAgo = Date.now() - 7 * 86_400_000;
  const timeline: HomeEvent[] = [];
  for (const c of coord.eventsEverywhere(weekAgo)) {
    const pid = own(c.projectId);
    if (!shown.has(pid)) continue;
    for (const e of c.events) timeline.push({ at: e.at, kind: e.kind, text: plainText(e.text).slice(0, 200), projectId: pid, project: names.get(pid) ?? '', tool: e.tool, branch: e.branch });
  }
  for (const x of needs) {
    if (x.type !== 'message' || x.also || x.at < weekAgo) continue;
    timeline.push({ at: x.at, kind: 'message', messageId: x.id, text: x.title, projectId: x.projectId, project: x.project, where: x.where, from: x.from, url: x.url, ask: x.ask });
  }
  timeline.sort((a, b) => b.at - a.at);

  // Messages count once each, Everywhere's included.
  const messages = needs.filter((x) => x.type === 'message' && !x.also);
  const anywhere = follows.get(EVERYWHERE);
  const sum = (f: (p: HomeProject) => number) => projects.reduce((n, p) => n + f(p), 0);
  const enabled = snap.sources.filter(source => !source.disabled);
  return {
    generatedAt: Date.now(),
    projects,
    needs,
    branches: branches.slice(0, 200),
    sources,
    threadCoverage: enabled.some(source => source.ok) ? undefined : snap.sources.length && !enabled.length ? 'off' : 'unavailable',
    trouble: snap.sources
      .filter((s) => (!s.ok && /format may have changed/i.test(s.detail)) || s.degraded?.length)
      .map((s) => (s.ok ? `${s.label}: could not read ${s.degraded!.join(' or ')} on the last scan, so some threads may show an older state.` : `${s.label}: ${s.detail} Its threads may be missing until Nethos is updated.`)),
    timeline: timeline.slice(0, 300),
    totals: {
      waiting: sum((p) => p.waiting),
      replies: messages.length,
      asks: messages.filter((x) => x.ask).length,
      following: sum((p) => p.following) + (anywhere?.sources ?? 0),
      working: sum(p => p.counts.working),
      needsYou: sum(p => p.counts.needsYou),
      openIdle: sum(p => p.counts.openIdle),
      live: sum((p) => p.counts.live),
      active: sum((p) => p.counts.active),
      ready: sum((p) => p.counts.ready),
      readyIn: projects.filter((p) => p.counts.ready > 0).length,
      failing: projects.filter((p) => p.health === 'failing').length,
      checked: projects.filter((p) => p.health && p.health !== 'unknown').length,
      projects: projects.length,
    },
  };
}

// ---- Home layout: which sections, in what order, how wide and tall ----

export type SectionType = 'numbers' | 'needs' | 'projects' | 'branches' | 'timeline' | 'source' | 'widget';

export interface HomeSection {
  id: string;
  type: SectionType;
  /** Columns of 12 it spans. */
  cols: number;
  /** Fixed height in pixels; the section scrolls inside it. None: as tall as it needs. */
  height?: number;
  title?: string;
  /** source: the project it belongs to (EVERYWHERE for none) and the source. */
  projectId?: string;
  sourceId?: string;
  /** source: everything it found, or only threads waiting on you. */
  only?: 'all' | 'ask';
  /** source, before it is set up: what it was added as (slack-mentions, jira, drive, gmail, custom). */
  preset?: string;
  /** branches: which states to show. */
  states?: string[];
  /** widget: the saved widget it shows (data/widgets.json). */
  widgetId?: string;
}

export interface HomeLayout {
  sections: HomeSection[];
}

export const DEFAULT_LAYOUT: HomeLayout = {
  sections: [
    { id: 'needs', type: 'needs', cols: 7 },
    { id: 'projects', type: 'projects', cols: 5 },
    { id: 'timeline', type: 'timeline', cols: 12, height: 360 },
    { id: 'numbers', type: 'numbers', cols: 12 },
  ],
};

const LAYOUT = () => path.join(DATA_DIR, 'home-layout.json');
export const MAX_HOME_SECTIONS = 24;
const TYPES = new Set<SectionType>(['numbers', 'needs', 'projects', 'branches', 'timeline', 'source', 'widget']);
const PRESETS = new Set(['slack-mentions', 'slack-waiting', 'jira', 'drive', 'gmail', 'custom']);
const str = (v: unknown, max: number, re?: RegExp) => (typeof v === 'string' && v.length <= max && (!re || re.test(v)) ? v : undefined);

export function cleanLayout(raw: unknown): HomeLayout {
  const list = Array.isArray((raw as HomeLayout)?.sections) ? (raw as HomeLayout).sections : [];
  const seen = new Set<string>();
  const sections: HomeSection[] = [];
  for (const r of list.slice(0, MAX_HOME_SECTIONS)) {
    const id = str(r?.id, 40, /^[\w-]+$/);
    if (!id || seen.has(id) || !TYPES.has(r.type)) continue;
    seen.add(id);
    const cols = Math.min(12, Math.max(3, Math.round(Number(r.cols) || 12)));
    const height = Number(r.height) ? Math.min(1400, Math.max(140, Math.round(Number(r.height)))) : undefined;
    const s: HomeSection = { id, type: r.type, cols, ...(height ? { height } : {}) };
    const title = str(r.title?.trim?.(), 60);
    if (title) s.title = title;
    if (r.type === 'source') {
      s.projectId = str(r.projectId, 400);
      s.sourceId = str(r.sourceId, 60, /^[\w-]+$/);
      s.only = r.only === 'ask' ? 'ask' : 'all';
      s.preset = r.preset && PRESETS.has(r.preset) ? r.preset : undefined;
    }
    if (r.type === 'widget') {
      s.widgetId = str(r.widgetId, 40, /^[\w-]+$/);
      if (!s.widgetId) continue;
    }
    if (r.type === 'branches' && Array.isArray(r.states)) s.states = r.states.filter((x: unknown) => typeof x === 'string' && OPEN.has(x as BranchState));
    sections.push(s);
  }
  return { sections };
}

export function loadLayout(): HomeLayout {
  try {
    return cleanLayout(JSON.parse(readFileSync(LAYOUT(), 'utf8')));
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveLayout(raw: unknown): HomeLayout {
  const layout = cleanLayout(raw);
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${LAYOUT()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(layout, null, 2));
  renameSync(tmp, LAYOUT());
  return layout;
}
