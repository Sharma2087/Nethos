// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { findTools } from '../follow/claude';
import { channelChoices, channelPosts, connectedDate, connectedRows } from '../follow/connected';
import type { FoundTool } from '../follow/types';
import { claudeActivityRead } from '../health/connector';
import { productEnv } from '../product-env';
import { namedService } from '../tools-discovery';
import { channelId } from './connected-plan';
import type { ActivityEvent, ActivityFilter } from './activity';
import { canonical, object } from './provider-schema';
import { withInboxReads } from './providers';
import { isOpaqueCursor } from './tasks';

const profile = 'gmail.get_profile';
const mail = 'gmail.search_emails';
const directory = 'slack.slack_list_user_channels';
const history = 'slack.slack_read_channel';
const limit = 50;
const string = (v: unknown) => typeof v === 'string' ? v.trim() : '';
type Row = Record<string, unknown>;
type Host = 'codex' | 'claude';
type Read = (name: string, args: Row) => Promise<unknown>;
type Supports = (name: string, field: string) => boolean;
class ActivityError extends Error {}
const changed = () => new ActivityError('The connection, account or channel changed. Preview this chart again.');
const invalid = () => new ActivityError('The connector did not return verifiable messages for these filters.');

/** Never count thread summaries as messages or mix a profile from one server with another server’s search. */
export function claudeActivityTools(available: FoundTool[], service: ActivityFilter['service'], byName: boolean) {
  const groups = new Map<string, Map<string, string>>();
  for (const item of available) {
    const match = /^mcp__([\w-]+?)__([\w-]+)$/.exec(item.name);
    if (!match || !item.readOnly || item.server !== match[1] || namedService(item.server) !== service) continue;
    const tools = groups.get(item.server) ?? new Map<string, string>();
    tools.set(match[2], item.name);
    groups.set(item.server, tools);
  }
  const candidates: Record<string, string>[] = [];
  for (const tools of groups.values()) {
    if (service === 'gmail') {
      const who = tools.get('gmail_get_profile') ?? tools.get('get_profile');
      const search = tools.get('gmail_search_messages') ?? tools.get('search_messages') ?? tools.get('search_emails');
      if (who && search) candidates.push({ [profile]: who, [mail]: search });
    } else {
      const list = tools.get('slack_list_user_channels');
      const read = tools.get('slack_read_channel');
      if (read && (!byName || list)) candidates.push({ [history]: read, ...(byName && list ? { [directory]: list } : {}) });
    }
  }
  if (candidates.length > 1) throw new ActivityError('Several Claude connections match. Choose a single account in Connected tools.');
  if (!candidates.length) throw new ActivityError(service === 'gmail'
    ? 'Claude needs a Gmail profile and individual message search for this chart. Check Connected tools.'
    : 'Claude needs channel history and a channel ID or directory for this chart. Check Connected tools.');
  return candidates[0];
}

/** Two independent 128-bit hashes let us refuse a changed tool before even asking it for an account. */
const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex').slice(0, 32);
function envelope(raw: unknown): Row {
  if (Array.isArray(raw)) return {};
  if (!object(raw) || raw.error || raw.errors || raw.ok === false || raw.isError || raw.success === false) throw invalid();
  return raw;
}

function paging(raw: Row, count: number) {
  const metadata = [raw, raw.data, raw.slack_data].filter(object)
    .flatMap(row => [row, row.response_metadata, row.pagination].filter(object));
  const cursors = new Set<string>();
  let more = false, end = false, partial = false;
  for (const row of metadata) {
    envelope(row);
    for (const key of ['next_page_token', 'nextPageToken', 'next_cursor', 'nextCursor']) {
      const token = row[key];
      if (token == null || token === '') continue;
      if (!isOpaqueCursor(token)) throw invalid();
      cursors.add(token);
    }
    more ||= row.has_more === true || row.hasMore === true;
    end ||= row.has_more === false || row.hasMore === false || row.complete === true;
    partial ||= !!(row.truncated || row.partial || row.next || row.next_page || row.nextPage || row.complete === false);
  }
  if (cursors.size > 1 || (end && (more || cursors.size))) throw invalid();
  const token = [...cursors][0];
  return { token, partial, complete: !partial && !more && !token && (end || count < limit) };
}

