// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Branch, Project, Session } from '../types';
import { DATA_DIR, ensureDataDir, type Settings } from '../settings';
import { changedFiles, uniqueCommits } from '../git';
import { isOpen, isReady } from '../lifecycle';
import { DAY, git, pool, slugify } from '../util';
import { branchTicketIds, isTicketId, ticketIds, type FollowUp, type LedgerDoc, type TicketStatus } from './ledger';
import { criticalPath, targetHealth, targetHealthCohorts, waves, type Forecast, type ForecastCohort, type TargetHealth } from './forecast';
import { dayKey, firstRecorded, readHistory, recordDay, series, type Count, type Progress } from './progress';
import { collectTrackers, type TrackerConfig, type TrackerFeature, type TrackerRefresh, type TrackerStatus, type TrackerTicket } from './trackers';
import { conflicts, mergeTreeWorks, sandbox, simulate } from './integration';
import { shellQuote } from '../cleanup';
import { completionDays, forecastPopulation, hasRepositoryDates, populationOf, populationPace, ticketIdentity, type EstimateSummary, type PopulationPace } from './population';

/**
 * The planning layer: features (from the trackers in ./trackers, or made by
 * hand), the open branches that belong to each, how fast tickets get done, how
 * long the rest will take, and the order to merge what's ready.
 */

export type Lane = 'now' | 'next' | 'later' | 'parked' | 'done';
export const LANES: Lane[] = ['now', 'next', 'later', 'parked', 'done'];

export interface PlanFile {
  version: 1;
  /** Feature ids in your order; unlisted features follow by recent activity. */
  order: string[];
  /** `target` is a date you set (YYYY-MM-DD) that the feature's health is judged against. */
  features: Record<string, { lane?: Lane; dependsOn?: string[]; note?: string; target?: string }>;
  /** Features made by hand, for work that has no ledger. */
  custom: { id: string; title: string }[];
  /** Branch → feature id; '' keeps a branch out of every feature. */
  branches: Record<string, string>;
  /** Tracker id → its settings for this project (no secrets: those are in the Keychain). */
  trackers?: Record<string, TrackerConfig>;
}

export interface TicketView extends TrackerTicket {
  wave?: number;
  /** Unfinished tickets in other features this one waits on. */
  waitsOn?: string[];
}

export interface FeatureView {
  id: string;
  key: string;
  title: string;
  /** Tracker the feature comes from; 'plan' for the ones you made here. */
  tracker: string;
  area?: string;
  areaId?: string;
  groups?: TrackerFeature['groups'];
  capacityGroup?: string;
  dependencyLinksIncomplete?: boolean;
  scopeComplete?: boolean;
  historyComplete?: boolean;
  historyFrom?: number;
  warnings?: string[];
  doc?: string;
  url?: string;
  related?: TrackerFeature['related'];
  custom?: boolean;
  lane: Lane;
  laneAuto: boolean;
  status: 'active' | 'backlog' | 'done';
  hasStatus: boolean;
  tickets: TicketView[];
  counts: Record<TicketStatus, number> & { total: number; remaining: number };
  sp: { total: number; done: number; remaining: number };
  estimates?: EstimateSummary;
  branches: string[];
  branchMatches?: { branch: string; reason: string }[];
  /** Previously linked tips on the target, excluded from open work, forecasting and scheduling. */
  includedBranches?: string[];
  tools: string[];
  dependsOn: { id: string; why: 'plan' | 'tracker' | 'tickets' | 'stacked'; evidence?: string[] }[];
  unresolvedDependencies?: string[];
  ticketOrderUnresolved?: boolean;
  wave?: number;
  forecast?: Forecast & Pace;
  /** Why a date is withheld, rather than silently borrowing another team's pace. */
  forecastWhy?: string;
  /** Open review findings and deferrals in the ledger, by severity; the forecast leaves them out. */
  followUps?: { open: number; closed: number; bySeverity: Record<string, number> };
  criticalPath: string[];
  recommended?: string[];
  resume?: LedgerDoc['resume'];
  /** Branch the ledger names as where the work happens. */
  branchHint?: string;
  lastActivityAt: number;
  note?: string;
  /** Your target date (YYYY-MM-DD), and how likely the feature is to make it. */
  target?: string;
  health?: TargetHealth;
}

/** What a feature's forecast stands on: its own recent days it replays, and whether that pace is holding. */
export interface Pace {
  /** Tickets done over the replayed days. */
  done: number;
  days: number;
  /** Done in the later and the earlier half of those days. */
  recent: number;
  before: number;
  from?: number;
  capacityGroups?: number;
}

export interface MergeItem {
  branch: string;
  /** Local tip used for the suggestion. */
  head?: string;
  feature?: string;
  state: string;
  ahead?: number;
  behind?: number;
  files: number;
  overlaps: { branch: string; files: number }[];
  /** Branches that should land first. */
  after: string[];
  reasons: string[];
  /** Real merge results, when git can work them out (2.38 or newer). */
  check?: {
    /** Files that conflict when it merges into base as base is now. */
    base: string[];
    /** Other ready branches it truly conflicts with, and in which files. */
    pairs: { branch: string; files: string[] }[];
    /** Files that conflict when it is merged in this order, after the branches above it. */
    inOrder?: string[];
    /** The branches above it that touch those files. */
    inOrderWith?: string[];
  };
  /** Tickets this branch marks done that base doesn't have yet. */
  tickets: string[];
  lastActivityAt: number;
  tools: string[];
  /** For an idle, clean branch: whether the evidence backs merging it (see record/ready.ts). */
  evidence?: Branch['evidence'];
}

