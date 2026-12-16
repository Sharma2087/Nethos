// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT
import { canvasTag } from './canvas';
import type { WidgetResult } from './types';

export const examples = [
  {
    title:'Release blockers', description:'Which features need help?',
    source:'tickets', group:'feature', split:'status', detail:'assignee',view:'bars',
    hint:'Choose Blocked to see affected features and owners.',
    scope:'Open Plan tickets by feature, status and assignee',
    groups:['API access','Billing','Checkout','Identity','Mobile','Reporting'],
    series:['active','blocked','review','todo'],
    counts:[[6,0,3,2],[3,4,1,6],[8,2,4,3],[4,0,3,1],[2,3,0,2],[4,0,2,4]],
    names:['Mira','Ravi','Sam','Jo']
  },
  {
    title:'Agent workload', description:'Which branches are waiting on me?',
    source:'threads', group:'tool', split:'statusClass', detail:'branch',view:'matrix',
    hint:'Choose Waiting to find branches that need a reply.',
    scope:'Main open threads by tool, status and reported branch',
    groups:['claude','codex','cursor'], series:['other','running','unknown','waiting'],
    counts:[[3,5,0,2],[1,4,1,3],[0,2,0,1]],
    names:['api/sessions','billing/renewal','mobile/auth','web/checkout']
  }
] as const;
export function canvasExample(index:number):WidgetResult {
  const ex=examples[index];
  const {group,split,detail,source,title,view}=ex;
  const dimensions=[group,split,detail];
  const rows=ex.groups.flatMap((name,i)=>ex.series.flatMap((s,j)=>{
    const count=ex.counts[i][j];
    return count?[{[group]:name,[split]:s,[detail]:ex.names[(i+j)%ex.names.length],count}]:[];
  }));
  return {spec:{id:'example-'+index,kind:'query',title,ask:ex.scope,projects:[],refreshMin:0,createdAt:0,
    cols:12,onChange:true,view:'table',
    query:{source,groupBy:group,measure:'count',...(source==='tickets'?{filters:[
      {field:'status',op:'neq' as const,value:'done'},{field:'status',op:'neq' as const,value:'dropped'}]}:{})},
    chart:{version:1,dimensions,measures:['count'],layers:[{mark:'bar',x:group,y:'count',color:split}]},
    html:canvasTag({group,split,measure:'count',view})},
    at:0,data:{kind:'chart',columns:[...dimensions,'count'],rows}};
}
