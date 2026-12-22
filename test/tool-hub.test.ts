// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ToolHub } from '../src/core/tool-hub/hub';
import { destination, mcpChoice, withMcp } from '../src/core/tool-hub/adapters';
import { gmailLogin, nativeServices } from '../src/core/tool-hub/native';
import type { Adapter, Connection, Grants } from '../src/core/tool-hub/types';

const project = 'harbor';
const grants = { manual: true, widgets: false, scheduled: false };
const signal = new AbortController().signal;
const cred = 'private-fixture-value';
const schema = { type: 'object' as const, properties: {}, additionalProperties: false };
const items = [
  { id: '1', project: 'INBOX', title: 'sample subject', status: 'unread' },
  { id: '2', project: 'INBOX', status: 'read' },
];

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nethos-hub-')),
    file = path.join(dir, 'hub.json');
  const projects = [project, 'grove'].map((id) => ({ id, name: id, root: path.join(dir, id) }));
  const saved = new Map<string, string>();
  const vault = {
    get: async (id: string) => saved.get(id),
    set: async (id: string, v: string) => {
      if (v) saved.set(id, v);
      else saved.delete(id);
      return true;
    },
  };
  let calls = 0;
  const adapter: Adapter = {
    async discover(_, draft) {
      return {
        provider: draft.provider,
        credential: draft.secret,
        account: { id: 'demo@example.invalid', display: 'Demo' },
        choices: [
          { server: 'Gmail', name: 'inbox_metadata', schema, description: 'Local fixture', fingerprint: 'v1' },
        ],
      };
    },
    async read(_s, _c, secret) {
      assert.equal(secret, cred);
      calls++;
      return { items, total: 2 };
    },
  };
  const make = () => new ToolHub(file, async (id) => projects.find((p) => p.id === id), adapter, vault);
  const hub = make();
  t.after(() => {
    hub.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const discover = () => hub.request({ project, action: 'discover', draft: { provider: 'gmail', secret: cred } });
  const save = async (permissions: Grants = grants, label = 'Mail') => {
    const { catalog } = await discover();
    const result = await hub.request({
      project,
      action: 'save',
      label,
      ticket: catalog!.ticket,
      choice: 0,
      grants: permissions,
    });
    const row = result.connections.at(-1)!;
    return { project, id: row.id, revision: row.revision };
  };
  return { hub, adapter, discover, save, saved, vault, file, make, projects, calls: () => calls };
}

test('hub pairing is project-bound, cancellable and single-use. Pending credentials stay off disk', async (t) => {
  const { hub, discover, saved } = fixture(t);
  const first = await discover();
  assert.ok(!JSON.stringify(first).includes(cred));
  assert.equal(saved.size, 0);
  const args = {
    action: 'save' as const,
    project,
    ticket: first.catalog!.ticket,
    choice: 0,
    label: 'Work',
    grants,
  };
  await assert.rejects(hub.request({ ...args, project: 'grove' }), /expired/);
  await assert.rejects(hub.request({ ...args, choice: 2 }), /available/);
  await assert.rejects(hub.request({ ...args, args: { password: 'sample' } }), /filters/);
  await assert.rejects(hub.request({ ...args, grants: { ...grants, scheduled: true } }), /Scheduled/);
  await hub.request({ project, action: 'cancel', ticket: args.ticket });
  await assert.rejects(hub.request(args), /expired/);
  const next = { ...args, ticket: (await discover()).catalog!.ticket };
  await hub.request(next);
  await assert.rejects(hub.request(next), /expired/);
  assert.equal(saved.size, 1);
});

test('manual preview, two connections, restart, renamed root and removal never fall back to another account', async (t) => {
  const { hub, save, saved, file, make, projects, calls } = fixture(t);
  const first = await save();
  await assert.rejects(save(grants, ' mail '), /unique/);
  const second = await save(grants, 'Other');
  assert.equal(saved.size, 2);
  assert.deepEqual((await hub.inventory(project)).tools, []);
  const result = await hub.request({ ...first, action: 'read' });
  assert.match(result.preview!.lines[0], /sample subject/);
  assert.equal(result.connections[0].last?.use, 'manual');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /private-fixture-value|sample subject/);
  hub.close();
  const after = make();
  t.after(() => after.close());
  await after.request({ ...first, action: 'remove' });
  assert.equal(saved.size, 1);
  const records = await after.request({ project, action: 'list' });
  assert.deepEqual(
    records.connections.map((c) => c.id),
    [second.id],
  );
  await assert.rejects(after.request({ ...first, action: 'read' }), /changed/);
  saved.clear();
  await assert.rejects(after.request({ ...second, action: 'read' }), /Keychain/);
  projects[0].root += '-moved';
  assert.deepEqual((await after.request({ project, action: 'list' })).connections, []);
  assert.equal(calls(), 1);
});

