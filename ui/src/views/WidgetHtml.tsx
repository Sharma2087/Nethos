// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react';
import type { WidgetData, WidgetSpec } from '../api';
import { renderWidgetHtml, type WidgetOrder } from '../../../src/core/widgets/html-view';
import { WidgetCanvas, human } from './WidgetCanvas';
import { replaceCanvas, type CanvasPick } from '../../../src/core/widgets/canvas';
import { ReplyView } from './ReplyView';

export function WidgetHtml({spec,data,onPlotReady,onCanvasLayout}: {onCanvasLayout?:(html:string)=>void;spec:WidgetSpec;data:WidgetData;onPlotReady?: (design?:string) => void}) {
  const [picked,pick]=useState<CanvasPick>({});
  const [filter,setFilter] = useState('');
  const [order,setOrder] = useState<WidgetOrder>('source');
  const layout = useMemo(() => {
    try { return renderWidgetHtml(spec.html!,spec.title,data,filter,order,picked); }
    catch (e) {return {error:(e as Error).message};}
  },[spec.html,spec.title,data,filter,order,picked]);
  const [plotReady,plot]=useState(false);
  const [htmlReady,html]=useState(false);
  useEffect(()=>{
    const ready=!('error' in layout) && layout.total && (!layout.plotSource || plotReady) && (!layout.html.trim() || htmlReady);
    onPlotReady?.(ready?spec.html:undefined);
    return ()=>onPlotReady?.(undefined);
  },[plotReady,htmlReady,layout,onPlotReady,spec.html]);
  if ('error' in layout) return <p className="wg-error" role="status">{layout.error}</p>;
  if (!layout.available && layout.grid) return <p role="status">{data.kind==='chart'&&data.empty || 'No rows in this source yet.'}</p>;
  if (!layout.available && !layout.plotSource) return <div className="empty small">No matching data for this view yet.</div>;
  return <>
    {(layout.searchable || layout.sortable) && <div className="widget-view-controls">
      {layout.searchable && <input type="search" className="field" value={filter} maxLength={120} aria-label="Filter widget rows"
        placeholder="Filter rows…" onChange={e => {setFilter(e.target.value);pick({});}}/>}
      {layout.sortable && <select className="field" aria-label="Sort widget rows" value={order} onChange={e => setOrder(e.target.value as WidgetOrder)}>
        <option value="source">Source order</option><option value="label">Label A–Z</option>
        <option value="highest">Value descending</option><option value="lowest">Value ascending</option>
      </select>}
    </div>}
    {layout.grid && layout.grid.groups.size>0 && <WidgetCanvas grid={layout.grid} spec={spec} picked={picked} pick={pick}
      onView={onCanvasLayout?view=>onCanvasLayout(replaceCanvas(spec.html!,{...layout.grid!.design,view})):undefined}/>}
    {!!layout.total && layout.plotSource && <ReplyView key={spec.html} kind="vega-lite" codeExample={false} source={layout.plotSource} widgetTitle={spec.title+' graph'} copyLabel={layout.html.trim() ? 'Copy graph' : undefined}
      onReadyChange={plot}/>}
    {layout.grid && !layout.hasRows && data.kind==='chart' && (picked.group!==undefined||picked.series!==undefined) && layout.total>0 &&
      <SelectionRows data={data} design={layout.grid.design} picked={picked} snapshot={spec.kind==='snapshot'}/>}
    {!layout.total && layout.grid?.groups.size ? null : !layout.total ? <p role="status">{layout.available ? 'No matching rows.' : 'No matching data for this view yet.'} {filter && <button className="link-quiet" onClick={() => setFilter('')}>Clear filter</button>}</p> : <>
      {!!layout.html.trim() && <ReplyView kind="html-preview" codeExample={false} source={layout.html} onReadyChange={html} widgetTitle={spec.title} copyLabel={layout.plotSource ? 'Copy details' : undefined}/>}
    </>}
    {layout.hasRows && layout.shown < layout.total && <small className="muted">Showing {layout.shown} of {layout.total} rows. Open source data for the full result.</small>}
  </>;
}

function SelectionRows({data,design,picked,snapshot}:{
  data:Extract<WidgetData,{kind:'chart'}>;design:import('../../../src/core/widgets/canvas').CanvasDesign;picked:CanvasPick;snapshot:boolean;
}) {
  const rows=data.rows.filter(r=>(picked.group===undefined||String(r[design.group])===picked.group) &&
    (picked.series===undefined||!design.split||String(r[design.split])===picked.series));
  const columns=data.columns.filter(k=>k!==design.measure &&
    !(k===design.group&&picked.group!==undefined)&&!(k===design.split&&picked.series!==undefined));
  if(!columns.length)return null;
  columns.push(design.measure);
  return <div className="wc-detail"><table aria-label="Selected rows">
    <thead><tr>{columns.map(k=><th key={k}>{snapshot?k:human(k)}</th>)}</tr></thead>
    <tbody>{rows.slice(0,60).map((row,i)=><tr key={i}>{columns.map(k=>
      <td key={k}>{!snapshot&&['status','tool','statusClass'].includes(k)?human(String(row[k])):row[k]}</td>)}</tr>)}</tbody>
  </table>{rows.length>60 && <small>First 60 of {rows.length} groups. Open Source data for all rows.</small>}</div>;
}
