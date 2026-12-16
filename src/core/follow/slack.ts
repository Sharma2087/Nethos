// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import type { FollowItem, FollowSource } from './types';

/**
 * Slack, read directly with a user token (xoxp-) from your own Slack app: channel history and
 * threads, nothing written. Scopes: channels:history, groups:history, channels:read, groups:read,
 * users:read, and search:read for mentions anywhere. The token stays in the Keychain and only
 * goes to slack.com.
 */

const API = () => (productEnv('SLACK_URL') || 'https://slack.com/api').replace(/\/+$/, '');

interface Msg {
  ts: string;
  thread_ts?: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  text?: string;
  reply_count?: number;
  latest_reply?: string;
}

type Body = { ok: boolean; error?: string; needed?: string; response_metadata?: { next_cursor?: string } };

async function call<T>(method: string, params: Record<string, string>, token: string, retried = false): Promise<T> {
  const res = await fetch(`${API()}/${method}?${new URLSearchParams(params)}`, {
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'Nethos' },
    signal: AbortSignal.timeout(15_000),
    redirect: 'manual',
  });
  if (res.status === 429) {
    // A short wait is worth it once; a long one fails this check and the next one tries again.
    const wait = Number(res.headers.get('retry-after') ?? 60);
    if (!retried && wait <= 10) {
      await new Promise((r) => setTimeout(r, wait * 1000));
      return call<T>(method, params, token, true);
    }
    throw new Error(`Slack’s rate limit is used up; it asks to wait ${wait}s.`);
  }
  if (res.status >= 300) throw new Error(`Slack: ${res.status} ${res.statusText}`);
  const body = (await res.json()) as T & Body;
  if (!body.ok) {
    if (body.error === 'invalid_auth' || body.error === 'not_authed' || body.error === 'token_revoked') throw new Error('Slack didn’t accept the token.');
    if (body.error === 'missing_scope') throw new Error(`The token needs the ${body.needed} scope.`);
    if (body.error === 'not_in_channel' || body.error === 'channel_not_found') throw new Error(`Can’t read that channel (${body.error.replace(/_/g, ' ')}).`);
    throw new Error(`Slack: ${body.error}`);
  }
  return body;
}

const names = new Map<string, string>();

async function userName(id: string, token: string): Promise<string> {
  if (!names.has(id)) {
    try {
      const r = await call<{ user: { name: string; real_name?: string; profile?: { display_name?: string; real_name?: string } } }>('users.info', { user: id }, token);
      names.set(id, r.user.profile?.display_name || r.user.real_name || r.user.profile?.real_name || r.user.name);
    } catch {
      // Not remembered: the next check asks again.
      return 'someone';
    }
  }
  return names.get(id)!;
}