test('live hub widgets enforce independent scheduled grants, fixed filters, mapping and project checks', async (t) => {
  const { hub, save, calls, projects } = fixture(t);
  const access = { manual: false, widgets: true, scheduled: false };
  const auth = await save(access);
  const { Widgets } = await import('../src/core/widgets');
  const w = new Widgets(
    { current: async () => ({ projects }) } as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    hub,
  );
  t.after(() => w.stop());
  const tool = (await w.tools(project, 'hub')).tools[0];
  const binding = {
    tool,
    args: {},
    rowsPath: 'items',
    scopePath: 'project',
    scopeValue: 'INBOX',
    idPath: 'id',
    statusPath: 'status',
    openValues: ['unread'],
    doneValues: ['read'],
  };
  await assert.rejects(hub.request({ ...auth, action: 'read' }), /disabled/);
  await assert.rejects(w.sample('grove', tool, {}), /fixed/);
  await assert.rejects(w.sample(project, tool, { limit: 123 }), /fixed/);
  await assert.rejects(hub.counts(project, binding, true), /disabled/);
  assert.equal(calls(), 0);
  const sample = await w.sample(project, tool, {});
  assert.equal(sample.fixedRead?.scope, 'INBOX');
  assert.doesNotMatch(JSON.stringify(sample), /sample subject/);
  const spec = { id: 'harbor-inbox', kind: 'connector', place: project, title: 'Inbox', connector: binding };
  const result = await w.preview(spec);
  assert.ok(result.data?.kind === 'series');
  assert.deepEqual(result.data.x, ['Unread', 'Read']);
  assert.deepEqual(result.data.series[0].values, [1, 1]);
  const change = await hub.request({ ...auth, action: 'update', grants: { ...access, scheduled: true } });
  assert.equal((await hub.counts(project, binding, true)).open, 1);
  await assert.rejects(hub.request({ ...auth, action: 'update', grants }), /changed/);
  await hub.request({ ...auth, revision: change.connections[0].revision, action: 'update', grants });
  await assert.rejects(w.preview(spec), /disabled/);
  await assert.rejects(hub.counts(project, binding, true), /disabled/);
  assert.equal(calls(), 3);
});

test('revocation aborts pending reads and ignores a late result even from a non-cooperative adapter', async (t) => {
  const { hub, save, adapter } = fixture(t);
  const auth = await save();
  let finish!: (result: unknown) => void;
  let mark!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    mark = resolve;
  });
  adapter.read = async (_s, _c, _v, stop) =>
    new Promise((resolve) => {
      finish = resolve;
      mark(stop);
    });
  const reading = hub.request({ ...auth, action: 'read' });
  const stop = await started;
  await hub.request({ ...auth, action: 'update', grants: { ...grants, manual: false } });
  assert.ok(stop.aborted);
  finish({ items });
  await assert.rejects(reading, /stopped/);
  assert.equal((await hub.request({ project, action: 'list' })).connections[0].last, undefined);
});

test('provider failures are sanitized and Keychain removal failure leaves reads disabled', async (t) => {
  const { hub, save, adapter, file, vault } = fixture(t);
  const auth = await save();
  adapter.read = async () => {
    throw new Error(cred);
  };
  await assert.rejects(hub.request({ ...auth, action: 'read' }), /read failed/);
  assert.ok(!readFileSync(file, 'utf8').includes(cred));
  vault.set = async () => false;
  await assert.rejects(hub.request({ ...auth, action: 'remove' }), /paused/);
  assert.deepEqual((await hub.request({ project, action: 'list' })).connections[0].grants, {
    ...grants,
    manual: false,
  });
});

