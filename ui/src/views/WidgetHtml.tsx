// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react';
import type { WidgetData, WidgetSpec } from '../api';
import { renderWidgetHtml, type WidgetOrder } from '../../../src/core/widgets/html-view';
import { ReplyView } from './ReplyView';

export function WidgetHtml({spec,data,onPlotReady}: {spec:WidgetSpec;data:WidgetData;onPlotReady?: (design?:string) => void}) {
  const [filter,setFilter] = useState('');
  const [order,setOrder] = useState<WidgetOrder>('source');
  const layout = useMemo(() => {
    try { return renderWidgetHtml(spec.html!,spec.title,data,filter,order); }
    catch (e) {return {error:(e as Error).message};}
  },[spec.html,spec.title,data,filter,order]);
  const [plotReady,plot]=useState(false);
  const [htmlReady,html]=useState(false);
  useEffect(()=>{
    const ready=!('error' in layout) && layout.total && (!layout.plotSource || plotReady) && (!layout.html.trim() || htmlReady);
    onPlotReady?.(ready?spec.html:undefined);
    return ()=>onPlotReady?.(undefined);
  },[plotReady,htmlReady,layout,onPlotReady,spec.html]);
  if ('error' in layout) return <p className="wg-error" role="status">{layout.error}</p>;
  if (!layout.available && !layout.plotSource) return <div className="empty small">No matching data for this view yet.</div>;
  return <>
    {(layout.searchable || layout.sortable) && <div className="widget-view-controls">
      {layout.searchable && <input type="search" className="field" value={filter} maxLength={120} aria-label="Filter widget rows"
        placeholder="Filter rows…" onChange={e => setFilter(e.target.value)}/>}
      {layout.sortable && <select className="field" aria-label="Sort widget rows" value={order} onChange={e => setOrder(e.target.value as WidgetOrder)}>
        <option value="source">Source order</option><option value="label">Label A–Z</option>
        <option value="highest">Value descending</option><option value="lowest">Value ascending</option>
      </select>}
    </div>}
    {!!layout.total && layout.plotSource && <ReplyView key={spec.html} kind="vega-lite" codeExample={false} source={layout.plotSource} widgetTitle={spec.title+' graph'} copyLabel={layout.html.trim() ? 'Copy graph' : undefined}
      onReadyChange={plot}/>}
    {!layout.total ? <p role="status">{layout.available ? 'No matching rows.' : 'No matching data for this view yet.'} {filter && <button className="link-quiet" onClick={() => setFilter('')}>Clear filter</button>}</p> : <>
      {!!layout.html.trim() && <ReplyView kind="html-preview" codeExample={false} source={layout.html} onReadyChange={html} widgetTitle={spec.title} copyLabel={layout.plotSource ? 'Copy details' : undefined}/>}
    </>}
    {layout.hasRows && layout.shown < layout.total && <small className="muted">Showing {layout.shown} of {layout.total} rows. Open source data for the full result.</small>}
  </>;
}