export interface Velocity {
  /** Local midnight of each of the last 30 days, oldest first. */
  days: number[];
  tickets: number[];
  sp: number[];
  commits: Record<string, number[]>;
  /** Tickets done per day over the last 28 full days: the forecast's input. */
  samples: number[];
  medianCycleDays?: number;
  done7: number;
  done30: number;
  sp7: number;
  sp30: number;
  /** Unfinished tickets in Now and Next. */
  remaining: { tickets: number; sp: number };
  forecast?: Forecast;
  forecastWhy?: string;
  estimates?: EstimateSummary;
  /** The actual selected-scope history behind samples, excluding today. */
  sample?: { days: number; completed: number; from?: number; scope: 'now-next'; unit: 'tickets' };
  remainingEstimates?: EstimateSummary;
  cohorts?: ForecastCohort[];
}

export interface MergePlan {
  ready: MergeItem[];
  inProgress: MergeItem[];
  stalled: MergeItem[];
  /** Whether conflicts were checked by really merging (in memory), not guessed from shared files. */
  checked: boolean;
  /** Base plus every ready branch, merged in order. */
  integration?: { clean: string[]; conflicted: string[]; carried: string[]; unchecked?: string[]; commands: string };
}

export interface WorkView {
  generatedAt: number;
  /** The local base used to calculate this plan, so a window can match an asynchronous result to its scan. */
  comparison?: { branch: string; head?: string };
  trackers: TrackerStatus[];
  features: FeatureView[];
  /** Open branches that belong to no feature. */
  unplanned: string[];
  merge: MergePlan;
  velocity: Velocity;
  /** Tickets done against tickets in scope, day by day. */
  progress: Progress;
  plan: PlanFile;
  durationMs: number;
}

// ---- Plan file ----

const planPath = (p: Project) => path.join(DATA_DIR, 'plans', `${p.slug}.json`);

export function readPlan(p: Project): PlanFile {
  try {
    const raw = JSON.parse(readFileSync(planPath(p), 'utf8'));
    return { version: 1, order: [], features: {}, custom: [], branches: {}, ...raw };
  } catch {
    return { version: 1, order: [], features: {}, custom: [], branches: {} };
  }
}

export function writePlan(p: Project, plan: PlanFile): void {
  ensureDataDir();
  writeFileSync(planPath(p), JSON.stringify(plan, null, 1));
}

// ---- History ----

interface History {
  commits: { sha: string; at: number; tool: string; subject: string }[];
}

const histCache = new Map<string, History>();

const toolOf = (trailers: string) =>
  /claude/i.test(trailers) ? 'claude' : /cursor/i.test(trailers) ? 'cursor' : /codex|openai|chatgpt/i.test(trailers) ? 'codex' : 'other';

async function history(root: string, baseSha: string, heads: string[]): Promise<History> {
  const key = [baseSha, ...[...new Set(heads)].sort()].join(',');
  const hit = histCache.get(key);
  if (hit) return hit;
  const since = '--since=60.days';
  const all = await git(root, ['log', since, '--format=%H%x1f%ct%x1f%s%x1f%(trailers:key=Co-Authored-By,valueonly,separator=%x2c)%x1e', baseSha, ...new Set(heads)], 60_000);
  const rows = (s: string) =>
    s
      .split('\x1e')
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => r.split('\x1f'));
  const h: History = {
    commits: rows(all.stdout).map(([sha, ct, subject, tr]) => ({ sha, at: Number(ct) * 1000, subject, tool: toolOf(tr ?? '') })),
  };
  if (histCache.size > 20) histCache.clear();
  histCache.set(key, h);
  return h;
}

// ---- Assembly ----

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

function dayIndex(t: number, today0: number, n: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return n - 1 - Math.round((today0 - d.getTime()) / DAY);
}

