// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { workingAt } from '../status';
import { displayStatus } from '../work/status-display';
import { populationOf } from '../work/population';
import type { MetricContext } from './metrics';
import { dayStarts, present } from './presentation';
import type { WidgetData, WidgetMeasure, WidgetQuery, WidgetSource, WidgetSpec } from './types';

interface SourceFields {
  description: string;
  groups: string[];
  numbers: string[];
  enums: Record<string, string[]>;
  measures: WidgetMeasure[];
}

export const sources: Record<WidgetSource, SourceFields> = {
  branches: {
    description: 'Existing local branches in the scan, excluding the comparison base.',
    groups: ['project', 'branch', 'state', 'readiness'],
    numbers: ['ahead', 'behind', 'dirty', 'idleDays'],
    enums: { state: ['working', 'active', 'ready', 'stalled', 'merged', 'closed'], readiness: ['ready', 'not-ready', 'unverified'] },
    measures: ['count', 'ahead', 'behind', 'dirty'],
  },
  threads: {
    description: 'Threads in the coordinator’s current scan. Tokens and turns are recorded lifetime totals for those threads.',
    groups: ['project', 'tool', 'phase', 'statusClass', 'model', 'branch'],
    numbers: ['tokens', 'turns', 'idleDays'],
    enums: { statusClass: ['waiting', 'running', 'other', 'unknown'], tool: ['claude', 'codex', 'cursor'], phase: ['working', 'asked', 'approval', 'finished', 'stopped', 'quiet'] },
    measures: ['count', 'tokens', 'turns'],
  },
  tickets: {
    description: 'Current Plan tickets. Shared items count once per project and use their source feature.',
    groups: ['project', 'feature', 'featureKey', 'lane', 'tracker', 'status', 'type', 'assignee'],
    numbers: [],
    enums: { status: ['todo', 'active', 'review', 'blocked', 'done', 'dropped'], lane: ['now', 'next', 'later', 'parked', 'done'] },
    measures: ['count', 'points'],
  },
  commits: {
    description: 'Local Git commits reachable from one branch tip per repository, including merges. Calendar uses committer time in the local timezone.',
    groups: ['project', 'branch', 'day', 'month', 'weekday'],
    numbers: [],
    enums: { weekday: ['mon','tue','wed','thu','fri','sat','sun'] },
    measures: ['count'],
  },
  landings: {
    description: 'Git landings found on the comparison base. Rebased copies use their recorded commit date.',
    groups: ['project', 'day', 'method', 'branch'],
    numbers: [],
    enums: { method: ['merge', 'direct', 'copy'] },
    measures: ['count'],
  },
};

const sourceNames = Object.keys(sources) as WidgetSource[];
const operators = ['eq', 'neq', 'gte', 'lte'] as const;
const measures = [...new Set(sourceNames.flatMap(source => sources[source].measures))];
const maxFilters = 6;

export const QUERY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['source', 'measure'],
  properties: {
    source: { type: 'string', enum: sourceNames },
    measure: { type: 'string', enum: measures },
    groupBy: { type: 'string' },
    days: { type: 'integer', minimum: 1, maximum: 90 },
    months: { type: 'integer', minimum: 1, maximum: 36 },
    filters: { type: 'array', maxItems: maxFilters, items: {
      type: 'object', additionalProperties: false, required: ['field', 'op', 'value'], properties: {
        field: { type: 'string' }, op: { type: 'string', enum: operators }, value: { anyOf: [{ type: 'string' }, { type: 'number' }] },
      },
    } },
  },
};

