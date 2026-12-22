// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { validateGitLabFilter, type GitLabFilter } from './gitlab-intent';
import { validateConnected, type ConnectedFilter } from './connected-plan';
import { validateToolFilter } from './tool-designer';
import type { ToolFilter } from './tool-plan';

export interface ActivityFilter {
  service: 'gmail' | 'slack';
  days: number;
  compare?: boolean;
  from?: string;
  to?: string;
  subject?: string;
  channel?: string;
}

export interface ActivityEvent {
  id: string;
  at: number;
  from?: string;
  to?: string;
  subject?: string;
}

export interface ActivityBinding {
  route: string;
  filter: ActivityFilter | GitLabFilter | ConnectedFilter | ToolFilter;
  pin?: string;
  rootKey?: string;
}
export interface ActivityCounts { x: string[]; values: number[]; complete: boolean; source?:string }

export function validateActivity(raw: unknown): ActivityBinding {
  const b = raw as ActivityBinding;
  const f = b?.filter;
  let filter:ActivityBinding['filter'];
  if (f?.service === 'tools') {
    if (b.route!=='tools') throw Error('Review the selected tools again.');
    filter=validateToolFilter(f);
  } else if (f?.service === 'connected') {
    if (b.route!=='connected') throw Error('Choose the project sources again.');
    filter=validateConnected(f);
    if (!!b.pin!==!!filter.sources[0].pin) throw Error('Preview all sources together.');
  } else if (f?.service === 'gitlab') {
    if (typeof b.route !== 'string' || !/^[0-9a-f]{64}$/.test(b.route)) throw Error('Choose a GitLab repository for this project.');
    filter = validateGitLabFilter(f);
  } else filter = messageFilter(f,b?.route);
  const binding: ActivityBinding = {route:b.route, filter};
  if (b.pin !== undefined || b.rootKey !== undefined) {
    if (![b.pin,b.rootKey].every(x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)))
      throw Error('Review this source again.');
    binding.pin = b.pin;
    binding.rootKey = b.rootKey;
  }
  return binding;
}

function messageFilter(f:ActivityFilter, route:string) {
  if (!f || !['slack','gmail'].includes(f.service) || !Number.isInteger(f.days) || f.days < 1 || f.days > 90 ||
      typeof route !== 'string' || !/^(?:codex|claude|[0-9a-f-]{36})$/.test(route))
    throw Error('Choose a project source and a range of 1 to 90 days.');
  const filter: ActivityFilter = {service: f.service, days: f.days};
  if (f.compare !== undefined && typeof f.compare !== 'boolean') throw Error('Check the comparison setting.');
  if (f.compare) filter.compare=true;
  for (const name of ['from','to','subject','channel'] as const) {
    const value = f[name];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\x00-\x1f\x7f]/.test(value))
      throw Error('Check the message filters. Use one line per field.');
    filter[name] = value.trim();
  }
  if ((f.service === 'slack' && (!filter.channel || filter.to || filter.subject)) ||
      (f.service === 'gmail' && filter.channel)) throw Error('Check the filters for this service.');
  return filter;
}

export function activityStart(days: number, now: number) {
  const d = new Date(now);
  d.setHours(0,0,0,0);
  return d.setDate(d.getDate() - days + 1);
}

function matchesPerson(raw: string, value: string) {
  const wanted = value.trim().toLowerCase();
  const source = raw.toLowerCase();
  // A display name can itself look like an address. If a mailbox is present,
  // compare that address only and keep commas inside quoted names intact.
  return (source.match(/(?:"[^"]*"|[^,;"])+/g) ?? []).some(person => {
    const mailbox = /<([^<>]+)>/.exec(person)?.[1];
    if (wanted.includes('@')) return (mailbox ?? person).trim() === wanted;
    const name = person.replace(/<[^>]+>/g, '').trim().replace(/^["@]|"$/g,'');
    return name === wanted || (!name.includes('@') && name.split(/\s+/).includes(wanted));
  });
}

// Bucket by local calendar dates. A day can be 23 or 25 hours.
export function dailyCounts(filter:Pick<ActivityFilter,'days'|'from'|'to'|'subject'>, events:ActivityEvent[], complete:boolean, now:number):ActivityCounts {
  const date = new Date(activityStart(filter.days,now));
  const x = Array.from({length:filter.days}, () => {
    const start = String(date.getTime());
    date.setDate(date.getDate()+1);
    return start;
  });
  const values = x.map(() => 0);
  const seen = new Set<string>();
  for (const e of events) {
    if (!e.id || !Number.isFinite(e.at)) throw Error('This tool did not return dated messages.');
    if (e.at < Number(x[0]) || e.at > now || seen.has(e.id)) continue;
    if ((filter.from && !e.from) || (filter.to && !e.to) || (filter.subject && e.subject === undefined)) {
      complete = false;
      continue;
    }
    if ((filter.from && !matchesPerson(e.from!,filter.from)) ||
        (filter.to && !matchesPerson(e.to!,filter.to)) ||
        (filter.subject && !e.subject!.toLowerCase().includes(filter.subject.toLowerCase()))) continue;
    seen.add(e.id);
    const index = x.indexOf(String(new Date(e.at).setHours(0,0,0,0)));
    if (index >= 0) values[index]++;
  }
  return {x, values, complete};
}

export function activitySummary(f:ActivityFilter) {
  return [f.service === 'gmail' ? 'Gmail' : 'Slack', f.channel && '#' + f.channel,
    f.from && 'From ' + f.from, f.to && 'To ' + f.to, f.subject && 'Subject contains “' + f.subject + '”',
    !f.compare && (f.days === 1 ? 'Today' : 'Last ' + f.days + ' days')].filter(Boolean).join(' · ');
}

/** Both periods come from one complete read, using its original local day boundaries. */
export function activityComparison(counts:ActivityCounts,days:number) {
  const sum=(values:number[])=>values.reduce((a,b)=>a+b,0);
  const current=sum(counts.values.slice(-days));
  const previous=sum(counts.values.slice(0,-days));
  const date=(i:number)=>new Date(Number(counts.x[i])).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const range=(i:number)=>days===1 ? date(i) : date(i)+' – '+date(i+days-1);
  const delta=current-previous;
  const change=delta===0 ? 'No change' : Math.abs(delta)+(delta>0 ? ' more' : ' fewer');
  return {x:[range(0),range(days)],values:[previous,current],
    change:change+' vs. previous '+(days===1 ? 'day' : days+' days')};
}
