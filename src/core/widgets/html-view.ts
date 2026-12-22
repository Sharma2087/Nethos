// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { DOMParser, type Node, type Element } from '@xmldom/xmldom';
import { canvasGuide, canvasDesign, canvasGrid, canvasFields, type CanvasPick } from './canvas';
import type { WidgetData } from './types';
import { MAX_VIEW_LENGTH, widgetPlot } from './plot-grammar';

const tags = new Set('article section aside header footer main div span p h1 h2 h3 h4 strong b em i small code pre blockquote hr br ul ol li dl dt dd figure figcaption table thead tbody tfoot tr th td caption details summary meter progress label input select option style mark sub sup kbd widget-rows'.split(' '));
const attrs = new Set('class id style title role aria-label aria-live aria-labelledby aria-describedby open name for value max min low high optimum step colspan rowspan scope checked selected type'.split(' '));
const token = /{{(title|label|value|rows\.count|(?:sum|mean|min|max|row)\.[A-Za-z_][\w-]{0,63})}}/g;
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]!));
const unsafeCSS = /@import|url\s*\(|image-set\s*\(|[<>\\]/i;
export class WidgetLayoutError extends Error {}
const fail = (message: string): never => { throw new WidgetLayoutError(message); };

export const htmlGuide = [
  canvasGuide,
  'For a custom interactive layout, expandable cards or HTML, add html to a supported recipe. The host fills it from the live dataset each refresh.',
  'For a small app, design one useful interaction with the available source columns. For example, a branch directory can pair searchable widget-rows with a filtered sum of commits ahead. Label shared commits as possibly counted more than once. Use widget-canvas for a selectable bar chart or matrix. Never simulate a write, external action or persistent form. Return unsupported if the requested task needs one.',
  'Use a well-formed HTML fragment with quoted attributes and closed tags. Native details/summary, checkbox/radio/range inputs, tables, meters, plain CSS and theme colors var(--ink), var(--surface), var(--accent) work. No scripts, links, external assets or forms.',
  'Design the content inside the existing widget. Let it reflow without fixed page widths. Prefer aligned rows with one useful summary per item. Reveal extra context with details/summary. Add search or sort only when it helps navigate the results. Label real controls, keep keyboard focus visible and avoid hover-only information.',
  'Use <widget-rows>...</widget-rows> to repeat a layout for the visible data. Up to four separate regions can share one row filter and ordering. Optional attributes searchable="true" and sortable="true" add local filter and ordering controls. Inside, {{label}} and {{value}} show the row label and value. {{row.FIELD}} addresses a displayed column. {{title}} is the widget title. Bind in text. On meter or progress use value="{{value}}" or value="{{row.FIELD}}" and optionally max="{{max.FIELD}}". Include a live binding. Keep the layout usable at card and window widths.',
  'Outside widget-rows use {{rows.count}}, {{sum.FIELD}}, {{mean.FIELD}}, {{min.FIELD}} or {{max.FIELD}} in headings and summaries. They recalculate over all filtered rows, including those beyond the display limit. FIELD is the exact numeric column key in columns, e.g. {{sum.ahead}} for columns ["branch","ahead"]. Use total for series and value for a stat.',
  'For graph workspaces place one <widget-plot>JSON</widget-plot> at the root. Inside use a Vega-Lite specification with marks, layered or concatenated views, encoding, tooltips and local selection or range parameters. Omit data/datasets. The host binds label, value and visible source columns. Escape XML-sensitive text inside the JSON. The plot appears above the optional HTML details and follows the same row filter. Use this for interactive combinations beyond the chart presets.',
  'Example html: <widget-plot>{"mark":"tick","encoding":{"x":{"field":"value","type":"quantitative"},"y":{"field":"label","type":"nominal"}}}</widget-plot><widget-rows searchable="true"><details><summary>{{label}}</summary><p>{{value}}</p></details></widget-rows>.',
].join(' ');

type Row = Record<string, string | number | undefined>;
type Item = { label: string; value: string; fields: Row };
function items(data: WidgetData): Item[] {
  if (data.kind === 'stat') return [{label:data.label,value:data.value,fields:{label:data.label,value:data.value,foot:data.foot}}];
  if (data.kind === 'brief') return [{label:'Brief',value:data.text,fields:{text:data.text}}];
  if (data.kind === 'series') return data.x.map((x,i) => {
    const label = data.axis === 'day' ? new Date(Number(x)).toLocaleDateString() : x;
    const value = data.series.reduce((sum,s) => sum + (s.values[i] ?? 0),0);
    return {label,value:String(value),fields:{...Object.fromEntries(data.series.map(s => [s.key,s.values[i]])),x:label,total:value}};
  });
  const columns = data.kind === 'chart' ? data.columns : data.columns.map(c => c.key);
  return data.rows.map(row => {
    const fields = Object.fromEntries(columns.map(k => [k,row[k]]));
    const values = columns.map(k => String(fields[k] ?? ''));
    return {label:values[0] ?? '',value:values.slice(1).join(' · ') || values[0] || '',fields};
  });
}

function compile(source: unknown) {
  if (typeof source !== 'string' || !source.trim() || source.length > 8000 || /<!|<\?/.test(source))
    return fail('Use a self-contained HTML fragment of up to 8,000 characters.');
  let doc;
  try {
    doc = new DOMParser({onError:() => {throw Error();}}).parseFromString('<root>'+source+'</root>','application/xml');
  } catch { return fail('Close each HTML element and quote its attributes so the layout can be read.'); }
  let searchable = false, sortable = false;
  let canvas: ReturnType<typeof canvasDesign> | undefined;
  let plot: ReturnType<typeof widgetPlot> | undefined;
  let nodes = 0, repetitions = 0, live = false, repeatNodes = 0;
  const boundFields = new Set<string>();
  function bind(name: string) {
    live = true;
    if (name !== 'rows.count') boundFields.add(name.slice(name.indexOf('.') + 1));
  }
  const check = (node: Node, inside: boolean, depth: number) => {
    if (++nodes > 300 || depth > 22) fail('Simplify the HTML layout before saving.');
    if (inside) repeatNodes++;
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? '';
      const rest = text.replace(token, (_,name:string) => {
        if (name !== 'title') {
          if (!inside && (name === 'value' || name === 'label' || name.startsWith('row.'))) fail('Place live row fields inside widget-rows.');
          bind(name);
        }
        return '';
      });
      if (/{{|}}/.test(rest) && node.parentNode?.nodeName !== 'style') fail('Use a supported live field in this layout.');
      return;
    }
    const el = node as Element, tag = el.tagName;
    if (tag === 'widget-canvas') {
      if (plot || canvas || depth !== 0 || el.namespaceURI || el.childNodes.length)
        fail('Use a single, empty widget-canvas at the top of your layout.');
      canvas = canvasDesign(Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value])));
      bind(canvas.measure);
      return;
    }
    if (tag === 'widget-plot') {
      if (canvas || plot || depth !== 0 || el.namespaceURI || el.attributes.length || Array.from(el.childNodes).some(n => n.nodeType !== 3))
        fail('Use one top-level widget-plot containing only its JSON definition.');
      plot = widgetPlot(el.textContent || '');
      live = true;
      for (const field of plot.fields) boundFields.add(field);
      return;
    }
    if (node.nodeType !== 1 || !tags.has(tag) || el.namespaceURI) fail('Use supported HTML elements and native controls.');
    if (tag === 'widget-rows') {
      if (inside || ++repetitions > 4) fail('Use up to four separate widget-rows regions without nesting.');
      for (const a of Array.from(el.attributes)) {
        if (!['searchable','sortable'].includes(a.name) || a.value !== 'true') fail('Use searchable="true" or sortable="true" on widget-rows.');
      }
      searchable ||= el.hasAttribute('searchable');
      sortable ||= el.hasAttribute('sortable');
    }
    if (tag === 'style' && (inside || unsafeCSS.test(el.textContent || '') || (el.textContent || '').includes('{{'))) fail('Use local, static CSS in this layout.');
    if (tag === 'input' && !['checkbox','radio','range'].includes(el.getAttribute('type') || '')) fail('Use a checkbox, radio button or range control.');
    for (const a of Array.from(el.attributes)) {
      if (tag === 'widget-rows') continue;
      if (!attrs.has(a.name) || a.name === 'style' && unsafeCSS.test(a.value)) fail('This layout contains an unsupported attribute or external style.');
      if (a.value.includes('{{') || a.value.includes('}}')) {
        const measurement=['meter','progress'].includes(tag) && ['min','max','value'].includes(a.name);
        const single=a.value.match(token);
        if (!measurement || single?.length!==1 || single[0]!==a.value ||
          (!inside && /^{{(?:row\.|label|value)/.test(a.value)) || a.value==='{{title}}' || a.value==='{{label}}')
          fail('Use live fields only in text or a numeric meter or progress attribute.');
        bind(a.value.slice(2,-2));
      }
    }
    for (const child of Array.from(el.childNodes)) check(child,inside || tag === 'widget-rows',depth+1);
  };
  const roots = Array.from(doc.documentElement!.childNodes);
  roots.forEach(n => check(n,false,0));
  if (!live) fail('Bind a row label or value so this widget updates with its data.');
  return {roots,repeatNodes,nodes,searchable,sortable,plot,canvas,repetitions,boundFields};
}

