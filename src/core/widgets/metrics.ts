// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { STATUS_WORDS, workingAt } from '../status';
import { isReady } from '../lifecycle';
import type { Branch, Session } from '../types';
import type { ThreadView } from '../coord/types';
import type { HomeView } from '../home';
import type { Landed } from '../landed';
import type { WorkView } from '../work';
import { DAY } from '../util';
import type { GroupBy, MetricId, MetricInfo, Series, WidgetData, WidgetSpec } from './types';
import { dayStarts, present } from './presentation';
import { computeChart } from './chart-data';
import { computeQuery } from './query';

export { dayStarts } from './presentation';

/**
 * The metrics a data widget can show. Each is computed here from what Nethos already holds
 * (the scan, the coordinator's thread phases, the plan, what landed on base, the Inbox), so a
 * figure on Home is the same figure the project's own tabs show.
 */
export const METRICS: MetricInfo[] = [
  {
    id: 'project_status',
    label: 'Project status',
    what: 'One row per project: whether it needs you, agents working, branches ready to merge and stalled, local branch landings and completed tickets in the window, tickets left, and base CI.',
    views: ['table'],
    groups: ['none'],
    windowed: true,
    defaults: { view: 'table', days: 7, cols: 12 },
  },
  {
    id: 'merged_per_day',
    label: 'Local branch landings per day',
    what: 'Branch records from local base history, including fast-forwards. An integration merge can include several branches.',
    views: ['bars', 'line', 'stat', 'table'],
    groups: ['none', 'project'],
    windowed: true,
    defaults: { view: 'bars', days: 14, groupBy: 'project', cols: 6 },
  },
  {
    id: 'tickets_per_day',
    label: 'Tickets done per day',
    what: 'Tickets the trackers marked done each day (up to 30 days back).',
    views: ['bars', 'line', 'stat', 'table'],
    groups: ['none', 'project'],
    windowed: true,
    defaults: { view: 'bars', days: 14, groupBy: 'none', cols: 6 },
  },
  {
    id: 'threads_by_phase',
    label: 'Threads by phase',
    what: 'How many agent threads are working, asked you something, need an approval, finished or stopped, right now.',
    views: ['bars', 'table', 'stat'],
    groups: ['none', 'tool', 'project'],
    windowed: false,
    defaults: { view: 'bars', groupBy: 'tool', cols: 6 },
  },
  {
    id: 'branches_by_state',
    label: 'Branches by state',
    what: 'Open branches that are working, in progress, ready to merge or stalled, right now.',
    views: ['bars', 'table', 'stat'],
    groups: ['none', 'project'],
    windowed: false,
    defaults: { view: 'bars', groupBy: 'project', cols: 6 },
  },
  {
    id: 'waiting_on_you',
    label: 'Waiting on you',
    what: 'Agent questions and messages in Home review order.',
    views: ['table', 'stat'],
    groups: ['none'],
    windowed: false,
    defaults: { view: 'table', cols: 6 },
  },
  {
    id: 'messages_waiting',
    label: 'Messages waiting',
    what: 'Slack threads, mail and tickets from the Inbox that nobody has answered or that wait on you.',
    views: ['table', 'stat'],
    groups: ['none'],
    windowed: false,
    defaults: { view: 'table', cols: 6 },
  },
  {
    id: 'ready_to_merge',
    label: 'Ready to merge',
    what: 'Branches with commits, clean and idle: ready to land, across projects.',
    views: ['table', 'stat'],
    groups: ['none'],
    windowed: false,
    defaults: { view: 'table', cols: 6 },
  },
  {
    id: 'stalled_branches',
    label: 'Stalled branches',
    what: 'Branches with unmerged work that nothing has touched for days, the longest idle first.',
    views: ['table', 'stat'],
    groups: ['none'],
    windowed: false,
    defaults: { view: 'table', cols: 6 },
  },
  {
    id: 'busiest_threads',
    label: 'Busiest threads',
    what: 'The threads with the most turns in the window, with their tool, model and tokens.',
    views: ['table'],
    groups: ['none'],
    windowed: true,
    defaults: { view: 'table', days: 7, cols: 6 },
  },
];

export const metricInfo = (id: MetricId) => METRICS.find((m) => m.id === id)!;

export interface PickedProject {
  id: string;
  name: string;
  repository?: { commonDir: string; baseBranch: string; checkoutBranch?: string; branchNames: string[] };
  branches: Branch[];
  landed: Landed[];
  health?: string;
  waiting: number;
  working: number;
}

