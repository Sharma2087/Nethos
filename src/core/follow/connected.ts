// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { search as jira, jiraHost, jiraRead, jiraScope } from './jira';
import { createHash } from 'node:crypto';
import { discoverWidgetTools, withInboxReads, type WidgetInventory } from '../widget-sources/providers';
import { hubServices } from '../tools-discovery';
import type { ConnectedScope, FollowItem, FollowSource, MailRules, ReadCatalog, ReaderDetail, ReaderPart } from './types';

const workspaces = 'slack.slack_list_workspaces';
const channels = 'slack.slack_list_user_channels';
const isWorkspace = (id:string) => /^T[A-Z0-9]{5,32}$/.test(id);
const history = 'slack.slack_read_channel';
const slackThread = 'slack.slack_read_thread';
const mailThread = 'gmail.read_email_thread';
const profile = 'gmail.get_profile';
const mail = 'gmail.search_emails';
const message = 'gmail.read_email';
type Row = Record<string, unknown>;
type Read = (op: string, args: Row) => Promise<unknown>;
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const idPattern = /^[CG][A-Z0-9]{6,}$/;
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
function rows(value: unknown, field: string): Row[] {
  const data = object(value);
  const list = Array.isArray(value) ? value : data[field] ?? object(data.data)[field];
  if (data.ok === false || data.error || !Array.isArray(list) || list.some(x => !Object.keys(object(x)).length))
    throw new Error('The connector did not return readable ' + field + '. Review the connection and access in Codex.');
  return list;
}

const catalogs = new Map<string, { expires:number; pending:Promise<ReadCatalog> }>();
/** The optional loader is a fixture seam, never accepted from a client request. */
export function readCatalog(root: string, refresh = false, discover: (root: string) => Promise<WidgetInventory> = root => discoverWidgetTools('codex', root)) {
  const cached = catalogs.get(root);
  if (!refresh && cached && cached.expires > Date.now()) return cached.pending;
  const pending = discover(root).then(inv => {
    const names = new Set(inv.tools.filter(t => t.callable && t.server === 'codex_apps').map(t => t.tool));
    const services = [names.has(history) && 'slack', names.has(mail) && names.has(profile) && 'gmail', names.has(jira) && 'jira'].filter(Boolean) as string[];
    return { services, hubServices: hubServices(inv), channelSearch:names.has(channels), workspaceSearch:names.has(workspaces), message:inv.message,
      ...(inv.complete === false ? { complete: false } : {}) };
  });
  if (catalogs.size >= 40) catalogs.delete(catalogs.keys().next().value!);
  catalogs.set(root,{ expires:Date.now()+60_000,pending });
  pending.catch(() => { if (catalogs.get(root)?.pending === pending) catalogs.delete(root); });
  pending.then(value => { if (value.complete === false && catalogs.get(root)?.pending === pending) catalogs.delete(root); }, () => {});
  return pending;
}

async function workspaceList(read:Read) {
  const result = await read(workspaces,{limit:50,include_icon:false});
  return rows(result,'teams').map(row => ({id:str(row.id),name:str(row.name).slice(0,100)}))
    .filter(team => isWorkspace(team.id) && team.name).slice(0,50);
}

export function lookupWorkspaces(root:string) {
  return withInboxReads(root,[workspaces],undefined,workspaceList);
}

