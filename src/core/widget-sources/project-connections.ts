// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type {Project} from '../types';
import type {Settings} from '../settings';
import type {ToolHub} from '../tool-hub/hub';
import {readPlan} from '../work';
import {widgetIssueCount} from '../work/trackers';
import {readCalendar} from './calendar';
import {readIssues,discoverIssueScopes} from './issue-counts';
import {channelId,services,type ConnectedFilter} from './connected-plan';
import {collectConnected} from './connected-read';
import {availableSources,type Inventory} from './widget-planner';
import type {WidgetInventory} from './providers';
import type {readHostActivity} from './activity-reads';
import type {gitLabSources,readGitLabHistory} from './gitlab-history';

export const projectReaders={calendar:readCalendar,issues:readIssues,scopes:discoverIssueScopes,tracker:widgetIssueCount};

type Context={
  project:Project;
  settings:Settings;
  hub?:ToolHub;
  signal:AbortSignal;
  tools:(provider:'codex'|'claude',refresh:boolean)=>Promise<WidgetInventory>;
  gitlab:ReturnType<typeof gitLabSources>;
};

export async function inventory(ctx:Context,refresh:boolean,selected?:ConnectedFilter) {
  const {project,signal,settings}=ctx;
  const result:Inventory={gitlab:ctx.gitlab,trackers:readPlan(project).trackers,unchecked:[]};
  const needed=(id:string)=>!selected || selected.sources.some(s=>s.route===id);
  await Promise.all([
    ...(['codex','claude'] as const).map(async host=>{
      if (!needed(host) || !settings.sources[host]) return;
      const label=host==='codex' ? 'Codex' : 'Claude Code';
      try {
        const list=await ctx.tools(host,refresh);
        result[host]=list;
        if (list.complete===false) result.unchecked.push(label);
      } catch {result.unchecked.push(label);}
    }),
    (async()=>{
      if (!ctx.hub || selected && !selected.sources.some(s=>s.route.length===36)) return;
      try {
        const saved=await ctx.hub.request({action:'list',project:project.id},signal);
        result.hub={...saved,connections:saved.connections.filter(c=>c.project===project.id)};
      } catch {result.unchecked.push('Tools hub');}
    })()
  ]);
  signal.throwIfAborted();
  return result;
}

export async function readConnectedActivity(ctx:Context,filter:ConnectedFilter,now:number,
  readers:typeof projectReaders,activity:typeof readHostActivity,gitlab:typeof readGitLabHistory) {
  const {project,signal,settings}=ctx;
  const list=await inventory(ctx,false,filter);
  const options=filter.sources.map(input=>{
    const capability=availableSources(list,input.service,'');
    const choice=capability.choices.find(c=>c.id===input.route);
    if (!choice ||
        choice.host!=='direct' && !settings.sources[choice.host])
      throw Error(services[input.service]+' is unavailable. Review its connection in this project.');
    if (choice.guests===false && filter.operation==='sender')
      throw Error('Calendar can’t read guest lists through Codex. Choose subject matching or another connection.');
    if (choice.channelNames===false && !channelId.test(input.scope ?? ''))
      throw Error('This Slack connection requires a channel ID. Enter the ID or choose another connection.');
    return choice;
  });
  const result=await collectConnected(filter,now,async (input,since,until)=>{
    const {service,route,pin,scope}=input;
    const {label}=options[filter.sources.indexOf(input)];
    const host=route==='codex' || route==='claude' ? route : undefined;
    if (service==='calendar' && host)
      return {...await readers.calendar(host,project.root,since,until,pin,signal,filter.operation==='sender'),label};
    if (service==='gitlab')
      return {...await gitlab(project,route,{service,days:filter.days,event:'created',compare:false},since,pin,signal),label};
    if (service==='jira' || service==='linear') {
      if (route==='plan') {
        const base={project,settings,baseSha:project.branches.find(b=>b.name===project.baseBranch)?.head ?? '',open:project.branches};
        const config=list.trackers![service];
        const read=await readers.tracker(service,base,config,pin);
        if (JSON.stringify(readPlan(project).trackers?.[service])!==JSON.stringify(config)) throw Error('The tracker changed. Review its scope again.');
        return {...read,label};
      }
      if (host) return {...await readers.issues(service,host,project.root,scope!,pin,signal),label};
      if (service==='linear' && ctx.hub) return {...await ctx.hub.assignedIssueCount(project.id,route,scope!,pin,signal),label};
    }
    if (service==='gmail' || service==='slack') {
      const join=filter.operation==='sender' || filter.operation==='subject' ? filter.operation : undefined;
      const filters={service,days:filter.days,...(service==='slack' ? {channel:scope} : {from:filter.sender})} as const;
      const messages=host ? await activity(host,project.root,filters,since,pin,signal,join)
        : await ctx.hub?.activity(project.id,route,filters,since,pin,signal);
      if (messages) return {...messages,label};
    }
    throw Error('Review the source for '+services[service]+'.');
  },signal);
  return result;
}
