// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { compile, type TopLevelSpec } from 'vega-lite';
import { changeset, loader, parse, View } from 'vega';
import { expressionInterpreter } from 'vega-interpreter';
import { replyChartSpec } from './replyVisual';
import { inspectChart } from './chartInspector';
import { startPreview } from './replyPreviewRuntime';

startPreview(async (root, source, widget) => {
  const spec = replyChartSpec(source);
  const dataset = 'nethos_widget_rows';
  if (widget) spec.data = {...spec.data as object,name:dataset};
  const multiple = spec.concat || spec.hconcat || spec.vconcat;
  const mark = typeof spec.mark === 'object' && spec.mark ? (spec.mark as {type?:string}).type : spec.mark;
  if (mark === 'arc' && !spec.width) { root.style.maxWidth = '540px'; root.style.marginInline = 'auto'; }
  if (!multiple) {
    spec.width ??= 'container';
    spec.height ??= 220;
  }
  const local = loader();
  local.sanitize = local.load = async () => { throw Error('Charts use the data included in this reply.'); };
  const compiled = compile({...spec, background:'transparent'} as unknown as TopLevelSpec, {config:{
    ...(widget ? {mark:{tooltip:{content:'encoding' as const}}} : {}),
    view:{stroke:null}, range:{category:['#7985e5','#3caa93','#e1995c','#c87cac','#579bc9','#a195cf']},
    axis:{labelFontSize:12,titleFontSize:12,labelColor:'var(--ink)',titleColor:'var(--ink)',gridColor:'var(--line)',domainColor:'var(--line)',tickColor:'var(--line)'},
    legend:{labelFontSize:12,titleFontSize:12,labelColor:'var(--ink)',titleColor:'var(--ink)'},title:{fontSize:14,color:'var(--ink)',subtitleColor:'var(--muted)'},
    header:{labelColor:'var(--ink)',titleColor:'var(--ink)'},
  }}).spec;
  const view = new View(parse(compiled, undefined, {ast:true}), {renderer:'svg',expr:expressionInterpreter,loader:local})
    .initialize(root).hover();
  if (widget) view.tooltip(()=>{});
  await view.runAsync();
  if (widget) inspectChart(root,view);
  const title = typeof spec.title === 'string' ? spec.title : (spec.title as {text?:unknown})?.text;
  const update = widget ? async (next:string) => {
    const data = replyChartSpec(next).data as {values:Record<string,unknown>[]};
    await view.change(dataset,changeset().remove(() => true).insert(data.values)).runAsync();
  } : undefined;
  return {title:typeof title === 'string' ? title : 'Reply chart', view, update};
});
