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
import { validateJiraLookup } from '../follow/jira-directory';
import { cursorLoopBinary } from '../loops/providers';
import { parseMcpList } from '../tools';
import { CodexSourceError, hostTimeout, listOutput, withCodexTools, type CodexToolRequest } from './provider-rpc';
import { canonical, object, outputFields, supportedWidgetInput, validateWidgetArguments } from './provider-schema';
import { countTaskPages } from './pages';
import type { TaskBinding, TaskCounts } from './types';

export type WidgetHost = 'codex' | 'claude' | 'cursor' | 'hub';
export interface WidgetToolRef { provider: WidgetHost; server: string; tool: string; fingerprint: string }
export interface WidgetSourceTool extends WidgetToolRef {
  outputFields?:string[];
  service?: import('../tools-discovery').DetectedService;
  sourceServer?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  callable: boolean;
  reason?: string;
}
export interface WidgetInventory {
  connectedServers?:string[];
  defaults?: import('../tool-hub/defaults').ProjectDefaults;
  provider: WidgetHost;
  tools: WidgetSourceTool[];
  servers: string[];
  message?: string;
  complete?: boolean;
  /** Last completed discovery for the project widget picker, in epoch milliseconds. */
  checkedAt?: number;
}
const nativeName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,191}$/;

/** Both catalogs must also have an explicit read-only annotation. Keep the
 * existing checks for mutations and outbound operations on aggregation verbs. */
export function widgetReadName(name:string) {
  const words=name.replace(/([a-z0-9])([A-Z])/g,'$1_$2').replace(/[.-]|__+/g,'_');
  return looksReadOnly(words.replace(/(^|_)(?:count|aggregate)(?=_|$)/i,'$1read')) &&
    !/credential|password|private[_-]?key|secret|access[_-]?token/i.test(name);
}
const catalogOnly = (provider: WidgetHost) =>
  'Choose a connection to import a JSON result from ' + (provider === 'claude' ? 'Claude Code' : 'Cursor') + '. For live updates, use Codex or Tools hub.';

export function resolveHost(provider: WidgetHost, injected?: string) {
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
  else if (!widgetReadName(name) ||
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
  const fields=reason ? undefined : outputFields(tool.outputSchema);
  return { ...id, fingerprint, ...(fields && {outputFields:fields}), description: typeof tool.description === 'string' ? tool.description.slice(0, 500) : '',
    inputSchema: reason ? {} : schema, callable: !reason, ...(reason ? { reason } : {}) };
}

// Only the dedicated Jira adapter can request these descriptors. Widget and
// Inbox read inventories continue to reject writes and generic execute operations.
type Inspect = (server: Record<string, unknown>, tool: Record<string, unknown>) => void;
async function catalogPages(request: CodexToolRequest, threadId: string, serverName?: string, inspect?: Inspect) {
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
        inspect?.(server,tool);
        tools.push(sourceTool(server, tool, key));
      }
    }
    cursor = typeof page.nextCursor === 'string' && page.nextCursor.length > 0 ? page.nextCursor : undefined;
    if (cursor && (cursor.length > 4096 || seenCursors.has(cursor) || seenCursors.size >= 16)) throw new Error('Codex returned an incomplete tool catalog. Retry discovery.');
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  const message = starting ? 'Some Codex connections are still starting. Refresh in a moment.' :
    disconnected ? 'Some connections need attention in Codex. Check their sign-in and retry.' :
    !tools.some(t => t.callable) ? 'No supported read-only tools were available in this Codex workspace.' : undefined;
  return { starting, catalog: { provider: 'codex' as const, servers: [...servers], tools, complete: !starting, ...(message ? { message } : {}) } };
}

type CatalogClock = { now(): number; pause(ms: number, signal: AbortSignal): Promise<void> };
const catalogClock: CatalogClock = { now: Date.now, pause: async (ms, signal) => { await wait(ms, undefined, { signal }); } };
/** One bounded startup wait, on the same thread, leaving time for the approved read.
 * The clock is injectable for fixtures; it is never supplied by HTTP input. */