export async function buildWork(project: Project, sessions: Map<string, Session>, settings: Settings, now?: number, refresh: TrackerRefresh = false): Promise<WorkView> {
  const t0 = Date.now();
  const plan = readPlan(project);
  const baseBranch = project.branches.find((b) => b.isBase);
  const baseSha = baseBranch?.head ?? '';
  const open = project.branches.filter((b) => isOpen(b));

  const [tracked, hist] = await Promise.all([
    collectTrackers({ project, baseSha, open, settings }, plan.trackers, refresh),
    baseSha ? history(project.root, baseSha, open.map((b) => b.head!).filter(Boolean)) : Promise.resolve<History>({ commits: [] }),
  ]);
  // A completion observed during a source read belongs in today's history too.
  now ??= Date.now();

  const openInTracker = new Set<string>();
  const liveStatus = new Set<string>();
  // Commit mentions identify repository activity. Only repository-ledger rows use them to infer dates.
  const known = new Map<string, TicketView>();
  const identitiesByKey = new Map<string, Set<string>>();
  for (const f of tracked.features) for (const t of f.tickets) {
    const identities = identitiesByKey.get(t.id) ?? new Set<string>();
    identities.add(ticketIdentity(f.tracker, t));
    identitiesByKey.set(t.id, identities);
  }
  for (const { tickets } of tracked.features) for (const t of tickets) if (!known.has(t.id)) known.set(t.id, t);
  const shaAt = new Map(hist.commits.map((c) => [c.sha.slice(0, 7), c.at]));
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  for (const c of hist.commits) {
    for (const id of new Set(ticketIds(c.subject))) {
      if (!known.has(id) || identitiesByKey.get(id)?.size !== 1) continue;
      first.set(id, Math.min(first.get(id) ?? Infinity, c.at));
      last.set(id, Math.max(last.get(id) ?? 0, c.at));
    }
  }
  const cycles: number[] = [];
  for (const { tracker, tickets } of tracked.features) {
    for (const t of tickets) {
      if (!hasRepositoryDates(tracker, t)) continue;
      t.startedAt ??= first.get(t.id);
      if (t.status === 'done') t.doneAt ??= (t.commit && shaAt.get(t.commit.slice(0, 7))) || last.get(t.id);
    }
  }
  for (const { ticket: t } of populationOf(tracked.features).items) {
    if (t.status === 'done' && Number.isFinite(t.doneAt) && Number.isFinite(t.startedAt) && t.doneAt! <= now && t.doneAt! > t.startedAt!) cycles.push((t.doneAt! - t.startedAt!) / DAY);
  }

  // Features: everything the trackers found, plus the ones you made.
  const features: FeatureView[] = [];
  const featureOfTicket = new Map<string, FeatureView>();
  const ambiguousKeys = new Set<string>();
  const trackerDeps = new Map<string, string[]>();
  for (const tf of tracked.features) {
    const f = blankFeature(tf.id, tf.key, tf.title, tf.tracker);
    Object.assign(f, {
      area: tf.area,
      areaId: tf.areaId,
      groups: tf.groups,
      capacityGroup: tf.capacityGroup,
      dependencyLinksIncomplete: tf.dependencyLinksIncomplete,
      scopeComplete: tf.scopeComplete === false || tracked.status.some((s) => s.id === tf.tracker && !!s.error) ? false : tf.scopeComplete,
      historyComplete: tf.historyComplete,
      historyFrom: tf.historyFrom,
      warnings: tf.warnings,
      doc: tf.doc,
      url: tf.url,
      related: tf.related?.length ? tf.related : undefined,
      tickets: tf.tickets,
      hasStatus: tf.hasStatus,
      recommended: tf.recommended,
      resume: tf.resume,
      branchHint: tf.branchHint,
      lastActivityAt: tf.updatedAt ?? 0,
      followUps: tf.followUps?.length ? followUpCounts(tf.followUps) : undefined,
    });
    if (tf.open) openInTracker.add(f.id);
    if (tf.liveStatus) liveStatus.add(f.id);
    if (tf.dependsOn?.length) trackerDeps.set(f.id, tf.dependsOn);
    features.push(f);
    // An epic's own key (AE-12) names the feature, like its tickets do.
    const keys = f.tickets.map(t => t.id);
    if (isTicketId(f.key)) keys.push(f.key);
    for (const key of keys) {
      if (ambiguousKeys.has(key)) continue;
      const prior = featureOfTicket.get(key);
      if (prior && prior !== f) { featureOfTicket.delete(key); ambiguousKeys.add(key); }
      else featureOfTicket.set(key, f);
    }
  }
  for (const c of plan.custom) features.push({ ...blankFeature(c.id, slugify(c.title).toUpperCase().slice(0, 10), c.title, 'plan'), custom: true });
  const byId = new Map(features.map((f) => [f.id, f]));

  // Which feature each open branch belongs to.
  const branchFeature = new Map<string, FeatureView>();
  for (const b of project.branches) {
    if (b.isBase || !b.exists || b.detached || b.state !== 'merged' || b.ahead !== 0 || b.noCommits) continue;
    // Never attach historical branches just because a title or a conversation sounds similar.
    const explicit = Object.hasOwn(plan.branches,b.name);
    const named = features.filter(f => f.branchHint === b.name);
    const keyed = new Set(branchTicketIds(b.name).map(id=>featureOfTicket.get(id)).filter(Boolean));
    const f = explicit ? byId.get(plan.branches[b.name]) : named.length ? (named.length === 1 ? named[0] : undefined)
      : keyed.size === 1 ? [...keyed][0] : undefined;
    if (f) (f.includedBranches ??= []).push(b.name);
  }
  for (const b of open) {
    const match = featureForBranch(b, features, featureOfTicket, plan, sessions);
    if (match) {
      const {feature: f, reason} = match;
      (f.branchMatches ??= []).push({branch: b.name, reason});
      branchFeature.set(b.name, f);
      f.branches.push(b.name);
      for (const t of b.tools) if (!f.tools.includes(t)) f.tools.push(t);
      f.lastActivityAt = Math.max(f.lastActivityAt, b.lastActivityAt);
    }
  }

  // Current sprint membership is a planning commitment, including work
  // still To Do. It does not tell us that somebody has started the issue.
  const rollingSprint = tracked.status.some(s => s.enabled && s.id === 'jira' && s.config.periods === 'current');
  // Per-feature numbers, status and lane.
  for (const f of features) {
    const population = populationOf([f]);
    f.counts = population.counts;
    f.estimates = population.estimates;
    f.sp = { total: population.estimates.total ?? 0, done: population.estimates.done ?? 0, remaining: population.estimates.remaining ?? 0 };
    for (const t of f.tickets) f.lastActivityAt = Math.max(f.lastActivityAt, last.get(t.id) ?? 0);
    const remaining = population.items.map((i) => i.ticket as TicketView).filter((t) => t.status !== 'done' && t.status !== 'dropped');
    // Stalled branches alone don't make a feature current; recent work does.
    const moving = f.branches.some((n) => open.find((b) => b.name === n)?.state !== 'stalled');
    const recent = liveStatus.has(f.id) ? f.tickets.some((t) => t.status === 'active' || t.status === 'review') : now - f.lastActivityAt < 14 * DAY;
    f.status = moving || (recent && f.counts.remaining) ? 'active' : f.counts.remaining || f.custom || openInTracker.has(f.id) ? 'backlog' : 'done';
    const p = plan.features[f.id];
    const inSprint = f.tracker === 'jira' && f.scopeComplete !== false && remaining.some(t =>
      rollingSprint || t.jiraSprints?.some(s => s.state === 'active'));
    f.lane = p?.lane ?? (inSprint || f.status === 'active' ? 'now' : f.status === 'done' ? 'done' : 'later');
    f.laneAuto = !p?.lane;
    f.note = p?.note;
    f.target = /^\d{4}-\d{2}-\d{2}$/.test(p?.target ?? '') ? p!.target : undefined;

    // Ticket order inside the feature.
    const rem = new Set(remaining.map((t) => t.id));
    const lv = waves(remaining.map((t) => ({ id: t.id, depends: t.depends.filter((d) => rem.has(d)) })));
    for (const t of remaining) {
      t.wave = lv.get(t.id);
    }
    if (lv.size < remaining.length) f.ticketOrderUnresolved = true;
    f.criticalPath = criticalPath(remaining.map((t) => ({ id: t.id, depends: t.depends.filter((d) => rem.has(d)) })));
  }

  // Feature dependencies: yours, implied by tickets, implied by stacked branches.
  const stacked = await stackEdges(project, baseSha, open);
  // A Jira issue and a Linear issue can share the same display key. Resolve relations
  // inside the source that reported them, including a ledger's verified remote mirror.
  const owners = new Map<string, { feature: FeatureView; ticket?: TicketView } | null>();
  for (const feature of features) {
    const remember = (id: string, ticket?: TicketView) => {
      const key = JSON.stringify([feature.tracker, id]);
      const prior = owners.get(key);
      if (prior === undefined || prior?.feature === feature) owners.set(key, { feature, ticket });
      else owners.set(key, null);
    };
    if (isTicketId(feature.key)) remember(feature.key);
    for (const ticket of feature.tickets) remember(ticket.id, ticket);
  }
  for (const f of features) {
    const missing = new Set<string>();
    const add = (id: string, why: FeatureView['dependsOn'][number]['why'], detail: string) => {
      if (id === f.id) return;
      if (!byId.has(id)) { missing.add(id); return; }
      let edge = f.dependsOn.find(d => d.id === id);
      if (!edge) { edge = { id, why, evidence: [] }; f.dependsOn.push(edge); }
      if (edge.evidence!.length < 12 && !edge.evidence!.includes(detail)) edge.evidence!.push(detail);
    };
    for (const id of plan.features[f.id]?.dependsOn ?? []) add(id, 'plan', 'Added in the project plan');
    for (const id of trackerDeps.get(f.id) ?? []) {
      const linked = owners.get(JSON.stringify([f.tracker, id.replace(/^jira:/, '')]));
      if (linked?.ticket && ['done', 'dropped'].includes(linked.ticket.status)) continue;
      add(byId.has(id) ? id : linked?.feature.id ?? id, 'tracker', `${f.key} depends on ${id.replace(/^jira:/, '')} in ${f.tracker}`);
    }
    for (const t of f.tickets) {
      if (t.status === 'done' || t.status === 'dropped') continue;
      for (const ref of t.depends) {
        const own = owners.get(JSON.stringify([f.tracker, ref]));
        const remote = t.statusSource ? owners.get(JSON.stringify([t.statusSource, ref])) : undefined;
        // A mirrored ledger can carry both local and remote relations. A reused key with
        // conflicting identities cannot establish which feature is waiting on which.
        const clash = own && remote && own.feature !== remote.feature && (!own.ticket?.canonicalId || own.ticket.canonicalId !== remote.ticket?.canonicalId);
        const target = clash || own === null || remote === null ? undefined : own ?? remote;
        if (!target) { missing.add(ref); continue; }
        if (target.feature === f || (target.ticket ? ['done', 'dropped'].includes(target.ticket.status) : target.feature.status === 'done')) continue;
        (t.waitsOn ??= []).push(ref);
        add(target.feature.id, 'tickets', `${t.id} depends on ${ref}`);
      }
    }
    for (const b of f.branches) for (const under of stacked.get(b) ?? []) {
      const g = branchFeature.get(under);
      if (g) add(g.id, 'stacked', `Git · ${b} contains the head of ${under}`);
    }
    if (missing.size) f.unresolvedDependencies = [...missing].sort();
  }
  const planned = features.filter((f) => f.lane === 'now' || f.lane === 'next');
  const plannedIds = new Set(planned.map((f) => f.id));
  const fw = waves(planned.map((f) => ({ id: f.id, depends: f.dependsOn.map((d) => d.id).filter((id) => plannedIds.has(id) && byId.get(id)!.status !== 'done') })));
  for (const f of planned) f.wave = fw.get(f.id);

  // Velocity.
  const N = 30;
  const today0 = new Date(now).setHours(0, 0, 0, 0);
  const vel: Velocity = {
    days: Array.from({ length: N }, (_, i) => { const day = new Date(today0); day.setDate(day.getDate() - (N - 1 - i)); return day.getTime(); }),
    tickets: Array(N).fill(0),
    sp: Array(N).fill(0),
    commits: {},
    samples: [],
    medianCycleDays: median(cycles),
    done7: 0,
    done30: 0,
    sp7: 0,
    sp30: 0,
    remaining: { tickets: 0, sp: 0 },
  };
  const allPopulation = populationOf(features.filter((f) => f.hasStatus));
  vel.tickets = completionDays(allPopulation, vel.days, now);
  vel.estimates = allPopulation.estimates;
  if (allPopulation.estimates.complete) for (const { ticket: t } of allPopulation.items) {
    if (t.status !== 'done' || !t.doneAt || !Number.isFinite(t.doneAt) || t.doneAt > now) continue;
    const i = dayIndex(t.doneAt, today0, N);
    if (i >= 0 && i < N) vel.sp[i] += t.sp ?? 0;
  }
  for (const c of hist.commits) {
    const i = dayIndex(c.at, today0, N);
    if (i < 0 || i >= N) continue;
    (vel.commits[c.tool] ??= Array(N).fill(0))[i]++;
  }
  const sum = (xs: number[], from: number) => xs.slice(from).reduce((a, b) => a + b, 0);
  Object.assign(vel, {
    done7: sum(vel.tickets, N - 7),
    done30: sum(vel.tickets, 0),
    sp7: sum(vel.sp, N - 7),
    sp30: sum(vel.sp, 0),
  });
  const planPace = populationPace(planned, vel.days, now);
  vel.samples = planPace.samples;
  vel.cohorts = planPace.cohorts;
  vel.remaining = { tickets: planPace.population.counts.remaining, sp: planPace.population.estimates.remaining ?? 0 };
  vel.remainingEstimates = planPace.population.estimates;
  vel.sample = { days: planPace.days, completed: planPace.completed, from: planPace.from, scope: 'now-next', unit: 'tickets' };
  const failedSource = tracked.status.find((s) => s.enabled && (s.error || s.complete === false));
  const unfinishedDependency = (id: string) => { const dependency = byId.get(id); return dependency && (dependency.counts.remaining > 0 || (!dependency.hasStatus && dependency.lane !== 'done')); };
  const outside = planned.filter((f) => f.counts.remaining > 0 || (!f.hasStatus && f.lane !== 'done')).flatMap((f) => f.dependsOn).find((d) => !plannedIds.has(d.id) && unfinishedDependency(d.id));
  const unresolved = planned.some(f => f.counts.remaining > 0 && (f.unresolvedDependencies?.length || f.dependencyLinksIncomplete || f.ticketOrderUnresolved || f.wave === undefined));
  vel.forecastWhy = unresolved ? 'An unresolved dependency or circular order makes the plan completion date uncertain.' : failedSource ? `${failedSource.label} returned incomplete or stale data. No complete plan forecast is available.` : outside ? `Now and Next depend on unfinished work outside this scope (${byId.get(outside.id)!.title}). Its delay is not included, so no completion date is available.` : planPace.reason;
  if (!vel.forecastWhy) {
    vel.forecast = forecastPopulation(planPace);
    if (!vel.forecast) vel.forecastWhy = 'The simulated completion range extends beyond the supported horizon. No finite date is reliable.';
  }
  const paces = new Map<string, PopulationPace>();
  for (const f of features) {
    if (f.lane === 'done') continue;
    const pace = populationPace([f], vel.days, now);
    const blocker = f.dependsOn.find((d) => unfinishedDependency(d.id));
    f.forecastWhy = f.dependencyLinksIncomplete ? 'Some dependency links were unavailable in the tracker response.' : f.ticketOrderUnresolved ? 'Open tickets have a circular dependency. Review their order before relying on a date.' : f.unresolvedDependencies?.length ? 'A linked dependency could not be resolved in the current tracker scope.' : blocker ? `Waiting on unfinished work (${byId.get(blocker.id)!.title}). Its own past pace does not establish when this work can finish.` : pace.reason;
    if (f.forecastWhy || !f.counts.remaining) continue;
    const own = pace.samples;
    paces.set(f.id, pace);
    const fc = forecastPopulation(pace);
    const half = Math.floor(own.length / 2);
    if (fc) f.forecast = { ...fc, done: sum(own, 0), days: own.length, recent: sum(own, own.length - half), before: sum(own.slice(0, half), 0), from: pace.from, capacityGroups: pace.cohorts?.length ?? 1 };
    else f.forecastWhy = 'The simulated completion range extends beyond the supported horizon. No finite date is reliable.';
  }
  // Health against your target, from the same pace as the forecast.
  for (const f of features) {
    if (!f.target || !f.hasStatus || f.lane === 'done') continue;
    const [y, m, d] = f.target.split('-').map(Number);
    const daysLeft = Math.round((new Date(y, m - 1, d).getTime() - today0) / DAY);
    const pace = paces.get(f.id);
    f.health = pace?.cohorts?.length ? targetHealthCohorts(pace.cohorts, daysLeft) : targetHealth(f.counts.remaining, pace?.samples, daysLeft);
    if ((daysLeft >= 0 || f.scopeComplete === false) && f.forecastWhy) f.health = { state: 'unknown', why: f.forecastWhy };
  }

  // Order: your order first, then Now/Next by wave, then recent activity.
  const laneRank = (l: Lane) => LANES.indexOf(l);
  const pos = new Map(plan.order.map((id, i) => [id, i]));
  features.sort(
    (a, b) =>
      laneRank(a.lane) - laneRank(b.lane) ||
      (pos.get(a.id) ?? 1e6) - (pos.get(b.id) ?? 1e6) ||
      (a.wave ?? 99) - (b.wave ?? 99) ||
      b.lastActivityAt - a.lastActivityAt,
  );

  const merge = await mergeOrder(project, baseSha, open, branchFeature, stacked, features);
  return {
    generatedAt: now,
    comparison: { branch: project.baseBranch, head: baseBranch?.head },
    trackers: tracked.status,
    features,
    unplanned: open.filter((b) => !branchFeature.has(b.name)).map((b) => b.name),
    merge,
    velocity: vel,
    progress: trackProgress(project, features, vel.days, now, !!failedSource),
    plan,
    durationMs: Date.now() - t0,
  };
}

