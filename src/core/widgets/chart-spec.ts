// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { sources } from './query';
import type { WidgetMeasure, WidgetQuery } from './types';

export interface ChartLayer {
  mark: 'arc' | 'point' | 'rect' | 'bar' | 'line' | 'area' | 'rule' | 'text';
  x?: string;
  y?: string;
  angle?: string;
  color?: string;
  size?: string;
  text?: string;
  target?: number;
  fill?: string;
  opacity?: number;
  innerRadius?: number;
}
export interface ChartDefinition {
  version: 1;
  dimensions: string[];
  measures: WidgetMeasure[];
  layers: ChartLayer[];
  renderer?: {id:string;version:number;opacity?:number};
  interaction?: { type: 'filter' | 'range'; field: string };
  facet?: string;
  categories?: string[];
  colors?: string[];
  overrides?: {field:string;value:string;color:string}[];
  domain?: 'auto' | 'expanding' | [number, number];
}
export const layouts = {
  treemap: {version:1,description:'A treemap of one or two nested grouping dimensions, weighted by a single nonnegative measure.'},
} as const;
export function installedLayout(renderer:NonNullable<ChartDefinition['renderer']>) {
  return renderer.id === 'treemap' && renderer.version === layouts.treemap.version;
}
export const EXAMPLE_CHART: ChartDefinition = {
  version: 1, dimensions: ['statusClass'], measures: ['count'], categories: ['waiting','running'],
  colors: ['#d99434','#33ae83'], layers: [{ mark: 'arc', angle: 'count', color: 'statusClass' }],
};
const labels = new Map(Object.entries({month:'Month',day:'Day',weekday:'Weekday',project:'Project',branch:'Branch',statusClass:'Thread status',waiting:'Waiting for you',running:'Running',other:'Other',unknown:'Unknown',count:'Count'}));
export const chartLabel = (key:string) => labels.get(key) ?? key;
// Enforce an unambiguous positive request. Comparisons, negation and conversions need the full design context.
export function arcRequest(request:string) {
  if (/\b(not|without|instead|replace|change from|convert|versus a|rather than|no pie|no donut|bar|scatter|line chart|table)\b/i.test(request)) return;
  if (/\b(?:donut|doughnut)\b/i.test(request)) return 'donut';
  if (/\bpie(?: chart| graph)?\b/i.test(request)) return 'pie';
}
export const chartGuide = [
  'For designed charts (including pie, donut, scatterplot, heatmap, layered trends), return kind query, view table, query and chart. table is only the underlying data view. Never substitute a bar chart for an arc.',
  'Choose the comparison that makes the pattern easiest to see. Use a zero baseline for bar lengths, keep time in order and distinguish series with readable labels. Add a layer only for a requested comparison or a distinct insight. Draw target rules only for supplied thresholds.',
  'Example for blocked vs running agents: ' + JSON.stringify({kind:'query',title:'Waiting vs running agents',view:'table',query:{source:'threads',groupBy:'statusClass',measure:'count'},chart:EXAMPLE_CHART}),
  'For agents blocked awaiting the person, use waiting. For an explicit dependency blocker or transitions between states, report missing evidence. Thread charts count distinct main, open records. Do not infer history from a snapshot.',
  'chart version 1: dimensions (1–3 source grouping fields, query.groupBy first), measures (1–3 supported sums or count, query.measure first), layers (1–4). Optional facet is a dimension. categories selects known enum keys for the first dimension in fixed order. colors holds ordered hex colors. overrides is an optional array of {field,value,color} for exact named categories. domain is auto, expanding, or [min,max] for numeric position axes.',
  'Every mark can show its values on hover. When asked for an interactive chart, also include chart.interaction with type filter and a dimension field (dropdown), or type range and field month or day (from/to selectors). For monthly commit volume with an overlaid trend use source commits, groupBy month, dimensions [month], measures [count], a bar and a distinct-colored line bound to x month and y count, and interaction {type:"range",field:"month"}. Preserve user-requested marks, colors and grouping.',
  'Specialized renderer treemap v1: '+layouts.treemap.description+' Use renderer:{id:"treemap",version:1}, layers:[], dimensions and measures. Example: ticket count by project and feature, area proportional to count. Optional renderer.opacity is 0–1. No transition dataset is available for a Sankey.',
  'Layer mark arc uses angle (measure) and color (single dimension), optional innerRadius 0–65 pixels. Other marks point/rect/bar/line/area/text use x and y fields. rect uses color for intensity. Add rule with numeric target for a horizontal goal. Optional color, size, text bind to named output fields. fill is a hex color, opacity is 0–1. Example scatter: branches by branch, ahead and behind, point x ahead y behind. Use separate groups and measures as needed. For charts use the chart field catalog even where legacy widget views are limited.',
].join('\n');

function record(raw: unknown, allowed: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(k => !allowed.includes(k)))
    throw Error('The chart contains an unsupported setting.');
  return raw as Record<string, unknown>;
}
function list(raw: unknown, allowed: readonly string[], max: number, name: string): string[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > max || !raw.every(v => allowed.includes(v)) || new Set(raw).size !== raw.length)
    throw Error('Choose supported, distinct ' + name + ' for this chart.');
  return [...raw];
}
const numeric = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const hex = (s: unknown): s is string => typeof s === 'string' && /^#[a-f\d]{6}$/i.test(s);
const marks = ['arc','point','rect','bar','line','area','rule','text'];

