// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT
import { canvasExample, examples } from '../../../src/core/widgets/canvas-examples';
import type { WidgetSpec } from '../api';
import { Icon } from '../icons';
import { WidgetHtml } from './WidgetHtml';

export function CanvasExamples({preview,disabled,place,selected,choose}:{selected?:number;choose:(index?:number)=>void;preview:(spec:Partial<WidgetSpec>)=>void;disabled:boolean;place?:string}) {
  if(selected!==undefined) {
    const {spec,data}=canvasExample(selected);
    const ex=examples[selected];
    return <section className="wc-demo" aria-label="Example dashboard">
      <div><button className="link-quiet" onClick={()=>choose(undefined)} disabled={disabled}><Icon name="chevronLeft" size={14}/> Examples</button>
        <strong>{spec.title}</strong><span>Sample data</span></div>
      <WidgetHtml key={selected} spec={spec} data={data!}/>
      <p className="wc-hint">{ex.hint}</p>
      <div><span>{ex.scope}</span>
        <button className="btn small primary" disabled={disabled} onClick={()=>preview({
          ...spec,id:undefined,createdAt:undefined,
        })}>Preview with {place?'project':'my'} data</button></div>
    </section>;
  }
  return <div className="wc-examples" role="group" aria-label="Example dashboards">
    {examples.map((ex,i)=><button key={ex.title} disabled={disabled} onClick={()=>choose(i)}>
      <svg aria-hidden="true" width="72" height="48" viewBox="0 0 72 48">
        {ex.counts.map((row,y)=>row.map((v,x)=>i===0?
          <rect key={y+'_'+x} x={row.slice(0,x).reduce<number>((a,b)=>a+b,0)*4} y={y*8+1} width={v*4} height="5" rx="1" fill={['#288b79','#cc644d','#d4a144','#8b918e'][x]}/>:
          <rect key={y+'_'+x} x={x*18} y={y*16+1} width="15" height="13" rx="2" fill={['#818780','#258977','#9b8b77','#d3993c'][x]} opacity={.18+.16*v}/>))}
      </svg>
      <span><strong>{ex.title}</strong>{ex.description}</span><Icon name="chevronRight" size={14}/>
    </button>)}
  </div>;
}