/** Record today's done and scope, and return them with what came before, over the velocity window. */
function trackProgress(project: Project, features: FeatureView[], days: number[], now: number, incomplete: boolean): Progress {
  if (incomplete) {
    const history = readHistory(project);
    const today = dayKey(now);
    const day = Object.keys(history.days).filter((key) => key <= today).sort().at(-1);
    const last = day ? { day, all: history.days[day].all, planned: history.days[day].planned } : undefined;
    return { all: [], planned: [], incomplete: { last } };
  }
  const counted = features.filter((f) => f.hasStatus);
  const planned = counted.filter((f) => f.lane === 'now' || f.lane === 'next');
  const count = (fs: FeatureView[]): Count => { const p = populationOf(fs); return [p.counts.done, p.counts.total - p.counts.dropped]; };
  const doneAts = (fs: FeatureView[]) => populationOf(fs).items.filter(({ ticket: t }) => t.status === 'done' && Number.isFinite(t.doneAt) && t.doneAt! > 0 && t.doneAt! <= now).map(({ ticket: t }) => t.doneAt!);
  const all = count(counted);
  const plannedCount = count(planned);
  const h = recordDay(project, now, { all, planned: plannedCount, features: Object.fromEntries(counted.map((f) => [f.id, count([f])])) });
  return {
    all: series(days, all[0], doneAts(counted), (r) => r.all, h),
    planned: series(days, plannedCount[0], doneAts(planned), (r) => r.planned, h),
    since: firstRecorded(h),
  };
}

