// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { claudeBinary, codexBinary } from '../agent/cli';
import { looksReadOnly } from '../follow/claude';
import { cursorLoopBinary } from '../loops/providers';
import { parseMcpList } from '../tools';
import { hostTimeout, listOutput, withCodexTools, type CodexToolRequest } from './provider-rpc';
import { canonical, object, supportedWidgetInput, validateWidgetArguments } from './provider-schema';
import { countTaskPages } from './pages';
import type { TaskBinding, TaskCounts } from './types';

export type WidgetHost = 'codex' | 'claude' | 'cursor' | 'hub';
export interface WidgetToolRef { provider: WidgetHost; server: string; tool: string; fingerprint: string }
export interface WidgetSourceTool extends WidgetToolRef {
  description: string;
  inputSchema: Record<string, unknown>;
  callable: boolean;
  reason?: string;
}
export interface WidgetInventory { provider: WidgetHost; tools: WidgetSourceTool[]; servers: string[]; message?: string }
const nativeName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,191}$/;
const catalogOnly = (provider: WidgetHost) =>
  (provider === 'claude' ? 'Claude Code' : 'Cursor') + ' can list connections here. For a live tracker, connect the same source in Codex or use a direct integration.';

function resolveHost(provider: WidgetHost, injected?: string) {
  const binary = injected ?? (provider === 'claude' ? claudeBinary() : provider === 'cursor' ? cursorLoopBinary() : codexBinary());
  if (!binary) throw new Error('The selected host CLI was not found. Check its path in Settings.');
  // Scratch data must never launch a real user's CLI or contact a configured account.
  if (productEnv('NO_SECRETS') === '1') {
    let scratch = false;
    try {
      const actual = realpathSync(binary);
      scratch = [realpathSync(tmpdir()), realpathSync('/tmp')].some(root => actual.startsWith(root + path.sep));
    } catch { /* no runnable scratch host */ }
    if (!scratch) throw new Error('Live host connections are disabled in this scratch workspace.');
  }
  return binary;
}

function sourceTool(server: Record<string, unknown>, tool: Record<string, unknown>, name: string): WidgetSourceTool {
  const schema = object(tool.inputSchema) ? tool.inputSchema : {};
  const annotations = object(tool.annotations) ? tool.annotations : {};
  const id = { provider: 'codex' as const, server: String(server.name), tool: name };
  const identity = [id, server.pluginId, server.httpOrigin, object(server.serverInfo) ? server.serverInfo.name : null,
    schema, tool.outputSchema, annotations, tool.description];
  let reason: string | undefined;
  if (server.runtimeStatus !== 'connected' || server.authStatus === 'notLoggedIn' || server.toolsError) reason = 'Check this connection in Codex and retry.';
  else if (!looksReadOnly(name.replace(/\.|__+/g, '_')) || /credential|password|private[_-]?key|secret|access[_-]?token/i.test(name) ||
      annotations.readOnlyHint !== true || annotations.destructiveHint === true)
    reason = 'This tool does not declare a supported read-only operation.';
  else if (!supportedWidgetInput(schema)) reason = 'This tool uses inputs the widget cannot safely validate.';
  // Never serialize a rejected tool's arbitrary schema. One unsupported description
  // must not block the other services on the same host.
  let fingerprint = '';
  if (!reason) {
    try { fingerprint = createHash('sha256').update(canonical(identity)).digest('hex'); }
    catch { reason = 'This tool description exceeds the supported nesting limit.'; }
  }
  return { ...id, fingerprint, description: typeof tool.description === 'string' ? tool.description.slice(0, 500) : '',
    inputSchema: reason ? {} : schema, callable: !reason, ...(reason ? { reason } : {}) };
}

