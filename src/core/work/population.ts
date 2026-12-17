// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TicketStatus } from './ledger';
import type { TrackerTicket } from './trackers/types';
import { forecastCohorts, forecastDays, type Forecast, type ForecastCohort } from './forecast';

/** Shared by server totals and group views. This file must remain free of Node imports. */
export interface PopulationFeature {
  id: string;
  tracker: string;
  tickets: TrackerTicket[];
  hasStatus: boolean;
  capacityGroup?: string;
  scopeComplete?: boolean;
  historyComplete?: boolean;
  historyFrom?: number;
  warnings?: string[];
}

export interface EstimateSummary {
  /** Missing estimates remain missing; they are never silently treated as zero work. */
  total?: number;
  done?: number;
  remaining?: number;
  unit?: string;
  units: string[];
  known: number;
  missing: number;
  mixed: boolean;
  complete: boolean;
}

export interface PopulationItem {
  identity: string;
  tracker: string;
  ticket: TrackerTicket;
  features: string[];
  capacityGroup: string;
  sourceFeature: string;
  statusKnown: boolean;
}

export interface WorkPopulation {
  items: PopulationItem[];
  counts: Record<TicketStatus, number> & { total: number; remaining: number };
  estimates: EstimateSummary;
  warnings: string[];
  conflicts: boolean;
  capacityGroups: string[];
}

export const ticketIdentity = (tracker: string, ticket: Pick<TrackerTicket, 'id' | 'canonicalId'>): string => ticket.canonicalId || `${tracker}:${ticket.id}`;
export type SourceMirror = 'auto' | 'separate' | 'jira' | 'linear' | 'github' | 'gitlab';
const REMOTE = new Set(['jira', 'linear', 'github', 'gitlab']);

export function hasRepositoryDates(tracker: string, ticket: TrackerTicket): boolean {
  const source = ticket.statusSource ?? tracker;
  return source === 'docs' || source === 'tasks';
}

/** An issue URL is stronger evidence than a repeated display key; fragments and query strings are not identity. */
function issueUrl(raw: string | undefined): string | undefined {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return;
  }
}

