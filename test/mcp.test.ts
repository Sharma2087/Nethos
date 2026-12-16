// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PROTOCOLS, TOOLS, answer, callerThread, toolsFor } from '../src/cli/mcp';
import { NOT_RUNNING, NotRunning, RecordFailure } from '../src/cli/client';
import { TOOL_MAX } from '../src/cli/render';

const NOW = Date.UTC(2026, 10, 15, 12);
const thread = (i: number) => ({ id: `codex:thread-${String(i).padStart(4, '0')}`, tool: 'codex', kind: 'main', title: `A fairly long thread title number ${i} about the importer and its many tests`, branch: 'feature/x', phase: 'working', updatedAt: NOW, live: true });
const context = { v: 1, at: NOW, project: { id: 'p', name: 'Alpha' }, cwd: '/w', branch: 'feature/x', base: 'main', ahead: 1, behind: 0, others: Array.from({ length: 40 }, (_, i) => thread(i)), overlaps: [], landed: { count: 0, newest: [] }, decisions: [], notes: [], messages: [] };

test('tool server: every tool says whether it reads or writes, and the worker scope sees one project', () => {
  for (const t of TOOLS) {
    assert.equal(typeof t.annotations.readOnlyHint, 'boolean', t.name);
    assert.equal(t.annotations.openWorldHint, false, `${t.name} reaches nothing outside this machine`);
    // Codex refuses, unattended, a write tool that does not say it is safe.
    if (!t.annotations.readOnlyHint) assert.deepEqual(t.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: !['inbox', 'my_context'].includes(t.name), openWorldHint: false }, t.name);
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.description.length > 20 && t.description.length < 400, t.name);
  }
  assert.deepEqual(toolsFor('worker').map((t) => t.name), ['my_context', 'inbox', 'who_is_on', 'overlaps', 'is_ready', 'decisions', 'what_landed', 'claim', 'note', 'report', 'loop_status']);
  assert.deepEqual(toolsFor('manager').map((t) => t.name).slice(-3), ['needs_me', 'portfolio', 'track']);
  assert.ok(toolsFor('worker').every((t) => !('manager' in t)));
});

test('tool server: who is calling', () => {
  const none = { CLAUDE_CODE_SESSION_ID: undefined };
  assert.equal(callerThread('codex-mcp-client', { 'x-codex-turn-metadata': { thread_id: 'thr_0123456789' } }, none, 1), 'codex:thr_0123456789');
  assert.equal(callerThread('codex-mcp-client', { threadId: 'thr_abcdef01' }, none, 1), 'codex:thr_abcdef01');
  assert.equal(callerThread('claude-code', { 'claudecode/toolUseId': 'x' }, { CLAUDE_CODE_SESSION_ID: '11111111-2222-4333-8444-555555555555' }, 1), 'claude:11111111-2222-4333-8444-555555555555');
  // A Codex client never borrows a Claude id left in the environment, and nonsense is not an id.
  assert.equal(callerThread('codex-mcp-client', {}, { CLAUDE_CODE_SESSION_ID: '11111111-2222-4333-8444-555555555555' }, 1), undefined);
  assert.equal(callerThread('claude-code', {}, { CLAUDE_CODE_SESSION_ID: 'bad id; rm -rf' }, 1), undefined);
  assert.equal(callerThread('cursor-vscode', { threadId: 'abcdef0123' }, none, 1), undefined);
});