function addresses(value: unknown): string {
  if (Array.isArray(value)) return value.map(addresses).filter(Boolean).join(', ');
  if (!object(value)) return string(value);
  const name = string(value.name);
  const email = string(value.email ?? value.address);
  return name && email ? name + ' <' + email + '>' : name || email;
}

function emailEvent(row: Row, filter: ActivityFilter, join?:'sender'|'subject'): ActivityEvent {
  const headers: Record<string, string> = Object.create(null);
  const raw = object(row.payload) ? row.payload.headers : row.headers;
  if (Array.isArray(raw)) for (const field of raw) {
    if (object(field)) headers[string(field.name).toLowerCase()] = string(field.value);
  }
  const id = string(row.id ?? row.message_id);
  const at = connectedDate(row.email_ts ?? row.internal_date ?? row.internalDate ?? row.date ?? headers.date);
  const from = addresses(row.from_ ?? row.from ?? headers.from);
  const to = row.to ?? headers.to;
  const subject = row.subject ?? headers.subject;
  if (!id) throw invalid();
  // dailyCounts marks missing headers as incomplete. A Cc is not a To match.
  return { id, at, ...((filter.from || join==='sender') && { from }), ...(filter.to && { to: addresses(to) }),
    ...((filter.subject || join==='subject') && typeof subject === 'string' && { subject: string(subject) }) };
}

function slackEvent(row: Row, channel: string, filter: ActivityFilter): ActivityEvent {
  const ts = string(row.ts ?? row.message_ts);
  const from = string(row.user_name || row.username || row.user);
  if ((row.channel_id && row.channel_id !== channel) || (row.channel && row.channel !== channel) ||
      !/^\d{9,12}\.\d+$/.test(ts)) throw invalid();
  return { id: channel + ':' + ts, at: connectedDate(ts), ...(filter.from && { from }) };
}

function mailQuery(filter: ActivityFilter, since: number) {
  // Gmail's after is exclusive. Keep name and substring comparisons local.
  const query = ['-in:sent', '-in:drafts', 'after:' + (Math.floor(since / 1000) - 1)];
  const literal = /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i;
  if (filter.from && literal.test(filter.from)) query.push('from:' + filter.from);
  if (filter.to && literal.test(filter.to)) query.push('to:' + filter.to);
  return query.join(' ');
}