export const QUERY_GUIDE = [
  'Custom query widgets use exactly one of the following sources. All operations are computed locally from the scoped projects.',
  ...sourceNames.map(source => {
    const s = sources[source];
    const enums = Object.entries(s.enums).map(([key, values]) => key + '=' + values.join('|')).join('; ');
    return source + ': ' + s.description + ' Groups: ' + s.groups.join(', ') + '. Measures: ' + s.measures.join(', ') +
      '. Numeric filters: ' + (s.numbers.join(', ') || 'none') + '. Categories: ' + enums + '.';
  }),
  'Measures other than count are sums. ahead/behind sum branch-relative commits, dirty sums uncommitted file counts. points sums estimates on one compatible scale.',
  'All filters must match. Category filters use eq or neq, numeric filters also allow gte or lte. Filter on exact values (case insensitive). Group fields other than day are also filters.',
  'Use stat without a group. Use bars or table with one group, or line with a dated day or month group. For designed charts always use view table plus chart. Landings support days 1–90, default 14.',
  'For commit counts and activity use commits. With no explicit branch use each selected project’s configured base automatically. An explicit named branch uses one exact branch eq filter (case-sensitive). Count every distinct reachable commit once per project, including merged history. Do not use landings or ahead for commit totals. For exclusive/unmerged or all-branches history ask for clarification.',
  'Commit windows accept months (1–36 calendar months, default 12) OR days (1–90). Group month is a sortable YYYY-MM label. Weekday is mon through sun. Missing time bins within a complete read count as zero.',
  'For remaining tickets or points, filter status neq done AND status neq dropped. Jira epics and Linear project features use groupBy feature. Use featureKey for a feature key.',
  'To show only the top groups in a categorical bar chart or table, set limit (1–50) on the widget, outside query. Groups are ranked by the calculated value.',
].join('\n');

function objectWithKeys(value: unknown, keys: string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a valid ' + name + '.');
  const extra = Object.keys(value).find(key => !keys.includes(key));
  if (extra !== undefined) throw new Error('Unsupported ' + name + ' setting: ' + extra.slice(0, 80));
  return value as Record<string, unknown>;
}

export function validateQuery(raw: unknown, view: unknown): WidgetQuery {
  const q = objectWithKeys(raw, ['source', 'measure', 'groupBy', 'filters', 'days', 'months'], 'query');
  const source = q.source as WidgetSource;
  if (!sourceNames.includes(source)) throw new Error('Choose a published widget data source.');
  const fields = sources[source];
  const measure = q.measure as WidgetMeasure;
  if (!fields.measures.includes(measure)) throw new Error('Supported measures for ' + source + ' are ' + fields.measures.join(', ') + '.');
  const groupBy = q.groupBy === 'none' ? undefined : q.groupBy;
  if (groupBy !== undefined && (typeof groupBy !== 'string' || !fields.groups.includes(groupBy))) throw new Error('Choose a supported grouping for ' + source + '.');
  if (typeof view !== 'string' || !['stat', 'bars', 'table', 'line'].includes(view)) throw new Error('Choose a number, bar chart, line chart or table.');
  if (view === 'stat' ? groupBy !== undefined : !groupBy) throw new Error('Choose a group for a chart or table, or remove grouping to show one number.');
  if (view === 'line' && groupBy !== 'day' && groupBy !== 'month') throw new Error('Line charts need a day or month grouping.');
  if (q.days !== undefined && ((source !== 'landings' && source !== 'commits') || !Number.isInteger(q.days) || Number(q.days) < 1 || Number(q.days) > 90)) {
    throw new Error('Choose a 1–90 day window for commits or landings.');
  }
  if (q.months !== undefined && (source !== 'commits' || q.days !== undefined || !Number.isInteger(q.months) || Number(q.months) < 1 || Number(q.months) > 36)) {
    throw new Error('Choose either 1–36 calendar months or 1–90 days for a commit widget.');
  }
  if (q.filters !== undefined && (!Array.isArray(q.filters) || q.filters.length > maxFilters)) throw new Error('Use up to six filters.');
  const filters = ((q.filters ?? []) as unknown[]).map(rawFilter => {
    const f = objectWithKeys(rawFilter, ['field', 'op', 'value'], 'filter');
    const field = f.field;
    const op = f.op as typeof operators[number];
    if (typeof field !== 'string' || field === 'day' || !(fields.groups.includes(field) || fields.numbers.includes(field))) {
      throw new Error('Choose a supported filter field for ' + source + '.');
    }
    if (!operators.includes(op)) throw new Error('Choose an equality or numeric comparison.');
    if (fields.numbers.includes(field)) {
      if (typeof f.value !== 'number' || !Number.isFinite(f.value)) throw new Error(field + ' requires a finite number.');
      return { field, op, value: f.value };
    }
    if (op !== 'eq' && op !== 'neq') throw new Error('Use an exact match or exclusion for ' + field + '.');
    if (typeof f.value !== 'string' || !f.value.trim() || f.value.length > 160 || /[\u0000-\u001f]/u.test(f.value)) throw new Error('Choose a short, nonempty text value for ' + field + '.');
    const value = f.value.trim();
    const known = fields.enums[field];
    if (known && !known.includes(value.toLowerCase())) throw new Error('Valid ' + field + ' values are ' + known.join(', ') + '.');
    return { field, op, value: known ? value.toLowerCase() : value };
  });
  if (source === 'commits') {
    const branches = filters.filter(f => f.field === 'branch');
    if (branches.length > 1 || branches.some(f => f.op !== 'eq')) throw Error('Choose one named branch or use each project’s base branch.');
  }
  return {
    source, measure, ...(typeof groupBy === 'string' ? { groupBy } : {}),
    ...(filters.length ? { filters } : {}), ...(source === 'landings' ? { days: Number(q.days ?? 14) } : {}),
    ...(source === 'commits' ? (q.days === undefined ? { months: Number(q.months ?? 12) } : { days: Number(q.days) }) : {}),
  };
}