async function catalogPages(request: CodexToolRequest, threadId: string, serverName?: string) {
  const tools: WidgetSourceTool[] = [];
  const servers = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let disconnected = false;
  let starting = false;
  do {
    const page = await request('mcpServerStatus/list', { threadId, limit: 32, detail: 'toolsAndAuthOnly',
      ...(cursor ? { cursor } : {}), ...(serverName ? { serverName } : {}) });
    if (!Array.isArray(page.data) || page.data.length > 128) throw new Error('Codex returned an unreadable tool catalog.');
    for (const server of page.data) {
      if (!object(server) || typeof server.name !== 'string' || !nativeName.test(server.name) || serverName && server.name !== serverName) continue;
      if (servers.has(server.name)) throw new Error('Codex returned an ambiguous server name. Refresh the catalog.');
      servers.add(server.name);
      if (server.runtimeStatus === 'starting' || server.runtimeStatus === 'notStarted') starting = true;
      if (server.runtimeStatus !== 'connected' || server.authStatus === 'notLoggedIn' || server.toolsError) disconnected = true;
      if (!object(server.tools)) continue;
      for (const [key, tool] of Object.entries(server.tools)) {
        if (tools.length >= 2000) throw new Error('This catalog is too large for a widget. Narrow the host connections.');
        if (!object(tool) || key !== tool.name || !nativeName.test(key)) continue;
        tools.push(sourceTool(server, tool, key));
      }
    }
    cursor = typeof page.nextCursor === 'string' && page.nextCursor.length > 0 ? page.nextCursor : undefined;
    if (cursor && (cursor.length > 4096 || seenCursors.has(cursor) || seenCursors.size >= 16)) throw new Error('Codex returned an incomplete tool catalog. Retry discovery.');
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  const message = disconnected ? 'Some connections are still starting or need attention in Codex. Refresh after checking them.' :
    !tools.some(t => t.callable) ? 'No supported read-only tools were available in this Codex workspace.' : undefined;
  return { starting, catalog: { provider: 'codex' as const, servers: [...servers], tools, ...(message ? { message } : {}) } };
}

async function codexInventory(request: CodexToolRequest, threadId: string, signal: AbortSignal, serverName?: string): Promise<WidgetInventory> {
  let page = await catalogPages(request, threadId, serverName);
  // Reopening the thread would reset its MCP handshakes.
  for (const delay of [300, 700, 1500]) {
    if (!page.starting) break;
    try { await wait(delay, undefined, { signal }); } catch { throw new Error('The source check was cancelled or timed out.'); }
    page = await catalogPages(request, threadId, serverName);
  }
  return page.catalog;
}

async function cursorInventory(binary: string, cwd: string, signal: AbortSignal): Promise<WidgetInventory> {
  const output = await listOutput(binary, ['mcp', 'list'], cwd, signal);
  const servers: string[] = [];
  const ready: string[] = [];
  for (const line of output.split('\n')) {
    const entry = /^\s*([\w][\w .()-]{0,191}?):\s+(ready|disabled|requires_authentication|loading|not loaded \(needs approval\)|error:.*)(?:\s+\([^\r\n]*\))?\s*$/.exec(line);
    if (entry && !servers.includes(entry[1])) {
      servers.push(entry[1]);
      if (entry[2] === 'ready') ready.push(entry[1]);
    }
  }
  const tools: WidgetSourceTool[] = [];
  const guidance = catalogOnly('cursor');
  let incomplete = ready.length > 16;
  for (const server of ready.slice(0, 16)) {
    let out: string;
    try {
      out = await listOutput(binary, ['mcp','list-tools',server], cwd, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      incomplete = true;
      continue;
    }
    for (const line of out.split('\n')) {
      const match = /^\s*-\s+([\w.-]+)\s*\([^()]*\)\s*$/.exec(line);
      if (!match || !nativeName.test(match[1])) continue;
      if (tools.length >= 2000) { incomplete = true; break; }
      tools.push({ provider:'cursor', server, tool: match[1], fingerprint: '', description:'', inputSchema:{}, callable:false, reason:guidance });
    }
  }
  const message = incomplete ? 'Some Cursor tools could not be listed. ' + guidance : guidance;
  return { provider:'cursor', servers, tools, message };
}

/** Optional binary is for isolated protocol fixtures. Never bind it from HTTP input. */
export async function discoverWidgetTools(provider: WidgetHost, cwd: string, signal?: AbortSignal, fixtureBinary?: string): Promise<WidgetInventory> {
  if (!['codex','claude','cursor'].includes(provider)) throw new Error('Choose a supported tool host.');
  const binary = resolveHost(provider, fixtureBinary);
  const workspace = realpathSync(cwd);
  const deadline = hostTimeout(signal);
  if (provider === 'cursor') return cursorInventory(binary, workspace, deadline);
  if (provider === 'claude') {
    const result = await listOutput(binary, ['mcp','list'], workspace, deadline);
    const servers = parseMcpList(result).map(s => s.name).filter(s => /^[\w. :()-]{1,192}$/.test(s));
    return { provider, servers: [...new Set(servers)], tools: [], message: catalogOnly(provider) };
  }
  return withCodexTools(binary, workspace, deadline, (request, id) => codexInventory(request, id, deadline));
}

function toolPayload(result: Record<string, unknown>) {
  if (result.isError) throw new Error('The source reported a tool error. Check the filters and connection.');
  let payload: unknown = result.structuredContent;
  if (payload === undefined || payload === null) {
    const text = Array.isArray(result.content) && result.content.length === 1 && result.content[0]?.type === 'text' && result.content[0].text;
    if (typeof text !== 'string') throw new Error('The source must return a single structured JSON result.');
    try { payload = JSON.parse(text); } catch { throw new Error('The source returned text instead of structured JSON.'); }
  }
  if (!object(payload) && !Array.isArray(payload)) throw new Error('The source must return structured rows.');
  const bytes = Buffer.byteLength(canonical(payload));
  if (bytes > 1024 * 1024) throw new Error('The source returned too much data. Narrow the filters.');
  return payload;
}

/** Read a bounded group of named operations in the same project and host session.
 * The caller provides the allowlist. No renderer-supplied method names or raw RPC. */
export async function withInboxReads<T>(cwd: string, names: string[], pins: Record<string,string> | undefined,
  visit: (read: (name: string, args: Record<string,unknown>) => Promise<unknown>, fingerprints: Record<string,string>) => Promise<T>, optional:string[] = []): Promise<T> {
  const deadline = hostTimeout();
  return withCodexTools(resolveHost('codex'), realpathSync(cwd), deadline, async (request, threadId) => {
    const inventory = await codexInventory(request, threadId, deadline, 'codex_apps');
    const fingerprints: Record<string,string> = {};
    for (const name of names) {
      const tool = inventory.tools.find(t => t.server === 'codex_apps' && t.tool === name && t.callable);
      if (!tool) throw new Error('This read is unavailable in Codex. Check the connector in this project and retry.');
      if (pins && pins[name] !== tool.fingerprint) throw new Error('The Codex connector changed. Edit the source and preview it again.');
      fingerprints[name] = tool.fingerprint;
    }
    // Record optional detail tools during a preview, without calling them or
    // requiring extra access to follow a channel or mailbox.
    for (const name of optional) {
      const tool = inventory.tools.find(t => t.server === 'codex_apps' && t.tool === name && t.callable);
      if (tool) fingerprints[name] = tool.fingerprint;
    }
    return visit(async (name,args) => {
      if (!names.includes(name)) throw new Error('Choose this read first.');
      const tool = inventory.tools.find(t => t.server === 'codex_apps' && t.tool === name && t.callable)!;
      // Without this option newer Slack hosts return a human-readable thread
      // with no reliable per-reply identity. Older hosts can return rows directly.
      if (name === 'slack.slack_read_thread' && object(tool.inputSchema.properties) &&
          object(tool.inputSchema.properties.include_structured_content))
        args = { ...args, include_structured_content: true };
      validateWidgetArguments(args,tool.inputSchema);
      const result = await request('mcpServer/tool/call', { threadId, server:tool.server, tool:name, arguments:args });
      if (result.isError) {
        if (name==='slack.slack_read_thread') throw new Error('Could not read replies. Check channel access or open this conversation in Slack.');
        if (name==='slack.slack_read_channel') throw new Error('Codex could not read this channel. Check the selected workspace, channel membership and history permission.');
        if (name.startsWith('gmail.')) throw new Error('Codex could not read Gmail. Check the mailbox connection and access for these filters.');
        if (name.startsWith('atlassian.')) throw new Error('Codex could not read Jira. Check the site, project key and issue access.');
      }
      return toolPayload(result);
    }, fingerprints);
  });
}

type ReadPage = (args: Record<string, unknown>) => Promise<unknown>;

/** Pin the exact tool, schema and deadline for every page on one host connection. */
async function withReviewedTool<T>(ref: WidgetToolRef, cwd: string, signal: AbortSignal | undefined,
  fixtureBinary: string | undefined, visit: (schema: Record<string, unknown>, read: ReadPage) => Promise<T>): Promise<T> {
  if (!ref || ref.provider !== 'codex') throw new Error('This host cannot return verified tool results for a live widget.');
  if (typeof ref.server !== 'string' || !nativeName.test(ref.server) || typeof ref.tool !== 'string' || !nativeName.test(ref.tool) ||
      typeof ref.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(ref.fingerprint)) throw new Error('Select the tool again to verify its identity.');
  const binary = resolveHost(ref.provider, fixtureBinary);
  const deadline = hostTimeout(signal);
  return withCodexTools(binary, realpathSync(cwd), deadline, async (request, threadId) => {
    const inventory = await codexInventory(request, threadId, deadline, ref.server);
    const tool = inventory.tools.find(t => t.server === ref.server && t.tool === ref.tool);
    if (!tool) throw new Error('The saved tool is unavailable. Check its host connection.');
    if (!tool.callable) throw new Error(tool.reason);
    if (tool.fingerprint !== ref.fingerprint) throw new Error('The source changed. Select the tool again and review its fields.');
    return visit(tool.inputSchema, async args => {
      validateWidgetArguments(args, tool.inputSchema);
      const result = await request('mcpServer/tool/call', { threadId, server: tool.server, tool: tool.tool, arguments: args });
      return toolPayload(result);
    });
  });
}

export function callWidgetTool(ref: WidgetToolRef, args: Record<string, unknown>, cwd: string, signal?: AbortSignal, fixtureBinary?: string): Promise<unknown> {
  return withReviewedTool(ref, cwd, signal, fixtureBinary, (_schema, read) => read(args));
}

export async function readWidgetTaskCounts(binding: TaskBinding, cwd: string, signal?: AbortSignal, fixtureBinary?: string): Promise<TaskCounts> {
  if (binding.mode === 'snapshot') throw new Error('Import a new tool result to refresh this snapshot.');
  return withReviewedTool(binding.tool, cwd, signal, fixtureBinary, (schema, read) => countTaskPages(binding, schema, read));
}
