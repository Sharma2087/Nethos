// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const MAX_VIEW_LENGTH = 56_000;

const inlineDataError = 'Use inline chart data with simple text, numbers or true/false values.';
const chartError = 'Use a chart with inline data and local controls.';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const reserved = new Set(['__proto__','prototype','constructor']);
const excludedSettings = new Set([
  'url','href','image','repeat','facet','lookup','sequence','graticule','sphere','impute','density',
  'regression','loess','pivot','flatten','fold','element','debounce','throttle',
]);
const sizeSettings = new Set(['width','height','tickCount','maxbins','limit','steps']);
const localControls = new Set(['checkbox','radio','range','select']);

const plotMarks = new Set('arc area bar boxplot circle errorband errorbar geoshape line point rect rule square text tick trail'.split(' '));

/** A portable plot describes its presentation. Nethos supplies the sole dataset at display time. */
export function widgetPlot(source: string) {
  const spec = replyChartSpec(source);
  const encodes = new Set<string>();
  const derived = new Set<string>();
  let arc = false, donut = false;
  function walk(value: unknown) {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!isRecord(value)) return;
    if ('data' in value || 'datasets' in value) throw Error('The widget supplies live rows. Leave data and datasets out of the plot.');
    if ('mark' in value) {
      const mark = value.mark;
      const type = isRecord(mark) ? mark.type : mark;
      if (typeof type !== 'string' || !plotMarks.has(type)) throw Error('Choose a supported Vega-Lite mark.');
      if (type === 'arc') {
        arc = true;
        if (isRecord(mark) && typeof mark.innerRadius === 'number' && mark.innerRadius > 0) donut = true;
      }
    }
    if (typeof value.field === 'string' && value.field !== '*') encodes.add(value.field);
    for (const name of Array.isArray(value.as) ? value.as : [value.as]) if (typeof name === 'string') derived.add(name);
    Object.values(value).forEach(walk);
  }
  // Check the original as the reply validator can resolve and remove named datasets.
  walk(JSON.parse(source));
  return {spec, fields:[...encodes].filter(name => !derived.has(name)), arc, donut};
}

function inlineRows(value: unknown) {
  if (!Array.isArray(value) || value.length > 1000) throw Error(inlineDataError);
  for (const row of value) {
    if (!isRecord(row) || Object.keys(row).length > 48) throw Error(inlineDataError);
    for (const [k,v] of Object.entries(row)) {
      if (reserved.has(k) || !(v === null || ['number','boolean','string'].includes(typeof v))) throw Error(inlineDataError);
    }
  }
  return value;
}

// Use the ordinary Vega-Lite grammar for marks, layers and selections. Resolve named
// datasets inside this one reply and bound the work before it reaches the compiler.
export function replyChartSpec(source: string): Record<string, unknown> {
  if (source.length > MAX_VIEW_LENGTH) throw Error('This chart is too large to preview.');
  const input: unknown = JSON.parse(source);
  if (!isRecord(input) || !(input.mark || input.layer || input.hconcat || input.vconcat || input.concat)) throw Error(chartError);
  delete input.$schema;
  const datasets = new Map<string, unknown[]>();
  if (input.datasets !== undefined) {
    if (!isRecord(input.datasets) || Object.keys(input.datasets).length > 16) throw Error(inlineDataError);
    for (const [name,rows] of Object.entries(input.datasets)) datasets.set(name,inlineRows(rows));
    delete input.datasets;
  }
  let nodes = 0, rows = 0, views = 0;
  function inspect(value: unknown, depth: number) {
    if (++nodes > 14000 || depth > 24) throw Error('This chart is too complex to preview.');
    if (Array.isArray(value)) {
      value.forEach(x => inspect(x, depth + 1));
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (reserved.has(key) || excludedSettings.has(key)) throw Error(chartError);
      if (key === 'data') {
        if (!isRecord(item) || Object.keys(item).length !== 1) throw Error(inlineDataError);
        const values = typeof item.name === 'string' ? datasets.get(item.name) : inlineRows(item.values);
        if (!values) throw Error(inlineDataError);
        rows += values.length;
        if (rows > 1000) throw Error(inlineDataError);
        value.data = {values};
        continue;
      }
      if (key === 'mark' && (++views > 16 || item === 'image' || (isRecord(item) && item.type === 'image'))) throw Error(chartError);
      if (sizeSettings.has(key) && typeof item === 'number' && (item < 0 || item > 1600)) throw Error(chartError);
      if (key === 'step' && typeof item === 'number' && item <= 0) throw Error(chartError);
      if (key === 'input' && (typeof item !== 'string' || !localControls.has(item))) throw Error(chartError);
      if ((key === 'type' && item === 'timer') || (key === 'on' && typeof item === 'string' && /timer/i.test(item))) throw Error(chartError);
      inspect(item, depth + 1);
    }
  }
  inspect(input, 0);
  if (!views) throw Error(chartError);
  return input;
}
