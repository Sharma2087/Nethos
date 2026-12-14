// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState, type CSSProperties } from 'react';
import { activityColors, validGroups, canExplore, latestComplete, monthly, statusKeys } from '../../../src/core/widgets/appearance';
import { MONTHLY_WORKSPACE, THREAD_LAYOUT } from '../../../src/core/widgets/html-view';
import type { WidgetSpec, WidgetData } from '../api';

export function linkedLayout(spec:WidgetSpec) {
  if (!canExplore(spec)) return;
  if (spec.appearance?.layout) return spec.appearance.layout;
  if (monthly(spec) && spec.html===MONTHLY_WORKSPACE) return 'bars';
  if (spec.query?.groupBy==='statusClass' && spec.html===THREAD_LAYOUT) return 'cards';
}
const readiness=new Map([
  ['ready',['Ready','Inspect the branch evidence and verify combined CI before landing.']],
  ['not-ready',['Not ready','Open the branch to review blocking checks.']],
  ['unverified',['Unverified','Check the source and revision before drawing a conclusion.']],
  ['Not recorded',['No evidence','Branch evidence is missing in this scan.']],
]);
const statuses={
  waiting:['Waiting','Needs your answer or approval. Check the original request before replying.'],
  running:['Working','Recent activity meets the working criteria.'],
  unknown:['Unknown','Current activity could not be confirmed. Inspect the source before resuming.'],
  other:['Other','Includes quiet, stopped and handed-back threads.'],
};

export function LinkedView({spec,data,at,ready}:{spec:WidgetSpec;data:WidgetData;at:number;ready?:(s?:string)=>void}) {
  const [search,filter]=useState('');
  const [order,sort]=useState('source');
  const [picked,select]=useState<string>();
  const month=monthly(spec);
  const bars=linkedLayout(spec)==='bars', a=spec.appearance;
  const rows=data.kind==='table'?data.rows:[];
  const valid=validGroups(data);
  useEffect(()=>{ready?.(valid?spec.html:undefined);return ()=>ready?.(undefined);},[valid,spec.html,ready]);
  if (!valid) return <p role="status">{data.kind==='stat'?data.label+(spec.query?.source==='tickets'?' · Check Plan → Trackers and the selected scope.':''):'This layout needs unique groups and non-negative numbers. Inspect Source data or select Original.'}</p>;
  const initial=month ? a?.initial==='latest'?latestComplete(at):a?.initial : undefined;
  const target=picked??initial;
  const palette=activityColors(a);
  const groups=rows.map(r=>{
    const key=String(r.x);
    const status=spec.query?.groupBy==='statusClass'?statusKeys.find(s=>s===key):undefined;
    const date=month && /^\d{4}-\d\d$/.test(key)?new Date(key+'-01T12:00:00'):undefined;
    const verdict=spec.query?.groupBy==='readiness'?readiness.get(key):undefined;
    const label=verdict?.[0]??(date?date.toLocaleDateString(undefined,{month:'long',year:'numeric'}):status?statuses[status][0]:key);
    const color=status?palette[status]:undefined;
    return {key,label,value:Number(r.value),short:date?date.toLocaleDateString(undefined,{month:'short',year:'2-digit'}):label,color,
      note:status?statuses[status][1]:verdict?.[1]};
  }).filter(r=>(r.label+' '+r.key).toLowerCase().includes(search.trim().toLowerCase()));
  const selected=groups.find(r=>r.key===target);
  const details=[...groups];
  if (order==='high') details.sort((x,y)=>y.value-x.value);
  if (order==='low') details.sort((x,y)=>x.value-y.value);
  if (order==='label') details.sort((x,y)=>x.label.localeCompare(y.label));
  const unit=data.kind==='table'?data.columns[1]?.label??'':'';
  const max=Math.max(1,...rows.map(r=>Number(r.value)));
  const sum=groups.reduce((s,r)=>s+r.value,0);
  const reset=()=>{select('');filter('');};
  const units=(n:number)=>n.toLocaleString()+' '+(n===1?unit.replace(/s$/i,''):unit);
  return <div className="linked-view">
    <div className="lv-tools">
      {!!groups.length && <strong className="num">{units(sum)}{search || !month?' shown':''}</strong>}
      <input className="field" type="search" aria-label="Filter widget rows" value={search} maxLength={80}
        placeholder={month?'Find a month…':'Filter groups…'} onChange={e=>{filter(e.target.value);select('');}}/>
      {(target || search) && <button className="btn small" onClick={reset}>Clear</button>}
    </div>
    {!groups.length?<p role="status">{search?'No matching rows. Clear the filter to see all groups.':'No groups in this scope.'}</p>:<>
      <div className={bars?'lv-bars':'lv-cards'} role="group" aria-label={month?'View month':'Explore groups'}>
        {groups.map((r,i)=><button key={r.key} type="button" aria-label={r.label+' · '+units(r.value)} aria-pressed={r.key===target}
          style={{'--mark':r.color??'var(--view-start, #8c69d6)'} as CSSProperties}
          onClick={()=>select(r.key===target?'':r.key)} onKeyDown={e=>{
            const move=['ArrowLeft','ArrowUp'].includes(e.key)?-1:['ArrowRight','ArrowDown'].includes(e.key)?1:0;
            if(move){e.preventDefault();const buttons=e.currentTarget.parentElement!.querySelectorAll('button');buttons[(i+move+buttons.length)%buttons.length].focus();}
            if(e.key==='Escape' && target){e.preventDefault();e.stopPropagation();select('');}
          }}>
          <b className="num">{r.value.toLocaleString()}</b>
          {bars && <span className="lv-track"><span className={r.value?'lv-fill':'lv-zero'} style={r.value?{height:(r.value/max*100)+'%'}:undefined}/></span>}
          <span>{r.short}</span>
        </button>)}
      </div>
      <div role="status" className="lv-detail">{selected?<><strong>{selected.label} · {units(selected.value)}</strong>
        {selected.note && <span>{selected.note}</span>}
        {month && <span>{selected.value===0?'No reachable commits in this month.':'Grouped by local commit date, including merges.'}</span>}</>
        :target?'The saved selection is outside the current data. Clear it or change the window.':month?'Select a month to inspect its total.':'Choose a group to inspect its total.'}</div>
      <details className="lv-list"><summary>Breakdown · {groups.length}</summary>
        <label>Sort details <select className="field" value={order} onChange={e=>sort(e.target.value)}>
          <option value="source">Source order</option><option value="label">Label</option><option value="high">Highest first</option><option value="low">Lowest first</option>
        </select></label>
        {details.map(r=><button key={r.key} aria-pressed={target===r.key} onClick={()=>select(r.key)}><span>{r.label}</span><b>{units(r.value)}</b></button>)}
      </details>
    </>}
  </div>;
}
