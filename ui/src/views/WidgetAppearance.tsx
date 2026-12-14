// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { type CSSProperties, useState } from 'react';
import { activityColors, canExplore, monthly, statusKeys, type Appearance } from '../../../src/core/widgets/appearance';
import type { WidgetSpec, WidgetData } from '../api';

const presets=[
  ['Plum & coral','#9959da','#fa795d'],
  ['Lagoon','#008a83','#5fcca3'],
  ['Marigold','#da7020','#f2bc3c'],
  ['Graphite','#888888','#888888'],
];
const defaults:Appearance={start:presets[0][1],end:presets[0][2],opacity:95,glass:false};
export function surface(a?:Appearance):CSSProperties {
  if (!a) return {};
  return {'--view-start':a.start,'--view-end':a.end,'--view-opacity':a.opacity/100,
    '--cat-1':a.start,'--cat-2':a.end} as CSSProperties;
}
function Color({label,value,set}:{label:string;value:string;set:(v:string)=>void}) {
  const [draft,write]=useState<string>();
  return <label className="wa-color">{label}
    <input aria-label={label+' picker'} type="color" value={value} onChange={e=>{set(e.target.value);write(undefined);}}/>
    <input aria-label={label+' hex'} className="field" value={draft??value} maxLength={7}
      aria-invalid={draft!==undefined} placeholder="#rrggbb" onBlur={()=>write(undefined)} onChange={e=>{
        const v=e.target.value;
        if (/^#[0-9a-f]{6}$/i.test(v)) {set(v);write(undefined);} else write(v);
      }}/>
  </label>;
}

export function WidgetAppearance({spec,data,change,disabled}:{spec:WidgetSpec;data?:WidgetData;change:(a?:Appearance)=>void;disabled:boolean}) {
  const a=spec.appearance??defaults;
  const patch=(p:Partial<Appearance>)=>change({...a,...p});
  return <details className="wm-options wa-options">
    <summary>Appearance &amp; interaction</summary>
    <fieldset disabled={disabled}>
      <div className="wa-line">{presets.map(([name,start,end])=>
        <button type="button" key={name} className="btn small" onClick={()=>patch({start,end,colors:undefined})}>
          <span className="wa-swatch" style={{background:'linear-gradient(110deg,'+start+','+end+')'}}/>{name}
        </button>)}
        <button className="btn ghost small" onClick={()=>change()}>Match app</button>
      </div>
      <div className="wa-line">
        <Color label="Start" value={a.start} set={start=>patch({start})}/>
        <Color label="End" value={a.end} set={end=>patch({end})}/>
        <label><input type="checkbox" checked={a.glass} onChange={e=>patch({glass:e.target.checked})}/> Glass</label>
        <label>Intensity <input type="range" min="20" max="100" value={a.opacity} onChange={e=>patch({opacity:Number(e.target.value)})}/> {a.opacity}%</label>
      </div>
      {spec.query?.groupBy==='statusClass' && <details><summary>Status colors</summary><div className="wa-line">
        {statusKeys.map(k=><Color key={k} label={k} value={activityColors(spec.appearance)[k]} set={value=>patch({colors:{...a.colors,[k]:value}})}/>)}
      </div></details>}
      <div className="wa-line">
        {spec.metric==='waiting_on_you' && spec.view==='table' && !spec.html && <label>
          <input type="checkbox" checked={!!a.checklist} onChange={e=>patch({checklist:e.target.checked})}/> Review checklist</label>}
        {canExplore(spec) && <label>Layout <select className="field" value={a.layout??''} onChange={e=>patch({layout:(e.target.value||undefined) as Appearance['layout']})}>
          <option value="">Original</option><option value="bars">Linked bars</option><option value="cards">Linked cards</option>
        </select></label>}
        {canExplore(spec) && monthly(spec) && data?.kind==='table' && <label>Open on <select className="field" value={a.initial??''}
          onChange={e=>patch({initial:e.target.value||undefined,layout:a.layout??'bars'})}>
          <option value="">All months</option><option value="latest">Latest complete month</option>
          {data.rows.map(r=><option key={String(r.x)}>{String(r.x)}</option>)}
        </select></label>}
      </div>
      <small className="muted">Local preview · labels keep the app contrast. Custom HTML may set its own colors.</small>
    </fieldset>
  </details>;
}