function followUpCounts(items: FollowUp[]): FeatureView['followUps'] {
  const out = { open: 0, closed: 0, bySeverity: {} as Record<string, number> };
  for (const f of items) {
    if (f.status === 'done' || f.status === 'dropped') {
      out.closed++;
      continue;
    }
    out.open++;
    const sev = f.severity ?? 'unrated';
    out.bySeverity[sev] = (out.bySeverity[sev] ?? 0) + 1;
  }
  return out;
}

function blankFeature(id: string, key: string, title: string, tracker: string): FeatureView {
  return {
    id,
    key,
    title,
    tracker,
    lane: 'later',
    laneAuto: true,
    status: 'backlog',
    hasStatus: true,
    tickets: [],
    counts: { todo: 0, active: 0, review: 0, blocked: 0, done: 0, dropped: 0, total: 0, remaining: 0 },
    sp: { total: 0, done: 0, remaining: 0 },
    branches: [],
    tools: [],
    dependsOn: [],
    criticalPath: [],
    lastActivityAt: 0,
  };
}

function featureForBranch(b: Branch, features: FeatureView[], featureOfTicket: Map<string, FeatureView>, plan: PlanFile, sessions: Map<string, Session>): { feature: FeatureView; reason: string } | undefined {
  if (Object.hasOwn(plan.branches, b.name)) {
    const feature = features.find(f => f.id === plan.branches[b.name]);
    return feature && { feature, reason: 'Mapped explicitly in Plan' };
  }
  const hinted = features.find((f) => f.branchHint === b.name);
  if (hinted) return { feature: hinted, reason: 'The tracker names this branch' };
  const byTicket = branchTicketIds(b.name).map((id) => featureOfTicket.get(id)).find(Boolean);
  if (byTicket) return { feature: byTicket, reason: 'Matched a ticket key in the branch name' };
  const name = b.name.toLowerCase();
  const tokens = new Set(name.split(/[/_.\-\s]+/));
  const scored = features
    .map((f) => {
      const slug = slugify(f.title);
      const score = (f.key.length >= 2 && tokens.has(f.key.toLowerCase()) ? 2 : 0) + (slug.includes('-') && name.includes(slug) ? 3 : 0);
      return { f, score };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || Number(y.f.status === 'active') - Number(x.f.status === 'active') || y.f.key.length - x.f.key.length);
  if (scored[0] && scored[0].score > (scored[1]?.score ?? 0)) return { feature: scored[0].f, reason: 'Inferred from words in the branch name' };
  // Fall back to ticket ids the branch's sessions talk about.
  const votes = new Map<FeatureView, number>();
  for (const id of b.sessionIds) {
    const s = sessions.get(id);
    if (!s || s.kind !== 'main') continue;
    for (const t of ticketIds(`${s.title} ${s.firstPrompt ?? ''}`)) {
      const f = featureOfTicket.get(t);
      if (f) votes.set(f, (votes.get(f) ?? 0) + 1);
    }
  }
  const ranked = [...votes].sort((a, c) => c[1] - a[1]);
  const feature = ranked[0] && ranked[0][1] > (ranked[1]?.[1] ?? 0) ? ranked[0][0] : undefined;
  return feature && { feature, reason: 'Inferred from ticket mentions in chats on this branch' };
}

/** For each open branch, the open branches it is built on top of. */
async function stackEdges(project: Project, baseSha: string, open: Branch[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const withWork = open.filter((b) => b.head && (b.ahead ?? 0) > 0 && !b.detached);
  if (!baseSha || withWork.length < 2) return out;
  const sets = new Map<string, Set<string>>();
  await pool(withWork, 8, async (b) => {
    sets.set(b.name, await uniqueCommits(project.root, baseSha, b.head!));
  });
  for (const b of withWork) {
    const mine = sets.get(b.name)!;
    const under = withWork.filter((a) => a !== b && a.head !== b.head && mine.has(a.head!)).map((a) => a.name);
    if (under.length) out.set(b.name, under);
  }
  return out;
}

const files_ = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const listFiles = (files: string[]) => `${files_(files.length)} (${files.slice(0, 3).map((f) => path.basename(f)).join(', ')}${files.length > 3 ? ', …' : ''})`;

async function mergeOrder(
  project: Project,
  baseSha: string,
  open: Branch[],
  branchFeature: Map<string, FeatureView>,
  stacked: Map<string, string[]>,
  features: FeatureView[],
): Promise<MergePlan> {
  const cands = open.filter((b) => b.head && (b.ahead ?? 0) > 0);
  const files = new Map<string, Set<string>>();
  if (baseSha) {
    await pool(cands, 8, async (b) => {
      files.set(b.name, new Set(await changedFiles(project.root, baseSha, b.head!)));
    });
  }
  const featIdx = new Map(features.map((f, i) => [f.id, i]));
  const ticketOn = new Map<string, TicketView>();
  for (const f of features) for (const t of f.tickets) ticketOn.set(t.id, t);
  const item = (b: Branch): MergeItem => {
    const mine = files.get(b.name) ?? new Set<string>();
    const overlaps = cands
      .filter((o) => o !== b)
      .map((o) => {
        let n = 0;
        for (const f of files.get(o.name) ?? []) if (mine.has(f)) n++;
        return { branch: o.name, files: n };
      })
      .filter((o) => o.files > 0)
      .sort((x, y) => y.files - x.files)
      .slice(0, 4);
    const f = branchFeature.get(b.name);
    return {
      branch: b.name,
      head: b.head,
      feature: f?.id,
      state: b.state,
      ahead: b.ahead,
      behind: b.behind,
      files: mine.size,
      overlaps,
      after: [],
      reasons: [],
      tickets: f ? f.tickets.filter((t) => t.aheadOn === b.name && t.status === 'done').map((t) => t.id) : [],
      lastActivityAt: b.lastActivityAt,
      tools: b.tools,
      evidence: b.evidence,
    };
  };

  const ready = cands.filter(isReady).map(item);
  const inProgress = cands.filter((b) => b.state === 'working' || b.state === 'active' || (b.state === 'ready' && !isReady(b))).map(item);
  const readyNames = new Set(ready.map((r) => r.branch));
  const head = new Map(cands.map((b) => [b.name, b.head!]));
  const base = project.baseBranch;

  // Real conflicts, merged in memory: with base as it is now, and between ready branches that share files.
  const sb = baseSha && project.commonDir && (await mergeTreeWorks()) ? await sandbox(project.commonDir, baseSha) : undefined;
  try {
    if (sb) {
      const recent = [...ready, ...[...inProgress].sort((a, b) => b.lastActivityAt - a.lastActivityAt).slice(0, 40)];
      await pool(recent, 4, async (r) => {
        const base = await conflicts(sb, baseSha, head.get(r.branch)!);
        if (base) r.check = { base, pairs: [] };
      });
      const pairs = ready.flatMap((a, i) => ready.slice(i + 1).filter((b) => a.overlaps.some((o) => o.branch === b.branch)).map((b) => [a, b] as const)).slice(0, 150);
      await pool(pairs, 4, async ([a, b]) => {
        if (!a.check || !b.check) return;
        const c = await conflicts(sb, head.get(a.branch)!, head.get(b.branch)!);
        if (!c?.length) return;
        a.check.pairs.push({ branch: b.branch, files: c });
        b.check.pairs.push({ branch: a.branch, files: c });
      });
    }

    // What must land first: branches this one is built on, features its feature depends on, and
    // tickets it finishes that need tickets only another branch has done.
    for (const r of ready) {
      const needs = (o: string, why: string) => {
        if (o === r.branch || r.after.includes(o)) return;
        r.after.push(o);
        r.reasons.push(why);
      };
      for (const under of stacked.get(r.branch) ?? []) needs(under, `Built on top of ${under}`);
      const f = r.feature ? features.find((x) => x.id === r.feature) : undefined;
      for (const d of f?.dependsOn ?? []) {
        for (const o of ready) if (o.feature === d.id) needs(o.branch, `${f!.key} depends on ${features.find((x) => x.id === d.id)?.key ?? d.id}`);
      }
      const mine = new Set([...r.tickets, ...branchTicketIds(r.branch)]);
      for (const id of mine) {
        for (const dep of ticketOn.get(id)?.depends ?? []) {
          const d = ticketOn.get(dep);
          if (!d || mine.has(dep)) continue;
          if (d.aheadOn && readyNames.has(d.aheadOn)) needs(d.aheadOn, `${id} needs ${dep}, which is done on ${d.aheadOn}`);
          else if (d.aheadOn && !r.reasons.some((x) => x.includes(` ${dep} `))) r.reasons.push(`${id} needs ${dep}, which is only done on ${d.aheadOn} (not ready yet)`);
        }
      }
      if (r.check?.base.length) r.reasons.push(`Conflicts with ${base} in ${listFiles(r.check.base)}: update it with ${base} first`);
      const pair = r.check?.pairs.sort((x, y) => y.files.length - x.files.length)[0];
      if (pair) r.reasons.push(`Conflicts with ${pair.branch} in ${listFiles(pair.files)}: whichever lands second resolves them${r.check!.pairs.length > 1 ? ` (and ${r.check!.pairs.length - 1} more branch${r.check!.pairs.length > 2 ? 'es' : ''})` : ''}`);
      const top = r.overlaps.find((o) => readyNames.has(o.branch));
      if (top && !r.check) r.reasons.push(`Touches ${top.files} of the same files as ${top.branch}: merge one, then update the other`);
    }
    for (const r of inProgress) if (r.check?.base.length) r.reasons.push(`Conflicts with ${base} in ${listFiles(r.check.base)}`);

    // Order: dependencies first; then what merges cleanly into base; your feature order; fewest
    // conflicts with the others (or shared files, unchecked); longest waiting.
    const rank = (r: MergeItem) => (r.feature ? featIdx.get(r.feature) ?? 1e6 : 1e6);
    const stuck = (r: MergeItem) => (r.check?.base.length ? 1 : 0);
    const tangled = (r: MergeItem) => (r.check ? r.check.pairs.length : r.overlaps.length);
    const pending = [...ready].sort((a, b) => stuck(a) - stuck(b) || rank(a) - rank(b) || tangled(a) - tangled(b) || a.lastActivityAt - b.lastActivityAt);
    const ordered: MergeItem[] = [];
    const placed = new Set<string>();
    while (pending.length) {
      const i = pending.findIndex((r) => r.after.every((a) => placed.has(a) || !readyNames.has(a)));
      const next = pending.splice(i >= 0 ? i : 0, 1)[0];
      ordered.push(next);
      placed.add(next.branch);
    }

    // Build the integration in that order, as you would by hand.
    let integration: MergePlan['integration'];
    if (sb && ordered.length) {
      const sim = await simulate(sb, baseSha, ordered.map((r) => ({ branch: r.branch, head: head.get(r.branch)! })));
      const clean: string[] = [];
      const conflicted: string[] = [];
      const carried: string[] = [];
      const unchecked: string[] = [];
      for (const r of ordered) {
        const res = sim.get(r.branch);
        if (!res) { unchecked.push(r.branch); continue; }
        if (!res.files.length) {
          clean.push(r.branch);
          continue;
        }
        // A branch built on top of this one that merges cleanly brings its commits in already.
        const carrier = ordered.find((o) => o !== r && (stacked.get(o.branch) ?? []).includes(r.branch) && sim.get(o.branch)?.files.length === 0);
        if (carrier) {
          carried.push(r.branch);
          r.reasons.push(`${carrier.branch} is built on top of it and merges cleanly, so merging that brings this in`);
          continue;
        }
        conflicted.push(r.branch);
        if (r.check?.base.length) continue;
        const touched = new Set(res.files);
        const by = clean.filter((c) => [...(files.get(c) ?? [])].some((f) => touched.has(f)));
        if (r.check) { r.check.inOrder = res.files; r.check.inOrderWith = by; }
        r.reasons.push(`In this order it conflicts${by.length ? ` after ${by.join(', ')}` : ''} in ${listFiles(res.files)}`);
      }
      const day = new Date().toISOString().slice(0, 10);
      const wt = path.join(path.dirname(project.root), `${path.basename(project.root)}-integration`);
      const q = shellQuote;
      integration = {
        clean,
        conflicted,
        carried, unchecked,
        commands: [
          `# ${base} + ${clean.length} ready branch${clean.length === 1 ? '' : 'es'}, in merge order, in a new checkout`,
          `git -C ${q(project.root)} worktree add -b ${q(`integration/${day}`)} ${q(wt)} ${q(baseSha)}`,
          ...clean.map((b) => `git -C ${q(wt)} merge --no-ff --no-edit ${q(head.get(b)!)}`),
          ...(carried.length ? [`# Comes in with a branch built on top of it: ${carried.join(', ')}`] : []),
          ...(conflicted.length ? [`# Left out, they conflict in this order: ${conflicted.join(', ')}`] : []),
        ].join('\n'),
      };
    }

    const byRecent = (a: MergeItem, b: MergeItem) => b.lastActivityAt - a.lastActivityAt;
    return {
      ready: ordered,
      inProgress: inProgress.sort(byRecent),
      stalled: cands.filter((b) => b.state === 'stalled').map(item).sort(byRecent),
      checked: !!sb,
      integration,
    };
  } finally {
    await sb?.done();
  }
}