export const commitWindowLabel = (q: WidgetQuery) => q.months
  ? 'Last ' + q.months + ' calendar months, including this month.'
  : 'Last ' + q.days + ' calendar days, including today.';

export type Row = { [field: string]: string | number | undefined };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const ageDays = (at: number, now: number) => finite(at) && at > 0 ? Math.max(0, Math.floor((now - at) / 86_400_000)) : undefined;

export function* rows(ctx: MetricContext, q: WidgetQuery, notes: Set<string>, unavailable: Set<string>, canonical = false): Iterable<Row> {
  const sessions = q.source === 'threads' ? new Map(ctx.sessions.map(s => [s.id, s])) : undefined;
  for (const p of ctx.projects) {
    const project = { project: p.name, projectId: p.id };
    if (q.source === 'commits') {
      const history = ctx.commitHistory?.get(p.id);
      if (!history || 'error' in history) {
        unavailable.add(p.id);
        notes.add(p.name + ' · ' + (history?.error ?? 'Commit history unavailable.'));
        continue;
      }
      notes.add(p.name + ' · ' + history.branch + ' @ ' + history.head.slice(0,8) + '.');
      for (const bin of history.days) yield { ...project, branch: history.branch, ...bin };
    } else if (q.source === 'branches') {
      for (const b of p.branches) {
        if (b.isBase || !b.exists || b.detached) continue;
        yield { ...project, branch: b.name, state: b.state, readiness: b.evidence?.verdict, ahead: b.ahead, behind: b.behind, dirty: b.dirty, idleDays: ageDays(b.lastActivityAt, ctx.now) };
      }
    } else if (q.source === 'threads' && (canonical || q.groupBy === 'statusClass' || q.filters?.some(f => f.field === 'statusClass'))) {
      const phases = new Map((ctx.threads.get(p.id) ?? []).map(t => [t.id, t.phase]));
      for (const s of sessions!.values()) {
        if (s.projectId !== p.id || s.kind !== 'main' || s.closed) continue;
        const status = s.status?.status;
        const statusClass = status === 'needs-you' ? 'waiting' : workingAt(s.status, ctx.now) ? 'running'
          : !status || status === 'unknown' || status === 'working' ? 'unknown' : 'other';
        yield { ...project, tool: s.tool, statusClass, phase: phases.get(s.id), branch: s.reportedBranch,
          model: s.model, tokens: s.stats?.tokens, turns: s.stats?.turns, idleDays: ageDays(s.updatedAt, ctx.now) };
      }
    } else if (q.source === 'threads') {
      for (const t of ctx.threads.get(p.id) ?? []) {
        const s = sessions?.get(t.id);
        const session = s?.projectId === p.id ? s : undefined;
        yield { ...project, tool: t.tool, phase: t.phase, branch: t.branch, model: session?.model,
          tokens: session?.stats?.tokens, turns: session?.stats?.turns, idleDays: ageDays(t.updatedAt, ctx.now) };
      }
    } else if (q.source === 'landings') {
      for (const l of p.landed) yield { ...project, branch: l.branch, method: l.how, day: l.at };
    } else {
      const work = ctx.work.get(p.id);
      // Docs scanning is on by default, even in repos with no ledger. An
      // empty discovery pass cannot establish that the project has no work.
      const connected=work?.trackers.filter(t=>t.enabled && t.id!=='docs' && t.id!=='tasks');
      if (!work || (!work.features.length && (!connected?.length || connected.some(t=>t.error || t.complete!==true)))) {
        unavailable.add(p.id);
        notes.add('Plan data unavailable for ' + p.name + '.');
        continue;
      }
      if (work.trackers.some(t => t.enabled && (t.error || t.complete === false)) || work.features.some(f => f.scopeComplete === false)) {
        notes.add('Plan shows incomplete or cached tracker data for ' + p.name + '.');
      }
      const features = new Map(work.features.map(f => [f.id, f]));
      const population = populationOf(work.features);
      if (population.conflicts) notes.add('Some copies of the same ticket disagree about their status.');
      for (const item of population.items) {
        const f = features.get(item.sourceFeature)!;
        const t = item.ticket;
        yield { ...project, feature: f.title || f.key, featureId: f.id, featureKey: f.key, lane: f.lane, tracker: item.tracker,
          status: item.statusKnown ? t.status : undefined, type: t.type, assignee: t.assignee, points: t.sp,
          estimateUnit: t.estimateUnit || JSON.stringify([p.id, item.tracker, 'points']) };
      }
    }
  }
}

