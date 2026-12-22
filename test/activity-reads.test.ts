// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rawClaudeResult } from '../src/core/health/connector';
import { dailyCounts, validateActivity, type ActivityFilter } from '../src/core/widget-sources/activity';
import { claudeActivityTools, collectActivity } from '../src/core/widget-sources/activity-reads';

type Source = Parameters<typeof collectActivity>[0];
const now = Date.now();
const since = now - 3_600_000;
const at = now - 30_000;
const gmail: ActivityFilter = { service: 'gmail', days: 7, from: 'alex@example.invalid', to: 'team@example.invalid', subject: 'ship' };
const slack: ActivityFilter = { service: 'slack', days: 7, channel: 'release', from: 'alex' };
const profile = { email_address: 'user@example.invalid' };
const base = { id: 'one', thread_id: 'thread', email_ts: at, from_: { name: 'Alex', address: gmail.from },
  to: [{ email: gmail.to }], subject: 'Ship today', snippet: 'private content' };
const channel = 'C0123456';
const ts = (at / 1000).toFixed(6);
const source = (read: Source['read']): Source => ({
  host: 'codex', identities: { a: 'verified' }, read, supports: (_, field) => ['page_token', 'cursor'].includes(field),
});

test('Gmail keeps distinct incoming messages in one thread, deduplicates pages and checks To separately from Cc', async () => {
  const input = source(async (name, args) => {
    if (name === 'gmail.get_profile') return profile;
    assert.equal(name, 'gmail.search_emails');
    assert.equal(args.max_results, 50);
    assert.match(String(args.query), /from:alex@example\.invalid/);
    assert.match(String(args.query), /-in:sent/);
    assert.match(String(args.query), /to:team@example\.invalid/);
    if (!args.page_token) return { emails: [base], next_page_token: 'page-2' };
    assert.equal(args.page_token, 'page-2');
    return { emails: [base, { ...base, id: 'two' }, { ...base, id: 'three', from_: 'notalex@example.invalid' },
      { ...base, id: 'four', to: ['other@example.invalid'], cc: base.to }, { ...base, id: 'sent', labelIds: ['SENT'] }] };
  });
  const result = await collectActivity(input, gmail, since);
  assert.equal(result.complete, true);
  assert.deepEqual(result.events.map(e => e.id), ['one', 'two', 'three', 'four']);
  assert.equal(dailyCounts(gmail, result.events, result.complete, now).values.reduce((a,b) => a + b), 2);
  assert.match(result.pin, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(result), /private content|page-2|user@example/);
  assert.equal((await collectActivity(input, gmail, since, result.pin)).pin, result.pin);
});

test('A changed tool fails before discovery reads and a changed Gmail account fails before search', async () => {
  const get = source(async name => name === 'gmail.get_profile' ? profile : { emails: [] });
  const { pin } = await collectActivity(get, gmail, since);
  const calls: string[] = [];
  get.read = async name => { calls.push(name); return { emailAddress: 'second@example.invalid' }; };
  await assert.rejects(collectActivity({ ...get, identities: { a: 'different' } }, gmail, since, pin), /changed/);
  assert.deepEqual(calls, []);
  await assert.rejects(collectActivity(get, gmail, since, pin), /changed/);
  assert.deepEqual(calls, ['gmail.get_profile']);
});

test('Channel names require one exact match. Reassigned names and incomplete directories cannot read history', async () => {
  const target = { id: channel, name: 'release', team_id: 'T0123456' };
  let directory: unknown = { channels: [target, { ...target, name: 'release-notes' }] };
  let history = 0;
  const read = source(async (name, args) => {
    if (name === 'slack.slack_list_user_channels') {
      assert.equal(args.name_prefix, 'release');
      return directory;
    }
    history++;
    assert.equal(name, 'slack.slack_read_channel');
    assert.equal(args.channel_id, channel);
    return { messages: [{ channel_id: channel, ts, latest_reply: String(at / 1000 + 10), user_name: 'Alex', text: 'private' }] };
  });
  const result = await collectActivity(read, slack, since);
  assert.equal(validateActivity({ route: 'codex', filter: slack, pin: result.pin, rootKey: 'a'.repeat(64) }).pin, result.pin);
  assert.deepEqual(result.events, [{ id: channel + ':' + ts, at, from: 'Alex' }]);
  for (directory of [
    { channels: [target, { ...target, id: 'C9999999' }] },
    { channels: [target], response_metadata: { next_cursor: 'more' } },
    { channels: [{ ...target, name: 'release-notes' }] },
    { channels: [{ ...target, id: 'C9999999' }] },
  ]) await assert.rejects(collectActivity(read, slack, since, result.pin));
  assert.equal(history, 1);
});