test('tool server: the protocol, in process', async () => {
  const asked: { method: string; what: string; params?: unknown; body?: unknown }[] = [];
  const ask = async (method: 'GET' | 'POST', what: string, params?: unknown, body?: unknown): Promise<any> => {
    asked.push({ method, what, params, body });
    if (what === 'context') return context;
    if (what === 'claim') return { claimed: ['src/a.ts'], refused: [], branch: 'feature/x', others: [{ branch: 'fix/y', threads: ['claude:other001'], tools: ['claude'], files: [{ path: 'src/a.ts', state: 'uncommitted' }] }] };
    if (what === 'landed') throw new NotRunning();
    if (what === 'decisions') throw new RecordFailure(404, 'no-project', 'Nethos tracks no project for /w.');
    if (what === 'note') throw new RecordFailure(400, 'bad-request', 'A note needs some text.');
    return {};
  };
  const state: { scope: 'worker'; version: string; cwd: string; client?: string } = { scope: 'worker', version: '9.9.9', cwd: '/w' };
  const rpc = (id: number | undefined, method: string, params?: Record<string, unknown>) => answer({ jsonrpc: '2.0', id, method, params }, state, ask) as Promise<any>;

  // Claude Code tries the newest revision first; "method not found" sends it back to initialize.
  assert.deepEqual((await rpc(0, 'server/discover', { protocolVersion: '2026-07-28' })).error.code, -32601);
  for (const v of PROTOCOLS) assert.equal((await rpc(1, 'initialize', { protocolVersion: v, clientInfo: { name: 'codex-mcp-client' } })).result.protocolVersion, v);
  const init = await rpc(1, 'initialize', { protocolVersion: '2099-01-01', clientInfo: { name: 'codex-mcp-client' } });
  assert.deepEqual([init.result.protocolVersion, init.result.serverInfo.name, init.result.serverInfo.version, Object.keys(init.result.capabilities)], ['2025-11-25', 'nethos', '9.9.9', ['tools']]);
  assert.equal(await rpc(undefined, 'notifications/initialized'), undefined, 'a notification gets no reply');
  assert.deepEqual((await rpc(2, 'ping')).result, {});
  assert.equal((await rpc(3, 'tools/list')).result.tools.length, 11);

  // A long answer is cut to the cap and says so.
  const big = await rpc(4, 'tools/call', { name: 'my_context', arguments: {}, _meta: { 'x-codex-turn-metadata': { thread_id: 'thr_0123456789' } } });
  assert.equal(big.result.isError, false);
  assert.ok(big.result.content[0].text.length <= TOOL_MAX);
  assert.match(big.result.content[0].text, /^Project Alpha, branch feature\/x/);
  assert.match(big.result.content[0].text, /\[cut: more than fits here/);
  assert.deepEqual(asked.at(-1), { method: 'GET', what: 'context', params: { cwd: '/w', thread: 'codex:thr_0123456789' }, body: undefined });

  // A write goes out with the folder and the caller, and comes back naming who else is there.
  const claim = await rpc(5, 'tools/call', { name: 'claim', arguments: { files: ['src/a.ts'], intent: 'add retry' }, _meta: { threadId: 'thr_abcdef01' } });
  assert.match(claim.result.content[0].text, /Others already have these files in flight:\n- fix\/y \(claude\) claude:other001: src\/a\.ts \[uncommitted\]/);
  assert.deepEqual(asked.at(-1)?.body, { cwd: '/w', thread: 'codex:thr_abcdef01', files: ['src/a.ts'], intent: 'add retry' });

  // Not running, and a folder outside any project, are ordinary answers: the agent carries on.
  const off = await rpc(6, 'tools/call', { name: 'what_landed', arguments: {} });
  assert.deepEqual([off.result.content[0].text, off.result.isError], [NOT_RUNNING, false]);
  const nowhere = await rpc(7, 'tools/call', { name: 'decisions', arguments: { about: 'retry' } });
  assert.deepEqual([nowhere.result.content[0].text, nowhere.result.isError], ['Nethos tracks no project for /w.', false]);
  // A request the record refuses is an error the model can read and correct.
  const bad = await rpc(8, 'tools/call', { name: 'note', arguments: { kind: 'handoff', text: '' } });
  assert.deepEqual([bad.result.content[0].text, bad.result.isError], ['A note needs some text.', true]);
  // The manager's tools do not exist for a worker.
  const hidden = await rpc(9, 'tools/call', { name: 'track', arguments: { project: 'Alpha' } });
  assert.deepEqual([hidden.result.content[0].text, hidden.result.isError], ['No tool named track.', true]);
  assert.equal((await rpc(10, 'resources/list')).error.code, -32601);
});

test('tool server: the real process speaks only protocol on stdout, and asks the running app with the record token', async () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-mcp-')));
  const data = path.join(tmp, 'data');
  const work = path.join(tmp, 'work');
  mkdirSync(data);
  mkdirSync(work);
  // Bundled here the way scripts/build.mjs does it, so the test does not depend on a build having run.
  const esbuild = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as typeof import('esbuild');
  const cli = path.join(tmp, 'cli.cjs');
  esbuild.buildSync({ entryPoints: [path.join(process.cwd(), 'src/cli/index.ts')], bundle: true, platform: 'node', target: 'node20', format: 'cjs', outfile: cli, logLevel: 'silent' });

  const seen: { url: string; token: unknown; via: unknown; body: string }[] = [];
  let waiting = [{ id: 'msg1', at: NOW, text: 'Please check the parser before continuing.\nKeep the line breaks.' }];
  const stub = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', token: req.headers['x-nethos-token'], via: req.headers['x-nethos-via'], body });
      res.writeHead(200, { 'content-type': 'application/json' });
      const inbox = req.url?.startsWith('/api/record/inbox');
      const messages = waiting;
      if (inbox) waiting = [];
      res.end(JSON.stringify(inbox ? { messages } : req.url?.startsWith('/api/record/context') ? context : { message: 'Recorded as a handoff note on feature/x. Other agents see it marked as unverified.' }));
    });
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  const port = (stub.address() as { port: number }).port;
  writeFileSync(path.join(data, 'run.json'), JSON.stringify({ pid: process.pid, port, recordToken: 'rec-token-123456', startedAt: NOW, version: 'test' }));

  // A bare environment with its own home: nothing of this machine's agents is read.
  const child = spawn(process.execPath, [cli, 'mcp'], { cwd: work, env: { HOME: tmp, PATH: process.env.PATH ?? '', NETHOS_DATA: data, CLAUDE_CODE_SESSION_ID: '11111111-2222-4333-8444-555555555555', CLAUDE_CODE_MESSAGING_TOKEN: 'must-never-leave' } });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const lines = [
    { jsonrpc: '2.0', id: 0, method: 'server/discover', params: { protocolVersion: '2026-07-28' } },
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: 'x' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'my_context', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'note', arguments: { kind: 'handoff', text: 'Stopped after the parser; tests next.' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'inbox', arguments: {} } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'inbox', arguments: {} } },
  ];
  child.stdin.end(lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot json\n');
  const code = await new Promise<number | null>((r) => child.on('close', r));
  stub.close();

  assert.equal(code, 0, err);
  const replies = out.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(replies.map((r) => r.id), [0, 1, 2, 3, 4, 5, 6, null], 'one reply per request, in order, and nothing else on stdout');
  assert.equal(replies[0].error.code, -32601);
  assert.equal(replies[1].result.protocolVersion, '2025-11-25');
  assert.ok(replies[2].result.tools.every((t: { annotations?: object }) => t.annotations));
  assert.ok(replies[3].result.content[0].text.length <= TOOL_MAX);
  assert.match(replies[4].result.content[0].text, /^Recorded as a handoff note/);
  assert.match(replies[5].result.content[0].text, /^Message from the person, left in Nethos/);
  assert.match(replies[5].result.content[0].text, /parser before continuing.\nKeep the line breaks./);
  assert.equal(replies[6].result.content[0].text, 'No message is waiting for this thread.');
  assert.equal(replies[7].error.code, -32700);

  assert.equal(seen.length, 4);
  assert.ok(seen.slice(2).every((s) => new URL(s.url, 'http://x').pathname === '/api/record/inbox'));
  assert.ok(seen.every((s) => s.token === 'rec-token-123456' && s.via === 'mcp'));
  const asked = new URL(seen[0].url, 'http://x');
  assert.deepEqual([asked.pathname, asked.searchParams.get('cwd'), asked.searchParams.get('thread')], ['/api/record/context', work, 'claude:11111111-2222-4333-8444-555555555555']);
  assert.deepEqual(JSON.parse(seen[1].body), { cwd: work, thread: 'claude:11111111-2222-4333-8444-555555555555', kind: 'handoff', text: 'Stopped after the parser; tests next.' });
  assert.ok(!JSON.stringify(seen).includes('must-never-leave') && !out.includes('must-never-leave'), 'the messaging token goes nowhere');
});


test('tool protocol preserves complete messages beyond the ordinary result cap', async () => {
  const text = 'First line\n' + 'x'.repeat(1989);
  const messages = [{ id: 'msg-long', at: NOW, text }];
  const state = { scope: 'worker' as const, version: 'test', cwd: '/w', client: 'codex' };
  for (const name of ['my_context', 'inbox']) {
    const reply: any = await answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }, state, async () => ({ ...context, messages }) as any);
    const result = reply.result.content[0].text;
    assert.ok(result.startsWith('Message from the person'));
    assert.ok(result.includes(text), name);
    assert.ok(result.length > TOOL_MAX, 'the label must not cost the message its ending');
    if (name === 'my_context') assert.match(result, /Briefing omitted/);
  }
});