type Filter = NonNullable<WidgetQuery['filters']>[number];
export function match(row: Row, f: Filter): boolean | undefined {
  const raw = row[f.field];
  if (raw === undefined || raw === '' || (typeof raw === 'number' && !finite(raw))) return undefined;
  if (typeof raw === 'number' && typeof f.value === 'number') {
    if (f.op === 'gte') return raw >= f.value;
    if (f.op === 'lte') return raw <= f.value;
  }
  const equal = typeof raw === 'string' && typeof f.value === 'string' ? raw.toLowerCase() === f.value.toLowerCase() : raw === f.value;
  return f.op === 'neq' ? !equal : equal;
}

const unitFor: Record<WidgetMeasure, string> = { count: '', ahead: 'commits ahead', behind: 'commits behind', dirty: 'uncommitted files', tokens: 'recorded tokens', turns: 'recorded turns', points: 'estimate units' };
const opText: Record<Filter['op'], string> = { eq: '=', neq: '≠', gte: '≥', lte: '≤' };
type Bucket = { label: string; project?: string; featureKey?: string; total: number };
const fieldLabel = (field: string) => field.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase());

export function computeQuery(spec: WidgetSpec, ctx: MetricContext): { data: WidgetData; note: string } {
  const q = validateQuery(spec.query, spec.view);
  const view = spec.view!;
  const unit = q.measure === 'count' ? q.source : unitFor[q.measure];
  const days = q.source === 'landings' ? dayStarts(ctx.now, q.days!) : [];
  const grouping = q.groupBy ? fieldLabel(q.groupBy) : '';
  const grouped = grouping ? ' by ' + grouping : '';
  const calculation = q.measure === 'count' ? 'Count of ' + q.source : 'Sum of ' + unit;
  const notes = new Set([calculation + grouped + '.', sources[q.source].description]);
  if (q.source === 'landings') notes.add('Last ' + q.days + ' calendar days within the scanned history.');
  if (q.source === 'commits') notes.add(commitWindowLabel(q));
  if (q.filters?.length) notes.add('Includes records where ' + q.filters.map(f => fieldLabel(f.field) + ' ' + opText[f.op] + ' ' + f.value).join(' and ') + '.');
  const buckets = new Map<string, Bucket>();
  const unavailable = new Set<string>();
  const units = new Set<string>();
  let total = 0, measured = 0, missingMeasure = 0, missingFilter = 0;
  if (q.groupBy === 'day') for (const at of days) buckets.set(String(at), { label: String(at), total: 0 });
  for (const row of rows(ctx, q, notes, unavailable)) {
    if (days.length && (!finite(row.day) || row.day < days[0] || row.day > ctx.now)) continue;
    const matches = q.filters?.map(f => match(row, f)) ?? [];
    if (matches.includes(false)) continue;
    if (matches.includes(undefined)) { missingFilter++; continue; }
    const value = q.measure === 'count' ? row.count ?? 1 : row[q.measure];
    if (!finite(value) || value < 0) { missingMeasure++; continue; }
    if (q.measure === 'points') units.add(String(row.estimateUnit));
    measured++;
    total += value;
    if (!q.groupBy) continue;
    const label = q.groupBy === 'day' ? String(new Date(Number(row.day)).setHours(0, 0, 0, 0)) : String(row[q.groupBy] || 'Not recorded');
    let key = label;
    if (q.groupBy === 'project') key = String(row.projectId);
    if (q.groupBy === 'feature') key = JSON.stringify([row.projectId, row.featureId]);
    const bucket = buckets.get(key) ?? { label, project: String(row.project), featureKey: String(row.featureKey ?? ''), total: 0 };
    bucket.total += value;
    buckets.set(key, bucket);
  }
  if (!Number.isFinite(total)) notes.add('The sum exceeds the supported numeric range.');
  if (missingFilter) notes.add(missingFilter + ' records lacked a value required by the filters.');
  if (missingMeasure) notes.add(missingMeasure + ' records lacked a reported value for ' + unit + '.');
  if (units.size > 1) notes.add('Estimates use different scales. Narrow the scope to one scale.');
  const note = () => [...notes].join(' ');
  if (!Number.isFinite(total) || !ctx.projects.length || unavailable.size === ctx.projects.length || (!measured && (unavailable.size || missingFilter || missingMeasure)) ||
      (q.measure === 'points' && (missingMeasure || units.size > 1 || unavailable.size || missingFilter))) {
    return { data: { kind: 'stat', value: '—', label: unit + ' unavailable' }, note: note() };
  }
  if (view === 'stat') return { data: { kind: 'stat', value: String(total), label: unit }, note: note() };
  const axis = q.groupBy === 'day' ? 'day' : 'category';
  let shown = [...buckets.values()];
  if (q.groupBy === 'month' || q.groupBy === 'day') {
    shown.sort((a, b) => a.label.localeCompare(b.label));
  } else {
    shown.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    const limit = Math.max(1, Math.min(50, Math.round(spec.limit ?? 12)));
    if (shown.length > limit) {
      notes.add('Showing the top ' + limit + ' of ' + shown.length + ' groups.');
      shown = shown.slice(0, limit);
    }
  }
  const occurrences = new Map<string, number>();
  for (const b of shown) occurrences.set(b.label, (occurrences.get(b.label) ?? 0) + 1);
  const used = new Set<string>();
  const labels = shown.map(b => {
    if (q.source === 'tickets' && q.groupBy === 'status') return displayStatus(b.label)?.label ?? b.label;
    const name = occurrences.get(b.label)! > 1 && q.groupBy === 'feature' ? [b.label, b.featureKey, b.project].filter(Boolean).join(' · ') : b.label;
    let unique = name, suffix = 1;
    while (used.has(unique)) unique = name + ' (' + ++suffix + ')';
    used.add(unique);
    return unique;
  });
  const axisLabel = grouping[0].toUpperCase() + grouping.slice(1);
  const data = present(view, labels, axis, [{ key: 'value', label: unit, slot: 0, values: shown.map(b => b.total) }], unit, unit, axisLabel);
  if (data.kind === 'series' && q.source === 'tickets' && q.groupBy === 'status') data.categoryTones = shown.map(b => displayStatus(b.label)?.tone ?? 'neutral');
  return { data, note: note() };
}