export const taskQuery: WidgetQuery = {source:'tickets',groupBy:'status',measure:'count'};
export function validateTaskChart(raw:unknown) {
  return validateChart(raw,taskQuery,{groups:['status'],measures:['count'],enums:{status:['open','finished','unmapped','conflicting']}});
}
export function validateChart(raw: unknown, q: WidgetQuery, fields:Pick<(typeof sources)['tickets'],'groups'|'measures'|'enums'> = sources[q.source]): ChartDefinition {
  const c = record(raw,['version','dimensions','measures','layers','facet','categories','colors','overrides','domain','renderer','interaction']);
  if (c.version !== 1) throw Error('This chart version is unavailable.');
  const dimensions = list(c.dimensions,fields.groups,3,'grouping fields');
  const measures = list(c.measures,fields.measures,3,'measures') as WidgetMeasure[];
  if (dimensions[0] !== q.groupBy || measures[0] !== q.measure) throw Error('The first chart dimension and measure must match the query.');
  if (c.interaction !== undefined) {
    const i = record(c.interaction, ['type','field']);
    if (!['filter','range'].includes(String(i.type)) || typeof i.field !== 'string' || !dimensions.includes(i.field) ||
        (i.type === 'range' && i.field !== 'month' && i.field !== 'day')) throw Error('Choose a chart dimension to filter or a day or month to explore by range.');
  }
  const columns = [...dimensions,...measures];
  if (c.facet !== undefined && (typeof c.facet !== 'string' || !dimensions.includes(c.facet))) throw Error('Choose a grouping field for the panels.');
  if (c.categories !== undefined) list(c.categories,fields.enums[dimensions[0]] ?? [],32,'category keys');
  if (c.colors !== undefined && (!Array.isArray(c.colors) || !c.colors.length || c.colors.length > 32 || !c.colors.every(hex))) throw Error('Choose up to 32 hex colors.');
  if (c.overrides !== undefined) {
    if (!Array.isArray(c.overrides) || c.overrides.length > 32) throw Error('Choose up to 32 category color overrides.');
    const used = new Set<string>();
    for (const raw of c.overrides) {
      const o = record(raw,['field','value','color']);
      if (typeof o.field !== 'string' || !dimensions.includes(o.field) || typeof o.value !== 'string' || !o.value.trim() || o.value.length > 160 || !hex(o.color))
        throw Error('Each category color needs a grouping field, category and hex color.');
      const id = JSON.stringify([o.field,o.value]);
      if (used.has(id)) throw Error('Choose one color per category.');
      used.add(id);
    }
  }
  const {domain} = c;
  if (domain !== undefined && domain !== 'auto' && domain !== 'expanding' && !(Array.isArray(domain) && domain.length === 2 && domain.every(numeric) && domain[0] < domain[1]))
    throw Error('Choose a valid numeric scale.');
  if (c.renderer !== undefined) {
    const r = record(c.renderer,['id','version','opacity']);
    if (typeof r.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(r.id) || !Number.isSafeInteger(r.version) || Number(r.version) < 1 ||
      r.opacity !== undefined && (!numeric(r.opacity) || r.opacity < 0 || r.opacity > 1)) throw Error('Invalid chart renderer.');
    if (!Array.isArray(c.layers) || c.layers.length) throw Error('A specialized layout owns its drawing layers.');
    if (installedLayout(r as NonNullable<ChartDefinition['renderer']>) && (dimensions.length > 2 || measures.length !== 1 || c.facet || c.domain))
      throw Error('A treemap needs one or two nested dimensions and one measure.');
    return {...c,dimensions,measures} as unknown as ChartDefinition;
  }
  if (!Array.isArray(c.layers) || !c.layers.length || c.layers.length > 4) throw Error('Use one to four chart layers.');
  for (const rawLayer of c.layers) {
    const l = record(rawLayer,['mark','x','y','angle','color','size','text','target','fill','opacity','innerRadius']);
    if (typeof l.mark !== 'string' || !marks.includes(l.mark)) throw Error('Choose a supported drawing mark.');
    for (const k of ['x','y','angle','color','size','text']) if (l[k] !== undefined && (typeof l[k] !== 'string' || !columns.includes(l[k] as string))) throw Error('Unknown chart field for ' + k + '.');
    if (l.fill !== undefined && !hex(l.fill) || l.opacity !== undefined && (!numeric(l.opacity) || l.opacity < 0 || l.opacity > 1)) throw Error('Choose a hex fill and opacity between zero and one.');
    if (l.innerRadius !== undefined && (l.mark !== 'arc' || !numeric(l.innerRadius) || l.innerRadius < 0 || l.innerRadius > 65)) throw Error('Use a donut radius between 0 and 65.');
    if (l.mark === 'arc') {
      if (dimensions.length !== 1 || l.color !== dimensions[0] || !measures.includes(l.angle as WidgetMeasure) || c.layers.length !== 1 || c.facet) throw Error('A pie needs one category and a nonnegative measure.');
    } else if (l.mark === 'rule') {
      if (!numeric(l.target) || c.layers.length < 2) throw Error('Add the target to a chart with a numeric vertical axis.');
    } else if (!l.x || !l.y || (l.mark === 'text' && !l.text)) throw Error('Select the fields to place on both chart axes.');
    if (l.mark !== 'rule' && l.target !== undefined || l.mark !== 'arc' && l.angle !== undefined || l.size !== undefined && !measures.includes(l.size as WidgetMeasure))
      throw Error('The chart layer has incompatible field bindings.');
  }
  if (c.layers.some(l => l.mark === 'rule') && !c.layers.some(l => measures.includes(l.y))) throw Error('A target requires a numeric vertical axis.');
  return { ...c, dimensions, measures } as unknown as ChartDefinition;
}
