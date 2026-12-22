// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export interface GitLabFilter {
  service:'gitlab';
  days:number;
  author?:string;
  mine?:true;
  event:'created'|'merged';
  compare:boolean;
}

export interface GitLabSource {
  id:string;
  repository:string;
  via:'codex'|'claude'|'direct'|'local';
  available:boolean;
  preferred:boolean;
  reason?:string;
}

export const gitLabHosts = {codex:'Codex',claude:'Claude Code',direct:'GitLab API',local:'Local Git'};
export const gitLabIdentityPrompt = 'This connection couldn’t verify your account. Enter your GitLab username to preview your requests.';
export const gitLabUsername = /^[\w.-]{1,255}$/;

export function validateGitLabFilter(f:GitLabFilter):GitLabFilter {
  if (!Number.isInteger(f.days) || f.days < 1 || f.days > 90 || !['created','merged'].includes(f.event) ||
      typeof f.compare !== 'boolean' || Object.keys(f).some(k=>!['service','days','author','mine','event','compare'].includes(k)))
    throw Error('Choose created or merged requests and a window of 1 to 90 days.');
  if (f.mine !== undefined && (f.mine !== true || f.author !== undefined))
    throw Error('Choose your GitLab account or a specific author.');
  if (f.author !== undefined && (typeof f.author !== 'string' || !gitLabUsername.test(f.author)))
    throw Error('Enter a GitLab username without spaces.');
  return {service:'gitlab',days:f.days,event:f.event,compare:f.compare,...(f.author ? {author:f.author} : f.mine ? {mine:true} : {})};
}

export function needsGitLabAuthor(ask:string) {
  return /\b(my|mine|by me|i (?:have )?(?:created|opened|authored|submitted))\b/i.test(ask);
}

export function parseGitLabIntent(ask:string):GitLabFilter|undefined {
  const topic=ask.replace(/["“][^"”]*["”]/g,'');
  if (!/\b(?:merge[- ]requests?|MRs?)\b/i.test(topic) ||
      (!/\b(?:git ?lab|merge[- ]requests?)\b/i.test(topic) && !/\b(?:MRs?|mrs)\b/.test(topic))) return;
  if (/\b(?:gmail|slack|e-?mails?|github)\b/i.test(topic) && !/\bgit ?lab\b/i.test(topic)) return;
  const window = /\b(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|fourteen|thirty)[ -](days?|weeks?)\b/i.exec(ask.toLowerCase());
  const numbers:Record<string,number> = {a:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,fourteen:14,thirty:30};
  const days = window ? (numbers[window[1]] ?? Number(window[1])) * (window[2].startsWith('week') ? 7 : 1)
    : /\btoday\b/i.test(ask) ? 1 : /\bmonth\b/i.test(ask) ? 30 : 7;
  const author = /(?:^|\s)@([\w.-]*\w)\b/.exec(ask)?.[1];
  return {service:'gitlab',days,event:/\bmerged\b/i.test(ask) ? 'merged' : 'created',
    compare:/\b(?:compar\w*|histor\w*|previous|versus|vs|week over week|change)\b/i.test(ask),
    ...(author ? {author} : needsGitLabAuthor(topic) ? {mine:true} : {})};
}

export function suggestedGitLabSource(sources:GitLabSource[], prior?:string) {
  if (prior) return sources.find(s=>s.id===prior && s.available);
  const available = sources.filter(s=>s.available);
  const preferred = sources.filter(s=>s.preferred);
  if (preferred.length) return preferred.length === 1 && preferred[0].available ? preferred[0] : undefined;
  return available.length === 1 ? available[0] : undefined;
}
