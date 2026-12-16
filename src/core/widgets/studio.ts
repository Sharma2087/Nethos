// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { renderWidgetHtml } from './html-view';
import type { WidgetData, WidgetResult, WidgetSpec } from './types';
import type { DesignerChoice } from './drafts';

export type StudioMode = 'ask' | 'edit';
export interface StudioTurn {
  at:number; mode:StudioMode; question:string; answer:string; provider:string; model?:string;
  explicitProvider?:boolean;
  narrowed?:boolean;
  omitHistory?:boolean;
  sourceAt?:number; rows?:number; total?:number; evidence?:{ref:string; text:string}[];
}
export interface StudioView {
  revision:string;
  turns:StudioTurn[];
  versions:{id:string; title:string; at:number; summary:string}[];
  preview?:WidgetResult;
  previewError?:string;
  changes?:string[];
  proof?:string;
  configured:DesignerChoice;
}
export interface StudioRequest {
  expected:WidgetSpec;
  action:'open'|'ask'|'edit'|'version'|'discard'|'clear'|'apply';
  revision?:string;
  question?:string;
  choice?:DesignerChoice;
  provider?:DesignerChoice;
  context?:string;
  includeRows?:boolean;
  includeHistory?:boolean;
  filter?:string;
  version?:string;
  proof?:string;
}
/** Keep opt-outs across reloads. Never store a filter term or silently expand a subset. */
export function sharingDefaults(turns:StudioTurn[]) {
  const optedIn=(mode:StudioMode)=>{
    const previous=turns.slice().reverse().find(t=>t.mode===mode);
    return previous ? previous.rows!==undefined && !previous.narrowed : mode==='ask';
  };
  return {rows:{ask:optedIn('ask'),edit:optedIn('edit')},recent:!turns.at(-1)?.omitHistory};
}

type Cell = string | number | undefined;
const date = (value:Cell) => {
  if (!Number.isFinite(Number(value))) return value;
  const d = new Date(Number(value));
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};

/** Project the displayed columns only. Hidden navigation targets, tool arguments and IDs stay local. */
function table(d?:WidgetData): { columns:string[]; values:Cell[][]; more?:number } {
  if (!d) return {columns:[],values:[]};
  switch (d.kind) {
    case 'stat': return {columns:['label','value','foot'],values:[[d.label,d.value,d.foot]]};
    case 'brief': return {columns:['text'],values:[[d.text]]};
    case 'series': return {
      columns:[d.axisLabel || (d.axis==='day'?'Day':'Group'),...d.series.map(s=>s.label || d.unit)],
      values:d.x.map((x,i)=>[d.axis==='day'?date(x):x,...d.series.map(s=>s.values[i])]),
    };
    default: {
      const columns=(d.kind==='chart'?d.columns:d.columns.map(c=>c.key)).filter(c=>!c.startsWith('_'));
      return {columns,values:d.rows.map(row=>columns.map(c=>c==='day'?date(row[c]):row[c])),more:d.kind==='table'?d.more:undefined};
    }
  }
}

export function widgetContext(r:WidgetResult, turns:StudioTurn[], mode:StudioMode, includeRows:boolean, includeHistory:boolean, filter:string, provider:DesignerChoice) {
  if (r.spec.kind === 'snapshot' || r.spec.localTable !== undefined) throw Error('File snapshots stay local. Chat is unavailable for this widget.');
  const {kind,title,metric,query,view,groupBy,days,limit,chart,appearance,html}=r.spec;
  const {columns,values,more}=table(r.data);
  const term = filter.trim().toLowerCase();
  const records:{ref:string; cells:Cell[]}[]=[];
  let remaining=32_000, matching=0;
  if (includeRows) values.forEach((cells,i)=>{
    if (term && !cells.some(c=>String(c??'').toLowerCase().includes(term))) return;
    matching++;
    const item={ref:'R'+(i+1),cells};
    remaining-=JSON.stringify(item).length;
    if (remaining>=0) records.push(item);
  });
  const recent=includeHistory ? turns.filter(t=>t.provider===provider.provider && t.model===provider.model)
    .slice(-6).map(t=>({mode:t.mode,question:t.question,answer:t.answer.slice(0,1600)})) : [];
  // Ask needs the aggregation, never the HTML or an implicit copy of hidden data.
  let canvas;
  if (html?.includes('<widget-canvas') && r.data) {
    try {canvas=renderWidgetHtml(html,title,r.data).grid?.design;}
    catch { /* Preserve access to source rows when the layout no longer matches. */ }
  }
  const payload={
    widget:{kind,title,metric,query,view,groupBy,days,limit,canvas,...(mode==='edit'?{chart,appearance,html,cols:r.spec.place ? r.spec.cols : undefined}:{})},
    columns, bindings:r.data?.kind==='series'?['x','total']:columns,
    unit:r.data?.kind==='series'?r.data.unit:undefined,
    data:includeRows ? {note:r.note,stale:!!r.error,empty:r.data?.kind==='chart'?r.data.empty:undefined,
      total:values.length,more,filter:term || undefined,matching,omitted:matching-records.length,records} : undefined,
    recent,
  };
  return {text:JSON.stringify(payload),records,columns,matching,total:values.length,recent:recent.length};
}

export function changesBetween(before:WidgetSpec,after:WidgetSpec) {
  const changes:string[]=[];
  if (before.title!==after.title) changes.push('Title');
  if (before.kind!==after.kind || before.metric!==after.metric || before.query?.source!==after.query?.source)
    changes.push('Source → '+(after.query?.source || after.metric || after.kind));
  if (JSON.stringify([before.query,before.groupBy,before.days,before.limit])!==JSON.stringify([after.query,after.groupBy,after.days,after.limit])) changes.push('Calculation or filters');
  if (before.view!==after.view || JSON.stringify(before.chart)!==JSON.stringify(after.chart)) changes.push('View');
  if (before.html!==after.html) changes.push('Layout');
  if (JSON.stringify(before.appearance)!==JSON.stringify(after.appearance)) changes.push('Appearance');
  return changes;
}

export function evidenceFor(answer:string,context:ReturnType<typeof widgetContext>) {
  const refs = new Set(Array.from(answer.matchAll(/\[(R\d+)\]/g), m=>m[1]));
  const rows = context.records.filter(row=>refs.has(row.ref));
  if (rows.length!==refs.size) throw Error('The answer referenced rows outside this snapshot. Retry with a narrower question.');
  return rows.slice(0,12).map(({ref,cells})=>({ref,text:context.columns.map((key,i)=>key+' · '+(cells[i]??'—')).join('   /   ').slice(0,1000)}));
}