test('Slack handles structured and formatted posts, rejects mismatched channel IDs and never follows untrusted links', async () => {
  const filter = { ...slack, channel };
  const transcript = 'Channel: #release (' + channel + ')\n=== Message from Alex at noon ===\nMessage TS: ' + ts + '\n> Message TS: 1234567890.000001';
  const input = source(async (name, args) => {
    assert.equal(name, 'slack.slack_read_channel');
    if (!args.cursor) return { messages: transcript, has_more: true, response_metadata: { next_cursor: 'more' } };
    assert.equal(args.cursor, 'more');
    return { slack_data: { channel_id: channel, messages: [{ ts, user_name: 'Alex' }], has_more: false } };
  });
  const result = await collectActivity(input, filter, since);
  assert.equal(result.complete, true);
  assert.equal(result.events.length, 1);
  for (const response of [
    { messages: [], channel_id: 'C9999999' },
    { messages: [{ ts, user: 'Alex', channel_id: 'C9999999' }] },
    { messages: [], next_cursor: 'https://example.invalid/' },
    { messages: [], error: 'private provider message' },
  ]) await assert.rejects(collectActivity(source(async () => response), filter, since), err => !String(err).includes('private'));
});

test('Incomplete pages remain partial even with no matching rows. Repeating cursors and page counts are bounded', async () => {
  const filter = { ...slack, channel };
  for (const [next, expected] of [[() => 'same', 2], [(i:number) => 'page-' + i, 10]] as const) {
    let calls = 0;
    const input = source(async () => ({ messages: [], next_cursor: next(++calls) }));
    assert.equal((await collectActivity(input, filter, since)).complete, false);
    assert.equal(calls, expected);
  }
  for (const page of [{ messages: [], has_more: true }, { messages: [], truncated: true },
    { messages: Array(50).fill({ ts, user_name: 'Alex' }) }]) {
    assert.equal((await collectActivity(source(async () => page), filter, since)).complete, false);
  }
});

test('Claude requires a single compatible read-only server and verified tool results. Model summaries cannot supply counts', async () => {
  const tool = (server: string, name: string, readOnly = true) => ({ name: 'mcp__' + server + '__' + name, server, readOnly });
  const one = [tool('claude_ai_Gmail', 'gmail_get_profile'), tool('claude_ai_Gmail', 'gmail_search_messages')];
  const other = [tool('other_gmail', 'get_profile'), tool('other_gmail', 'search_emails')];
  for (const entries of [[one[0], other[1]], [...one, ...other], [one[0], tool('claude_ai_Gmail', 'search_threads')],
    [one[0], { ...one[1], readOnly: false }]]) assert.throws(() => claudeActivityTools(entries, 'gmail', false));
  const identities = claudeActivityTools(one, 'gmail', false);
  assert.equal(identities['gmail.search_emails'], one[1].name);
  const args = { q: 'after:1', maxResults: 50 };
  const assistant = JSON.stringify({ type: 'assistant', message: { content: [
    { type: 'tool_use', id: 'call', name: one[1].name, input: args }, { type: 'text', text: '{"messages":[]}' },
  ] } });
  const receipt = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'call' }] },
    tool_use_result: { structuredContent: { messages: [base], nextPageToken: 'more' } } });
  assert.throws(() => rawClaudeResult(assistant, one[1].name, args));
  const stream = assistant + '\n' + receipt;
  assert.throws(() => rawClaudeResult(stream, one[1].name, { ...args, extra: true }));
  let calls = 0;
  const input = source(async name => {
    calls++;
    return name === 'gmail.get_profile' ? profile : rawClaudeResult(stream, one[1].name, args);
  });
  const result = await collectActivity({ ...input, host: 'claude', identities }, gmail, since);
  assert.equal(result.events.length, 1);
  assert.equal(result.complete, false);
  assert.equal(calls, 2);
});
