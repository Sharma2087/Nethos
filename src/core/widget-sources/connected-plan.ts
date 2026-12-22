// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {parseGitLabIntent} from './gitlab-intent';

export const services = {
  calendar:'Google Calendar', gmail:'Gmail', slack:'Slack', linear:'Linear', jira:'Jira', gitlab:'GitLab',
} as const;
export type Service = keyof typeof services;
export const operations = {daily:'Daily counts',totals:'Totals by source',sender:'Sender is an attendee',subject:'Subject matches the event title'} as const;
export type Operation = keyof typeof operations;
export interface Input { service:Service; route:string; scope?:string; pin?:string }
export interface ConnectedFilter {
  service:'connected';
  sources:Input[];
  operation:Operation;
  days:number;
  forward:boolean;
  sender?:string;
  compare:boolean;
}
export interface Option {id:string; label:string; host:'codex'|'claude'|'direct'; guests?:boolean; assignedOnly?:boolean; channelNames?:boolean}
export interface Capability {
  service:Service;
  choices:Option[];
  reason?:string;
  selected?:string;
  keys?:string[];
}
export interface Proposal {
  useTools?:boolean;
  filter:ConnectedFilter;
  catalog:Capability[];
  clarification?:string;
  chooseMatch?:boolean;
  designer?:string;
}

export function requestTopic(ask:string) {
  return ask.replace(/["“][^"”]*["”]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|#[\w.-]+/gi,' ');
}

export function requestedServices(ask:string):Service[] {
  const names:Service[]=[];
  const text=requestTopic(ask).replace(/\b(?:linear (?:scale|regression|gradient|trendline)|calendar (?:days?|weeks?|months?|quarters?|years?))\b/gi,'');
  if (/\b(?:calendars?|gcal|meetings?|appointments?)\b/i.test(text)) names.push('calendar');
  if (/\b(?:gmail|g-mail|e-?mail(?:s|ed|ing)?|mailbox|inbox mail)\b/i.test(text)) names.push('gmail');
  if (/\bslack\b/i.test(text)) names.push('slack');
  if (/\blinear\b/i.test(text)) names.push('linear');
  if (/\b(?:jira|atlassian)\b/i.test(text)) names.push('jira');
  if (parseGitLabIntent(text) || /\bgitlab\b/i.test(text) && names.length && /\bmrs?\b/i.test(text)) names.push('gitlab');
  return names;
}

export function needsProjectPlan(ask:string) {
  const names=requestedServices(ask);
  if (!names.length) return false;
  if (names.length===1 && /\b(?:local(?:ly)?|plan)\b/i.test(ask) && !/\b(?:codex|claude|mcp)\b/i.test(ask)) return false;
  return names.length>1 || names[0]==='calendar' ||
    (names[0]==='linear' || names[0]==='jira') && !/\b(?:open and (?:closed|finished)|status breakdown)\b/i.test(ask);
}

/** A one-source shortcut must not swallow the other side of a comparison.
 * Preset pairs already go through the multi-source designer. */
export function needsToolCatalog(ask:string) {
  const text=requestTopic(ask);
  const names=requestedServices(ask);
  if (names.length>1) return false;
  if (/\b(?:tools? hub|cursor|status breakdown|open and (?:closed|finished))\b/i.test(text)) return false;
  if (!names.length) return /\b(?:mcp|plugins?|connectors?)\b/i.test(text);
  const comparison=/\b(?:match\w*|join\w*|correlat\w*|link\w*|compar\w*|versus|vs|against)\b/i.test(text);
  const parts=text.split(comparison ? /\b(?:with|against|versus|vs\.?|alongside|and|to)\s+/i : /\b(?:alongside|and)\s+/i);
  return parts.slice(1).some(part=>{
    const rest=part.trim().replace(/^(?:the|my|our)\s+/i,'');
    return /^[a-z]/i.test(rest) && !/^(?:last|previous|prior|past|histor\w*|earlier|today|yesterday|this|compar\w*|subject|sender|recipient|from|to|channel|by|over|per|daily|weekly|monthly|in|on)\b/i.test(rest);
  });
}

export const isTracker=(s:Service)=>s==='jira' || s==='linear';
export const isMatch=(op:Operation)=>op==='sender' || op==='subject';
export const keyPattern=/^[A-Za-z][A-Za-z0-9_]{0,19}$/;
export const channelId=/^[CG][A-Z0-9]{6,}$/;
export const hashPattern=/^[a-f0-9]{64}$/;
export function validateConnected(f:ConnectedFilter):ConnectedFilter {
  if (!Array.isArray(f.sources) || !f.sources.length || f.sources.length>Object.keys(services).length ||
      !Object.hasOwn(operations,f.operation) || typeof f.operation!=='string' || !Number.isInteger(f.days) ||
      f.days<1 || f.days>90 || typeof f.forward!=='boolean' || typeof f.compare!=='boolean')
    throw Error('Choose sources and a window of 1 to 90 days.');
  const seen=new Set<Service>();
  const sources=f.sources.map(row=>{
    const {service,route,scope,pin}=row ?? {};
    if (typeof service!=='string' || !Object.hasOwn(services,service) || seen.has(service) ||
        typeof route!=='string' || !route || route.length>80 ||
        (pin!==undefined && (typeof pin!=='string' || !hashPattern.test(pin))))
      throw Error('Choose one connection per source.');
    seen.add(service);
    if (service==='slack' && (typeof scope!=='string' || !/^[\w.-]{1,80}$/.test(scope))) throw Error('Enter a Slack channel.');
    if (isTracker(service) && route!=='plan' && (typeof scope!=='string' || !keyPattern.test(scope)))
      throw Error(service==='jira' ? 'Enter a Jira project key.' : 'Enter a Linear team key.');
    if (scope!==undefined && !(service==='slack' || isTracker(service) && route!=='plan')) throw Error('Review this project scope.');
    return {service,route,...(scope && {scope}),...(pin && {pin})};
  });
  const match=isMatch(f.operation);
  if (match && (!seen.has('gmail') || !seen.has('calendar') || seen.size!==2) ||
      f.forward && (seen.size!==1 || !seen.has('calendar')) ||
      f.operation==='daily' && (seen.size!==1 || !seen.has('calendar')) ||
      f.compare && (f.forward || f.operation!=='daily') ||
      sources.some(s=>!!s.pin)!==sources.every(s=>!!s.pin)) throw Error('Review the sources and how they are combined.');
  if (f.sender!==undefined && (!match || typeof f.sender!=='string' || f.sender.length>254 || !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(f.sender)))
    throw Error('Use one sender email address.');
  return {service:'connected',sources,operation:f.operation,days:f.days,forward:f.forward,compare:f.compare,...(f.sender ? {sender:f.sender} : {})};
}

export function connectedTitle(f:ConnectedFilter) {
  if (isMatch(f.operation)) return 'Calendar events with matching email';
  const labels=f.sources.map(s=>services[s.service]);
  if (labels.length===1) {
    const service=f.sources[0].service;
    return labels[0]+(isTracker(service) ? ' issues' : service==='gitlab' ? ' merge requests' :
      service==='calendar' ? ' events' : service==='slack' ? ' posts' : ' messages');
  }
  return labels.length<=3 ? labels.join(' · ') : 'Project activity';
}
