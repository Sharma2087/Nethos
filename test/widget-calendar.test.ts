// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeCalendarTools, collectCalendar, readCalendar } from '../src/core/widget-sources/calendar';

const since = new Date(2026, 2, 8).getTime(), until = new Date(2026, 2, 10).getTime();
const iso = (n: number) => new Date(n).toISOString();
const profile = 'google_calendar.get_profile', search = 'google_calendar.search_events', detail = 'google_calendar.read_event';
const primary = 'owner@example.test';
const first = { id: 'one', start: iso(since), organizer: { email: 'Ada@Example.test' }, summary: 'Release',
  description: 'Do not include', location: 'Private room', status: 'confirmed' };
type Source = Parameters<typeof collectCalendar>[0];
const fixture = (read: Source['read']): Source => ({
  host: 'codex', identities: { [profile]: 'p', [search]: 's' }, supports: () => true,
  read: (name, args) => name === profile ? Promise.resolve({ email: primary }) : read(name, args),
});

test('primary Calendar counts starts in the half-open window, deduplicates pages and retains only matching fields', async () => {
  const calls: unknown[] = [];
  const source = fixture(async (name, args) => {
    calls.push([name, args]);
    return args.next_page_token ? { events: [first, { id: 'day', start_date: '2026-03-09', status: 'tentative' }] } :
      { events: [first, { id: 'cancelled', status: 'cancelled' }, { id: 'old', start: iso(since - 1), end: iso(until) },
        { id: 'next', start: iso(until) }], next_page_token: 'page2' };
  });
  const result = await collectCalendar(source, since, until);
  const args = { calendar_id: 'primary', time_min: iso(since), time_max: iso(until), max_results: 50 };
  assert.deepEqual(calls, [[search, args], [search, { ...args, next_page_token: 'page2' }]]);
  assert.deepEqual(result.events, [
    { id: first.id, at: since, people: ['ada@example.test'], subject: 'Release' },
    { id: 'day', at: new Date(2026, 2, 9).getTime(), people: [] },
  ]);
  assert.equal(result.complete, true);
  assert.match(result.pin, /^[a-f0-9]{64}$/);
  assert.equal((await collectCalendar(source, since + 1, until, result.pin)).pin, result.pin);
});

test('attendee reads are bounded, validated against the same event and skipped when the list already includes guests', async () => {
  const calls: unknown[] = [];
  const guests = [{ email: 'BOB@example.test', displayName: 'wrong@example.test' }, { email: 'ada@example.test' }];
  const source = fixture(async (name, args) => {
    if (name === search) return { events: [first, first, { ...first, id: 'two', attendees: guests }] };
    calls.push([name, args]);
    return { ...first, attendees: guests };
  });
  const read = (s: Source) => collectCalendar(s, since, until, undefined, true);
  const result = await read(source);
  assert.deepEqual(calls, [[detail, { calendar_id: 'primary', event_id: 'one' }]]);
  assert.deepEqual(result.events.map(e => e.people), Array(2).fill(['ada@example.test', 'bob@example.test']));
  assert.equal(result.complete, true);
  for (const changed of [{ id: 'other' }, { start: iso(since + 1) }, { calendar_id: 'other@example.test' }]) {
    await assert.rejects(read(fixture(async name => name === search ? { events: [first] } : { ...first, ...changed })));
  }
  const hidden = await read(fixture(async () => ({ events: [{ ...first, attendees: [{ email: 'invalid' }], attendeesOmitted: true }] })));
  assert.deepEqual(hidden.events[0].people, ['ada@example.test']);
  assert.equal(hidden.complete, false);
  let count = 0;
  const capped = await read(fixture(async (name, args) => {
    if (name === search) return { events: Array.from({ length: 20 }, (_, i) => ({ ...first, id: String(i) })) };
    count++;
    return { ...first, id: args.event_id };
  }));
  assert.equal(count, 12);
  assert.equal(capped.complete, false);
});

test('Calendar pins reject a changed tool before any read and a changed account before event lookup', async () => {
  const source = fixture(async () => ({ events: [] }));
  const { pin } = await collectCalendar(source, since, until);
  const calls: string[] = [];
  const read: Source['read'] = async name => { calls.push(name); return { email: 'another@example.test' }; };
  await assert.rejects(collectCalendar({ ...source, identities: { [profile]: 'different' }, read }, since, until, pin));
  assert.deepEqual(calls, []);
  await assert.rejects(collectCalendar({ ...source, read }, since, until, pin));
  assert.deepEqual(calls, [profile]);
});

test('Calendar rejects malformed records and marks truncated or repeated pages incomplete', async () => {
  const collect = (result: unknown) => collectCalendar(fixture(async () => result), since, until);
  for (const result of [{ error: 'sensitive', events: [] }, { status: 'failed', events: [] },
    { events: [first, { id: first.id, status: 'cancelled' }] },
    { events: [first, { ...first, start: iso(since + 1) }] }, { calendar_id: 'shared@example.test', events: [first] },
    { events: [{ ...first, start: '2026-02-30' }] }, { events: [{ ...first, start: '2026-03-08T12:00:00' }] },
    { events: [first], next_page_token: 'https://example.test' }, { events: [], complete: true, nextPageToken: 'next' }]) {
    await assert.rejects(collect(result), e => e instanceof Error && !e.message.includes('sensitive'));
  }
  for (const flags of [{ truncated: true }, { pagination: { hasMore: true } }, { next_page_token: 'repeat' }, { total: 2 }]) {
    assert.equal((await collect({ events: [first], ...flags })).complete, false);
  }
});

test('Claude requires a single matched read-only pair and uses one bounded page of recurring events', async () => {
  const tools = (server: string, prefix = '') => ['list_calendars', 'list_events'].map(op =>
    ({ server, readOnly: true, name: 'mcp__' + server + '__' + prefix + op }));
  const calendar = tools('claude_ai_Google_Calendar', 'gcal_'), other = tools('plugin_design_google_calendar');
  for (const invalid of [[calendar[0], other[1]], [...calendar, ...other], [calendar[0], { ...calendar[1], readOnly: false }],
    tools('work'), tools('gcal__wrong')]) assert.throws(() => claudeCalendarTools(invalid));
  const identities = claudeCalendarTools(calendar);
  assert.deepEqual(identities, { [profile]: calendar[0].name, [search]: calendar[1].name });
  let pages = 0;
  const result = await collectCalendar({ host: 'claude', identities, supports: () => false, read: async (name, args) => {
    if (name === profile) return { items: [{ id: primary, primary: true }] };
    pages++;
    assert.deepEqual(args, { calendarId: 'primary', timeMin: iso(since), timeMax: iso(until), singleEvents: true, maxResults: 50 });
    return { items: [{ ...first, start: { dateTime: first.start } }, { id: 'day', start: { date: '2026-03-09' } }], nextPageToken: 'more' };
  } }, since, until);
  assert.equal(pages, 1);
  assert.equal(result.events.length, 2);
  assert.equal(result.complete, false);
});

test('isolated workspaces refuse Calendar calls before looking up either host', async () => {
  const saved = process.env.NETHOS_NO_SECRETS;
  process.env.NETHOS_NO_SECRETS = '1';
  try {
    for (const host of ['codex', 'claude'] as const)
      await assert.rejects(readCalendar(host, '', since, until, undefined, new AbortController().signal));
  } finally {
    if (saved === undefined) delete process.env.NETHOS_NO_SECRETS;
    else process.env.NETHOS_NO_SECRETS = saved;
  }
});