export interface MetricContext {
  commitHistory?: Map<string, import('./commit-history').CommitObservation>;
  now: number;
  /** Every project Home lists, by name: a project's colour comes from its place here, whatever a widget covers. */
  all: { id: string; name: string }[];
  /** The projects this widget covers. */
  projects: PickedProject[];
  home: HomeView;
  sessions: Session[];
  sources?: import('../types').SourceHealth[];
  threads: Map<string, ThreadView[]>;
  work: Map<string, WorkView | undefined>;
}

const MAX_SERIES = 5;
const PHASES = Object.entries(STATUS_WORDS);
const STATES: [string, string][] = [
  ['working', 'Working'],
  ['active', 'In progress'],
  ['ready', 'Ready to merge'],
  ['stalled', 'Stalled'],
];
const TOOLS: [string, string][] = [
  ['claude', 'Claude'],
  ['codex', 'Codex'],
  ['cursor', 'Cursor'],
];

const dayIndex = (starts: number[], at: number) => {
  for (let i = starts.length - 1; i >= 0; i--) if (at >= starts[i]) return i;
  return -1;
};

/** One series per project, the busiest first; past five they fold into "Other". Slots follow the project, not its rank. */
function byProject(ctx: MetricContext, values: Map<string, number[]>, width: number): Series[] {
  const slotOf = new Map(ctx.all.map((p, i) => [p.id, i % MAX_SERIES]));
  const rows = ctx.projects
    .map((p) => ({ p, v: values.get(p.id) ?? Array<number>(width).fill(0) }))
    .map((r) => ({ ...r, sum: r.v.reduce((a, b) => a + b, 0) }))
    .filter((r) => r.sum > 0)
    .sort((a, b) => b.sum - a.sum);
  const top = rows.slice(0, MAX_SERIES);
  const rest = rows.slice(MAX_SERIES);
  // Two kept projects never share a colour: the later one takes the first free slot.
  const used = new Set<number>();
  const series: Series[] = top.map((r) => {
    let slot = slotOf.get(r.p.id) ?? 0;
    for (let i = 0; used.has(slot) && i < MAX_SERIES; i++) slot = (slot + 1) % MAX_SERIES;
    used.add(slot);
    return { key: r.p.id, label: r.p.name, slot, values: r.v };
  });
  if (rest.length) series.push({ key: 'other', label: `${rest.length} other project${rest.length === 1 ? '' : 's'}`, slot: -1, values: Array.from({ length: width }, (_, i) => rest.reduce((n, r) => n + r.v[i], 0)) });
  return series;
}

const one = (label: string, values: number[]): Series[] => [{ key: 'all', label, slot: 0, values }];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

const planned = (w?: WorkView) => !w?.progress?.incomplete && !!w?.features.some((f) => f.hasStatus);