export async function codexInventory(request: CodexToolRequest, threadId: string, signal: AbortSignal, serverName?: string, inspect?: Inspect,
  clock: CatalogClock = catalogClock): Promise<WidgetInventory> {
  const until = clock.now() + 20_000;
  let page = await catalogPages(request, threadId, serverName, inspect);
  // Reopening the thread would reset its MCP handshakes.
  for (let attempt = 0; page.starting && clock.now() < until && attempt < 32; attempt++) {
    const delay = Math.min(attempt === 0 ? 300 : attempt === 1 ? 700 : 1500, until - clock.now());
    try { signal.throwIfAborted(); await clock.pause(delay, signal); signal.throwIfAborted(); }
    catch { throw new CodexSourceError('timeout', 'The source check was cancelled or timed out.'); }
    page = await catalogPages(request, threadId, serverName, inspect);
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
  return { provider:'cursor', servers, tools, message, complete: !incomplete };
}

/** Optional binary is for isolated protocol fixtures. Never bind it from HTTP input. */
export async function discoverWidgetTools(provider: WidgetHost, cwd: string, signal?: AbortSignal, fixtureBinary?: string): Promise<WidgetInventory> {
  if (!['codex','claude','cursor'].includes(provider)) throw new Error('Choose a supported tool host.');
  const binary = resolveHost(provider, fixtureBinary);
  const workspace = realpathSync(cwd);
  const deadline = hostTimeout(signal);
  if (provider === 'cursor') return cursorInventory(binary, workspace, deadline);
  if (provider === 'claude') {
    const result = await listOutput(binary, ['mcp','list'], workspace, deadline, 'claude');
    const rows = parseMcpList(result).filter(s => /^[\w. :()-]{1,192}$/.test(s.name));
    const servers = [...new Set(rows.map(s=>s.name))];
    return { provider, servers, connectedServers:rows.filter(s=>s.state==='connected').map(s=>s.name), tools: [], message: catalogOnly(provider) };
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
  visit: (read: (name: string, args: Record<string,unknown>) => Promise<unknown>, fingerprints: Record<string,string>,
    supports: (name: string, field: string) => boolean) => Promise<T>, optional:string[] = [], signal?: AbortSignal): Promise<T> {
  const deadline = hostTimeout(signal);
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
    }, fingerprints, (name, field) => {
      const tool = inventory.tools.find(t => t.server === 'codex_apps' && t.tool === name && t.callable);
      return names.includes(name) && object(tool?.inputSchema.properties) && Object.hasOwn(tool.inputSchema.properties, field);
    });
  });
}

