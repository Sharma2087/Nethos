// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { View, parse, loader, type Spec } from 'vega';
import { compile, type TopLevelSpec } from 'vega-lite';
import { expressionInterpreter } from 'vega-interpreter';
import { chartLabel, type ChartDefinition, type ChartLayer } from '../../../src/core/widgets/chart-spec';
import { inspectChart } from '../chartInspector';
import type { WidgetData } from '../api';

type Data = Extract<WidgetData,{kind:'chart'}>;
const palette = ['#818cf8','#39ae90','#e29a4a','#da80ac','#5ca7de','#a593dc','#88a64d','#c78661'];
function colorFor(value: string, c: ChartDefinition, field:string) {
  const custom = c.overrides?.find(o => o.field === field && o.value === value);
  if (custom) return custom.color;
  const colors = c.colors ?? palette;
  const index = c.categories?.indexOf(value) ?? -1;
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return colors[(index >= 0 ? index : hash) % colors.length];
}
function unit(layer: ChartLayer, c: ChartDefinition, d: Data, countLabel: string) {
  const label = (field: string) => field === 'count' ? countLabel : chartLabel(field);
  const encoding: Record<string,unknown> = {};
  for (const key of ['x','y','color','angle','size','text'] as const) {
    const field = layer[key];
    if (!field) continue;
    const numeric = c.measures.some(m => m === field);
    const channel: Record<string,unknown> = { field, title:label(field), type:numeric ? 'quantitative' : field === 'day' ? 'temporal' : 'nominal' };
    if (numeric && (key === 'x' || key === 'y') && field !== 'points') channel.axis = {tickMinStep:1,format:'~s'};
    if (numeric && key === 'color') {
      channel.legend = {orient:'bottom',direction:'horizontal',format:'~s',tickMinStep:1,tickCount:4,gradientLength:110};
      if (c.colors && c.colors.length >= 2) channel.scale = {range:c.colors};
    }
    if (field === 'month' && key === 'x') channel.axis = {labelAngle:0,labelOverlap:'greedy',labelSeparation:6};
    if (key === 'color' && !numeric) {
      const keys = [...new Set(d.rows.map(r => String(r[field])))].sort();
      channel.scale = {domain:keys,range:keys.map(v => colorFor(v,c,field))};
      channel.legend = {orient:'bottom',direction:'horizontal',columns:2};
      if (layer.mark === 'arc') channel.legend = null;
    }
    if (numeric && (key === 'x' || key === 'y') && (Array.isArray(c.domain) || d.extent))
      channel.scale = {domain:Array.isArray(c.domain) ? c.domain : d.extent,nice:false};
    if (field === 'weekday' && (key === 'x' || key === 'y')) channel.sort = ['mon','tue','wed','thu','fri','sat','sun'];
    encoding[key === 'angle' ? 'theta' : key] = channel;
  }
  if (layer.mark !== 'rule') encoding.tooltip = [...c.dimensions, ...c.measures].map(field => ({
    field, title:label(field), type:c.measures.some(m => m === field) ? 'quantitative' : field === 'day' ? 'temporal' : 'nominal',
    ...(field === 'day' ? {format:'%b %d, %Y'} : {}),
  }));
  if (layer.mark === 'arc') (encoding.tooltip as unknown[]).push({field:'_share',title:'Share',type:'quantitative',format:'.1%'});
  if (layer.mark === 'rule') encoding.y = {datum:layer.target,type:'quantitative'};
  if ((layer.mark === 'line' || layer.mark === 'area') && c.dimensions.includes('day')) encoding.detail = {field:'_segment',type:'nominal'};
  if (layer.mark === 'arc') encoding.order = {field:'_order',type:'ordinal'};
  return {mark:{type:layer.mark,clip:true, filled:layer.mark !== 'line' && layer.mark !== 'rule',...(layer.mark === 'line' && d.rows.length <= 32 ? {point:true} : {}), ...(layer.mark === 'arc' ? {outerRadius:78,innerRadius:layer.innerRadius ?? 0,stroke:'white',strokeWidth:0.8} : {}),
    ...(layer.fill ? {color:layer.fill} : {}),opacity:layer.opacity ?? 1},encoding};
}