test('Gmail desktop consent uses the browser and loopback with matching state, PKCE and metadata only', async () => {
  const stop = AbortSignal.timeout(4000);
  let challenge = '';
  const grant = await gmailLogin('fixture.apps.googleusercontent.com', stop, async (address) => {
    const params = new URL(address).searchParams;
    assert.equal(params.get('scope'), 'https://www.googleapis.com/auth/gmail.metadata');
    assert.equal(params.get('code_challenge_method'), 'S256');
    challenge = params.get('code_challenge')!;
    const redirect = new URL(params.get('redirect_uri')!);
    assert.equal(redirect.hostname, '127.0.0.1');
    assert.equal((await fetch(redirect + '?state=other&code=unused', { signal: stop })).status, 400);
    await fetch(redirect + '?state=' + params.get('state') + '&code=sample', { signal: stop });
    return true;
  });
  assert.equal(grant.code, 'sample');
  assert.equal(createHash('sha256').update(grant.code_verifier).digest('base64url'), challenge);
  const controller = new AbortController();
  await assert.rejects(
    gmailLogin('fixture.apps.googleusercontent.com', controller.signal, async () => {
      controller.abort();
      return true;
    }),
    /did not finish/,
  );
});

test('Gmail checks the mailbox on refresh, limits headers and skips subjects entirely on widget reads', async () => {
  let email = 'one@example.invalid',
    headers = 0,
    lists = 0;
  const service = nativeServices(
    async (resource, init) => {
      assert.equal(init?.redirect, 'error');
      const url = new URL(String(resource));
      if (url.hostname === 'oauth2.googleapis.com')
        return Response.json({ access_token: 'fixture', refresh_token: 'local-refresh' });
      assert.equal(url.hostname, 'gmail.googleapis.com');
      if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: email });
      if (url.pathname.endsWith('/messages')) {
        lists++;
        assert.ok(url.searchParams.getAll('labelIds').includes('INBOX'));
        const unread = url.searchParams.getAll('labelIds').includes('UNREAD');
        return Response.json({ messages: unread ? [{ id: 'x' }] : [{ id: 'x' }, { id: 'y' }] });
      }
      headers++;
      assert.equal(url.searchParams.get('format'), 'metadata');
      assert.deepEqual(url.searchParams.getAll('metadataHeaders'), ['From', 'Subject']);
      return Response.json({
        labelIds: ['INBOX', 'UNREAD'],
        payload: {
          headers: [
            { name: 'Subject', value: 'fixture topic' },
            { name: 'X-Test', value: 'irrelevant' },
          ],
        },
        body: 'private body',
      });
    },
    async () => ({ code: 'fixture-code', code_verifier: 'verifier', redirect_uri: 'http://127.0.0.1:1/' }),
  );
  const d = await service.discover(
    { provider: 'gmail', clientId: 'fixture.apps.googleusercontent.com', secret: cred },
    signal,
  );
  const c = { provider: d.provider, account: d.account } as Connection;
  const preview = await service.read(c, d.credential!, signal, true);
  assert.equal(headers, 2);
  assert.match(JSON.stringify(preview), /fixture topic/);
  assert.doesNotMatch(JSON.stringify(preview), /private body|irrelevant/);
  const counts = await service.read(c, d.credential!, signal, false);
  assert.deepEqual(counts.items, [
    { id: 'x', project: 'INBOX', status: 'unread' },
    { id: 'y', project: 'INBOX', status: 'read' },
  ]);
  assert.equal(headers, 2);
  email = 'other@example.invalid';
  await assert.rejects(service.read(c, d.credential!, signal, true), /changed/);
  assert.equal(lists, 3);
});

