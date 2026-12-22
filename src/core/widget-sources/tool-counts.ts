// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {present} from '../widgets/presentation';
import type {WidgetData} from '../widgets/types';
import {activityComparison,activityStart,dailyCounts,type ActivityCounts} from './activity';
import {object} from './provider-schema';
import {assertTaskListStart,checkTaskMetadata,field,fieldPath,taskMetadata,taskRows,validateTaskArgs} from './tasks';
import {hasWindow,type ToolFilter,type ToolInput} from './tool-plan';

type Read=(input:ToolInput,args:Record<string,unknown>)=>Promise<unknown>;
const partial=()=>Error('The tool returned an incomplete result. Narrow the scope and preview again.');
const mapping=()=>Error('The source fields changed. Check the list and selected fields.');
const invalidNumber=()=>Error('Choose a numeric field available on every record.');
const invalidDate=()=>Error('Choose a date field with a valid timestamp on every record.');
const invalidGroup=()=>Error('Group by a short category such as a status, type or region.');

/** Use a fresh copy for each read. A saved literal and a moving boundary must never contend. */
export function toolArgs(input:ToolInput,since:number,until:number) {
  const args=validateTaskArgs(input.args);
  for (const [path,at] of [[input.sinceArg,since],[input.untilArg,until]] as const) {
    if (!path) continue;
    let target=args;
    const keys=fieldPath(path,'date input').split('.');
    for (const [i,key] of keys.entries()) {
      if (i===keys.length-1) {
        if (Object.hasOwn(target,key)) throw Error('Remove the fixed date before choosing a rolling window.');
        target[key]=new Date(at).toISOString();
      } else {
        if (!Object.hasOwn(target,key)) target[key]={};
        const child=target[key];
        if (!object(child)) throw mapping();
        target=child;
      }
    }
  }
  assertTaskListStart(args);
  return validateTaskArgs(args);
}

/** Never guess between collections. Array elements are records, not more candidate lists. */
function listPath(payload:unknown):string|undefined {
  let found:string|undefined;
  function visit(value:unknown,parts:string[]) {
    if (Array.isArray(value)) {
      if (found!==undefined) throw Error('The tool returned several lists. Choose which list to use.');
      found=fieldPath(parts.join('.'),'list',true);
    }
    else if (object(value) && parts.length<8) for (const [key,item] of Object.entries(value)) {
      if (/^(?:errors?|page[_-]?info|paging|pagination|_?meta(?:data)?|_?links|warnings?)$/i.test(key)) continue;
      if (/^[A-Za-z_][\w-]{0,63}$/.test(key)) visit(item,[...parts,key]);
    }
  }
  visit(payload,[]);
  return found;
}

function coverage(payload:unknown,path:string,rows?:unknown[]) {
  const fields=taskMetadata(payload,path).flatMap(meta=>Object.entries(meta.value)
    .filter(([key])=>rows || !/^total(?:[_-]?(?:count|records|items|tasks))?$/i.test(key) || [meta.path,key].filter(Boolean).join('.')!==path));
  if (fields.some(([name,value])=>/^(?:partial|incomplete)[_-]?results$/i.test(name) && value!=null && !/^(?:false|0)$/i.test(String(value)) ||
      /^status$/i.test(name) && /^(?:partial|incomplete|truncated)$/i.test(String(value)))) throw partial();
  try {
    const evidence=checkTaskMetadata(fields,rows?.length ?? 1);
    return !rows || evidence==='complete';
  } catch { throw partial(); }
}

function timestamp(value:unknown) {
  if ((typeof value==='string' || typeof value==='number') && /^\d{10}(\d{3})?$/.test(String(value)))
    return Number(value)*(String(value).length===10 ? 1000 : 1);
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/.test(value))
    throw invalidDate();
  const day=value.slice(0,10);
  const date=new Date(day);
  if (!Number.isFinite(+date) || date.toISOString().slice(0,10)!==day) throw invalidDate();
  // Date-only values describe the local day, not midnight UTC on a different calendar day.
  const at=Date.parse(value.length===10 ? day+'T00:00:00' : value);
  if (!Number.isFinite(at)) throw invalidDate();
  return at;
}

function number(value:unknown) {
  if (typeof value!=='number' || !Number.isFinite(value) || Math.abs(value)>Number.MAX_SAFE_INTEGER) throw invalidNumber();
  return value;
}

function matchKey(value:unknown) {
  if (typeof value==='string' && value.trim() && value.length<=512 || typeof value==='number' && Number.isSafeInteger(value)) return value;
  throw Error('Choose a matching key available on every record in both sources.');
}