export function compute(spec: WidgetSpec, ctx: MetricContext): { data: WidgetData; note: string } {
  if (spec.chart && spec.query) return computeChart(spec, ctx);
  if (spec.kind === 'query') return computeQuery(spec, ctx);
  const info = metricInfo(spec.metric!);
  const view = spec.view && info.views.includes(spec.view) ? spec.view : info.defaults.view;
  const group: GroupBy = spec.groupBy && info.groups.includes(spec.groupBy) ? spec.groupBy : (info.defaults.groupBy ?? 'none');
  const days = Math.min(90, Math.max(1, spec.days ?? info.defaults.days ?? 7));
  const limit = Math.min(50, Math.max(3, spec.limit ?? 12));
  const starts = dayStarts(ctx.now, days);
  const since = starts[0];
  const picked = new Set(ctx.projects.map((p) => p.id));
  const name = new Map(ctx.projects.map((p) => [p.id, p.name]));
  const many = ctx.projects.length > 1;

  switch (info.id) {
    case 'project_status': {
      const rows = ctx.projects.map((p) => {
        const open = p.branches.filter((b) => !b.isBase);
        // Ready is counted on evidence: idle and clean is not enough.
        const n = (st: string) => open.filter((b) => (st === 'ready' ? isReady(b) : b.state === st)).length;
        const working = p.working;
        const merged = p.landed.filter((l) => l.at >= since).length;
        const w = ctx.work.get(p.id);
        const v = planned(w) ? w!.velocity : undefined;
        const tickets = v && days <= v.tickets.length ? sum(v.tickets.slice(-days)) : undefined;
        const status = p.waiting > 0 ? 'Needs you' : working > 0 ? 'Moving' : n('ready') > 0 ? 'Ready to merge' : n('stalled') > 0 ? 'Stalled' : merged > 0 ? 'Landed, now quiet' : 'Quiet';
        return {
          _project: p.id,
          _tone: p.waiting > 0 ? 'warn' : working > 0 ? 'ok' : n('stalled') > 0 && !n('ready') ? 'risk' : '',
          project: p.name,
          status,
          waiting: p.waiting,
          working,
          ready: n('ready'),
          stalled: n('stalled'),
          merged,
          tickets: tickets ?? '—',
          left: v ? v.remaining.tickets : '—',
          ci: p.health === 'healthy' ? 'Green' : p.health === 'failing' ? 'Failing' : p.health === 'running' ? 'Running' : '—',
        };
      });
      return {
        data: {
          kind: 'table',
          columns: [
            { key: 'project', label: 'Project' },
            { key: 'status', label: 'Status' },
            { key: 'waiting', label: 'Waiting on you', align: 'r' },
            { key: 'working', label: 'Working', align: 'r' },
            { key: 'ready', label: 'Ready', align: 'r' },
            { key: 'stalled', label: 'Stalled', align: 'r' },
            { key: 'merged', label: `Landed locally · ${days}d`, align: 'r' },
            { key: 'tickets', label: `Tickets · ${days}d`, align: 'r' },
            { key: 'left', label: 'Left', align: 'r' },
            { key: 'ci', label: 'Base CI' },
          ],
          rows,
        },
        note: `Landings count branches in local history. Ticket totals require a complete tracker read for the selected period.`,
      };
    }

    case 'merged_per_day': {
      const per = new Map<string, number[]>();
      for (const p of ctx.projects) {
        const v = Array<number>(days).fill(0);
        for (const l of p.landed) {
          const i = l.at >= since ? dayIndex(starts, l.at) : -1;
          if (i >= 0) v[i]++;
        }
        per.set(p.id, v);
      }
      const series = group === 'project' && many ? byProject(ctx, per, days) : one('Landed locally', Array.from({ length: days }, (_, i) => sum([...per.values()].map((v) => v[i]))));
      return { data: present(view, starts.map(String), 'day', series, 'merged', 'local branch landings'), note: 'Local base history counts branches. One merge request can include several branches.' };
    }

    case 'tickets_per_day': {
      const span = Math.min(days, 30);
      const per = new Map<string, number[]>();
      const partial = ctx.projects.some(p => ctx.work.get(p.id)?.progress?.incomplete);
      if (partial) return { data: { kind: 'stat', value: '—', label: 'Tracker refresh incomplete' },
        note: 'Refresh the affected tracker to see a complete total.' };
      for (const p of ctx.projects) {
        const w = ctx.work.get(p.id);
        if (!planned(w)) continue;
        per.set(p.id, w!.velocity.tickets.slice(-span));
      }
      if (!per.size) return { data: { kind: 'stat', value: '—', label: 'No tracked tickets' },
        note: 'Connect a ticket source in Plan.' };
      const x = dayStarts(ctx.now, span).map(String);
      const series = group === 'project' && many ? byProject(ctx, per, span) : one('Tickets done', Array.from({ length: span }, (_, i) => sum([...per.values()].map((v) => v[i] ?? 0))));
      return { data: present(view, x, 'day', series, 'tickets', 'tickets done'), note: 'Tickets on the day the tracker marked them done, or the last commit naming them.' };
    }

    case 'threads_by_phase': {
      const threads = ctx.projects.flatMap((p) => (ctx.threads.get(p.id) ?? []).map((t) => ({ t, p })));
      const count = (pick: (x: (typeof threads)[number]) => boolean) => PHASES.map(([ph]) => threads.filter((x) => (x.t.status?.status === 'working' && !workingAt(x.t.status, ctx.now) ? 'unknown' : x.t.status?.status ?? 'unknown') === ph && pick(x)).length);
      const series: Series[] =
        group === 'tool'
          ? TOOLS.map(([id, label], i) => ({ key: id, label, slot: i, tool: id, values: count((x) => x.t.tool === id) })).filter((s) => sum(s.values) > 0)
          : group === 'project' && many
            ? byProject(ctx, new Map(ctx.projects.map((p) => [p.id, count((x) => x.p.id === p.id)])), PHASES.length)
            : one('Threads', count(() => true));
      return { data: present(view, PHASES.map(([, l]) => l), 'category', series.length ? series : one('Threads', count(() => true)), 'threads', 'threads being watched'), note: 'Threads active in the coordinator’s look-back, by where each stands right now.' };
    }

    case 'branches_by_state': {
      const count = (p: PickedProject) => STATES.map(([st]) => p.branches.filter((b) => !b.isBase && (st === 'ready' ? isReady(b) : b.state === st)).length);
      const series = group === 'project' && many ? byProject(ctx, new Map(ctx.projects.map((p) => [p.id, count(p)])), STATES.length) : one('Branches', STATES.map((_, i) => sum(ctx.projects.map((p) => count(p)[i]))));
      return { data: present(view, STATES.map(([, l]) => l), 'category', series, 'branches', 'open branches'), note: 'Open branches by state; merged and closed ones are left out.' };
    }

    case 'waiting_on_you':
    case 'messages_waiting': {
      const all = info.id === 'waiting_on_you';
      const list = ctx.home.needs
        .filter((x) => (all ? x.ask : x.type === 'message'))
        // Messages read for everything belong to no project; they show when the widget covers every project.
        .filter((x) => picked.has(x.projectId) || (!spec.place && !spec.fixedProjects && ctx.projects.length === ctx.all.length))
        .sort((a,b) => all && (a.blocking || b.blocking)
          ? Number(!!b.blocking)-Number(!!a.blocking) // Keep ranked items in Home order.
          : a.at-b.at);
      if (view === 'stat') return { data: { kind: 'stat', value: String(list.length), label: all ? 'waiting on you' : 'messages waiting', tone: list.length ? 'warn' : 'ok', foot: list[0] ? `first: ${list[0].title.slice(0, 60)}` : 'nothing right now' }, note: '' };
      return {
        data: {
          kind: 'table',
          columns: [
            { key: 'what', label: all ? 'Waiting on you' : 'Message' },
            { key: 'where', label: 'Where' },
            { key: 'at', label: 'Waiting', align: 'r' },
          ],
          rows: list.slice(0, limit).map((x) => ({
            _project: x.projectId,
            _url: x.url,
            _thread: x.threadId,
            _event: JSON.stringify([x.projectId,x.type,x.id,x.at]),
            _priority: x.blocking ? x.why : undefined,
            _tab: x.type === 'agent' ? 'coord' : 'inbox',
            what: x.title,
            where: [name.get(x.projectId) ?? x.project, x.type === 'agent' ? x.where : x.where, x.from].filter(Boolean).join(' · '),
            at: x.at,
          })),
          more: Math.max(0, list.length - limit),
        },
        note: all ? 'Questions and messages in review order.' : 'Inbox items that are open, oldest first.',
      };
    }

    case 'ready_to_merge':
    case 'stalled_branches': {
      const state = info.id === 'ready_to_merge' ? 'ready' : 'stalled';
      const list = ctx.home.branches.filter((b) => (state === 'ready' ? isReady(b) : b.state === state) && picked.has(b.projectId)).sort((a, b) => (state === 'stalled' ? a.lastActivityAt - b.lastActivityAt : b.lastActivityAt - a.lastActivityAt));
      if (view === 'stat') return { data: { kind: 'stat', value: String(list.length), label: state === 'ready' ? 'ready to merge' : 'stalled branches', tone: state === 'stalled' && list.length ? 'warn' : undefined }, note: '' };
      return {
        data: {
          kind: 'table',
          columns: [
            { key: 'branch', label: 'Branch' },
            ...(many ? [{ key: 'project', label: 'Project' }] : []),
            { key: 'ahead', label: 'Commits', align: 'r' as const },
            { key: 'at', label: 'Idle', align: 'r' as const },
          ],
          rows: list.slice(0, limit).map((b) => ({ _project: b.projectId, _branch: b.name, branch: b.name, project: b.project, ahead: b.ahead ?? '—', at: b.lastActivityAt })),
          more: Math.max(0, list.length - limit),
        },
        note: state === 'ready' ? 'Idle, clean branches the evidence backs: the thread finished, CI passes, it merges into base, and nothing in progress collides.' : 'Unmerged branches nothing has touched for days.',
      };
    }

    case 'busiest_threads': {
      const list = ctx.sessions
        .filter((s) => s.kind === 'main' && !!s.projectId && picked.has(s.projectId) && s.updatedAt >= since)
        .sort((a, b) => (b.stats?.turns ?? 0) - (a.stats?.turns ?? 0) || (b.stats?.tokens ?? 0) - (a.stats?.tokens ?? 0));
      return {
        data: {
          kind: 'table',
          columns: [
            { key: 'thread', label: 'Thread' },
            ...(many ? [{ key: 'project', label: 'Project' }] : []),
            { key: 'tool', label: 'Tool' },
            { key: 'model', label: 'Model' },
            { key: 'turns', label: 'Turns', align: 'r' as const },
            { key: 'at', label: 'Active', align: 'r' as const },
          ],
          rows: list.slice(0, limit).map((s) => ({
            _thread: s.id,
            thread: s.title,
            project: name.get(s.projectId!) ?? '',
            tool: s.tool,
            model: [s.model, s.effort].filter(Boolean).join(' · ') || '—',
            turns: s.stats?.turns ?? '—',
            at: s.updatedAt,
          })),
          more: Math.max(0, list.length - limit),
        },
        note: `Threads active in the last ${days} days, by the messages you sent in each (Claude threads; Codex and Cursor don’t record a count).`,
      };
    }
  }
}