test('Linear verifies the workspace on every page and rejects incomplete reads', async () => {
  let other = false,
    loop = false;
  const service = nativeServices(async (url, init) => {
    assert.equal(String(url), 'https://api.linear.app/graphql');
    const { query, variables } = JSON.parse(String(init!.body));
    const last = variables.after === 'page2';
    assert.doesNotMatch(query, /title/);
    const viewer = {
      email: 'person@example.invalid',
      id: 'person',
      organization: { id: last && other ? 'other' : 'org', name: 'Example' },
      assignedIssues: {
        nodes: [{ id: last ? '2' : '1', team: { key: 'TEA' }, state: { name: last ? 'Done' : 'Open' } }],
        pageInfo: { hasNextPage: !last || loop, endCursor: 'page2' },
      },
    };
    return Response.json({ data: { viewer } });
  });
  const d = await service.discover({ provider: 'linear', secret: cred }, signal);
  const c = { provider: 'linear', account: d.account } as Connection;
  const read = () => service.read(c, d.credential!, signal, false);
  assert.equal((await read()).total, 2);
  other = true;
  await assert.rejects(read(), /changed/);
  other = false;
  loop = true;
  await assert.rejects(read(), /incomplete pages/);
});

test('HTTPS MCP uses the selected server, requires compatible read tools, pins definitions and returns JSON', async () => {
  const endpoint = 'https://sample.example.invalid/mcp';
  for (const url of [
    'http://example.invalid',
    'https://127.0.0.1',
    'https://abc.example.invalid/?key=value',
    'https://demo:user@example.invalid',
  ])
    assert.throws(() => destination(url));
  const get = { name: 'list_issues', inputSchema: schema, annotations: { readOnlyHint: true } };
  const write = { ...get, name: 'create_issue' };
  const original = mcpChoice(endpoint, get)!;
  assert.ok(original);
  assert.equal(mcpChoice(endpoint, write), undefined);
  assert.equal(mcpChoice(endpoint, { ...get, annotations: {} }), undefined);
  assert.equal(
    mcpChoice(endpoint, { ...get, annotations: { readOnlyHint: true, destructiveHint: true } }),
    undefined,
  );
  assert.notEqual(mcpChoice(endpoint, { ...get, description: 'other' })!.fingerprint, original.fingerprint);
  let calls = 0;
  const read = await withMcp(
    endpoint,
    cred,
    AbortSignal.timeout(4000),
    async (choices, call) => {
      assert.deepEqual(
        choices.map((c) => c.name),
        [get.name],
      );
      return call(choices[0], {});
    },
    async (url, init) => {
      assert.equal(String(url), endpoint);
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + cred);
      if (init?.method === 'GET') return new Response(null, { status: 405 });
      const body = JSON.parse(String(init?.body));
      if (body.method === 'server/discover') return new Response(null, { status: 400 });
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      const rpc = (result: unknown) => Response.json({ jsonrpc: '2.0', id: body.id, result });
      if (body.method === 'initialize')
        return rpc({
          protocolVersion: '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'sample', version: '1' },
        });
      if (body.method === 'tools/list') return rpc({ tools: [get, write] });
      assert.equal(body.method, 'tools/call');
      assert.equal(body.params.name, get.name);
      calls++;
      return rpc({ content: [{ type: 'text', text: JSON.stringify({ items }) }] });
    },
  );
  assert.equal(calls, 1);
  assert.deepEqual(read, { items });
});

