// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT
import { useEffect, useRef, useState } from 'react';
import { canvasInsight, type CanvasGrid, type CanvasPick, type CanvasDesign } from '../../../src/core/widgets/canvas';
import type { WidgetSpec } from '../api';
import './widget-canvas.css';

const colors=['#258977','#d99b3d','#9a7997','#799686','#cb705c','#9e9878','#658888','#876e5a','#777b7c','#b68c58','#968d92','#66815c'];
const states=new Map(Object.entries({
  blocked:'#cb644d',waiting:'#d3993c',running:'#258977',other:'#818780',unknown:'#9b8b77',
  active:'#228b79',review:'#d4a144',todo:'#8b918e',done:'#597e55',dropped:'#aa927e',
}));
const labels=new Map(Object.entries({statusClass:'Thread status',todo:'To do',waiting:'Waiting',claude:'Claude',codex:'Codex',cursor:'Cursor'}));
export const human=(s:string)=> labels.get(s)??s.charAt(0).toUpperCase()+s.slice(1).replaceAll('_',' ');
const fmt=(n:number)=>n.toLocaleString(undefined,{maximumSignificantDigits:8});
type Part={fraction:number; color:string};
type DrawingContext=CanvasRenderingContext2D & {drawElementImage?:(element:Element,x:number,y:number,w:number,h:number)=>void};

// Only host-created marks enter the drawing surface. The button and its text stay in
// the normal DOM, so a keyboard, screen reader or older WebView gets the same controls.
function Mark({parts}:{parts:Part[]}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const el=ref.current!, ctx=el.getContext('2d') as DrawingContext|null;
    if(!ctx) return;
    const native=typeof ctx.drawElementImage==='function' && 'onpaint' in el;
    const draw=(paint: boolean)=>{
      const w=el.width,h=el.height;
      ctx.clearRect(0,0,w,h);
      if(paint && native) {
        try {ctx.drawElementImage!(el.firstElementChild!,0,0,w,h);return;} catch { /* Standard 2D below */ }
      }
      let x=0;
      for(const p of parts) {
        const next=x+p.fraction*w;
        if(next>x) {
          ctx.fillStyle=p.color;
          ctx.fillRect(x,0,Math.max(1,next-x-(next-x>6?1:0)),h);
        }
        x=next;
      }
    };
    const paint=()=>draw(true);
    if(native) {
      if('content' in el) el.setAttribute('content','drawable');
      else el.setAttribute('layoutsubtree','');
      el.firstElementChild!.setAttribute('drawable','');
      el.addEventListener('paint',paint);
    }
    const resize=()=>{
      if(!el.clientWidth) return;
      el.width=Math.max(1,Math.round(el.clientWidth*devicePixelRatio));
      el.height=Math.max(1,Math.round(el.clientHeight*devicePixelRatio));
      draw(false);
    };
    resize();
    const observer=new ResizeObserver(resize);
    observer.observe(el);
    return ()=>{observer.disconnect();el.removeEventListener('paint',paint);};
  },[parts]);
  return <canvas aria-hidden="true" ref={ref}><span className="wc-mark">
    {parts.map((p,i)=><span key={i} style={{width:p.fraction*100+'%',background:p.color}}/>)}
  </span></canvas>;
}