/** The hierarchy is observed grouping membership. Leaf area represents the chosen measure. */
function treemap(chart:ChartDefinition,data:Data,width:number,countLabel:string):Spec {
  const [group,leaf] = chart.dimensions;
  const weight = chart.measures[0];
  const groups = new Set<string>();
  const nodes: Record<string,unknown>[] = [{id:'root',parent:null}];
  for (const row of data.rows) {
    const name = String(row[group]);
    const parent = leaf ? JSON.stringify([name]) : 'root';
    if (leaf && !groups.has(parent)) {groups.add(parent);nodes.push({id:parent,parent:'root'});}
    if (Number(row[weight]) <= 0) continue;
    nodes.push({id:JSON.stringify([parent,leaf ? row[leaf] : name]),parent,leaf:1,label:chartLabel(leaf ? String(row[leaf]) : name),
      info:Object.fromEntries([...chart.dimensions,weight].map(key=>[key === 'count' ? countLabel : chartLabel(key),row[key]])),
      weight:row[weight],fill:colorFor(name,chart,group)});
  }
  return {width:Math.max(80,width-10),height:210,padding:3,
    data:[{name:'tree',values:nodes,transform:[
      {type:'stratify',key:'id',parentKey:'parent'},
      {type:'treemap',field:'weight',size:[{signal:'width'},{signal:'height'}],padding:2,round:true},
    ]},{name:'leaves',source:'tree',transform:[{type:'filter',expr:'datum.leaf === 1'}]}],
    marks:[{type:'rect',from:{data:'leaves'},encode:{update:{x:{field:'x0'},x2:{field:'x1'},y:{field:'y0'},y2:{field:'y1'},fill:{field:'fill'},opacity:{value:chart.renderer?.opacity ?? 1},cornerRadius:{value:3},
      tooltip:{field:'info'}}}},
      {type:'text',from:{data:'leaves'},encode:{update:{x:{field:'x0',offset:5},y:{field:'y0',offset:15},limit:{signal:'max(0,datum.x1 - datum.x0 - 10)'},
        text:{signal:"datum.y1 - datum.y0 > 21 ? datum.label + ' · ' + datum.weight : ''"},fill:{signal:"luminance(datum.fill) > 0.18 ? '#18191e' : '#ffffff'"},fontSize:{value:11}}}}]};
}

/** Split a path at missing calendar days instead of drawing a trend through unobserved dates. */
function plotRows(chart:ChartDefinition,data:Data) {
  const angle = chart.layers.find(layer => layer.mark === 'arc')?.angle;
  const total = angle ? data.rows.reduce((sum,r)=>sum+Number(r[angle]),0) : 0;
  const rows = data.rows.map((r,i) => ({...r,_order:i,_segment:'',...(angle && total ? {_share:Number(r[angle])/total} : {})}));
  if (!chart.dimensions.includes('day')) return rows;
  const groups = chart.dimensions.filter(k => k !== 'day');
  const last = new Map<string,{day:number;segment:number}>();
  for (const row of [...rows].sort((a,b) => Number(data.rows[a._order].day) - Number(data.rows[b._order].day))) {
    const source = data.rows[row._order];
    const key = JSON.stringify(groups.map(g => source[g]));
    const day = Number(source.day), previous = last.get(key);
    const next = new Date(previous?.day ?? day);
    next.setDate(next.getDate()+1);
    const segment = (previous?.segment ?? 0) + Number(!!previous && day > next.getTime());
    row._segment = JSON.stringify([key,segment]);
    last.set(key,{day,segment});
  }
  return rows;
}

