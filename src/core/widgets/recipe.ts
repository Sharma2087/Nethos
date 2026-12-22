// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readAppearance } from './appearance';
import { validateWidgetHtml } from './html-view';
import { validateChart, validateTaskChart, type ChartDefinition } from './chart-spec';
import { validateQuery } from './query';
import type { MetricInfo, WidgetQuery, WidgetSpec } from './types';
import { isTaskScopeArgument, type TaskBinding } from '../widget-sources/types';

type Filter = NonNullable<WidgetQuery['filters']>[number];
type RecipeQuery = Omit<WidgetQuery, 'filters'> & { filters?: (Omit<Filter, 'value'> & { value: string | number | null })[] };
export type TaskFields = Pick<TaskBinding, 'rowsPath' | 'idPath' | 'statusPath'> & Partial<Pick<TaskBinding, 'scopePath' | 'scopeArgPath' | 'openValues' | 'doneValues'>>;
export type WidgetRecipe = Pick<WidgetSpec, 'appearance' | 'title' | 'html' | 'kind' | 'metric' | 'view' | 'cols' | 'days' | 'groupBy' | 'limit' | 'prompt'> & {
  format: 'nethos.widget';
  version: 1 | 2 | 3;
  chart?: Omit<ChartDefinition,'overrides'> & {overrides?:{field:string;value:string|null;color:string}[]};
  scope: 'selected' | 'portfolio';
  query?: RecipeQuery;
  fields?: TaskFields;
};

export const recipeBytes = 24 * 1024;
const localFields = new Set(['project', 'branch', 'feature', 'featureKey', 'assignee', 'model', 'type']);
function needsLocalValue(field: string, value: unknown) {
  return localFields.has(field) || (field === 'tracker' && !['jira', 'linear', 'docs', 'github', 'gitlab', 'tasks'].includes(String(value)));
}
const portableStatus = /^(open|to do|todo|backlog|new|in progress|active|in review|blocked|resolved|done|finished|complete|completed|closed|reopened)$/i;
function portableStatuses(values: string[]) {
  return values.length && values.every(value => portableStatus.test(value)) ? [...values] : undefined;
}

function portableChart(c:ChartDefinition) {
  return {...c,...(c.overrides ? {overrides:c.overrides.map(o => ({...o,value:needsLocalValue(o.field,o.value) ? null : o.value}))} : {})};
}
function mapColors(c:NonNullable<WidgetRecipe['chart']>,values?:string[],offset=0):ChartDefinition {
  const {overrides,...base} = c;
  if (!overrides) return base;
  if (!Array.isArray(overrides) || overrides.length > 32) throw Error('Invalid shared category colors.');
  return {...base,overrides:overrides.map((o,i) => {
    if (!o || typeof o !== 'object' || needsLocalValue(o.field,o.value) !== (o.value === null)) throw Error('Map project-specific colors on this laptop.');
    return {...o,value:o.value ?? (values ? values[offset+i]?.trim() || '' : 'local value '+i)};
  })};
}

export function exportRecipe(spec: WidgetSpec): WidgetRecipe {
  if (spec.kind === 'activity' || spec.activity) throw Error('Message filters stay on this device.');
  if (spec.kind === 'snapshot' || spec.localTable !== undefined) throw Error('File snapshots stay local and cannot be shared as recipes.');
  const common = { ...(spec.appearance ? {appearance:readAppearance(spec.appearance)} : {}), format: 'nethos.widget', version: spec.html ? 3 : 1, ...(spec.html ? {html:validateWidgetHtml(spec.html)} : {}), scope: spec.place || spec.projects.length ? 'selected' : 'portfolio',
    title: spec.title, kind: spec.kind, cols: spec.cols } as const;
  if (spec.kind === 'brief') return { ...common, prompt: spec.prompt || spec.ask };
  if (spec.kind === 'query' && spec.query) {
    const { source, measure, groupBy, days, months, filters } = spec.query;
    return { ...common,...(spec.chart ? {version:spec.html ? 3 as const : 2 as const,chart:portableChart(validateChart(spec.chart,spec.query))} : {}), view: spec.view, limit: spec.limit, query: { source, measure, groupBy, days, ...(months ? {months} : {}),
      filters: filters?.map(({ field, op, value }) => ({ field, op, value: needsLocalValue(field, value) ? null : value })) } };
  }
  if (spec.kind === 'connector' && spec.connector) {
    const b = spec.connector;
    return { ...common,...(spec.chart ? {version:spec.html ? 3 as const : 2 as const,chart:portableChart(validateTaskChart(spec.chart))} : {}), fields: { rowsPath: b.rowsPath, idPath: b.idPath, statusPath: b.statusPath, scopePath: b.scopePath,
      scopeArgPath: b.scopeArgPath, openValues: portableStatuses(b.openValues), doneValues: portableStatuses(b.doneValues) } };
  }
  return { ...common, metric: spec.metric, view: spec.view, days: spec.days, groupBy: spec.groupBy, limit: spec.limit };
}