/** Resolve local mirrors in the computed view only. No ledger or remote source object is changed. */
export function reconcileSources<T extends PopulationFeature>(features: T[], config: { mirror?: unknown } = {}): T[] {
  const raw = String(config.mirror ?? 'auto');
  const mirror: SourceMirror = ['auto', 'separate', 'jira', 'linear', 'github', 'gitlab'].includes(raw) ? raw as SourceMirror : 'auto';
  const copies = features.map((f) => ({ ...f, ...(f.warnings ? { warnings: [...f.warnings] } : {}), tickets: f.tickets.map((t) => ({ ...t, depends: [...t.depends] })) })) as T[];
  const remote = copies.filter((f) => REMOTE.has(f.tracker)).flatMap((f) => f.tickets.map((ticket) => {
    // Older collectors may have only a URL. Keep its site namespace rather than conflating same-key hosts.
    const canonicalId = ticket.canonicalId || (issueUrl(ticket.url) ? `${f.tracker}:url:${issueUrl(ticket.url)}` : ticketIdentity(f.tracker, ticket));
    ticket.canonicalId = canonicalId;
    return { feature: f, ticket, identity: canonicalId };
  }));
  type RemoteRow = typeof remote[number];
  const unique = (rows: RemoteRow[]): RemoteRow[] => {
    const byIdentity = new Map<string, RemoteRow>();
    for (const row of rows) {
      const old = byIdentity.get(row.identity);
      if (!old || (timestamp(row.ticket.updatedAt) && (!timestamp(old.ticket.updatedAt) || row.ticket.updatedAt > old.ticket.updatedAt))) byIdentity.set(row.identity, row);
    }
    return [...byIdentity.values()];
  };
  for (const f of copies.filter((feature) => feature.tracker === 'docs')) {
    let allKnown = f.tickets.length > 0;
    let unknownRemoteStatus = false;
    const warnings = new Set(f.warnings ?? []);
    const ambiguous: string[] = [];
    for (const t of f.tickets) {
      delete t.statusSource;
      if (mirror === 'separate') {
        // An explicit independent-source choice must not retain an alias from a previous computed view.
        if (t.canonicalId && remote.some((r) => r.identity === t.canonicalId)) delete t.canonicalId;
        allKnown = false;
        continue;
      }
      const candidates = mirror === 'auto' ? remote : remote.filter((r) => r.feature.tracker === mirror);
      const url = issueUrl(t.url);
      const exact = candidates.filter((r) => (t.canonicalId && t.canonicalId === r.identity) || (url && issueUrl(r.ticket.url) === url));
      const matches = unique(exact.length ? exact : mirror === 'auto' ? [] : candidates.filter((r) => r.ticket.id === t.id));
      const conflicting = matches.length === 1 && candidates.some((r) => r.identity === matches[0].identity && r.ticket.status !== matches[0].ticket.status && !(timestamp(r.ticket.updatedAt) && timestamp(matches[0].ticket.updatedAt) && r.ticket.updatedAt < matches[0].ticket.updatedAt!));
      if (matches.length === 1 && !conflicting) {
        const { ticket: source, feature: sourceFeature, identity } = matches[0];
        Object.assign(t, {
          canonicalId: identity,
          statusSource: sourceFeature.tracker,
          status: source.status,
          rawStatus: source.rawStatus,
          jiraStatusCategory: source.jiraStatusCategory,
          doneAt: source.doneAt,
          startedAt: source.startedAt,
          updatedAt: source.updatedAt,
          sp: source.sp,
          estimateUnit: source.estimateUnit,
          estimateField: source.estimateField,
          capacityGroup: source.capacityGroup || sourceFeature.capacityGroup,
          parentId: source.parentId,
          container: source.container,
          url: source.url,
          assignee: source.assignee,
          type: source.type,
          depends: [...new Set([...t.depends, ...source.depends])],
        });
        allKnown &&= sourceFeature.hasStatus;
        unknownRemoteStatus ||= !sourceFeature.hasStatus;
        if (sourceFeature.scopeComplete === false) f.scopeComplete = false;
        if (sourceFeature.historyComplete === false) f.historyComplete = false;
        if (timestamp(sourceFeature.historyFrom)) f.historyFrom = Math.max(f.historyFrom ?? 0, sourceFeature.historyFrom);
        for (const warning of sourceFeature.warnings ?? []) warnings.add(warning);
      } else {
        allKnown = false;
        const sameKey = unique(candidates.filter((r) => r.ticket.id === t.id));
        if (matches.length > 1 || conflicting || sameKey.length) ambiguous.push(t.id);
        // A selected source does not silently join a different remote namespace by an old alias.
        if (mirror !== 'auto' && t.canonicalId && remote.some((r) => r.identity === t.canonicalId)) delete t.canonicalId;
      }
    }
    if (unknownRemoteStatus) f.hasStatus = false;
    else if (allKnown) f.hasStatus = true;
    if (ambiguous.length) {
      f.scopeComplete = false;
      f.historyComplete = false;
      warnings.add(`Ledger tickets may duplicate connected work (${[...new Set(ambiguous)].slice(0, 5).join(', ')}). Choose Mirror ledger tickets to confirm the source; ticket keys alone are not enough to join sources.`);
    }
    if (warnings.size) f.warnings = [...warnings];
  }
  return copies;
}

const unfinished = (t: TrackerTicket) => t.status !== 'done' && t.status !== 'dropped';
const timestamp = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const estimate = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const authority = (tracker: string) => REMOTE.has(tracker) ? 2 : 1;