type Source = { host: Host; identities: Record<string, string>; read: Read; supports: Supports };
/** Only metadata needed by the local filter survives this read. No bodies, cursors or provider diagnostics. */
export async function collectActivity(source: Source, filter: ActivityFilter, since: number, pin?: string, join?:'sender'|'subject') {
  const { host, identities, read, supports } = source;
  const binding = hash([host, identities]);
  if (pin !== undefined && !pin.startsWith(binding)) throw changed();
  const gmail = filter.service === 'gmail';
  let identity: string, channel = string(filter.channel).replace(/^#/, '');
  if (gmail) {
    const who = envelope(await read(profile, {}));
    identity = string(who.email_address || who.emailAddress || who.email).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(identity)) throw new ActivityError('Gmail could not confirm the account. Check Connected tools.');
  } else if (channelId.test(channel)) {
    identity = channel;
  } else {
    const name = channel.toLowerCase();
    if (!/^[a-z0-9._-]{1,80}$/.test(name)) throw new ActivityError('Enter one Slack channel name or ID.');
    const raw = await read(directory, { name_prefix: name, limit, exclude_archived: true, format: 'full' });
    const choices = channelChoices(raw, name);
    const matches = choices.filter(c => c.name.toLowerCase() === name);
    if (matches.length !== 1 || !paging(envelope(raw), choices.length).complete)
      throw new ActivityError('Slack could not identify one matching channel. Use the channel ID from Slack.');
    channel = matches[0].id;
    identity = matches[0].team + ':' + channel;
  }
  const nextPin = binding + hash(identity);
  if (pin !== undefined && pin !== nextPin) throw changed();
  const tool = gmail ? mail : history;
  const args = gmail ? { query: mailQuery(filter, since), max_results: limit }
    : { channel_id: channel, oldest: String(Math.floor(since / 1000) - 1), limit, response_format: 'detailed',
        ...(supports(history, 'include_structured_content') && { include_structured_content: true }) };
  const events = new Map<string, ActivityEvent>();
  const seen = new Set<string>();
  const cursor = (gmail ? ['page_token', 'pageToken'] : ['cursor']).find(key => supports(tool, key));
  let pageArgs: Row = args, complete = false;
  // Each Claude read is a model turn. Bound this to one directory/profile and one page.
  for (let i = 0; i < (host === 'claude' ? 1 : 10); i++) {
    const result = await read(tool, pageArgs);
    const outer = envelope(result);
    const data = !gmail && object(outer.slack_data) ? outer.slack_data : result;
    const meta = envelope(data);
    if (!gmail && meta.channel_id && meta.channel_id !== channel) throw invalid();
    const rows = gmail ? connectedRows(data, Array.isArray(meta.messages) ? 'messages' : 'emails') : channelPosts(data, channel);
    if (rows.length > limit) throw invalid();
    for (const row of rows) {
      const labels = row.label_ids ?? row.labelIds ?? row.labels;
      if (gmail && Array.isArray(labels) && labels.some(label => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) continue;
      const event = gmail ? emailEvent(row, filter,join) : slackEvent(row, channel, filter);
      if (event.at < since) continue;
      const previous = events.get(event.id);
      if (previous && canonical(previous) !== canonical(event)) throw invalid();
      events.set(event.id, event);
    }
    const page = paging(outer, rows.length);
    complete = page.complete;
    if (page.partial || !page.token || !cursor || seen.has(page.token)) break;
    seen.add(page.token);
    pageArgs = { ...args, [cursor]: page.token };
  }
  return { events: [...events.values()], complete, pin: nextPin };
}

export async function readHostActivity(host: Host, root: string, filter: ActivityFilter, since: number,
    pin: string | undefined, signal: AbortSignal, join?:'sender'|'subject') {
  if (productEnv('NO_SECRETS') === '1') throw new ActivityError('Live connections are turned off in this scratch workspace.');
  const byName = filter.service === 'slack' && !channelId.test(string(filter.channel).replace(/^#/, ''));
  try {
    signal.throwIfAborted();
    if (host === 'codex') {
      const names = filter.service === 'gmail' ? [profile, mail] : byName ? [directory, history] : [history];
      return await withInboxReads(root, names, undefined, (read, identities, supports) =>
        collectActivity({ host, read, identities, supports }, filter, since, pin,join), [], signal);
    }
    if (host !== 'claude') throw invalid();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const identities = claudeActivityTools(await findTools(root, undefined, deadline), filter.service, byName);
    const read: Read = (name, args) => {
      const tool = identities[name];
      if (!tool) throw invalid();
      if (name === mail && tool.endsWith('search_messages')) args = { q: args.query, maxResults: args.max_results };
      return claudeActivityRead(root, tool, args, deadline);
    };
    return await collectActivity({ host, read, identities, supports: () => false }, filter, since, pin,join);
  } catch (error) {
    if (signal.aborted) throw new ActivityError('The chart read was cancelled or timed out.');
    if (error instanceof ActivityError) throw error;
    throw new ActivityError('Could not verify the messages. Check access in Connected tools and preview again.');
  }
}