/** Slack markup to plain text: <@U1> → @name, <#C1|dev> → #dev, <url|label> → label. */
export function plain(text: string, who: Map<string, string>): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id) => `@${who.get(id) ?? 'someone'}`)
    .replace(/<#[CG][A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/<!(here|channel|everyone)>/g, '@$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const isPerson = (m: Msg) => !!m.user && !m.bot_id && (!m.subtype || m.subtype === 'thread_broadcast' || m.subtype === 'file_share');

/**
 * Does this thread need you? Someone is waiting when they mention you or reply after your last
 * message; a thread you never answered and didn't start is new. Your own last word clears it.
 */
export function judgeThread(msgs: Msg[], me: string): { kind: FollowItem['kind']; why: string } | undefined {
  const people = msgs.filter(isPerson);
  const last = people[people.length - 1];
  if (!last || last.user === me) return undefined;
  let mine = -1;
  people.forEach((m, i) => m.user === me && (mine = i));
  const after = people.slice(mine + 1);
  if (after.some((m) => m.text?.includes(`<@${me}>`))) return { kind: 'ask', why: 'mentions you' };
  // After you spoke: a question back is waiting on you; a "thanks" is just new.
  const asks = (m: Msg) => (m.text ?? '').replace(/<[^>]*>/g, '').includes('?');
  if (mine >= 0) return after.some(asks) ? { kind: 'ask', why: 'asked after your reply' } : { kind: 'new', why: 'new reply after yours' };
  if (people[0]?.user === me) return undefined;
  return { kind: 'new', why: people.length > 1 ? `${people.length - 1} repl${people.length === 2 ? 'y' : 'ies'}, none from you` : 'no reply from you yet' };
}

export async function testSlack(token: string): Promise<string> {
  const me = await call<{ user: string; team: string; url: string }>('auth.test', {}, token);
  return `Signed in to ${me.team} as ${me.user}.`;
}

const THREAD_WINDOW = 14 * 86_400_000;
const PAGES = 5;

/** Up to five pages of a history or replies listing. */
async function pages(channel: string, method: string, params: Record<string, string>, token: string): Promise<Msg[]> {
  const out: Msg[] = [];
  let cursor = '';
  for (let i = 0; i < PAGES; i++) {
    const page = await call<{ messages: Msg[] } & Body>(method, { ...params, channel, limit: '200', ...(cursor ? { cursor } : {}) }, token);
    out.push(...page.messages);
    cursor = page.response_metadata?.next_cursor ?? '';
    if (!cursor) break;
  }
  return out;
}

/** A thread's messages, fetched again only when it has a newer reply. */
const threads = new Map<string, Msg[]>();
async function replies(channel: string, root: Msg, token: string): Promise<Msg[]> {
  const key = `${channel}:${root.ts}:${root.latest_reply ?? ''}`;
  let msgs = root.latest_reply ? threads.get(key) : undefined;
  if (!msgs) {
    msgs = await pages(channel, 'conversations.replies', { ts: root.ts }, token);
    if (threads.size > 3000) threads.clear();
    if (root.latest_reply) threads.set(key, msgs);
  }
  return msgs;
}

interface Match {
  ts: string;
  channel?: { id: string; name?: string; is_im?: boolean; is_mpim?: boolean };
  permalink?: string;
}

/** Threads anywhere in the workspace that mention you, judged the same way as followed channels. */
async function checkMentions(src: FollowSource, token: string, since: number, me: { user_id: string; url: string }): Promise<FollowItem[]> {
  const after = new Date(since - 86_400_000).toISOString().slice(0, 10);
  const threadsSeen = new Map<string, { channel: string; label: string; ts: string; link?: string }>();
  for (let page = 1; page <= 3; page++) {
    const r = await call<{ messages: { matches: Match[]; paging?: { pages: number } } }>(
      'search.messages',
      { query: `<@${me.user_id}> after:${after}`, sort: 'timestamp', sort_dir: 'desc', count: '100', page: String(page) },
      token,
    );
    for (const m of r.messages.matches) {
      const channel = m.channel?.id;
      if (!channel || Number(m.ts) * 1000 < since) continue;
      // A mention inside a thread belongs to that thread.
      let root = m.ts;
      try {
        root = new URL(m.permalink ?? '').searchParams.get('thread_ts') ?? m.ts;
      } catch {
        /* no permalink */
      }
      const label = m.channel?.is_im || m.channel?.is_mpim ? 'direct message' : `#${m.channel?.name ?? channel}`;
      if (!threadsSeen.has(`${channel}:${root}`)) threadsSeen.set(`${channel}:${root}`, { channel, label, ts: root });
    }
    if (page >= (r.messages.paging?.pages ?? 1)) break;
  }
  const items: FollowItem[] = [];
  // The newest sixty threads: enough for a month, and inside Slack's rate limits.
  for (const t of [...threadsSeen.values()].slice(0, 60)) {
    const thread = await pages(t.channel, 'conversations.replies', { ts: t.ts }, token);
    const item = await toItem(src, thread, t.channel, t.label, me, token);
    if (item) items.push(item);
  }
  return items;
}

/** One thread as an item, if it needs you. */
async function toItem(src: FollowSource, thread: Msg[], channel: string, label: string, me: { user_id: string; url: string }, token: string): Promise<FollowItem | undefined> {
  const root = thread[0];
  if (!root || !isPerson(root)) return undefined;
  const verdict = judgeThread(thread, me.user_id);
  if (!verdict) return undefined;
  const people = thread.filter(isPerson);
  const last = people[people.length - 1];
  const who = new Map<string, string>();
  const mentioned = (m: Msg) => [...(m.text ?? '').matchAll(/<@([UW][A-Z0-9]+)/g)].map((x) => x[1]);
  for (const id of new Set([...people.map((m) => m.user!), ...mentioned(root), ...mentioned(last)])) who.set(id, await userName(id, token));
  const base = me.url.replace(/\/?$/, '/');
  return {
    id: `${src.id}:${channel}:${root.ts}`,
    sourceId: src.id,
    where: label,
    title: plain(root.text ?? '', who).slice(0, 110) || '(no text)',
    from: who.get(last.user!),
    snippet: thread.length > 1 ? plain(last.text ?? '', who).slice(0, 180) : undefined,
    url: `${base}archives/${channel}/p${last.ts.replace('.', '')}${thread.length > 1 ? `?thread_ts=${root.ts}&cid=${channel}` : ''}`,
    at: Math.round(Number(last.ts) * 1000),
    ...verdict,
  };
}

export async function checkSlack(src: FollowSource, token: string, since: number): Promise<FollowItem[]> {
  const me = await call<{ user_id: string; url: string }>('auth.test', {}, token);
  if (src.slackMode === 'mentions') return checkMentions(src, token, since, me);
  const wanted = (src.channels ?? []).map((c) => c.trim().replace(/^#/, '')).filter(Boolean);
  if (!wanted.length) throw new Error('Add at least one channel.');

  // Channel names to ids, unless they are ids already.
  const ids = new Map<string, string>();
  const byName = new Map<string, string>();
  if (wanted.some((w) => !/^[CG][A-Z0-9]{6,}$/.test(w))) {
    let cursor = '';
    do {
      const page = await call<{ channels: { id: string; name: string }[] } & Body>(
        'conversations.list',
        { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '1000', ...(cursor ? { cursor } : {}) },
        token,
      );
      for (const c of page.channels) byName.set(c.name.toLowerCase(), c.id);
      cursor = page.response_metadata?.next_cursor ?? '';
    } while (cursor);
  }
  for (const w of wanted) {
    const id = /^[CG][A-Z0-9]{6,}$/.test(w) ? w : byName.get(w.toLowerCase());
    if (!id) throw new Error(`No channel #${w} that this token can see.`);
    ids.set(id, /^[CG][A-Z0-9]{6,}$/.test(w) ? w : `#${w}`);
  }

  const items: FollowItem[] = [];
  // Threads started up to two weeks back count when someone wrote in them since `since`.
  const oldest = String(Math.floor(Math.min(since, Date.now() - THREAD_WINDOW) / 1000));
  for (const [channel, label] of ids) {
    for (const root of await pages(channel, 'conversations.history', { channel, oldest }, token)) {
      if (root.thread_ts && root.thread_ts !== root.ts) continue;
      if (!isPerson(root)) continue;
      if (Number(root.latest_reply ?? root.ts) * 1000 < since) continue;
      const thread = root.reply_count ? await replies(channel, root, token) : [root];
      const item = await toItem(src, thread, channel, label, me, token);
      if (item) items.push(item);
    }
  }
  return items;
}

/** Read only the thread represented by a saved direct Slack result. */
export async function directConversation(item: FollowItem,token:string) {
  const [source,channel,ts,...extra] = item.id.split(':');
  if (source!==item.sourceId || !/^[CGD][A-Z0-9]{6,}$/.test(channel) || !/^\d{9,12}\.\d+$/.test(ts) || extra.length)
    throw new Error('Refresh the Slack view and choose this post again.');
  const me=await call<{url:string}>('auth.test',{},token);
  if (!me.url || !item.url?.startsWith(me.url.replace(/\/?$/,'/')+'archives/'+channel+'/'))
    throw new Error('The Slack workspace changed. Refresh the view before continuing.');
  const page = await call<{messages:Msg[]}>('conversations.replies',{channel,ts,limit:'50'},token);
  if (page.messages[0]?.ts!==ts || page.messages.some(m=>m.thread_ts && m.thread_ts!==ts))
    throw new Error('Slack returned a different conversation.');
  return page.messages.map(m=>({text:m.text || 'Open Slack for this attachment.',from:m.user,at:Number(m.ts)*1000}));
}