export default function DesignedChart({chart,data:source,title,countLabel='Count',onPlotReady}: {chart:ChartDefinition;data:Data;title:string;countLabel?:string;onPlotReady?:(design?:string)=>void}) {
  const controlId = useId();
  const interaction = chart.interaction;
  const field = interaction?.field;
  const [selection, setSelection] = useState({ field, from:'', to:'' });
  const choices = useMemo(() => field ? [...new Set(source.rows.map(r => String(r[field])))].sort((a,b) =>
    field === 'day' ? Number(a)-Number(b) : a.localeCompare(b)) : [], [source, field]);
  const from = selection.field === field && choices.includes(selection.from) ? selection.from : '';
  const to = selection.field === field && choices.includes(selection.to) ? selection.to : '';
  const data = useMemo(() => {
    if (!field || (!from && !to)) return source;
    const lo = from ? choices.indexOf(from) : 0, hi = to ? choices.indexOf(to) : choices.length-1;
    const visible = new Set(interaction?.type === 'range' ? choices.slice(lo, hi+1) : [from]);
    return {...source, rows:source.rows.filter(r => visible.has(String(r[field])))};
  }, [source, choices, field, interaction?.type, from, to]);
  const optionLabel = (v:string) => {
    if (field === 'day') return new Date(Number(v)).toLocaleDateString();
    if (field === 'month') return new Date(v+'-01T12:00:00').toLocaleDateString(undefined,{month:'short',year:'numeric'});
    if (field === 'weekday') return v[0].toUpperCase() + v.slice(1);
    return chartLabel(v);
  };
  const host = useRef<HTMLDivElement>(null);
  const [failed,setFailed] = useState(false);
  const [width,setWidth] = useState(280);
  const [height,setHeight] = useState(178);
  useEffect(() => {
    if (!host.current) return;
    const node=host.current;
    const observer = new ResizeObserver(() => {
      const pane=node.closest<HTMLElement>('.widget-surface:modal .widget-content');
      setWidth(Math.max(100,node.clientWidth));
      setHeight(pane ? Math.round(Math.min(480,Math.max(178,pane.clientHeight*.54))) : 178);
    });
    observer.observe(node);
    const container=node.closest('.widget-content');
    if (container) observer.observe(container);
    return () => observer.disconnect();
  },[]);
  useEffect(() => {
    if (!host.current || data.empty) return;
    let active = true;
    let view: View | undefined;
    let dispose: (()=>void) | undefined;
    const node = host.current;
    const draw = () => {
      onPlotReady?.(undefined);
      dispose?.();
      view?.finalize();
      const styles = getComputedStyle(node);
      const ink = styles.color;
      const border = styles.getPropertyValue('--line').trim() || '#737888';
      const layers = chart.layers.map(l => unit(l,chart,data,countLabel));
      const plot = {width:chart.facet ? Math.max(80,Math.min(width-82,240)) : Math.max(70,width-76),height:chart.facet || chart.layers[0]?.mark==='arc'?178:height,
        ...(layers.length === 1 ? layers[0] : {layer:layers})};
      const spec = {data:{values:plotRows(chart,data)}, background:null,
        config:{view:{stroke:null},axis:{labelColor:ink,titleColor:ink,gridColor:border,gridOpacity:0.25,labelLimit:110,...(height>178?{labelFontSize:12,titleFontSize:12,labelPadding:6}:{})},axisX:{labelAngle:0,labelOverlap:'greedy',labelSeparation:6},legend:{labelColor:ink,titleColor:ink},header:{labelColor:ink,titleColor:ink}},
        ...(chart.facet ? {facet:{field:chart.facet,type:'nominal'},columns:1,spec:plot} : plot)};
      const local = loader();
      local.load = async () => { throw Error('This chart uses local observations only.'); };
      const runtime = parse(chart.renderer?.id === 'treemap' ? treemap(chart,data,width,countLabel) : compile(spec as unknown as TopLevelSpec).spec,undefined,{ast:true});
      const current = view = new View(runtime,{renderer:'svg',expr:expressionInterpreter,loader:local})
        .tooltip(()=>{}).initialize(node).hover();
      void current.runAsync().then(() => {
        if (active && current === view) {
          dispose=inspectChart(node,current);
          onPlotReady?.('chart');
        }
      }).catch(() => { if (active && current === view) setFailed(true); });
    };
    const redraw = () => { try {setFailed(false); draw();} catch {setFailed(true);} };
    redraw();
    const themes = new MutationObserver(redraw);
    themes.observe(document.documentElement,{attributes:true,attributeFilter:['class','data-theme','style']});
    return () => {active = false; onPlotReady?.(undefined); themes.disconnect(); dispose?.(); view?.finalize(); node.replaceChildren();};
  },[chart,data,width,height,countLabel,onPlotReady]);
  const arc = chart.layers[0]?.mark === 'arc' ? chart.layers[0] : undefined;
  const total = arc ? data.rows.reduce((sum,r) => sum+Number(r[arc.angle!]),0) : 0;
  return <figure className="designed-chart" aria-label={title} style={{margin:'8px 0',minWidth:0}}>
    {interaction && field && choices.length > 0 && <div className="wg-explore">
      <label htmlFor={controlId + '-from'}>{interaction.type === 'range' ? 'From' : chartLabel(field)}</label>
      <select id={controlId + '-from'} className="field" value={from} onChange={e => setSelection({field,from:e.target.value,to})}>
        <option value="">{interaction.type === 'range' ? optionLabel(choices[0]) + ' (first)' : 'All'}</option>
        {choices.slice(0, interaction.type === 'range' && to ? choices.indexOf(to) + 1 : choices.length).map(v => <option key={v} value={v}>{optionLabel(v)}</option>)}
      </select>
      {interaction.type === 'range' && <><label htmlFor={controlId + '-to'}>To</label>
        <select id={controlId + '-to'} className="field" value={to} onChange={e => setSelection({field,from,to:e.target.value})}>
          <option value="">{optionLabel(choices[choices.length-1])} (latest)</option>
          {choices.slice(from ? choices.indexOf(from) : 0).map(v => <option key={v} value={v}>{optionLabel(v)}</option>)}
        </select></>}
      {(from || to) && <button type="button" className="btn small ghost" onClick={() => setSelection({field,from:'',to:''})}>Reset</button>}
    </div>}
    <div ref={host} aria-label={title} style={{width:'100%',overflowX:'auto'}}/>
    {data.empty && <p role="status">{data.empty}</p>}
    {failed && <p role="status">The chart could not be drawn. The figures are available in the data table.</p>}
    {arc && !data.empty && <ul aria-label="Slice values" style={{display:'flex',flexWrap:'wrap',gap:'6px 16px',padding:0,listStyle:'none'}}>
      {data.rows.map(r => {const key = String(r[arc.color!]);return <li key={key}><span aria-hidden="true" style={{display:'inline-block',width:9,height:9,borderRadius:3,marginRight:6,background:colorFor(key,chart,arc.color!),opacity:arc.opacity}}/>
        {chartLabel(key)} · {r[arc.angle!]} ({new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1}).format(total ? Number(r[arc.angle!])/total : 0)})</li>;})}
    </ul>}
  </figure>;
}