test('the hub uses fixed filters for paged reads, stops partial counts and keeps the last good result', async (t) => {
  const { hub, adapter } = fixture(t);
  const { countTaskPages } = await import('../src/core/widget-sources/pages');
  const { taskCacheFailure, taskCacheSuccess } = await import('../src/core/widget-sources/tasks');
  const input = {
    type: 'object',
    properties: { team: { type: 'string' }, cursor: { type: 'string' } },
    required: ['team'],
  };
  adapter.discover = async () => ({
    provider: 'mcp',
    endpoint: 'https://example.invalid/api',
    choices: [
      {
        name: 'list_tasks',
        schema: input,
        description: 'Example',
        server: 'example.invalid',
        fingerprint: 'fixture-v1',
      },
    ],
  });
  const seen: unknown[] = [];
  let incomplete = false;
  adapter.count = async (_s, c, _key, _abort, binding) =>
    countTaskPages({ ...binding, args: c.args }, input, async (args) => {
      seen.push(args);
      if (!args.cursor) return { items: [items[0]], nextCursor: 'p2' };
      return { items: [items[1]], nextCursor: incomplete ? 'p2' : null };
    });
  const catalog = (await hub.request({ project, action: 'discover', draft: { provider: 'mcp' } })).catalog!;
  await hub.request({
    action: 'save',
    project,
    ticket: catalog.ticket,
    choice: 0,
    label: 'Team',
    args: { team: 'Blue' },
    grants: { manual: false, widgets: true, scheduled: true },
  });
  const tool = (await hub.inventory(project)).tools[0];
  const binding = {
    tool,
    args: {},
    rowsPath: 'items',
    scopePath: 'project',
    scopeValue: 'INBOX',
    idPath: 'id',
    statusPath: 'status',
    openValues: ['unread'],
    doneValues: ['read'],
  };
  const success = taskCacheSuccess('fixture', await hub.counts(project, binding, true), 1);
  assert.equal(success.counts?.total, 2);
  assert.deepEqual(seen, [{ team: 'Blue' }, { team: 'Blue', cursor: 'p2' }]);
  incomplete = true;
  await assert.rejects(hub.counts(project, binding, true), /failed/);
  const last = (await hub.request({ project, action: 'list' })).connections[0].last!;
  assert.equal(last.ok, false);
  assert.equal(last.use, 'scheduled');
  const stale = taskCacheFailure('fixture', success, last.error!, 2);
  assert.equal(stale.successAt, 1);
  assert.deepEqual(stale.counts, success.counts);
});

test('a changed project while saving drops the staged secret instead of copying access to another checkout', async (t) => {
  const { hub, discover, vault, projects, saved } = fixture(t);
  const catalog = (await discover()).catalog!;
  const original = vault.set;
  vault.set = async (id, value) => {
    if (value) projects[0].root += '-changed';
    return original(id, value);
  };
  await assert.rejects(
    hub.request({ project, action: 'save', ticket: catalog.ticket, choice: 0, label: 'Mailbox', grants }),
    /expired/,
  );
  assert.equal(saved.size, 0);
  assert.deepEqual((await hub.request({ project, action: 'list' })).connections, []);
});

test('a project remap during Keychain access cancels the read before any request reaches an adapter', async (t) => {
  const { hub, save, vault, projects, calls } = fixture(t);
  const connection = await save();
  const get = vault.get;
  vault.get = async (id) => {
    projects[0].root += '-moved';
    return get(id);
  };
  await assert.rejects(hub.request({ ...connection, action: 'read' }), /location changed/);
  assert.equal(calls(), 0);
});

test('project defaults persist without changing grants and remain scoped across a move or revocation',async t=>{
  const {hub,make,projects,save,calls}=fixture(t);
  const pick = (route:string)=>hub.request({project,action:'default',service:'gmail',route});
  const disabled=await save();
  await assert.rejects(pick(disabled.id));
  const mail=await save({...grants,widgets:true},'Team');
  await assert.rejects(hub.request({project,action:'default',service:'slack',route:mail.id}));
  await assert.rejects(hub.request({project:'grove',action:'default',service:'gmail',route:mail.id}));
  await assert.rejects(hub.request({project,action:'default',service:'__proto__' as never,route:'codex'}));
  assert.equal((await pick(mail.id)).defaults?.gmail,mail.id);
  assert.equal((await hub.inventory(project)).defaults?.gmail,mail.id);
  const restored=make();
  t.after(()=>restored.close());
  assert.equal((await restored.request({project,action:'list'})).defaults?.gmail,mail.id);
  assert.equal((await restored.request({project:'grove',action:'list'})).defaults,undefined);
  projects[0].root+='-moved';
  assert.equal((await hub.request({project,action:'list'})).defaults,undefined);
  projects[0].root=projects[0].root.slice(0,-6);
  const revoked=await hub.request({action:'update',...mail,grants});
  assert.equal(revoked.defaults?.gmail,mail.id);
  await assert.rejects(hub.activity(project,mail.id,{service:'gmail',days:1},0,undefined,signal));
  assert.equal((await pick('claude')).defaults?.gmail,'claude');
  assert.equal((await pick('')).defaults,undefined);
  assert.equal(calls(),0);
});