function estimates(items: PopulationItem[]): EstimateSummary {
  const scoped = items.filter((i) => i.ticket.status !== 'dropped');
  const unitOf = (i: PopulationItem) => i.ticket.estimateUnit || `${i.tracker}:points`;
  const units = [...new Set(scoped.filter((i) => estimate(i.ticket.sp)).map(unitOf))].sort();
  const known = scoped.filter((i) => estimate(i.ticket.sp)).length;
  const sum = (part: PopulationItem[]): number | undefined => {
    if (part.some((i) => !estimate(i.ticket.sp)) || new Set(part.map(unitOf)).size > 1) return;
    return part.reduce((n, i) => n + i.ticket.sp!, 0);
  };
  return {
    total: sum(scoped),
    done: sum(scoped.filter((i) => i.ticket.status === 'done')),
    remaining: sum(scoped.filter((i) => unfinished(i.ticket))),
    ...(units.length === 1 ? { unit: units[0] } : {}),
    units,
    known,
    missing: scoped.length - known,
    mixed: units.length > 1,
    complete: scoped.length === known && units.length <= 1,
  };
}

/** Count the same work once while retaining the feature references that explain where it appears. */
export function populationOf(features: PopulationFeature[]): WorkPopulation {
  const rows = new Map<string, PopulationItem>();
  const warnings = new Set<string>();
  let conflicts = false;
  for (const f of features) {
    for (const t of f.tickets) {
      const identity = ticketIdentity(f.tracker, t);
      const next: PopulationItem = { identity, tracker: f.tracker, ticket: t, features: [f.id], capacityGroup: t.capacityGroup || f.capacityGroup || `${f.tracker}:unassigned`, sourceFeature: f.id, statusKnown: f.hasStatus };
      const have = rows.get(identity);
      if (!have) { rows.set(identity, next); continue; }
      if (!have.features.includes(f.id)) have.features.push(f.id);
      const priority = authority(f.tracker) * 2 + Number(f.hasStatus) - (authority(have.tracker) * 2 + Number(have.statusKnown));
      const newer = timestamp(t.updatedAt) && timestamp(have.ticket.updatedAt) && t.updatedAt !== have.ticket.updatedAt;
      if (priority > 0 || (priority === 0 && newer && t.updatedAt! > have.ticket.updatedAt!)) Object.assign(have, { tracker: next.tracker, ticket: next.ticket, capacityGroup: next.capacityGroup, sourceFeature: next.sourceFeature, statusKnown: next.statusKnown });
      else if (priority === 0 && !newer && t.status !== have.ticket.status) {
        // With no authoritative newest state, retaining unfinished scope is safer than inventing completion.
        if (unfinished(t) && !unfinished(have.ticket)) Object.assign(have, { ticket: t, sourceFeature: f.id });
        conflicts = true;
        warnings.add('Copies of the same ticket disagree about its current status.');
      }
    }
  }
  const parentKeys = new Set<string>();
  for (const row of rows.values()) if (!row.ticket.container && row.ticket.parentId) {
    parentKeys.add(row.ticket.parentId);
    parentKeys.add(`${row.tracker}:${row.ticket.parentId}`);
  }
  const items = [...rows.values()].filter((i) => !i.ticket.container && (i.ticket.container === false || !parentKeys.has(i.identity)));
  const counts: WorkPopulation['counts'] = { todo: 0, active: 0, review: 0, blocked: 0, done: 0, dropped: 0, total: items.length, remaining: 0 };
  for (const i of items) {
    counts[i.ticket.status]++;
    if (unfinished(i.ticket)) counts.remaining++;
  }
  return { items, counts, estimates: estimates(items), warnings: [...warnings], conflicts, capacityGroups: [...new Set(items.filter((i) => i.ticket.status !== 'dropped').map((i) => i.capacityGroup))].sort() };
}

/** Bucket only current, dated completions; reopened/cancelled tickets are not historical output. */
export function completionDays(population: WorkPopulation, days: number[], now = Date.now()): number[] {
  const out = Array(days.length).fill(0);
  for (const { ticket: t } of population.items) {
    if (t.status !== 'done' || !timestamp(t.doneAt) || t.doneAt > now) continue;
    const day = new Date(t.doneAt).setHours(0, 0, 0, 0);
    const i = days.findIndex((d) => new Date(d).setHours(0, 0, 0, 0) === day);
    if (i >= 0) out[i]++;
  }
  return out;
}

