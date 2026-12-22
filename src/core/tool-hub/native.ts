// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomBytes, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { run } from '../util';
import { object } from '../widget-sources/provider-schema';
import type { ActivityEvent } from '../widget-sources/activity';
import { HubError, type Account, type Choice, type Connection, type Draft, type Discovery } from './types';

const gmailScope = 'https://www.googleapis.com/auth/gmail.metadata';
const base = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const oauthToken = 'https://oauth2.googleapis.com/token';

export async function bounded(response: Response) {
  if (!response.ok || !response.body)
    throw new HubError('The service refused this request. Check the account and its read permissions.');
  const reader = response.body.getReader(),
    parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) throw new HubError('The result was too large. Narrow the filters.');
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const json: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!object(json)) throw new HubError('The service returned an unexpected result.');
  return json;
}
const nonempty = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length < 300 && !/[\r\n\0]/.test(v);
const nonce = () => randomBytes(32).toString('base64url');
const fixed = (name: string, description: string, server: string): Choice => ({
  server,
  name,
  description,
  schema: { type: 'object', properties: {}, additionalProperties: false },
  fingerprint: server + '.' + name + '.1',
});

export function gmailLogin(
  clientId: string,
  signal: AbortSignal,
  launch = async (url: string) => (await run('/usr/bin/open', [url])).code === 0,
) {
  if (!/^[\w-]{4,180}\.apps\.googleusercontent\.com$/.test(clientId))
    throw new HubError('Use a Google Desktop app client ID.');
  signal.throwIfAborted();
  const state = nonce(),
    verifier = nonce();
  return new Promise<{ code: string; redirect_uri: string; code_verifier: string }>((resolve, reject) => {
    let redirect_uri = '',
      done = false;
    const server = createServer((req, res) => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://127.0.0.1');
      } catch {
        res.writeHead(400).end();
        return;
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      if (
        done ||
        !redirect_uri ||
        req.method !== 'GET' ||
        url.pathname !== '/' ||
        url.searchParams.get('state') !== state ||
        req.headers.host !== new URL(redirect_uri).host
      ) {
        res.writeHead(400).end('Return to Nethos.');
        return;
      }
      const code = url.searchParams.get('code');
      if (!code || url.searchParams.has('error')) {
        res.end('Sign-in cancelled. Return to Nethos.');
        return end();
      }
      res.end('Return to Nethos to review this account and choose its permissions.');
      end(code);
    });
    function end(code?: string) {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', abort);
      server.close();
      if (code) resolve({ code, redirect_uri, code_verifier: verifier });
      else reject(new HubError('Google sign-in did not finish. Retry from Tools hub.'));
    }
    const abort = () => end();
    signal.addEventListener('abort', abort, { once: true });
    server.once('error', abort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (done) {
        server.close();
        return;
      }
      if (!addr || typeof addr === 'string') return end();
      redirect_uri = 'http://127.0.0.1:' + addr.port + '/';
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri,
        response_type: 'code',
        scope: gmailScope,
        access_type: 'offline',
        prompt: 'select_account consent',
        state,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      }).toString();
      void launch(auth.href).then((ok) => {
        if (!ok) end();
      }, abort);
    });
  });
}