// Some Codex Slack versions return a formatted directory and channel transcript.
// Parse only the provider's headers. Never use a timestamp from quoted post text.
export function channelChoices(value: unknown, prefix: string, team = '') {
  const data = object(value);
  let list: Row[];
  if (typeof data.result === 'string' && !data.error && data.ok !== false) {
    const transcript = data.result.trim().replace(/\r\n/g, '\n');
    if (transcript === "You are not a member of any channels starting with '" + prefix + "'.") return [];
    const count = /^## [^\n]*Channels \(showing (\d+)[^\n]*\)/i.exec(transcript);
    const entries = [...transcript.matchAll(/^### #([^\s#]+)\n- \*\*ID:\*\* ([CG][A-Z0-9]{6,})\n- \*\*Type:\*\* (?:Private|Public) Channel\s*$/gm)];
    if (!entries.length || (count && Number(count[1]) !== entries.length))
      throw new Error('Slack returned an unfamiliar channel list. Try a shorter name or paste a channel ID.');
    list = entries.map(([,name,id]) => ({name,id}));
  } else list = rows(value,'channels');
  return list.map(c => ({ name:str(c.name), id:str(c.id || c.channel_id), team:str(c.team_id) }))
    .filter(c => idPattern.test(c.id) && c.name.toLowerCase().startsWith(prefix) && (!team || !c.team || team===c.team)).slice(0,50);
}

export function channelPosts(value: unknown, channel: string): Row[] {
  const data = object(value);
  if (typeof data.messages !== 'string' || data.error || data.ok === false) return rows(value,'messages');
  const lines = data.messages.replace(/\r\n/g,'\n').split('\n');
  const header = /^Channel: .+ \(([CG][A-Z0-9]{6,})\)\s*$/.exec(lines[0]);
  if (header?.[1] !== channel) throw new Error('Slack did not confirm the selected channel. Check its workspace and ID.');
  const posts: Row[] = [];
  const bad = () => new Error('Slack returned an unfamiliar post format. Check the channel in Slack and retry.');
  for (let i=1; i<lines.length;) {
    if (!lines[i].trim()) { i++; continue; }
    const sender = /^=== Message from (.+?) at [^\n]+ ===\s*$/.exec(lines[i++]);
    const time = /^Message TS: (\d{9,12}\.\d+)\s*$/.exec(lines[i++] || '');
    if (!sender || !time || posts.length >= 50) throw bad();
    let latest_reply: string | undefined;
    const body: string[] = [];
    while (i < lines.length && !lines[i].startsWith('=== Message from ')) {
      const line = lines[i++];
      if (line.startsWith('>')) body.push(line.replace(/^> ?/,''));
      else if (!line.trim()) body.push('');
      else if (/^(?:Last|Latest) reply(?: TS)?: \d{9,12}\.\d+$/i.test(line)) latest_reply = line.split(': ')[1];
      // Metadata can vary by connector version. Never treat it as post content.
      else if (/^(?:Thread|Replies|Reactions|Attachments|Files|Permalink|Last reply|Latest reply)\b/i.test(line)) continue;
      else throw bad();
    }
    posts.push({ channel_id:channel, latest_reply, ts:time[1], user_name:sender[1].replace(/\s+\([UW][A-Z0-9]+\)$/,''),
      text:body.join('\n').trim() || 'Open Slack for this attachment.' });
  }
  return posts;
}

export async function lookupChannels(root: string, prefix: string, team = '') {
  if (team && !isWorkspace(team)) throw new Error('Select a valid Slack workspace.');
  const name = prefix.trim().replace(/^#/,'').toLowerCase();
  if (!/^[a-z0-9._-]{1,80}$/.test(name)) throw new Error('Type the beginning of a channel name, with or without #.');
  return withInboxReads(root,[channels],undefined,async read => {
    const result = await read(channels, { name_prefix:name, ...(team ? {team_id:team} : {}), limit:50, exclude_archived:true, format:'full' });
    return channelChoices(result,name,team);
  });
}

export function cleanScope(value: unknown): ConnectedScope {
  const v = object(value);
  if (v.service === 'slack') {
    const channel = str(v.channel);
    if (!idPattern.test(channel)) throw new Error('Choose the matching channel or enter its Slack channel ID.');
    const workspace = str(v.workspace);
    if (workspace && !isWorkspace(workspace)) throw new Error('Choose the Slack workspace again.');
    return { service:'slack', channel, ...(workspace ? {workspace} : {}), name:str(v.name).replace(/^#/,'').slice(0,80) };
  }
  if (v.service === 'gmail') {
    const rules: MailRules = {};
    for (const key of ['from','recipient','subject','body','opening'] as const) {
      const term = str(object(v.rules)[key]);
      if (term.length > 140 || /[\r\n]/.test(term)) throw new Error('Use a single phrase of up to 140 characters per field.');
      if (term) rules[key] = term;
    }
    return { service:'gmail', rules };
  }
  if (v.service !== 'jira') throw new Error('Choose Slack, Gmail or Jira.');
  return jiraScope(v);
}

export { date as connectedDate, rows as connectedRows };
function date(value: unknown) {
  const raw = Number(value);
  const at = raw > 0 ? raw * (raw < 1e11 ? 1000 : 1) : Date.parse(str(value));
  if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 300_000) throw new Error('The source returned an unknown activity date.');
  return at;
}
const contains = (s: string, term?: string) => !term || s.toLowerCase().includes(term.toLowerCase());
function address(v: unknown): string {
  if (Array.isArray(v)) return v.map(address).join(', ');
  return str(v) || str(object(v).email) || str(object(v).address);
}
function plainBody(message: unknown): string {
  const m = object(message);
  if (typeof m.body === 'string') return m.body;
  const extract = (p: Row): string | undefined => {
    if (str(p.filename)) return;
    if (p.mime_type === 'text/plain' || p.mimeType === 'text/plain') {
      const body = object(p.body);
      if (typeof body.content === 'string') return body.content;
      if (typeof p.content === 'string') return p.content;
      const data = body.data;
      if (typeof data === 'string') return Buffer.from(data,'base64url').toString('utf8');
    }
    if (Array.isArray(p.parts)) for (const part of p.parts) {
      const text = extract(object(part));
      if (text !== undefined) return text;
    }
  };
  const text = extract(object(m.payload));
  if (text === undefined) throw new Error('This mail has no accessible plain text. Try a subject or address filter.');
  return text;
}
function safeLink(value: unknown, host: string) {
  try {
    const url = new URL(str(value));
    if (url.protocol === 'https:' && url.hostname === host && !url.username && !url.password) return url.href;
  } catch { /* A link is optional. */ }
}

export async function readConnected(src: FollowSource, since: number, read: Read) {
  const binding = src.binding!;
  const scope = binding.scope;
  const found = new Map<string,FollowItem>();
  let coverage = '';
  const add = (id: string, at: number, title: string, where: string, from?: string, snippet?: string, url?: string, messageId?:string, newerReply=false) => {
    if (!id || !title) throw new Error('This result has no stable identity or title. Check the selected source.');
    const previous = found.get(id);
    if (at < since || (previous && (previous.at > at ||
      (previous.at === at && (!previous.newerReply || newerReply))))) return;
    found.set(id,{ id:src.id+':'+id, sourceId:src.id, title:title.slice(0,140), at, where, kind:'new', from:from?.slice(0,120), snippet:snippet?.slice(0,220), url, ...(messageId ? {messageId} : {}), ...(newerReply && {newerReply}) });
  };
  if (scope.service === 'slack') {
    const team = scope.workspace && (await workspaceList(read)).find(t => t.id===scope.workspace);
    if (scope.workspace && !team) throw new Error('The selected Slack workspace is unavailable. Check the account in Codex or edit this source.');
    const result = await read(history,{ channel_id:scope.channel, oldest:String(Math.floor(since/1000)), limit:50, response_format:'detailed' });
    const label = (team ? team.name+' · ' : '') + (scope.name ? '#'+scope.name : scope.channel);
    const messages = channelPosts(result,scope.channel);
    coverage = 'Up to 50 recent posts. Select a post to read available replies.';
    for (const r of messages) {
      if (r.channel_id && r.channel_id !== scope.channel) throw new Error('Slack returned a different channel. Select it again.');
      const ts = str(r.thread_ts || r.ts || r.message_ts);
      if (!/^\d{9,12}\.\d+$/.test(ts)) throw new Error('Slack did not include a stable message timestamp.');
      const posted = date(r.ts || r.message_ts || ts);
      const at = r.latest_reply ? Math.max(posted,date(r.latest_reply)) : posted;
      const content = str(r.text) || str(r.message) || 'Slack post';
      add('slack:'+scope.channel+':'+ts,at,content.split('\n')[0],label,str(r.user_name || r.user),
        content.includes('\n') ? content.slice(content.indexOf('\n')+1) : undefined,
        'https://slack.com/archives/'+scope.channel+'/p'+ts.replace('.',''),undefined,at>posted);
    }
  } else if (scope.service === 'gmail') {
    const who = object(await read(profile,{}));
    const identity = str(who.email_address || who.emailAddress || who.email).toLowerCase();
    if (!identity) throw new Error('Codex did not identify the Gmail account. Check the connection before reading.');
    if (binding.account && binding.account !== hash(identity)) throw new Error('Gmail account changed. Preview the account before reading again.');
    binding.account = hash(identity);
    const rules = scope.rules;
    const withBody = !!(rules.opening || rules.body);
    const limit = withBody ? 10 : 50;
    const result = await read(mail,{ query:'in:inbox after:'+Math.floor(since/1000), max_results:limit });
    const emails = rows(result,'emails');
    coverage = 'Filters apply to the latest '+limit+' Inbox messages. '+(withBody ? 'Only plain-text bodies are checked.' : 'Summaries only.');
    for (const r of emails.slice(0,limit)) {
      const from = address(r.from_ ?? r.from);
      const to = [address(r.to),address(r.cc)].join(', ');
      const subject = str(r.subject);
      const at = date(r.email_ts ?? r.internal_date ?? r.internalDate ?? r.date);
      if (at < since) continue;
      if ((rules.from && !from) || (rules.recipient && r.to === undefined && r.cc === undefined) || (rules.subject && r.subject === undefined))
        throw new Error('Gmail omitted a field needed for this filter. Edit the rule or check the connection.');
      if (!contains(from,rules.from) || !contains(to,rules.recipient) || !contains(subject,rules.subject)) continue;
      const id = str(r.id);
      if (!id) throw new Error('Gmail returned a message without its ID.');
      if (withBody) {
        const body = plainBody(await read(message,{message_id:id,format:'full'}));
        if (!contains(body,rules.body) || !contains(body.split(/\r?\n/,2).join('\n'),rules.opening)) continue;
      }
      add('gmail:'+binding.account+':'+(str(r.thread_id)||str(r.threadId)||id),at,subject || '(No subject)','Gmail',from,str(r.snippet),safeLink(r.display_url ?? r.displayUrl,'mail.google.com'),id);
    }
    return { items:[...found.values()].sort((a,b)=>b.at-a.at), coverage, identity };
  } else {
    return jiraRead(src,jiraScope(scope),since,{call:read,pins:{},supports:()=>false});
  }
  return { items:[...found.values()].sort((a,b)=>b.at-a.at), coverage };
}

export function checkConnected(root: string, src: FollowSource, since: number, preview = false) {
  const scope = cleanScope(src.binding?.scope);
  if (scope.service==='jira') return jiraHost(root,preview ? undefined : src.binding!.fingerprints,async client=>{
    if (preview) src.binding={scope,fingerprints:client.pins};
    return jiraRead(src,scope,since,client);
  });
  const names = scope.service === 'slack' ? (scope.workspace ? [history,workspaces] : [history]) :
    [profile,mail,...(scope.rules.body || scope.rules.opening ? [message] : [])];
  return withInboxReads(root,names,preview ? undefined : src.binding!.fingerprints,async (read,fingerprints) => {
    src.binding = {scope, fingerprints, account:preview ? undefined : src.binding?.account};
    return readConnected(src,since,read);
  }, !preview ? [] : scope.service==='slack' ? [slackThread] : scope.service==='gmail' ? [message,mailThread] : []);
}

function mailPart(m: Row): ReaderPart {
  const headers = object(m.payload).headers;
  const sender = Array.isArray(headers) && headers.find(h => str(h?.name).toLowerCase()==='from');
  return { from:str(sender?.value) || address(m.from ?? m.from_), at:m.internal_date || m.internalDate ? date(m.internal_date ?? m.internalDate) : undefined, text:plainBody(m) };
}

export function limitParts(parts:ReaderPart[]):ReaderDetail {
  if (!parts.length) throw new Error('No readable messages returned. Open the original conversation.');
  let remaining=100_000;
  const result: ReaderPart[]=[];
  for (const part of parts.slice(-50).reverse()) {
    if (!remaining) break;
    const text = part.text.slice(0,remaining);
    remaining -= text.length;
    result.unshift({ ...part, from:part.from?.slice(0,180), text });
  }
  const note = remaining===0 || parts.length>=50 ? 'Showing a limited conversation. Open the original for the rest.' : undefined;
  return { parts:result, note };
}

export async function readConversation(src:FollowSource, item:FollowItem, thread:boolean, read:Read):Promise<ReaderDetail> {
  const scope = src.binding!.scope;
  if (item.sourceId !== src.id) throw new Error('Select this message again.');
  if (scope.service==='gmail') {
    const who = object(await read(profile,{}));
    const account = str(who.email_address || who.emailAddress || who.email).toLowerCase();
    const key = src.id+':gmail:'+src.binding!.account+':';
    if (!account || src.binding!.account !== hash(account) || !item.id.startsWith(key))
      throw new Error('Gmail account changed. Check your saved view before opening mail.');
    const conversation = item.id.slice(key.length);
    if (!item.messageId || !conversation) throw new Error('Refresh this view to load the message identifier.');
    if (!thread) {
      const m = object(await read(message,{message_id:item.messageId,format:'full'}));
      if (m.id!==item.messageId || ((m.thread_id || m.threadId) && (m.thread_id || m.threadId)!==conversation && conversation!==item.messageId))
        throw new Error('The connector returned a different message.');
      return limitParts([mailPart(m)]);
    }
    const result = object(await read(mailThread,{message_id:item.messageId,max_messages:20}));
    const messages = rows(result,'messages');
    if (!result.id || (result.id!==conversation && conversation!==item.messageId) ||
        !messages.some(m=>m.id===item.messageId) || messages.some(m=>(m.thread_id || m.threadId) && (m.thread_id || m.threadId)!==result.id))
      throw new Error('The conversation did not include this exact message. Open Gmail to see it.');
    const detail=limitParts(messages.map(mailPart));
    detail.note ||= 'Up to 20 recent emails in this conversation.';
    return detail;
  }
  if (scope.service!=='slack') throw new Error('Use the original source to see more.');
  const key = src.id+':slack:'+scope.channel+':';
  const ts=item.id.slice(key.length);
  if (!item.id.startsWith(key) || !/^\d{9,12}\.\d+$/.test(ts)) throw new Error('Select the Slack post again.');
  if (scope.workspace && !(await workspaceList(read)).some(t=>t.id===scope.workspace))
    throw new Error('Check the saved Slack workspace in Codex.');
  const result = await read(slackThread,{channel_id:scope.channel,message_ts:ts,limit:50,response_format:'detailed'});
  const envelope = object(result);
  const structured = object(envelope.slack_data);
  if (envelope.error || envelope.ok === false || (envelope.slack_data !== undefined &&
      (structured.schema_version !== 1 || structured.ok !== true || structured.channel_id !== scope.channel || structured.message_ts !== ts)))
    throw new Error('Replies did not match the selected Slack conversation.');
  const messages=rows(envelope.slack_data ?? result,'messages');
  if (!messages.length || messages.some(m=>(m.channel_id && m.channel_id!==scope.channel) ||
      (m.thread_ts ? m.thread_ts!==ts : (m.ts || m.message_ts)!==ts)))
    throw new Error('Replies did not match the selected Slack conversation.');
  const detail = limitParts(messages.map(m=>({from:str(m.user_name || m.user),at:date(m.ts || m.message_ts),text:str(m.text || m.message) || 'Open Slack for this attachment.'})));
  detail.note ||= 'Up to 50 messages from Slack.';
  return detail;
}

export function connectedDetail(root:string,src:FollowSource,item:FollowItem,thread:boolean) {
  const {scope,fingerprints}=src.binding!;
  const names = scope.service==='gmail' ? [profile,thread ? mailThread : message] :
    scope.service==='slack' ? [slackThread,...(scope.workspace ? [workspaces] : [])] : [];
  if (!names.length || names.some(name=>!fingerprints[name]))
    throw new Error('This view has no verified detail reader. Edit and preview it again or open the original.');
  return withInboxReads(root,names,fingerprints,read=>readConversation(src,item,thread,read));
}