export interface PopulationPace {
  population: WorkPopulation;
  samples: number[];
  days: number;
  completed: number;
  from?: number;
  reason?: string;
  /** Same calendar-day rows for every group; output is never transferred between groups. */
  cohorts?: ForecastCohort[];
}

/** Use the joint model for separate capacity groups, never their pooled ticket total. */
export function forecastPopulation(pace: PopulationPace): Forecast | undefined {
  if (pace.reason) return;
  return pace.cohorts?.length ? forecastCohorts(pace.cohorts) : forecastDays(pace.population.counts.remaining, pace.samples);
}

/** Forecast only this population's capacity, over full days for which it has evidence. */
export function populationPace(features: PopulationFeature[], days: number[], now = Date.now()): PopulationPace {
  const population = populationOf(features);
  const result: PopulationPace = { population, samples: [], days: 0, completed: 0 };
  if (!features.length) return { ...result, reason: 'No work is selected in Now or Next.' };
  if (population.items.some((i) => !i.statusKnown) || features.some((f) => !f.hasStatus && !f.tickets.length)) return { ...result, reason: 'Some selected work has no recorded ticket status.' };
  if (features.some((f) => f.scopeComplete === false)) return { ...result, reason: 'Only part of the selected scope could be read. A completion date would leave out work.' };
  if (population.conflicts) return { ...result, reason: population.warnings[0] };
  if (!population.counts.remaining) return result;
  const activeGroups = new Set(population.items.filter((i) => unfinished(i.ticket)).map((i) => i.capacityGroup));
  if ([...activeGroups].some((id) => population.items.filter((i) => i.capacityGroup === id && unfinished(i.ticket)).every((i) => i.ticket.status === 'blocked'))) return { ...result, reason: 'All remaining work for at least one capacity group is blocked. No completion date is available until it can resume.' };
  const relevant = population.items.filter((i) => activeGroups.has(i.capacityGroup));
  const owners = new Set(relevant.map((i) => i.sourceFeature));
  const contributing = features.filter((f) => owners.has(f.id));
  if (contributing.some((f) => f.historyComplete === false)) return { ...result, reason: 'Completion history is incomplete, so no reliable pace is available.' };
  const done = relevant.filter((i) => i.ticket.status === 'done');
  if (done.some((i) => !timestamp(i.ticket.doneAt) || i.ticket.doneAt! > now)) return { ...result, reason: 'Some completed tickets have no reliable completion date, so the recent pace is not fully known.' };
  const starts = [...activeGroups].map((id) => {
    const evidence = relevant.filter((i) => i.capacityGroup === id).flatMap(({ ticket: t }) => [t.startedAt, t.status === 'done' ? t.doneAt : undefined]).filter((at): at is number => timestamp(at) && at <= now);
    return evidence.length ? Math.min(...evidence) : now;
  });
  const historyFrom = contributing.map((f) => f.historyFrom).filter((at): at is number => timestamp(at));
  const since = Math.max(...starts, ...(historyFrom.length ? historyFrom : [0]));
  const start = new Date(since).setHours(0, 0, 0, 0);
  // Today is unfinished and the oldest of 30 chart days falls outside the 28-day replay window.
  const usable = days.slice(Math.max(0, days.length - 29), -1).filter((day) => day >= start);
  const cohorts: ForecastCohort[] = [...activeGroups].sort().map((id) => {
    const items = relevant.filter((i) => i.capacityGroup === id);
    return { id, remaining: items.filter((i) => unfinished(i.ticket)).length, daily: completionDays({ ...population, items }, usable, now) };
  });
  const samples = usable.map((_, index) => cohorts.reduce((n, c) => n + c.daily[index], 0));
  const completed = samples.reduce((a, b) => a + b, 0);
  Object.assign(result, { samples, completed, days: samples.length, cohorts, ...(usable.length ? { from: usable[0] } : {}) });
  if (samples.length < 3 || cohorts.some((c) => c.daily.reduce((a, b) => a + b, 0) < 3)) result.reason = 'Fewer than three completed tickets across three full days are available for at least one capacity group. No completion date is reliable yet.';
  return result;
}