export function htmlHasArc(source:string, donut:boolean): boolean {
  const plot = compile(source).plot;
  return !!(donut ? plot?.donut : plot?.arc);
}

export function validateWidgetHtml(source: unknown): string {
  compile(source);
  return source as string;
}

export type WidgetOrder = 'source' | 'label' | 'highest' | 'lowest';

/** A linked selection lets the reader pick a month in either layer. */
const activityPlot = {
  encoding:{
    x:{field:'label',type:'ordinal',title:'Month',sort:'ascending'},
    y:{field:'value',type:'quantitative',title:'Commits'},
    tooltip:[{field:'label',title:'Month'},{field:'value',type:'quantitative',title:'Commits'}],
  },
  layer:[
    {mark:{type:'bar',cornerRadiusTopLeft:4,cornerRadiusTopRight:4},params:[{name:'monthPick',select:{type:'point',fields:['label'],on:'click',clear:'dblclick'}}],encoding:{opacity:{condition:{param:'monthPick',value:0.8},value:0.25}}},
    {mark:{type:'line',point:true,color:'#448f86'}},
  ],
};
export const MONTHLY_WORKSPACE = '<widget-plot>'+JSON.stringify(activityPlot)+'</widget-plot><widget-rows searchable="true" sortable="true"><details><summary>{{label}}</summary><p>{{value}} commits</p></details></widget-rows>';
const collator = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
export function renderWidgetHtml(source: string, title: string, data: WidgetData, filter = '', order: WidgetOrder = 'source', picked: CanvasPick = {}) {
  const {roots,repeatNodes,nodes,searchable,sortable,plot,canvas,repetitions,boundFields} = compile(source);
  const sourceRows = items(data);
  const term = searchable ? filter.trim().toLocaleLowerCase() : '';
  const matches = term ? sourceRows.filter(row => [row.label,row.value,...Object.values(row.fields)]
    .some(value => String(value ?? '').toLocaleLowerCase().includes(term))) : sourceRows;
  const grid=canvas ? canvasGrid(canvas,canvasFields(data),matches.map(r=>r.fields)) : undefined;
  const rows=canvas?matches.filter(({fields})=>
    (picked.group===undefined || String(fields[canvas.group])===picked.group) &&
    (picked.series===undefined || String(canvas.split?fields[canvas.split]:canvas.measure)===picked.series)):matches;
  if (sortable && order !== 'source') rows.sort((a,b) => {
    if (order === 'label') return collator.compare(a.label,b.label);
    const numeric = a.value.trim() && b.value.trim() && Number.isFinite(Number(a.value)) && Number.isFinite(Number(b.value));
    const comparison = numeric ? Number(a.value)-Number(b.value) : collator.compare(a.value,b.value);
    return order === 'highest' ? -comparison : comparison;
  });
  const limit = Math.min(60, Math.max(1,Math.floor((1250-nodes)/Math.max(repeatNodes,1))));
  let renderedRows = repetitions ? Math.min(limit,rows.length) : 0;
  function binding(row:Item,field:string) {
    if (Object.hasOwn(row.fields,field)) return row.fields[field];
    // The same implicit value available in {{value}} and in interactive plots.
    if (field==='value' && (data.kind==='series' || (data.kind==='chart'||data.kind==='table') && data.columns.length===2))
      return row.value;
    return fail('The layout asks for an unavailable column '+field+'. Check the listed fields.');
  }
  const summaries = new Map<string,string>([['rows.count',String(rows.length)]]);
  function summary(name:string) {
    if (summaries.has(name)) return summaries.get(name)!;
    const [operation,field] = name.split('.');
    const values=rows.map(row=>{
      const cell=binding(row,field);
      if (cell===undefined || !String(cell).trim() || !Number.isFinite(Number(cell)))
        fail('Choose a numeric field for the summary.');
      return Number(cell);
    });
    const sum=values.reduce((n,v)=>n+v,0);
    const result=operation==='sum'?sum:operation==='mean'?sum/values.length:
      operation==='min'?Math.min(...values):Math.max(...values);
    const formatted=values.length && Number.isFinite(result)?String(Number(result.toFixed(4))):'—';
    summaries.set(name,formatted);
    return formatted;
  }
  const render = (node: Node, row?: Item): string => {
    if (node.nodeType === 3) return escape((node.nodeValue || '').replace(token,(_,name:string) => {
      if (name === 'title') return title;
      if (name === 'label' || name === 'value') return row?.[name] || '';
      if (!name.startsWith('row.')) return summary(name);
      const field = name.slice(4);
      return String(binding(row!,field) ?? '');
    }));
    const el = node as Element, tag = el.tagName;
    if (tag === 'widget-plot' || tag === 'widget-canvas') return '';
    const children = (item?:Item) => Array.from(el.childNodes).map(n => render(n,item)).join('');
    if (tag === 'widget-rows') {
      let html = '', bytes = 0, shown = 0;
      for (const item of rows.slice(0,limit)) {
        const part = children(item);
        if (bytes + part.length > 40_000/repetitions) break;
        bytes += part.length; shown++; html += part;
      }
      if (rows.length && !shown) fail('A row is too large for this layout. Simplify the repeated content.');
      renderedRows=Math.min(renderedRows,shown);
      return html;
    }
    const attributes = Array.from(el.attributes).map(a => {
      let value = a.value;
      if (value.startsWith('{{')) {
        const key=value.slice(2,-2);
        const raw=key==='value'?row?.value:key.startsWith('row.')?binding(row!,key.slice(4)):summary(key);
        if (raw===undefined || !String(raw).trim() || !Number.isFinite(Number(raw))) fail('Use a numeric meter or progress field.');
        value=String(Number(raw));
      }
      return ' '+a.name+'="'+escape(value)+'"';
    }).join('');
    if (['hr','br','input'].includes(tag)) return '<'+tag+attributes+'>';
    return '<'+tag+attributes+'>'+(tag === 'style' ? el.textContent : children(row))+'</'+tag+'>';
  };
  const html = roots.map(n => render(n)).join('');
  let plotSource: string | undefined;
  if (plot) {
    const first = sourceRows[0];
    if (first && plot.fields.some(key => key !== 'label' && key !== 'value' && !Object.hasOwn(first.fields,key)))
      fail('The plot refers to an unavailable column. Use label, value or a displayed source column.');
    if (rows.length > 1000) fail('Group or filter the data to show up to 1,000 plot rows.');
    // A real column named "value" or "label" takes precedence over the display fallback.
    const values = rows.map(row => {
      const display = {label: row.label, value: row.value.trim() && Number.isFinite(Number(row.value)) ? Number(row.value) : row.value};
      return data.kind === 'chart' ? {...display, ...row.fields} : {...row.fields, ...display};
    });
    plotSource = JSON.stringify({...plot.spec,data:{values}});
    if (plotSource.length > MAX_VIEW_LENGTH) fail('Narrow the data for this plot to fit the interactive preview.');
  }
  const showsMeasure=rows.length>0 && (boundFields.has('value') || boundFields.has('total'));
  return {html, ...(grid ? {grid}:{}), plotSource, showsMeasure, shown:renderedRows,total:rows.length,available:sourceRows.length,searchable,sortable,hasRows:repeatNodes > 0};
}

export const THREAD_LAYOUT = '<style>.phases{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:10px}.phases details{padding:12px 16px;border:1px solid var(--line);border-radius:12px;background:var(--surface)}.phases summary{font-weight:600}.phases strong{font-size:1.65em;color:var(--accent);font-variant-numeric:tabular-nums}</style><section class="phases"><widget-rows searchable="true" sortable="true"><details><summary>{{label}}</summary><p><strong>{{value}}</strong> threads</p></details></widget-rows></section>';
