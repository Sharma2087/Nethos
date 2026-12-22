// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { findTools } from '../follow/claude';
import type { FoundTool } from '../follow/types';
import { claudeActivityRead } from '../health/connector';
import { productEnv } from '../product-env';
import { canonical, object } from './provider-schema';
import { withInboxReads } from './providers';
import { isOpaqueCursor, taskMetadata } from './tasks';

const profile = 'google_calendar.get_profile';
const search = 'google_calendar.search_events';
const detail = 'google_calendar.read_event';
const limit = 50;
type Row = Record<string, unknown>;
type Host = 'codex' | 'claude';
type Source = {
  host: Host;
  identities: Record<string, string>;
  read: (name: string, args: Row) => Promise<unknown>;
  supports: (name: string, field: string) => boolean;
};
type Event = { id: string; at: number; people: string[]; subject?: string };
class CalendarError extends Error {}
const invalid = () => new CalendarError('Could not verify the events on your primary Google Calendar.');
const changed = () => new CalendarError('The Calendar connection or account changed. Preview this widget again.');
const hash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex').slice(0, 32);

/** Require both methods on one Google Calendar connection, never mix accounts. */
export function claudeCalendarTools(tools: FoundTool[]) {
  const pairs: Record<string, string>[] = [];
  const available = new Set(tools.filter(t => t.readOnly && /^mcp__([\w-]+?)__(?:gcal_)?list_(?:calendars|events)$/.exec(t.name)?.[1] === t.server &&
    /^(?:(?:claude_ai|plugin_design)_)?(?:google_?calendar|gcal)$/i.test(t.server.replaceAll('-', '_'))).map(t => t.name));
  for (const name of available) {
    if (!/__((?:gcal_)?list_calendars)$/.test(name)) continue;
    const events = name.replace(/list_calendars$/, 'list_events');
    if (available.has(events)) pairs.push({ [profile]: name, [search]: events });
  }
  if (pairs.length !== 1) throw new CalendarError('Choose one Google Calendar connection in Claude Code that can list calendars and events.');
  return pairs[0];
}

function record(value: unknown): Row {
  if (!object(value) || value.error || value.errors || value.isError || value.ok === false || value.success === false ||
    /^(?:error|failed|failure|[45]\d\d)$/i.test(String(value.status ?? value.statusCode)))
    throw invalid();
  return value;
}

function email(value: unknown) {
  if (typeof value !== 'string' || value.length > 254 || value.includes('..') ||
      !/^(?!\.)[\w.+-]{1,64}(?<!\.)@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value)) return;
  return value.toLowerCase();
}

function account(host: Host, result: unknown) {
  const raw = record(result);
  if (host === 'codex') return email(raw.email ?? raw.email_address ?? raw.emailAddress);
  const calendars = raw.calendars ?? raw.items;
  if (!Array.isArray(calendars) || calendars.length > 250) throw invalid();
  const primary = calendars.map(record).filter(row => row.primary === true);
  if (primary.length === 1) return email(primary[0].id);
}

// All-day starts are local dates. A timed event must carry its UTC offset.
function start(row: Row) {
  const value = row.start_date ?? (object(row.start) ? row.start.date ?? row.start.dateTime : row.start);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) throw invalid();
  const date = new Date(value.slice(0, 10));
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.slice(0, 10)) throw invalid();
  const at = Date.parse(value.length === 10 ? value + 'T00:00:00' : value);
  if (!Number.isFinite(at)) throw invalid();
  return at;
}

function pageInfo(result: Row, count: number) {
  const tokens = new Set<string>();
  let partial = false, more = false, end = false, total: number | undefined;
  for (const { value } of taskMetadata(result, result.events ? 'events' : 'items')) {
    record(value);
    partial ||= !!(value.partial || value.truncated || value.incomplete || value.next || value.next_page || value.nextPage ||
      value.nextCursor || value.next_cursor || value.complete === false);
    more ||= value.has_more === true || value.hasMore === true || value.hasNextPage === true;
    end ||= value.has_more === false || value.hasMore === false || value.hasNextPage === false || value.complete === true;
    for (const n of [value.total, value.total_count, value.totalCount]) {
      if (n == null) continue;
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || (total !== undefined && total !== n)) throw invalid();
      total = n;
    }
    for (const token of [value.next_page_token, value.nextPageToken]) {
      if (token == null || token === '') continue;
      if (!isOpaqueCursor(token)) throw invalid();
      tokens.add(token);
    }
  }
  if (tokens.size > 1 || (end && (more || tokens.size))) throw invalid();
  return { token: [...tokens][0], partial, total, complete: !partial && !more && !tokens.size && (end || count < limit || total !== undefined) };
}

