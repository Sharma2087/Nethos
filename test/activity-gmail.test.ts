// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adapters } from '../src/core/tool-hub/adapters';
import { nativeServices } from '../src/core/tool-hub/native';
import type { Connection } from '../src/core/tool-hub/types';

const mailbox = 'fixture@example.invalid';
const connection = {
  provider: 'gmail', tool: 'inbox_metadata', account: { id: mailbox, display: mailbox },
} as Connection;
const secret = JSON.stringify({ client_id: 'demo', client_secret: 'fixture', refresh_token: 'fixture' });
const signal = new AbortController().signal;
const since = Date.parse('2026-09-01T00:00:00Z');

function mockGmail(page: object, message: (id: string) => object) {
  let active = 0;
  const calls = { lists: 0, reads: 0, parallel: 0 };
  const service = nativeServices(async (resource, init) => {
    assert.equal(init?.redirect, 'error');
    const url = new URL(String(resource));
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.equal((init?.body as URLSearchParams).get('grant_type'), 'refresh_token');
      return Response.json({ access_token: 'fixture' });
    }
    assert.equal(url.hostname, 'gmail.googleapis.com');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture');
    const params = url.searchParams;
    assert.equal(params.has('q'), false);
    if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: mailbox });
    if (url.pathname.endsWith('/messages')) {
      calls.lists++;
      assert.deepEqual(params.getAll('labelIds'), ['INBOX']);
      assert.equal(params.get('maxResults'), '100');
      return Response.json(page);
    }
    assert.equal(params.get('format'), 'metadata');
    assert.deepEqual(params.getAll('metadataHeaders'), ['From', 'To', 'Subject']);
    assert.equal(params.get('fields'), 'internalDate,payload(headers)');
    calls.reads++;
    calls.parallel = Math.max(calls.parallel, ++active);
    await Promise.resolve();
    active--;
    return Response.json(message(url.pathname.split('/').pop()!));
  });
  return { calls, read: (c = connection, stop = signal) => service.activity(c, secret, stop, since) };
}

test('native Gmail reads only dated inbox headers and filters older events locally', async () => {
  const { read } = mockGmail({ messages: [{ id: 'old' }, { id: 'new' }] }, id => ({
    internalDate: String(id === 'old' ? since - 1 : since),
    body: 'private body',
    payload: { headers: [
      { name: 'FROM', value: 'Sender' }, { name: 'to', value: 'a@example.invalid' },
      { name: 'To', value: 'b@example.invalid' }, { name: 'Subject', value: 'Release' },
      { name: 'Cc', value: 'other' },
    ] },
  }));
  assert.deepEqual(await read(), { complete: true, events: [
    { id: 'new', at: since, from: 'Sender', to: 'a@example.invalid, b@example.invalid', subject: 'Release' },
  ] });
  const empty = mockGmail({}, () => assert.fail('empty inbox'));
  assert.deepEqual(await empty.read(), { complete: true, events: [] });
});

test('a large inbox returns a bounded partial sample with limited parallel reads', async () => {
  const messages = Array.from({ length: 100 }, (_, i) => ({ id: String(i) }));
  const { calls, read } = mockGmail({ messages, nextPageToken: 'more' }, () => ({ internalDate: String(since) }));
  const result = await read();
  assert.equal(result.complete, false);
  assert.equal(result.events.length, 100);
  assert.equal(calls.lists, 1);
  assert.equal(calls.reads, 100);
  assert.ok(calls.parallel <= 8);
});

test('an unexpected account or provider, cancellation and broken inbox data stop the read', async () => {
  const blocked = mockGmail({}, () => assert.fail());
  await assert.rejects(blocked.read({ ...connection, provider: 'linear' }));
  await assert.rejects(blocked.read({ ...connection, account: { id: 'other', display: 'Other' } }));
  await assert.rejects(blocked.read(connection, AbortSignal.abort()));
  assert.equal(blocked.calls.lists, 0);
  for (const messages of [[{ id: '../path' }], [{ id: 'x' }, { id: 'x' }], Array(101).fill({ id: 'x' })]) {
    const fixture = mockGmail({ messages }, () => assert.fail());
    await assert.rejects(fixture.read());
    assert.equal(fixture.calls.reads, 0);
  }
  await assert.rejects(mockGmail({ messages: [{ id: 'x' }] }, () => ({ internalDate: 'bad' })).read());
});

test('scratch mode blocks native activity before the saved credential is opened', async () => {
  const before = process.env.NETHOS_NO_SECRETS;
  try {
    process.env.NETHOS_NO_SECRETS = '1';
    await assert.rejects(adapters.activity!(
      { id: 'fixture', name: 'Test', root: 'test' }, connection, 'not-json', signal, since,
    ), /scratch/);
  } finally {
    if (before === undefined) delete process.env.NETHOS_NO_SECRETS;
    else process.env.NETHOS_NO_SECRETS = before;
  }
});