export function WidgetCanvas({grid,spec,picked,pick,onView}:{
  onView?:(view:CanvasDesign['view'])=>void;
  grid:CanvasGrid;spec:WidgetSpec;picked:CanvasPick;pick:(p:CanvasPick)=>void}) {
  const {groups,series,design}=grid;
  const [view,setView]=useState(design.view);
  const [limit,show]=useState(8);
  const [sort,setSort]=useState(false);
  const {group,series:focus}=picked;
  const keys=[...series.keys()].sort((a,b)=>a.localeCompare(b));
  const status=design.split==='statusClass'||design.split==='status';
  const label=(s:string)=>spec.kind==='snapshot'?s:human(s);
  const groupLabel=(s:string)=>design.group==='day' && spec.kind==='query' && Number.isFinite(Number(s))
    ?new Date(Number(s)).toLocaleDateString():['tool','status','statusClass','readiness'].includes(design.group)?label(s):s;
  const seriesColor=(s:string,i:number)=>(i===0?spec.appearance?.start:i===1?spec.appearance?.end:undefined) ??
    (status?states.get(s):undefined)??colors[i%colors.length];
  const shown=Array.from(groups,([name,values])=>{
    const amounts=keys.map(k=>values.get(k)??0);
    const total=focus===undefined?amounts.reduce((a,b)=>a+b,0):values.get(focus)??0;
    return {name,amounts,total,values};
  }).filter(row=>focus===undefined||row.values.has(focus));
  if(sort) shown.sort((a,b)=>b.total-a.total);
  const scale=Math.max(...shown.map(g=>g.total),0)||1;
  const maxCell=focus===undefined?Math.max(...shown.flatMap(g=>g.amounts),0)||1:scale;
  const whole=focus!==undefined?series.get(focus):grid.total;
  const selected=shown.find(g=>g.name===group);
  const total=group===undefined?whole:selected?.total;
  const unit=design.measure==='count' ? spec.query?.source??(spec.connector?'tasks':'total'):design.measure==='total'?'total':design.measure;
  const groupsLabel=design.group==='feature'?'feature':design.group==='tool'?'tool':'group';
  const filtered=group!==undefined||focus!==undefined;
  const insight=!filtered && spec.kind==='query' && canvasInsight(grid,spec.query?.source);
  const count=focus===undefined?keys.length:1;
  const matrix=view==='matrix';
  const singleCell=matrix && count===1;
  const page=shown.slice(0,limit);
  const note=(amount:number)=>whole?Math.round(100*(amount/whole))+'% of '+fmt(whole):'No recorded volume';
  const toggle=(name:string)=>pick({group:group===name?undefined:name,series:focus});
  return <div className="wc" data-mode={view}>
    <div className="wc-top">
      <div role="status"><strong>{total===undefined?'—':fmt(total)}</strong> {unit}
        {filtered && <span> · {[group!==undefined?groupLabel(group):'',focus!==undefined?label(focus):''].filter(Boolean).join(' · ')}</span>}
      </div>
      {filtered && <button className="link-quiet" onClick={()=>pick({})}>Clear</button>}
      <div className="seg small" role="group" aria-label="Chart view">{(['bars','matrix'] as const).map(v=>
        <button key={v} className={view===v?'sel':''} aria-pressed={view===v} onClick={()=>{if(v!==view) onView?onView(v):setView(v);}}>{human(v)}</button>)}</div>
    </div>
    {insight && <button className="wc-insight" onClick={()=>pick({group:insight.group,series:insight.series})}>
      {groupLabel(insight.group)} · {fmt(insight.amount)}{insight.amount!==insight.total?' of '+fmt(insight.total):''} {insight.series==='blocked'?'blocked '+(insight.total===1?'ticket':'tickets'):(insight.total===1?'thread waiting':'threads waiting')}
      <span aria-hidden="true"> ›</span>
    </button>}
    {design.split && <div className="wc-key" aria-label={'Filter by '+human(design.split)}>
      {keys.map((k,i)=><button key={k} aria-pressed={focus===k} onClick={()=>{pick({series:focus===k?undefined:k});show(8);}}>
        <i style={{background:seriesColor(k,i)}}/>{label(k)} <b>{fmt(series.get(k)!)}</b>
      </button>)}
    </div>}
    <div className="wc-scroll">
      <div className="wc-list" style={{minWidth:matrix?Math.max(220,count*58+132):undefined}}>
        <div className="wc-head">
          <span>{design.group==='x'?'Group':human(design.group)}</span>
          <div>{matrix && keys.map(k=>focus===undefined||focus===k?<span key={k} title={label(k)}>{label(k)}</span>:null)}</div>
          <button title="Toggle highest first" aria-pressed={sort} onClick={()=>setSort(!sort)}>{singleCell?'Sort':'Sum'} {sort?'↓':'↕'}</button>
        </div>
        {page.map(({name,amounts,total:n,values})=>{
          const description=groupLabel(name)+' · '+keys.flatMap((k,i)=>(focus===undefined || focus===k) && values.has(k)?[label(k)+' '+fmt(amounts[i])]:[]).join(' · ');
          return <button className="wc-row" key={name} aria-pressed={name===group} aria-label={description} title={description} onClick={()=>toggle(name)}>
            <span>{groupLabel(name)}</span>
            {matrix?<div>{keys.map((k,i)=>focus!==undefined && focus!==k?null:<span key={k} style={{backgroundColor:'color-mix(in srgb, '+seriesColor(k,i)+' '+(amounts[i]/maxCell*32*((spec.appearance?.opacity??100)/100))+'%, transparent)'}}>
              {values.has(k)?fmt(amounts[i]):'–'}
            </span>)}</div>:<Mark parts={keys.map((k,i)=>({fraction:focus!==undefined&&focus!==k?0:amounts[i]/scale,color:seriesColor(k,i)}))}/>}
            <b>{singleCell?null:fmt(n)}</b>
          </button>;
        })}
      </div>
    </div>
    {shown.length>8 && <button className="link-quiet" onClick={()=>show(limit>=shown.length?8:limit+24)}>
      {limit>=shown.length?'Show fewer':'Show more · '+page.length+' of '+shown.length}
    </button>}
    {filtered && <div className="wc-selection">
      {total===undefined?'Selection no longer in this source. Clear to see current data.':selected?
        <>{note(selected.total)} {focus===undefined&&design.split&&keys.map((k,i)=>selected.values.has(k)&&
          <span key={k}>{label(k)} <b>{fmt(selected.amounts[i])}</b></span>)}</>:
        <>{shown.length} {groupsLabel}{shown.length===1?'':'s'} · {grid.total?Math.round(100*(total/grid.total))+'% of '+fmt(grid.total):'Total 0'}</>}
    </div>}
  </div>;
}