/** Keep only the fields needed by the local counter. No filter, subject or participant is sent to either host. */
export async function collectCalendar(source: Source, since: number, until: number, pin?: string, includeAttendees = false) {
  const { host, identities, read, supports } = source;
  const binding = hash([host, identities]);
  if (pin !== undefined && !pin.startsWith(binding)) throw changed();
  const primary = account(host, await read(profile, {}));
  if (!primary) throw new CalendarError('Google Calendar could not confirm your primary calendar.');
  const nextPin = binding + hash(primary);
  if (pin !== undefined && pin !== nextPin) throw changed();
  const checkCalendar = (row: Row) => {
    const id = row.calendar_id ?? row.calendarId;
    if (id != null && id !== 'primary' && email(id) !== primary) throw invalid();
  };
  const min = new Date(since).toISOString(), max = new Date(until).toISOString();
  const args: Row = host === 'codex'
    ? { calendar_id: 'primary', time_min: min, time_max: max, max_results: limit }
    : { calendarId: 'primary', timeMin: min, timeMax: max, singleEvents: true, maxResults: limit };
  const events: Event[] = [];
  const seen = new Map<string, string>();
  const pages = new Set<string>();
  let complete = false, partial = false, details = 0, total: number | undefined;
  // Each Claude read is a model turn. Limit it to one calendar list and one event page.
  for (let page = 0; page < (host === 'codex' ? 10 : 1); page++) {
    const result = record(await read(search, { ...args }));
    checkCalendar(result);
    const rows = result.events ?? result.items;
    if (!Array.isArray(rows) || rows.length > limit) throw invalid();
    const info = pageInfo(result, rows.length);
    if (total !== undefined && info.total !== undefined && total !== info.total) throw invalid();
    total ??= info.total;
    for (const entry of rows) {
      const row = record(entry);
      checkCalendar(row);
      const cancelled = row.status === 'cancelled' || row.status === 'canceled';
      const id = row.id;
      if (cancelled && id == null) continue;
      if (typeof id !== 'string' || !/^[\w-]{1,512}$/.test(id)) throw invalid();
      // Ignore identical overlaps before requesting details. Conflicting
      // records (including a cancellation) invalidate the snapshot.
      const version = cancelled ? 'cancelled' : hash([row.start_date, row.start, row.organizer, row.attendees,
        row.attendeesOmitted, row.attendees_omitted, row.summary]);
      if (seen.has(id) && seen.get(id) !== version) throw invalid();
      if (seen.has(id)) continue;
      seen.set(id, version);
      if (cancelled) continue;
      if (row.status != null && row.status !== 'confirmed' && row.status !== 'tentative') throw invalid();
      const at = start(row);
      if (at < since || at >= until) continue;
      let data = row;
      // Codex search summaries can omit guest lists. Only request details
      // for participant filters, on this account, with a bounded event ID.
      if (includeAttendees && host === 'codex' && row.attendees == null) {
        if (details >= 12) { partial = true; continue; }
        details++;
        data = record(await read(detail, { calendar_id: 'primary', event_id: id }));
        checkCalendar(data);
        if (data.id !== id || start(data) !== at || (data.status != null && data.status !== 'confirmed' && data.status !== 'tentative')) throw invalid();
      }
      const people = new Set<string>();
      if (data.attendees != null && !Array.isArray(data.attendees)) throw invalid();
      if (includeAttendees && (data.attendeesOmitted || data.attendees_omitted)) partial = true;
      for (const person of [data.organizer, ...(Array.isArray(data.attendees) ? data.attendees : [])]) {
        if (person == null) continue;
        const address = email(record(person).email);
        if (address) people.add(address);
        else if (includeAttendees) partial = true;
      }
      const subject = typeof row.summary === 'string' && row.summary.length <= 4096 && !/[\x00-\x1f\x7f]/.test(row.summary) ? row.summary : undefined;
      events.push({ id, at, people: [...people].sort(), ...(subject !== undefined ? { subject } : {}) });
    }
    complete = info.complete && (total === undefined || total === seen.size);
    if (info.partial || !info.token || pages.has(info.token) || !supports(search, 'next_page_token')) break;
    pages.add(info.token);
    args.next_page_token = info.token;
  }
  return { events, complete: complete && !partial, pin: nextPin };
}

export async function readCalendar(host: Host, root: string, since: number, until: number, pin: string | undefined,
    signal: AbortSignal, includeAttendees = false) {
  if (productEnv('NO_SECRETS') === '1') throw new CalendarError('Live connections are turned off in this scratch workspace.');
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || until <= since || until - since > 181 * 86_400_000) throw invalid();
  try {
    signal.throwIfAborted();
    if (host === 'codex') {
      const names = includeAttendees ? [profile, search, detail] : [profile, search];
      return await withInboxReads(root, names, undefined, (read, identities, supports) =>
        collectCalendar({ host, read, identities, supports }, since, until, pin, includeAttendees), [], signal);
    }
    if (host !== 'claude') throw invalid();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const identities = claudeCalendarTools(await findTools(root, undefined, deadline));
    return await collectCalendar({ host, identities, supports: () => false,
      read: (name, args) => claudeActivityRead(root, identities[name], args, deadline) }, since, until, pin, includeAttendees);
  } catch (error) {
    if (signal.aborted) throw new CalendarError('The calendar read was cancelled or timed out.');
    if (error instanceof CalendarError) throw error;
    throw invalid();
  }
}