function object(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid ' + label + '.');
  if (Object.keys(value).some(key => !keys.includes(key))) throw Error('The ' + label + ' contains an unsupported setting.');
  return value as Record<string, unknown>;
}
function bounded(value: unknown, max: number) {
  return typeof value === 'string' && !!value.trim() && value.length <= max;
}
function whole(value: unknown, min: number, max: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function parseRecipe(input: string, metrics: MetricInfo[]): WidgetRecipe {
  if (new TextEncoder().encode(input).length > recipeBytes) throw Error('Choose a widget configuration under 24 KiB.');
  let raw: unknown;
  try { raw = JSON.parse(input); } catch { throw Error('Paste a complete Nethos widget configuration or choose its JSON file.'); }
  if (!raw || typeof raw !== 'object' || !('format' in raw) || (raw.format !== 'nethos.widget' && raw.format !== 'crossover.widget')) throw Error('This file is not a Nethos widget configuration.');
  if (!('version' in raw) || raw.version !== 1 && raw.version !== 2 && raw.version !== 3) throw Error('This widget uses an unsupported version.');
  const kind = 'kind' in raw ? raw.kind : undefined;
  if (raw.version === 2 && (!('chart' in raw) || kind !== 'query' && kind !== 'connector')) throw Error('Version 2 requires a chart definition.');
  if (raw.version === 3) {
    validateWidgetHtml('html' in raw ? raw.html : undefined);
    if ('chart' in raw && kind !== 'query' && kind !== 'connector') throw Error('Choose a supported chart source.');
  }
  const allowed = kind === 'query' ? ['query', 'view', 'limit'] : kind === 'brief' ? ['prompt'] : kind === 'connector' ? ['fields'] : ['metric', 'view', 'groupBy', 'days', 'limit'];
  const r = object(raw, ['appearance', 'format', 'version', 'kind', 'title', 'scope', 'cols', ...allowed, ...(raw.version === 3 ? ['html','chart'] : raw.version === 2 ? ['chart'] : [])], 'widget');
  r.format = 'nethos.widget';
  if (r.appearance!==undefined) readAppearance(r.appearance);
  if (!bounded(r.title, 80) || (r.scope !== 'selected' && r.scope !== 'portfolio')) throw Error('Choose a valid widget title and scope.');
  if (r.cols !== undefined && ![3, 4, 6, 8, 12].includes(r.cols as number)) throw Error('Unsupported widget width.');
  if (r.limit !== undefined && !whole(r.limit, kind === 'query' ? 1 : 3, 50)) throw Error('Unsupported row limit.');
  if (kind === 'query') {
    const q = object(r.query, ['source', 'measure', 'groupBy', 'days', 'months', 'filters'], 'query');
    if (q.filters !== undefined && (!Array.isArray(q.filters) || q.filters.length > 6)) throw Error('Invalid widget filters.');
    const filters = (q.filters as unknown[] | undefined)?.map(value => {
      const f = object(value, ['field', 'op', 'value'], 'filter');
      if (needsLocalValue(String(f.field), f.value) !== (f.value === null)) throw Error('Project-specific filters must be mapped on this laptop.');
      return { ...f, value: f.value ?? 'local value' };
    });
    const query = validateQuery({ ...q, filters }, r.view);
    if (r.chart !== undefined) {
      if (r.view !== 'table' || r.limit !== undefined) throw Error('A designed chart requires its full underlying table.');
      validateChart(mapColors(r.chart as NonNullable<WidgetRecipe['chart']>),query);
    }
    if (r.limit !== undefined && (!query.groupBy || ['day','month'].includes(query.groupBy))) throw Error('Only ranked groups can have a row limit.');
  } else if (kind === 'data') {
    const info = metrics.find(m => m.id === r.metric);
    if (info && r.view === undefined) r.view = info.defaults.view;
    if (!info || !info.views.some(v => v === r.view) || (r.groupBy !== undefined && !info.groups.some(g => g === r.groupBy))) throw Error('Unsupported metric or chart settings.');
    if (r.days !== undefined && (!info.windowed || !whole(r.days, 1, 90))) throw Error('Unsupported date window.');
  } else if (kind === 'brief') {
    if (!bounded(r.prompt, 600)) throw Error('The brief needs a prompt of up to 600 characters.');
  } else if (kind === 'connector') {
    if (r.chart !== undefined) validateTaskChart(mapColors(r.chart as NonNullable<WidgetRecipe['chart']>));
    const fields = object(r.fields, ['rowsPath', 'idPath', 'statusPath', 'scopePath', 'scopeArgPath', 'openValues', 'doneValues'], 'task mapping');
    for (const key of ['rowsPath', 'idPath', 'statusPath', 'scopePath', 'scopeArgPath']) {
      const path = fields[key];
      if ((key === 'rowsPath' && path === '') || (key.startsWith('scope') && path === undefined)) continue;
      if (!bounded(path, 220) || typeof path !== 'string' || !/^[\w.-]+$/.test(path) || path.split('.').some(part => !part || ['__proto__','constructor','prototype'].includes(part))) throw Error('Invalid task field path.');
    }
    if (fields.idPath === fields.statusPath || (!fields.scopePath && !fields.scopeArgPath)) throw Error('Choose distinct task ID and status fields and a local project mapping.');
    if (typeof fields.scopeArgPath === 'string' && !isTaskScopeArgument(fields.scopeArgPath)) throw Error('Unsupported project input.');
    for (const values of [fields.openValues, fields.doneValues]) {
      if (values !== undefined && (!Array.isArray(values) || !values.length || values.length > 32 || !values.every(v => typeof v === 'string' && portableStatus.test(v)))) throw Error('Custom status values must be mapped locally.');
    }
  } else throw Error('Unsupported widget type.');
  return raw as WidgetRecipe;
}

export function localRecipeSpec(recipe: WidgetRecipe, projects: string[], place: string | undefined, values: string[]): Partial<WidgetSpec> {
  if (!place && recipe.scope === 'selected' && !projects.length) throw Error('Choose the local projects for this widget.');
  const { kind, title, cols, metric, view, days, groupBy, limit, prompt } = recipe;
  const base = { kind, title, cols, ...(recipe.appearance ? {appearance:readAppearance(recipe.appearance)} : {}), ...(recipe.html ? {html:validateWidgetHtml(recipe.html)} : {}), ask: title, projects: place ? [place] : projects, place, refreshMin: 0, ...(!place && projects.length ? { fixedProjects: true as const } : {}) };
  if (kind === 'connector') {
    if (!place) throw Error('Open a project Overview to map the task source.');
    return {...base,chart:recipe.chart && validateTaskChart(mapColors(recipe.chart,values))};
  }
  if (kind === 'brief') return { ...base, prompt };
  if (kind === 'query' && recipe.query) {
    const filters = recipe.query.filters?.map((f, index) => ({ ...f, value: f.value ?? values[index]?.trim() }));
    const query = validateQuery({ ...recipe.query, filters },view);
    return { ...base,...(recipe.chart ? {chart:validateChart(mapColors(recipe.chart,values,filters?.length),query)} : {}),view,limit,query };
  }
  return { ...base, metric, view, days, groupBy, limit };
}