// Keep the exact Codex session and identity used for discovery. The Jira
// adapter owns its closed set of operations, including any explicit edit.
export async function withJiraHost<T>(cwd:string, visit: (tools: Map<string, { schema:Record<string,unknown>; fingerprint:string }>,
  invoke:(name:string,args:Record<string,unknown>)=>Promise<unknown>)=>Promise<T>) {
  const signal = hostTimeout();
  return withCodexTools(resolveHost('codex'), realpathSync(cwd), signal, async (request,threadId) => {
    const tools = new Map<string, {schema:Record<string,unknown>; fingerprint:string}>();
    const inventory = await codexInventory(request,threadId,signal,'codex_apps',(server,tool) => {
      const name = String(tool.name);
      if (!['atlassian.searchJiraIssuesUsingJql','atlassian.getJiraIssue','atlassian.listJiraIssueComments','atlassian.executeRead',
        'atlassian.atlassianUserInfo','atlassian.getAccessibleAtlassianResources','atlassian.editJiraIssue'].includes(name)) return;
      tools.delete(name);
      const annotations = tool.annotations;
      const schema = tool.inputSchema;
      if (server.runtimeStatus !== 'connected' || server.authStatus === 'notLoggedIn' || server.toolsError ||
          !object(schema) || !supportedWidgetInput(schema) || !object(annotations) || annotations.destructiveHint === true ||
          annotations.readOnlyHint !== (name !== 'atlassian.editJiraIssue')) return;
      const fingerprint = sourceTool(server,tool,name).fingerprint ||
        createHash('sha256').update(canonical([server.name,server.pluginId,server.httpOrigin,server.serverInfo,tool])).digest('hex');
      tools.set(name,{schema,fingerprint});
    });
    for (const name of tools.keys()) if (!inventory.tools.some(t=>t.tool===name)) tools.delete(name);
    return visit(tools, async (name,args) => {
      const tool = tools.get(name);
      if (!tool) throw new Error('This Jira operation is unavailable in Codex.');
      if (name==='atlassian.executeRead') validateJiraLookup(args,tool.schema);
      const result = await request('mcpServer/tool/call',{threadId,server:'codex_apps',tool:name,arguments:args});
      if (result.isError) throw new Error('Jira rejected the request. Check the project and permissions.');
      // Edit responses can be acknowledgements only. The caller verifies the exact field with a separate read.
      if (name==='atlassian.editJiraIssue') return {};
      const resultData = toolPayload(result);
      if (object(resultData) && (resultData.error || resultData.errors || resultData.ok === false))
        throw new Error('Jira could not complete this request.');
      return object(resultData) && object(resultData.data) ? resultData.data : resultData;
    });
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
    if (!tool) throw new Error('The saved tool is unavailable. Check its connection and refresh the tool list.');
    if (!tool.callable) throw new Error(tool.reason);
    if (tool.fingerprint !== ref.fingerprint) throw new Error('The source changed. Refresh the tool list and review the fields again.');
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

/** Dedicated CI adapter. Keep the widget catalog's blanket block on "run" intact. */
export interface CheckTool {
  server: string;
  origin: string;
  tool: string;
  fingerprint: string;
  schema: Record<string, unknown>;
}

/** Only carry the status across the adapter boundary. Tool errors can contain private request data. */
export class CheckReadError extends Error {
  constructor(readonly status: number) {
    super('The repository connection rejected this read.');
  }
}
export async function withCodexChecks<T>(cwd: string, visit: (
  tools: CheckTool[], read: (tool: CheckTool, args: Record<string,unknown>) => Promise<unknown>
) => Promise<T>, fixtureBinary?: string): Promise<T> {
  const deadline = hostTimeout();
  return withCodexTools(resolveHost('codex', fixtureBinary), realpathSync(cwd), deadline, async (request, threadId) => {
    const options = new Map<string, CheckTool>();
    const inventory = await codexInventory(request, threadId, deadline, undefined, (server, tool) => {
      const name = String(tool.name);
      const key = server.name + '/' + name;
      options.delete(key);
      if (!/^(?:(?:gitlab[._])?(?:list_pipelines|list_project_pipelines|get_project|get_current_user|list_branches|list_merge_requests|get_merge_request|get_pipeline|list_work_items)|(?:github[._])?(?:actions_list|list_workflow_runs|fetch_commit_workflow_runs|get_repo|list_issues))$/.test(name)
        || server.runtimeStatus !== 'connected' || server.authStatus === 'notLoggedIn' || server.toolsError
        || !object(tool.annotations) || tool.annotations.readOnlyHint !== true || tool.annotations.destructiveHint === true
        || !object(tool.inputSchema) || !supportedWidgetInput(tool.inputSchema)) return;
      const origin = typeof server.httpOrigin === 'string' ? server.httpOrigin : '';
      const fingerprint = createHash('sha256').update(canonical([server.name,server.pluginId,origin,tool])).digest('hex');
      options.set(key, {server:String(server.name),origin,tool:name,fingerprint,schema:tool.inputSchema});
    });
    const tools = [...options.values()].filter(t => inventory.tools.some(x => x.server===t.server && x.tool===t.tool));
    return visit(tools, async (tool, args) => {
      if (!tools.includes(tool) || (tool.tool.endsWith('actions_list') && args.method !== 'list_workflow_runs'))
        throw new Error('Choose a current pipeline reader.');
      validateWidgetArguments(args,tool.schema);
      const result = await request('mcpServer/tool/call', {threadId,server:tool.server,tool:tool.tool,arguments:args});
      const payload = result.structuredContent;
      if (object(payload) && (result.isError || payload.error || payload.errors || payload.ok === false)) {
        const status = object(payload.error_data) ? payload.error_data.status : payload.status ?? payload.error_code;
        if (/^(401|403|404|429)$/.test(String(status))) throw new CheckReadError(Number(status));
        throw new Error('The repository connection rejected this read.');
      }
      return toolPayload(result);
    });
  });
}
