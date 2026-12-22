// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {createHash} from 'node:crypto';
import {activityComparison,activityStart,dailyCounts,type ActivityCounts,type ActivityEvent} from './activity';
import {hashPattern,isMatch,isTracker,services,type ConnectedFilter,type Input,type Service} from './connected-plan';
import type {WidgetData} from '../widgets/types';

type Event=ActivityEvent & {people?:string[]};
export interface SourceResult {
  events?:Event[];
  total?:number;
  complete:boolean;
  pin:string;
  label:string;
}
type Read=(source:Input,since:number,until:number)=>Promise<SourceResult>;

function fromAddress(sender?:string) {
  const raw=sender?.trim() ?? '';
  const mailbox=/^[^<>]*<([^<>]+)>$/.exec(raw)?.[1] ?? raw;
  if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(mailbox)) throw Error('Gmail didn’t return a verified sender for each message.');
  return mailbox.toLowerCase();
}

function subject(text?:string) {
  if (typeof text!=='string') throw Error('A title or subject is missing. Choose sender matching instead.');
  return text.trim().toLowerCase().replace(/\s+/g,' ');
}

/** Count each event once. Message headers and guest lists never leave this calculation. */
function matches(events:Event[],emails:Event[],f:ConnectedFilter) {
  const keys=new Set<string>();
  for (const email of emails) {
    if (f.sender && fromAddress(email.from)!==f.sender.toLowerCase()) continue;
    const key=f.operation==='sender' ? fromAddress(email.from) : subject(email.subject);
    if (key) keys.add(key);
  }
  const matched=events.filter(e=>{
    if (f.operation==='subject') return keys.has(subject(e.subject));
    if (!e.people) throw Error('A calendar event is missing its guest list.');
    return e.people.some(person=>keys.has(person.toLowerCase()));
  }).length;
  return {x:['With email','No match'],values:[matched,events.length-matched]};
}

export async function collectConnected(f:ConnectedFilter,now:number,read:Read,signal:AbortSignal) {
  const days=f.compare ? f.days*2 : f.days;
  const since=activityStart(f.forward ? 1 : days,now);
  const until=f.forward ? activityStart(1-days,now) : now+1;
  const rows=new Map<Service,Event[]>();
  const totals:number[]=[];
  const labels:string[]=[];
  const sources:Input[]=[];
  // Validate all routes before entering this loop. Stop on the first failed read,
  // so there is no later model turn or partially updated graph.
  for (const input of f.sources) {
    signal.throwIfAborted();
    const result=await read(input,since,until);
    signal.throwIfAborted();
    const name=services[input.service];
    if (!hashPattern.test(result.pin) || (input.pin && input.pin!==result.pin))
      throw Error(name+' changed. Review the source and preview again.');
    if (!result.complete) throw Error(name+' returned only part of the data. Narrow the scope or choose a different connection.');
    if (isTracker(input.service)) {
      if (!Number.isSafeInteger(result.total) || result.total!<0) throw Error('Check the '+name+' issue count.');
      totals.push(result.total!);
    } else {
      if (!result.events) throw Error(name+' did not return dated records.');
      const unique=new Map<string,Event>();
      for (const event of result.events) {
        if (!event.id || !Number.isFinite(event.at)) throw Error(name+' returned a record without a date or ID.');
        if (event.at<since || event.at>=until) continue;
        if (unique.has(event.id) && JSON.stringify(unique.get(event.id))!==JSON.stringify(event))
          throw Error(name+' returned inconsistent records. Try again.');
        unique.set(event.id,event);
      }
      rows.set(input.service,[...unique.values()]);
      totals.push(unique.size);
    }
    labels.push(name+' · '+result.label+(input.scope ? ' · '+(input.service==='slack' ? '#' : '')+input.scope : ''));
    sources.push({...input,pin:result.pin});
  }
  const counts:ActivityCounts=f.operation==='daily' ? dailyCounts({days},rows.get('calendar')!,true,until-1)
    : {complete:true,...(isMatch(f.operation) ? matches(rows.get('calendar')!,rows.get('gmail')!,f)
      : {x:sources.map(s=>services[s.service]),values:totals})};
  counts.source=labels.join('  /  ');
  const pin=createHash('sha256').update(JSON.stringify(sources)).digest('hex');
  return {counts,pin,filter:{...f,sources}};
}

export function connectedResult(f:ConnectedFilter,counts:ActivityCounts):{data:WidgetData;note:string} {
  const matched=isMatch(f.operation);
  const period=activityComparisonLabel(f);
  const compared=f.compare ? activityComparison(counts,f.days) : undefined;
  const total=counts.values.reduce((a,b)=>a+b,0);
  const note=[matched && (counts.values[0]+' of '+total+' events matched by '+(f.operation==='sender' ? 'sender' : 'subject')),
    f.sender && 'From '+f.sender,period,compared?.change,counts.source].filter(Boolean).join(' · ');
  if (f.operation==='totals' && f.sources.length===1)
    return {data:{kind:'stat',value:String(total),label:isTracker(f.sources[0].service) ? 'Issues' : services[f.sources[0].service]},note};
  const daily=f.operation==='daily' && !compared;
  const unit=f.operation==='totals' ? 'items' : 'events';
  return {data:{kind:'series',chart:'bars',axis:daily ? 'day':'category',x:compared?.x ?? counts.x,
    series:[{key:'count',label:unit==='events' ? 'Events' : 'Total',slot:0,values:compared?.values ?? counts.values}],unit,total},note};
}

export function activityComparisonLabel(f:ConnectedFilter) {
  const current=f.sources.some(s=>isTracker(s.service));
  const dated=f.sources.some(s=>!isTracker(s.service));
  return [current && 'Current issues',dated && (f.days===1 ? 'Today' : (f.forward ? 'Next ' : 'Last ')+f.days+' days'),
    f.sources.some(s=>s.service==='gitlab') && 'MRs created by all authors'].filter(Boolean).join(' · ');
}
