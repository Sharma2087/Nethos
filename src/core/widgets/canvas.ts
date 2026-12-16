// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT
import type { WidgetData } from './types';

type Row = Record<string, string | number | undefined>;
export interface CanvasDesign {
  group:string;
  measure:string;
  split?:string;
  view:'bars'|'matrix';
}
export interface CanvasPick {group?:string; series?:string}
export const canvasGuide = [
  'For a dashboard with drill-down use one empty top-level <widget-canvas group="feature" split="status" measure="count" view="bars"/> in html.',
  'It draws stacked bars or a matrix (view="matrix"). Selecting a group or series filters the HTML rows and summaries below it. One clear comparison is enough.',
  'Use actual chart dimensions, an optional split with up to 12 categories and one non-negative numeric measure summed by group. For two-column grouped query tables use group="x" and measure="value". For series use x and total. Never include sample data, scripts, a second plot or field names from a screenshot.',
].join(' ');

export function canvasDesign(raw:Record<string,string>):CanvasDesign {
  const {group,measure,split,view='bars'}=raw;
  const fields=split===undefined?[group,measure]:[group,measure,split];
  if (Object.keys(raw).some(k=>!['group','measure','split','view'].includes(k)) ||
      fields.some(k=>typeof k!=='string' || !/^[a-zA-Z][\w-]{0,63}$/.test(k)) ||
      new Set(fields).size!==fields.length || (view!=='matrix' && view!=='bars'))
    throw Error('Choose different columns for the group, value and optional breakdown. Use bars or matrix.');
  return {group,measure,...(split?{split}:{}),view};
}
export function canvasTag(d:CanvasDesign) {
  const c=canvasDesign({...d});
  return '<widget-canvas group="'+c.group+'" measure="'+c.measure+'"'+(c.split?' split="'+c.split+'"':'')+' view="'+c.view+'"/>';
}
/** The HTML compiler allows only one empty top-level canvas. Preserve all surrounding bindings. */
export function replaceCanvas(html:string,design:CanvasDesign) {
  return html.replace(/<widget-canvas\s[^>]*?(?:\/>|><\/widget-canvas\s*>)/,canvasTag(design));
}
export function canvasFields(data:WidgetData) {
  switch(data.kind) {
    case 'chart': return data.columns;
    case 'table': return data.columns.map(c=>c.key);
    case 'series': return ['x','total',...data.series.map(s=>s.key)];
    default: return [];
  }
}
export function canvasGrid(design:CanvasDesign,fields:string[],records:Row[]) {
  const {group,measure,split}=design;
  for (const key of [group,measure,split]) if (key && !fields.includes(key))
    throw Error('Missing column “'+key+'”. Choose a column from this source.');
  if(records.length>1500) throw Error('Narrow the source to 1,500 grouped rows or fewer.');
  const groups=new Map<string,Map<string,number>>(),series=new Map<string,number>();
  let total=0;
  for(const row of records) {
    const label=row[group], segment=split?row[split]:measure, amount=row[measure];
    if(label===undefined || !String(label).trim() || segment===undefined || !String(segment).trim())
      throw Error('Choose a group and breakdown without empty values.');
    if(typeof amount!=='number' || !Number.isFinite(amount) || amount<0)
      throw Error('Choose a numeric column with non-negative values to sum.');
    const k=String(label),s=String(segment);
    const g=groups.get(k)??new Map<string,number>();
    g.set(s,(g.get(s)??0)+amount);
    groups.set(k,g);
    series.set(s,(series.get(s)??0)+amount);
    total+=amount;
    if(!Number.isFinite(total)) throw Error('These totals exceed the supported numeric range.');
    if(series.size>12) throw Error('Break down by a field with 12 or fewer values, or remove the breakdown.');
  }
  return {groups,series,total,design};
}
export type CanvasGrid=ReturnType<typeof canvasGrid>;

/** One actionable group from the counted records. Never infer a status from the name. */
export function canvasInsight({design,groups,series}:CanvasGrid,source?:string) {
  if(design.measure!=='count') return;
  const key=source==='tickets' && design.group==='feature' && design.split==='status' ? 'blocked'
    :source==='threads' && design.group==='tool' && design.split==='statusClass' ? 'waiting':undefined;
  if(!key) return;
  const total=series.get(key);
  if(!total) return;
  let best=0, group='';
  for(const [name,values] of groups) {
    const n=values.get(key)??0;
    if(n>best){best=n;group=name;}
  }
  if(best) return {group,series:key,amount:best,total};
}