/** Group labels reach the saved chart. Keep identifiers and arbitrary record text out. */
function categories(rows:unknown[],path?:string) {
  const privateField=/^(?:id|uuid|key|name|user|owner|person|author|sender|recipient|assignee|address|contact|handle|phone|login|url|uri|description|subject|title|content|message|comments?|body|text|notes?|snippet|raw|summary|payload|html|prompt|query|secret|password|token|email|cookie|auth|credentials?)$/i;
  const words=path?.replace(/([a-z])([A-Z])/g,'$1 $2').split(/[ ._-]/);
  if (!words || words.some((word,i)=>privateField.test(word) &&
    !(word==='name' && /^(?:status|state|type|category|stage|region)$/i.test(words[i-1])))) throw invalidGroup();
  const counts=new Map<string,number>();
  for (const row of rows) {
    const raw=field(row,path);
    if (typeof raw!=='string' && typeof raw!=='boolean' && !(typeof raw==='number' && Number.isSafeInteger(raw))) throw invalidGroup();
    const label=String(raw);
    if (!/^[\p{L}\p{N}][\p{L}\p{N}_ .-]{0,39}$/u.test(label) || label.trim()!==label ||
        /[\w-]{25}|\d{9}|(?:^|[._ -])(?:token|secret|password|bearer|api[_-]?key)\b/i.test(label)) throw invalidGroup();
    counts.set(label,(counts.get(label) ?? 0)+1);
    if (counts.size>24) throw Error('This field has too many categories. Choose a broader grouping.');
  }
  const sorted=[...counts].sort(([a,x],[b,y])=>y-x || a.localeCompare(b));
  return {x:sorted.map(([key])=>key),values:sorted.map(([,value])=>value)};
}

export async function collectToolCounts(f:ToolFilter,now:number,read:Read,signal:AbortSignal,
  onResolve?:(index:number,rows:string|undefined)=>void):Promise<ActivityCounts> {
  const {operation,sources}=f;
  if (!sources.length || (operation==='daily' || operation==='group') && sources.length!==1 ||
      operation==='match' && sources.length!==2 || f.compare && operation!=='daily') throw mapping();
  const days=f.compare ? f.days*2 : f.days;
  const since=activityStart(days,now);
  const args=sources.map(input=>toolArgs(input,since,now+1));
  const counts:ActivityCounts={x:[],values:[],complete:true,source:sources.map(s=>s.label).join(' · ')};
  let firstKeys:(string|number)[]=[];
  for (const [i,input] of sources.entries()) {
    signal.throwIfAborted();
    const payload=await read(input,args[i]);
    signal.throwIfAborted();
    // A selected aggregate can sit beside unrelated arrays, such as tags or dimensions.
    const metric=input.field && ['count','sum','average'].includes(operation) && typeof field(payload,input.field)==='number';
    const path=input.rows ?? (metric ? undefined : listPath(payload));
    const scalar=path===undefined;
    let rows:unknown[];
    if (scalar) {
      if (input.date || !['count','sum','average'].includes(operation)) throw mapping();
      coverage(payload,input.field ?? '');
      rows=[payload];
    } else {
      try { rows=taskRows(payload,path); } catch { throw mapping(); }
      if (!coverage(payload,path,rows)) counts.complete=false;
      if (rows.some(row=>row==null || Array.isArray(row) || object(row) && row.isError)) throw mapping();
    }
    // Report the actual path for the preview receipt. An empty path means a root array.
    onResolve?.(i,path);
    if (operation==='daily') {
      const events=rows.map((row,index)=>({id:String(index),at:timestamp(field(row,input.date))}));
      return {...dailyCounts({days},events,counts.complete,now),source:counts.source};
    }
    if (input.date) rows=rows.filter(row=>{
      const at=timestamp(field(row,input.date));
      return at>=since && at<=now;
    });
    if (operation==='group') return {...counts,...categories(rows,input.field)};
    if (operation==='match') {
      const keys=rows.map(row=>matchKey(field(row,input.field)));
      if (!i) firstKeys=keys;
      else {
        const other=new Set(keys);
        const matched=firstKeys.filter(key=>other.has(key)).length;
        counts.x=['Matched','No match'];
        counts.values=[matched,firstKeys.length-matched];
      }
      continue;
    }
    let total=rows.length;
    if (scalar || operation!=='count') {
      if (!rows.length && operation==='average') throw Error('No records in this window to average.');
      total=rows.reduce<number>((sum,row)=>number(sum+number(field(row,input.field))),0);
      if (operation==='average') total/=rows.length;
      if (operation==='count' && (!Number.isSafeInteger(total) || total<0)) throw invalidNumber();
    }
    counts.x.push(input.label);
    counts.values.push(total);
  }
  return counts;
}

export function toolResult(f:ToolFilter,counts:ActivityCounts):{data:WidgetData;note:string} {
  const compared=f.compare ? activityComparison(counts,f.days) : undefined;
  const single=['count','sum','average'].includes(f.operation) && f.sources.length===1;
  const label=f.operation==='sum' ? 'Sum' : f.operation==='average' ? 'Average' : 'Records';
  const period=hasWindow(f) && (f.days===1 ? 'Today' : 'Last '+f.days+' days');
  const matched=f.operation==='match' && counts.values[0]+' of '+(counts.values[0]+counts.values[1])+' matched';
  const note=[matched,period,compared?.change,!counts.complete && 'Returned records only',counts.source].filter(Boolean).join(' · ');
  // Avoid exposing floating-point artifacts while retaining exact integer counts in the chart.
  const values=compared?.values ?? counts.values.map(v=>Number.isInteger(v) ? v : Number(v.toPrecision(10)));
  const view=single ? 'stat' : values.some(v=>v<0) ? 'table' : 'bars';
  const data=present(view,compared?.x ?? counts.x,f.operation==='daily' && !compared ? 'day' : 'category',
    [{key:'value',label,slot:0,values}],label.toLowerCase(),label);
  return {data,note};
}
