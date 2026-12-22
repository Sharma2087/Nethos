// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT
import { useEffect, useRef, useState } from 'react';
import type { WidgetData, WidgetSpec } from '../api';
import { canvasFields, canvasTag, replaceCanvas, type CanvasDesign } from '../../../src/core/widgets/canvas';
import { renderWidgetHtml } from '../../../src/core/widgets/html-view';
import { parseLocalTable, numericColumns, LOCAL_TABLE_BYTES, type LocalTable } from '../../../src/core/widgets/local-table';
import { Icon } from '../icons';
import { human } from './WidgetCanvas';

function defaults(data:WidgetData) {
  const columns=canvasFields(data);
  const numeric=data.kind==='series'?['total']:data.kind==='chart'||data.kind==='table'?
    columns.filter(k=>data.rows.length&&data.rows.every(r=>typeof r[k]==='number'&&Number(r[k])>=0)):[];
  const measure=numeric.includes('count')?'count':numeric.at(-1);
  const names=columns.filter(k=>!numeric.includes(k));
  const group=names[0]??columns.find(k=>k!==measure);
  const split=names[1];
  const small=split&&(data.kind==='chart'||data.kind==='table')&&new Set(data.rows.map(r=>r[split])).size<=8;
  return {columns,numeric,initial:group&&measure?{group,measure,...(small?{split}:{}),view:'bars' as const}:undefined};
}

export function fileLayout(table:LocalTable) {
  const design=defaults({kind:'chart',...table}).initial;
  return design && numericColumns(table).includes(design.measure)?canvasTag(design):undefined;
}

export function FileSource({prior,disabled,preview,fail,processing}:{
  prior?:WidgetSpec;disabled:boolean;preview:(spec:Partial<WidgetSpec>)=>void;fail:(message:string)=>void;processing:(busy:boolean)=>void;
}) {
  const input=useRef<HTMLInputElement>(null);
  async function load(file:File) {
    processing(true);
    try {
      if(file.size>LOCAL_TABLE_BYTES) throw Error('Choose a CSV or JSON table up to 64 KiB.');
      const localTable=parseLocalTable(await file.text());
      const html=prior?prior.html:fileLayout(localTable);
      if(html) renderWidgetHtml(html,'', {kind:'chart',...localTable});
      preview({...prior,kind:'snapshot',localTable,title:prior?.title||file.name.replace(/\.(csv|json)$/i,'').slice(0,80),
        refreshMin:0,cols:prior?.cols??12,html});
    } catch(e) {fail((e as Error).message);}
    finally {processing(false);}
  }
  return <>
    <input type="file" ref={input} hidden accept=".csv,.json,text/csv,application/json" onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(file)void load(file);
    }}/>
    <button className="btn small ghost" disabled={disabled} title="Local snapshot · up to 500 rows and 64 KiB" onClick={()=>input.current?.click()}>
      <Icon name="document" size={15}/>{prior?'Import new data':'Open CSV or JSON'}
    </button>
  </>;
}

export function CanvasEditor({data,spec,disabled,apply,onDirty}:{onDirty:(dirty:boolean)=>void;data:WidgetData;spec:WidgetSpec;disabled:boolean;apply:(html?:string)=>void}) {
  const {columns,numeric,initial}=defaults(data);
  const [draft,set]=useState(spec.html??'');
  const [error,fail]=useState('');
  useEffect(()=>{ set(spec.html??'');fail(''); },[spec.html]);
  const dirty=draft!==(spec.html??'');
  useEffect(()=>{onDirty(dirty);return ()=>onDirty(false);},[dirty,onDirty]);
  let current:CanvasDesign|undefined;
  try {current=spec.html?renderWidgetHtml(spec.html,spec.title,data).grid?.design:undefined;} catch { /* Allow correction */ }
  function tryLayout(html:string) {
    try {
      if(html.trim()) {
        const layout=renderWidgetHtml(html,spec.title,data);
        if(spec.activity?.filter.service==='tools' && !layout.showsMeasure)
          throw Error('Show a result value in this layout or use the original view.');
      }
      apply(html.trim()||undefined);set(html.trim());fail('');
    } catch(e) {fail((e as Error).message);}
  }
  const design=current??initial;
  function update(field:keyof CanvasDesign,value:string) {
    if(!design) return;
    const next={...design,[field]:value};
    if(!next.split || next.split===next.group || next.split===next.measure) delete next.split;
    if(next.group===next.measure) next.group=design.measure;
    tryLayout(current?replaceCanvas(spec.html!,next):canvasTag(next));
  }
  return <details className="wc-panel">
    <summary>Chart &amp; HTML{dirty && " · Preview edits to save"}</summary>
    <fieldset disabled={disabled}>
      {design && (current?<>{(['group','measure','split','view'] as const).map(k=>{
        const choices=k==='view'?['bars','matrix']:k==='measure'?numeric:k==='group'?
          columns.filter(c=>c!==design.measure):['',...columns.filter(c=>c!==design.group&&c!==design.measure)];
        return <label key={k}>{{group:'Group by',measure:'Sum',split:'Break down by',view:'Default view'}[k]}
          <select className="field" disabled={dirty} value={design[k]??''} onChange={e=>update(k,e.target.value)}>
            {choices.map(c=><option value={c} key={c}>{c?human(c):'None'}</option>)}
          </select></label>;
      })}</>:<button className="btn small" onClick={()=>tryLayout(canvasTag(design))}>Try interactive bars</button>)}
      {spec.html && <button className="btn ghost small" onClick={()=>tryLayout('')}>Use original view</button>}
      <details><summary>Edit HTML</summary>
        <p>{columns.length?'Available columns · '+columns.join(', '):'Use {{label}} and {{value}} inside widget-rows.'}</p>
        <textarea aria-label="Widget HTML" value={draft} onChange={e=>set(e.target.value)} className="field" maxLength={8000} spellCheck={false}
          rows={5} placeholder="<widget-rows><p>{{label}} · {{value}}</p></widget-rows>"/>
        <p>Use HTML, local CSS and data bindings. Scripts and external resources are disabled.</p>
        <button className="btn small" disabled={!dirty} onClick={()=>tryLayout(draft)}>Preview layout</button>
        {dirty && <button className="btn ghost small" onClick={()=>{set(spec.html??'');fail('');}}>Discard HTML edits</button>}
      </details>
      {error && <p className="wg-error" role="alert">{error}</p>}
    </fieldset>
  </details>;
}
