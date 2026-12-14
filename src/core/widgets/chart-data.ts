// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { validateChart, chartLabel } from './chart-spec';
import type { MetricContext } from './metrics';
import { dayStarts } from './presentation';
import { commitWindowLabel, match, rows, validateQuery } from './query';
import type { WidgetData, WidgetSpec } from './types';

/** Compute exclusively from the scoped observation. The model supplies no data values. */
export function computeChart(spec: WidgetSpec, ctx: MetricContext): { data: WidgetData; note: string } {
  const q = validateQuery(spec.query,'table');
  const chart = validateChart(spec.chart,q);
  const { dimensions, measures, categories } = chart;
  const columns = [...dimensions,...measures];
  const notes = new Set<string>();
  if (q.source === 'commits') notes.add('Reachable Git commits by local committer date. ' + commitWindowLabel(q));
  const unavailable = new Set<string>();
  const buckets = new Map<string,Record<string,string | number>>();
  const units = new Set<string>();
  const statusBased = dimensions.includes('statusClass') || q.filters?.some(f => f.field === 'statusClass');
  const identities = new Map<string,Map<string,string>>();
  const groupedLabels = new Map<Record<string,string|number>,[string,string,string][]>();
  const start = q.source === 'landings' ? dayStarts(ctx.now,q.days!)[0] : undefined;
  const comparing = dimensions[0] === 'statusClass' && categories?.length === 2 && ['waiting','running'].every(k => categories.includes(k));
  let excluded = 0, missing = 0, unknown = 0, known = 0, included = 0;
  const partialSources = q.source === 'threads' ? ctx.sources?.filter(s => !s.disabled && (!s.ok || s.degraded?.some(k => k === 'turn' || k === 'live state'))) ?? [] : [];
  if (partialSources.length) notes.add('Incomplete status coverage for ' + partialSources.map(s => s.label).join(', ') + '.');
  for (const row of rows(ctx,q,notes,unavailable,true)) {
    if (start !== undefined && (typeof row.day !== 'number' || row.day < start || row.day > ctx.now)) continue;
    const matches = q.filters?.map(f => match(row,f)) ?? [];
    if (matches.includes(false)) continue;
    if (matches.includes(undefined)) { missing++; continue; }
    if (statusBased && row.statusClass === 'unknown') unknown++; else known++;
    const labels = dimensions.map(d => d === 'day' ? new Date(Number(row.day)).setHours(0,0,0,0) : String(row[d] ?? 'Not recorded'));
    if (categories && !categories.includes(String(labels[0]))) { excluded++; continue; }
    const values = measures.map(m => m === 'count' ? row.count ?? 1 : row[m]);
    if (values.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) { missing++; continue; }
    if (measures.includes('points')) units.add(String(row.estimateUnit));
    const keys = dimensions.map((d,i) => d === 'feature' ? [row.projectId,row.featureId] : d === 'project' ? row.projectId : labels[i]);
    const key = JSON.stringify(keys);
    const bucket = buckets.get(key) ?? Object.fromEntries(dimensions.map((d,i) => [d,labels[i]]));
    if (!buckets.has(key)) {
      const labelsToCheck:[string,string,string][] = [];
      for (const d of dimensions) {
        if (d !== 'project' && d !== 'feature') continue;
        const name = String(row[d]), identity = JSON.stringify(d === 'project' ? row.projectId : [row.projectId,row.featureId]);
        const byName = JSON.stringify([d,name]);
        const group = identities.get(byName) ?? new Map<string,string>();
        if (!group.has(identity)) {
          const base = d === 'feature' ? [name,row.featureKey,row.project].filter(Boolean).join(' · ') : name;
          let unique = base, suffix = 1;
          while ([...group.values()].includes(unique)) unique = base + ' (' + ++suffix + ')';
          group.set(identity,unique);identities.set(byName,group);
        }
        labelsToCheck.push([d,byName,identity]);
      }
      groupedLabels.set(bucket,labelsToCheck);
    }
    measures.forEach((m,i) => { bucket[m] = Number(bucket[m] ?? 0) + Number(values[i]); });
    buckets.set(key,bucket);
    if (buckets.size > 1500) throw Error('This chart has over 1,500 groups. Narrow the scope or group by a broader field.');
    included++;
  }
  for (const [bucket,labels] of groupedLabels) for (const [field,key,identity] of labels) {
    const names = identities.get(key)!;
    if (names.size > 1) bucket[field] = names.get(identity)!;
  }
  const result = (data: WidgetData) => ({data, note:[...notes].join(' ')});
  if (measures.includes('points') && (units.size > 1 || missing || unavailable.size)) {
    notes.add('Choose one estimate scale with complete coverage.');
    return result({kind:'stat',value:'—',label:'Estimates unavailable'});
  }
  if (missing) notes.add(missing + ' records lacked a required field.');
  if (unknown) notes.add(unknown + ' threads have no current status.');
  const noThreadEvidence = q.source === 'threads' && !known && (unknown || partialSources.length || ctx.sources && !ctx.sources.some(s => s.ok && !s.disabled));
  if (!ctx.projects.length || unavailable.size === ctx.projects.length || noThreadEvidence || (!included && missing)) {
    return result({kind:'chart',columns,rows:[],empty:q.source === 'threads' ? 'Status unavailable.' : q.source === 'commits' ? 'Commit history unavailable. Check the project and its local branch.' : 'Data unavailable.'});
  }
  if (comparing) {
    notes.add(included + ' running or waiting · ' + excluded + ' other threads outside this comparison. Waiting means the thread needs your input.');
  } else {
    notes.add(measures.map(m => m === 'count' ? 'Count of ' + q.source : 'Sum of ' + m).join(', ') + ' by ' + dimensions.map(chartLabel).join(' and ') + '.');
    if (excluded) notes.add(excluded + ' records outside the selected categories.');
  }
  for (const f of q.filters ?? []) notes.add(f.field + ' ' + ({eq:'=',neq:'≠',gte:'≥',lte:'≤'}[f.op]) + ' ' + f.value + '.');
  if (start !== undefined) notes.add('Last ' + q.days + ' calendar days of recorded landings.');
  if (categories && dimensions.length === 1 && measures.length === 1 && measures[0] === 'count') {
    for (const key of categories) if (!buckets.has(JSON.stringify([key]))) buckets.set(JSON.stringify([key]),{[dimensions[0]]:key,count:0});
  }
  const output = [...buckets.values()];
  output.sort((a,b) => {
    for (const dim of dimensions) {
      const av = a[dim], bv = b[dim];
      const order = dim === dimensions[0] && categories ? categories.indexOf(String(av)) - categories.indexOf(String(bv)) :
        typeof av === 'number' && typeof bv === 'number' ? av-bv : String(av).localeCompare(String(bv));
      if (order) return order;
    }
    return 0;
  });
  if (output.some(r => measures.some(m => !Number.isFinite(r[m])))) throw Error('The chart exceeds the supported numeric range.');
  if (chart.facet && new Set(output.map(r => r[chart.facet!])).size > 12) throw Error('Choose up to twelve panels or narrow the chart scope.');
  const position = chart.layers.flatMap(l => [l.x,l.y]).filter((k): k is typeof measures[number] => measures.includes(k as typeof measures[number]));
  const values = output.flatMap(r => position.map(k => Number(r[k])));
  const domain = chart.domain;
  if (Array.isArray(domain) && values.some(n => n < domain[0] || n > domain[1])) notes.add('Some values exceed the fixed axis. See the data table for exact values.');
  const extent: [number,number] = [Math.min(0,...values),Math.max(1,...values)];
  const empty = !output.length || (chart.layers[0]?.mark === 'arc' || chart.renderer?.id === 'treemap') && !output.some(r => Number(r[chart.layers[0]?.angle ?? measures[0]]) > 0);
  return result({kind:'chart',columns,rows:output, ...(chart.domain === 'expanding' ? {extent} : {}),
    ...(empty ? {empty:comparing ? 'No threads running or waiting.' : 'No matching values to plot.'} : {})});
}