export function nativeServices(http: typeof fetch = fetch, authorize = gmailLogin) {
  const send = (url: string, signal: AbortSignal, init: RequestInit) =>
    http(url, { ...init, signal, redirect: 'error', credentials: 'omit' }).then(bounded);
  const token = async (fields: Record<string, string>, signal: AbortSignal) => {
    const result = await send(oauthToken, signal, { method: 'POST', body: new URLSearchParams(fields) });
    if (
      typeof result.access_token !== 'string' ||
      !result.access_token ||
      (result.scope !== undefined && result.scope !== gmailScope)
    )
      throw new HubError('Review the Gmail metadata permission and reconnect.');
    return { access: result.access_token, refresh: result.refresh_token };
  };
  const gmail = (resource: string, access: string, signal: AbortSignal) =>
    send(base + resource, signal, { headers: { Authorization: 'Bearer ' + access } });
  async function profile(access: string, signal: AbortSignal): Promise<Account> {
    const { emailAddress } = await gmail('profile?fields=emailAddress', access, signal);
    if (!nonempty(emailAddress) || !emailAddress.includes('@'))
      throw new HubError('Google did not identify this mailbox.');
    return { id: emailAddress.toLowerCase(), display: emailAddress };
  }
  async function mailbox(c: Connection, secret: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const { client_id, client_secret, refresh_token } = JSON.parse(secret);
    const { access } = await token(
      { client_id, client_secret, refresh_token, grant_type: 'refresh_token' },
      signal,
    );
    if ((await profile(access, signal)).id !== c.account?.id)
      throw new HubError('The signed-in account changed. Reconnect before reading.');
    return access;
  }
  async function inbox(access: string, signal: AbortSignal, max: number, cursor?: string) {
    const page = await gmail(
      'messages?' + new URLSearchParams({
        labelIds: 'INBOX',
        maxResults: String(max),
        fields: 'nextPageToken,messages(id)',
        ...(cursor ? { pageToken: cursor } : {}),
      }),
      access,
      signal,
    );
    const messages = page.messages ?? [];
    if (!Array.isArray(messages) || messages.length > max)
      throw new HubError('Gmail did not return a message list.');
    const ids = messages.map((m): string => {
      if (!nonempty(m?.id) || !/^[\w-]+$/.test(m.id))
        throw new HubError('Gmail returned an incomplete message.');
      return m.id;
    });
    return { ids, next: page.nextPageToken };
  }
  // gmail.metadata cannot search with q. Limit work to one inbox page, never
  // infer completeness from ordering, and apply the time window locally.
  async function activity(c: Connection, secret: string, signal: AbortSignal, since: number) {
    if (c.provider !== 'gmail' || c.tool !== 'inbox_metadata' || !Number.isFinite(since))
      throw new HubError('Choose a Gmail inbox connection for this chart.');
    const access = await mailbox(c, secret, signal);
    const { ids, next } = await inbox(access, signal, 100);
    if (new Set(ids).size !== ids.length)
      throw new HubError('The inbox changed while reading. Refresh again.');
    const events: ActivityEvent[] = [];
    for (let i = 0; i < ids.length; i += 8) {
      signal.throwIfAborted();
      const batch = await Promise.all(ids.slice(i, i + 8).map(async (id) => {
        const m = await gmail(
          'messages/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=To' +
            '&metadataHeaders=Subject&fields=internalDate,payload(headers)',
          access,
          signal,
        );
        if (typeof m.internalDate !== 'string' || !/^\d{1,15}$/.test(m.internalDate))
          throw new HubError('Gmail did not return a message date.');
        const event: ActivityEvent = { id, at: Number(m.internalDate) };
        if (event.at < since) return;
        const headers = object(m.payload) && Array.isArray(m.payload.headers) ? m.payload.headers : [];
        for (const h of headers) {
          if (!nonempty(h?.name) || typeof h.value !== 'string') continue;
          const key: string = h.name.toLowerCase();
          if (key === 'from' || key === 'to' || key === 'subject')
            event[key] = event[key] ? event[key] + ', ' + h.value : h.value;
        }
        return event;
      }));
      for (const event of batch) if (event) events.push(event);
    }
    return { events, complete: next == null || next === '' };
  }
  async function linear(key: string, query: string, variables: Record<string, unknown>, signal: AbortSignal) {
    const { errors, data } = await send('https://api.linear.app/graphql', signal, {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (
      errors ||
      !object(data) ||
      !object(data.viewer) ||
      !nonempty(data.viewer.email) ||
      !nonempty(data.viewer.id) ||
      !object(data.viewer.organization) ||
      !nonempty(data.viewer.organization.id) ||
      !nonempty(data.viewer.organization.name)
    )
      throw new HubError('Linear could not verify the account and workspace. Check the key and permissions.');
    return {
      account: {
        id: data.viewer.organization.id + '/' + data.viewer.id,
        display: data.viewer.email + ' · ' + data.viewer.organization.name,
      },
      data,
    };
  }
  const viewer = 'viewer { id email organization { id name } }';
  async function discover(d: Draft, signal: AbortSignal): Promise<Discovery> {
    if (!d.secret || typeof d.secret !== 'string' || d.secret.length > 4096 || /[\r\n]/.test(d.secret))
      throw new HubError('Enter the required credential.');
    if (d.provider === 'linear') {
      const { account } = await linear(d.secret, 'query { ' + viewer + ' }', {}, signal);
      return {
        provider: 'linear',
        credential: d.secret,
        account,
        choices: [fixed('assigned_issues', 'Your assigned issues, project, team and status.', 'Linear')],
      };
    }
    if (d.provider !== 'gmail' || typeof d.clientId !== 'string')
      throw new HubError('Enter a desktop OAuth client ID.');
    const client_id = d.clientId,
      client_secret = d.secret;
    const grant = await authorize(client_id, signal);
    const { access, refresh } = await token(
      { ...grant, client_id, client_secret, grant_type: 'authorization_code' },
      signal,
    );
    if (typeof refresh !== 'string' || !refresh)
      throw new HubError('Google did not approve ongoing access. Reconnect and confirm consent.');
    const account = await profile(access, signal);
    return {
      provider: 'gmail',
      account,
      credential: JSON.stringify({ client_id, client_secret, refresh_token: refresh }),
      choices: [
        fixed(
          'inbox_metadata',
          'Inbox labels and read status. Preview includes sender and subject. Activity charts read dates, senders, recipients and subjects for up to 100 inbox messages.',
          'Gmail',
        ),
      ],
    };
  }
  async function read(c: Connection, secret: string, signal: AbortSignal, preview: boolean) {
    const mismatch = new HubError('The signed-in account changed. Reconnect before reading.');
    const rows: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    const more = (value: unknown) => {
      if (value == null || value === '') return undefined;
      if (typeof value !== 'string' || value.length > 4096 || seen.has(value))
        throw new HubError('The service returned incomplete pages.');
      seen.add(value);
      return value;
    };
    if (c.provider === 'gmail') {
      const access = await mailbox(c, secret, signal);
      do {
        const { ids, next } = await inbox(access, signal, preview ? 8 : 500, cursor);
        for (const id of ids) rows.push({ id, project: 'INBOX', status: 'read' });
        cursor = more(next);
      } while (cursor && !preview && seen.size < 10);
      if (cursor && !preview) throw new HubError('This inbox exceeds 5,000 messages. Use a narrower tool source.');
      if (preview) {
        await Promise.all(
          rows.map(async (row) => {
            const m = await gmail(
              'messages/' +
                row.id +
                '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&fields=labelIds,payload(headers)',
              access,
              signal,
            );
            const headers = object(m.payload) && Array.isArray(m.payload.headers) ? m.payload.headers : [];
            for (const h of headers)
              if (
                nonempty(h?.name) &&
                ['from', 'subject'].includes(h.name.toLowerCase()) &&
                typeof h.value === 'string'
              )
                row[h.name.toLowerCase()] = h.value.slice(0, 160);
            if (!Array.isArray(m.labelIds)) throw new HubError('Gmail returned incomplete labels.');
            row.status = m.labelIds.includes('UNREAD') ? 'unread' : 'read';
          }),
        );
      } else {
        const ids = new Set(rows.map((r) => r.id));
        if (ids.size !== rows.length) throw new HubError('The inbox changed while reading. Refresh again.');
        const unread = new Set<string>();
        cursor = undefined;
        seen.clear();
        do {
          const p = await gmail(
            'messages?labelIds=UNREAD&' +
              new URLSearchParams({
                labelIds: 'INBOX',
                maxResults: '500',
                fields: 'nextPageToken,messages(id)',
                ...(cursor ? { pageToken: cursor } : {}),
              }),
            access,
            signal,
          );
          if (!Array.isArray(p.messages ?? [])) throw new HubError('Gmail returned incomplete labels.');
          for (const m of (p.messages ?? []) as { id: string }[]) {
            if (!nonempty(m?.id)) throw mismatch;
            unread.add(m.id);
          }
          cursor = more(p.nextPageToken);
        } while (cursor && seen.size < 10);
        if (cursor || [...unread].some((id) => !ids.has(id)))
          throw new HubError('The inbox changed while reading. Refresh again.');
        for (const row of rows) if (unread.has(String(row.id))) row.status = 'unread';
      }
    } else {
      do {
        const query =
          'query Assigned($after: String) { viewer { id email organization { id name } assignedIssues(first: 50, after: $after) { nodes { id ' +
          (preview ? 'identifier title ' : '') +
          'state { name } team { key } project { name } } pageInfo { endCursor hasNextPage } } } }';
        const { account, data } = await linear(secret, query, { after: cursor ?? null }, signal);
        if (account.id !== c.account?.id) throw mismatch;
        const issues = object(data.viewer) ? data.viewer.assignedIssues : undefined;
        if (
          !object(issues) ||
          !Array.isArray(issues.nodes) ||
          !object(issues.pageInfo) ||
          typeof issues.pageInfo.hasNextPage !== 'boolean'
        )
          throw new HubError('Linear returned an incomplete page.');
        if (issues.nodes.length > 50) throw new HubError('Linear returned too many issues.');
        for (const issue of issues.nodes) {
          if (!nonempty(issue?.id) || !nonempty(issue?.state?.name) || !nonempty(issue?.team?.key))
            throw new HubError('A Linear issue was incomplete.');
          rows.push({
            id: issue.id,
            status: issue.state.name,
            team: issue.team.key,
            project: issue.project?.name ?? issue.team.key,
            ...(preview ? { identifier: issue.identifier, title: issue.title } : {}),
          });
        }
        cursor = issues.pageInfo.hasNextPage ? more(issues.pageInfo.endCursor) : undefined;
        if (issues.pageInfo.hasNextPage && !cursor) throw new HubError('Linear did not return the next page.');
      } while (cursor && !preview && seen.size < 10);
      if (cursor && !preview) throw new HubError('More than 500 assigned issues. Narrow the source first.');
    }
    return { items: rows, ...(!preview ? { total: rows.length } : {}) };
  }
  return { discover, read, activity };
}
