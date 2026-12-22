// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import { recordedClient } from './recorded-client';
import { existsSync, promises as fsp, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Session } from '../types';
import { HOME, parseJsonLines, readHeadTail } from '../util';
import { claudeWindow as claudeModelWindow } from '../models';

/**
 * What a thread's context looks like from outside it: how full its context window is, what it is
 * running in, and which MCP servers it has. Everything here is read from the tool's own files
 * (the transcript's token counts and tool listings), never asked of a model.
 *
 * These are internal formats, so every field is optional: a part that cannot be read is left
 * out and the window says so, instead of showing a guess.
 */
export interface McpInSession {
  server: string;
  /** The name its tool gives it, when the server is known only by an id (a claude.ai connector). */
  label?: string;
  /** Tools this session was given from the server, where the tool lists them. */
  tools?: number;
  /** Times the thread called one of its tools, in the part of the transcript that was read. */
  calls: number;
  /** listed: its tools are available. used: only calls were seen. The rest are as the tool reports them. */
  state: 'listed' | 'used' | 'needs-sign-in' | 'failed' | 'pending';
}

export interface ThreadContext {
  /** Tokens in the thread's context at its last request. */
  used?: number;
  /** The window those tokens count against. */
  window?: number;
  /** reported: the tool wrote it down. model: known for this model. observed: it has already held more than the usual size. assumed: the tool's usual size. */
  windowFrom?: 'reported' | 'model' | 'observed' | 'assumed';
  /** 0 to 100. From used and window, or as the tool reports it (Cursor). */
  percent?: number;
  /** Tokens in its last reply. */
  lastOutput?: number;
  /** Tokens the whole session has spent, where the tool keeps a running total. */
  sessionTokens?: number;
  /** Times earlier messages were summarised to make room, in the part that was read. */
  compactions?: number;
  /** When the request these numbers come from was made. */
  at?: number;
  runner: {
    tool: string;
    /** "Claude Code", "Codex", "Cursor". */
    name: string;
    /** Where it was started: "desktop app", "terminal", "a script". */
    app?: string;
    version?: string;
    model?: string;
    effort?: string;
    /** How much it may do unasked, in the tool's own words (Codex: sandbox and approvals; Cursor: mode). */
    permissions?: string;
  };
  /** MCP servers this session has or has called. */
  session: McpInSession[];
  /** Calls to the tool's own built-in tools, in the part that was read. */
  builtinCalls?: number;
  /** MCP servers set up in the tool itself (names only), and where that list was read. */
  configured?: string[];
  configuredFrom?: string;
  /** How much of the transcript these numbers rest on, in plain words. */
  coverage: string;
}

const MB = 1 << 20;
const NAME: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const SERVER = /^[\w.@ -]{1,80}$/;

function percentOf(used?: number, window?: number): number | undefined {
  return finite(used) && finite(window) && window > 0 ? Math.min(100, Math.round((used / window) * 1000) / 10) : undefined;
}

/** Start with listed servers, then add what was called; a server only called was listed before the part read. */
function mcpList(listed: Map<string, number>, calls: Map<string, number>, states: Map<string, McpInSession['state']>): McpInSession[] {
  const names = new Set([...listed.keys(), ...calls.keys(), ...states.keys()]);
  return [...names]
    .filter((n) => SERVER.test(n))
    .map((server) => ({ server, ...(listed.get(server) ? { tools: listed.get(server) } : {}), calls: calls.get(server) ?? 0, state: states.get(server) ?? (listed.has(server) ? ('listed' as const) : ('used' as const)) }))
    .sort((a, b) => b.calls - a.calls || a.server.localeCompare(b.server))
    .slice(0, 60);
}

const bump = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const names = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : typeof (x as { name?: unknown })?.name === 'string' ? (x as { name: string }).name : '')).filter(Boolean) : []);

// ---- Claude Code ----


/**
 * Claude Code does not write the window size down. It is known for the models in the catalog;
 * otherwise a thread already holding more than 200K must have the 1M window, and the rest are
 * taken to have the usual 200K, which the window says is assumed.
 */
export function claudeWindow(model: string | undefined, used: number | undefined): Pick<ThreadContext, 'window' | 'windowFrom'> {
  const known = model ? claudeModelWindow(model, false)?.maxTokens : undefined;
  if (known && (!finite(used) || used <= known)) return { window: known, windowFrom: 'model' };
  if (finite(used) && used > 200_000) return { window: 1_000_000, windowFrom: 'observed' };
  return { window: 200_000, windowFrom: 'assumed' };
}

/**
 * From a Claude Code transcript's records, oldest first. The context in use is what the last
 * request sent: fresh input plus what was read from and written to the cache. Subagents' records
 * are skipped; they have a context of their own.
 */
export function claudeContext(recs: Record<string, unknown>[], s: Pick<Session, 'tool' | 'model' | 'effort' | 'meta'>, coverage: string): ThreadContext {
  const listed = new Map<string, Set<string>>();
  const calls = new Map<string, number>();
  const states = new Map<string, McpInSession['state']>();
  let used: number | undefined;
  let lastOutput: number | undefined;
  let at: number | undefined;
  let model: string | undefined;
  let compactions = 0;
  let builtin = 0;
  let version: string | undefined;
  for (const r of recs) {
    if (r.isSidechain === true) continue;
    if (typeof r.version === 'string' && /^[\w.+-]{1,40}$/.test(r.version)) version = r.version;
    if (r.isCompactSummary === true) compactions++;
    if (r.type === 'attachment') {
      const a = (r.attachment ?? {}) as Record<string, unknown>;
      if (a.type === 'deferred_tools_delta') {
        for (const n of names(a.addedNames).concat(names(a.readdedNames))) {
          const m = /^mcp__(.+?)__(.+)$/.exec(n);
          if (m) (listed.get(m[1]) ?? listed.set(m[1], new Set()).get(m[1])!).add(m[2]);
        }
        for (const n of names(a.removedNames)) {
          const m = /^mcp__(.+?)__(.+)$/.exec(n);
          const set = m && listed.get(m[1]);
          if (!m || !set) continue;
          set.delete(m[2]);
          // Its last tool went: the server is no longer part of this session.
          if (!set.size) listed.delete(m[1]);
        }
        // The newest listing says which servers are waiting, signed out or broken right now.
        for (const [k, v] of [...states]) if (v !== 'used') states.delete(k);
        for (const n of names(a.pendingMcpServers)) states.set(n, 'pending');
        for (const n of names(a.needsAuthMcpServers)) states.set(n, 'needs-sign-in');
        for (const n of names(a.failedMcpServers)) states.set(n, 'failed');
      } else if (a.type === 'mcp_instructions_delta') {
        for (const n of names(a.addedNames)) if (!listed.has(n)) listed.set(n, new Set());
      }
      continue;
    }
    if (r.type !== 'assistant') continue;
    const msg = (r.message ?? {}) as { model?: string; usage?: Record<string, unknown>; content?: unknown };
    for (const b of Array.isArray(msg.content) ? (msg.content as { type?: string; name?: string }[]) : []) {
      if (b?.type !== 'tool_use' || typeof b.name !== 'string') continue;
      const m = /^mcp__(.+?)__/.exec(b.name);
      if (m) bump(calls, m[1]);
      else builtin++;
    }
    const u = msg.usage;
    if (!u || msg.model === '<synthetic>') continue;
    const sum = [u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens].filter(finite).reduce((n, x) => n + x, 0);
    if (!sum) continue;
    used = sum;
    lastOutput = finite(u.output_tokens) ? u.output_tokens : undefined;
    model = msg.model ?? model;
    at = typeof r.timestamp === 'string' ? Date.parse(r.timestamp) || at : at;
  }
  const entry = String(s.meta?.entrypoint ?? '');
  const window = claudeWindow(s.model ?? model, used);
  return {
    ...(finite(used) ? { used, ...window, percent: percentOf(used, window.window) } : {}),
    ...(finite(lastOutput) ? { lastOutput } : {}),
    ...(compactions ? { compactions } : {}),
    ...(at ? { at } : {}),
    runner: {
      tool: 'claude',
      name: NAME.claude,
      app: recordedClient('claude', entry, s.meta?.desktopRecord),
      version: version ?? (typeof s.meta?.version === 'string' ? s.meta.version : undefined),
      model: s.model ?? model,
      effort: s.effort,
    },
    session: mcpList(new Map([...listed].map(([k, v]) => [k, v.size])), calls, states),
    ...(builtin ? { builtinCalls: builtin } : {}),
    coverage,
  };
}

/**
 * Lines worth parsing. Transcripts also hold request dumps megabytes long that say nothing needed
 * here, and a record's own "type" can sit anywhere on its line, so the test is for the few markers
 * that matter, on lines short enough to be one of these records.
 */
const LISTING = ['"deferred_tools_delta"', '"mcp_instructions_delta"'];
const worth = (l: string, marks: string[]) => l.length < 1_500_000 && marks.some((m) => l.includes(m));
const CLAUDE_MARKS = ['"type":"assistant"', '"isCompactSummary":true', ...LISTING];

async function readTail(file: string, bytes: number): Promise<{ text: string; size: number }> {
  const { head, tail, size } = await readHeadTail(file, 0, bytes);
  return { text: tail || head, size };
}

const cache = new Map<string, { id: string; key: string; value: ThreadContext }>();
export function threadContextCached(session: Session, release = false): boolean {
  const file = session.transcriptPath;
  if (!file || cache.get(file)?.id !== session.id) return false;
  return !release || cache.delete(file);
}
function cached(file: string, id: string, key: string): ThreadContext | undefined {
  const hit = cache.get(file);
  if (!hit || hit.id !== id || hit.key !== key) return;
  cache.delete(file);
  cache.set(file, hit);
  return hit.value;
}
function remember(file: string, id: string, key: string, value: ThreadContext): ThreadContext {
  cache.delete(file);
  if (cache.size >= 60) cache.delete(cache.keys().next().value!);
  cache.set(file, { id, key, value });
  return value;
}

export async function claudeThreadContext(s: Session): Promise<ThreadContext | undefined> {
  const file = s.transcriptPath;
  if (!file || !existsSync(file)) return;
  const st = await fsp.stat(file);
  const key = `${st.size}:${st.mtimeMs}:${s.model ?? ''}`;
  const hit = cached(file, s.id, key);
  if (hit) return hit;
  // The start lists the session's tools; the end has the latest request. Reach further back only
  // while the end holds no request at all (long runs of request dumps can fill several megabytes).
  let recs: Record<string, unknown>[] = [];
  let read = 0;
  for (const mb of [4, 16, 48]) {
    read = Math.min(st.size, mb * MB);
    const { text } = await readTail(file, read);
    recs = parseJsonLines(text, line => worth(line, CLAUDE_MARKS));
    if (read >= st.size || mb === 48 || recs.some((r) => r.type === 'assistant' && (r.message as { usage?: unknown } | undefined)?.usage && r.isSidechain !== true)) break;
    recs = []; // Let the previous parsed records go before widening the read.
  }
  const whole = read >= st.size;
  const head = whole ? '' : (await readHeadTail(file, 2 * MB, 0)).head;
  const first = head ? parseJsonLines(head, line => worth(line, LISTING)) : [];
  const coverage = whole ? 'the whole transcript' : `the start and the last ${Math.round(read / MB)} MB of a ${Math.round(st.size / MB)} MB transcript`;
  return remember(file, s.id, key, claudeContext(first.length ? first.concat(recs) : recs, s, coverage));
}

// ---- Codex ----


/** From a Codex rollout's records, oldest first: its own running token counts, turn settings and tool calls. */
export function codexContext(recs: Record<string, unknown>[], s: Pick<Session, 'tool' | 'model' | 'effort' | 'meta'>, coverage: string): ThreadContext {
  const calls = new Map<string, number>();
  let used: number | undefined;
  let window: number | undefined;
  let lastOutput: number | undefined;
  let total: number | undefined;
  let at: number | undefined;
  let compactions = 0;
  let builtin = 0;
  let version: string | undefined;
  let originator = String(s.meta?.originator ?? '');
  let model: string | undefined;
  let effort: string | undefined;
  let permissions: string | undefined;
  for (const r of recs) {
    const p = (r.payload ?? {}) as Record<string, any>;
    if (r.type === 'session_meta') {
      if (typeof p.cli_version === 'string' && /^[\w.+-]{1,40}$/.test(p.cli_version)) version = p.cli_version;
      if (typeof p.originator === 'string') originator = p.originator;
      if (finite(p.context_window) && p.context_window > 0) window ??= p.context_window;
    } else if (r.type === 'compacted' || p.type === 'context_compacted') compactions++;
    else if (r.type === 'turn_context') {
      if (typeof p.model === 'string' && /^[\w.:[\]-]{1,80}$/.test(p.model)) model = p.model;
      if (typeof p.effort === 'string' && /^[a-z]{2,12}$/.test(p.effort)) effort = p.effort;
      const sandbox = typeof p.sandbox_policy === 'string' ? p.sandbox_policy : typeof p.sandbox_policy?.type === 'string' ? p.sandbox_policy.type : typeof p.sandbox_policy?.mode === 'string' ? p.sandbox_policy.mode : undefined;
      const approval = typeof p.approval_policy === 'string' ? p.approval_policy : undefined;
      const said = [sandbox && /^[\w-]{1,40}$/.test(sandbox) ? `sandbox ${sandbox.replace(/[_-]/g, ' ')}` : '', approval && /^[\w-]{1,40}$/.test(approval) ? `approvals ${approval.replace(/[_-]/g, ' ')}` : ''].filter(Boolean).join(', ');
      if (said) permissions = said;
    } else if (r.type === 'event_msg' && p.type === 'token_count' && p.info) {
      const last = p.info.last_token_usage ?? {};
      if (finite(last.total_tokens) && last.total_tokens > 0) {
        used = last.total_tokens;
        lastOutput = finite(last.output_tokens) ? last.output_tokens : undefined;
        at = typeof r.timestamp === 'string' ? Date.parse(r.timestamp) || at : at;
      }
      if (finite(p.info.total_token_usage?.total_tokens)) total = p.info.total_token_usage.total_tokens;
      if (finite(p.info.model_context_window) && p.info.model_context_window > 0) window = p.info.model_context_window;
    } else if (r.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
      const ns = typeof p.namespace === 'string' ? /^mcp__(.+)$/.exec(p.namespace)?.[1] : /^mcp__(.+?)__/.exec(String(p.name ?? ''))?.[1];
      if (ns) bump(calls, ns);
      else builtin++;
    }
  }
  return {
    ...(finite(used) ? { used, ...(window ? { window, windowFrom: 'reported' as const, percent: percentOf(used, window) } : {}) } : {}),
    ...(finite(lastOutput) ? { lastOutput } : {}),
    ...(finite(total) ? { sessionTokens: total } : {}),
    ...(compactions ? { compactions } : {}),
    ...(at ? { at } : {}),
    runner: { tool: 'codex', name: NAME.codex, app: recordedClient('codex', originator), version, model: model ?? s.model, effort: effort ?? s.effort, permissions },
    session: mcpList(new Map(), calls, new Map()),
    ...(builtin ? { builtinCalls: builtin } : {}),
    coverage,
  };
}

/** MCP servers named in Codex's own config: the section names only, never what is inside them. */
export function codexConfigured(toml: string): string[] {
  const out = new Set<string>();
  for (const m of toml.matchAll(/^\s*\[mcp_servers\.(?:"([^"\n]{1,80})"|([\w-]{1,80}))[\].]/gm)) out.add(m[1] ?? m[2]);
  return [...out].sort();
}

export async function codexThreadContext(s: Session, home = productEnv('CODEX_HOME') || path.join(HOME, '.codex')): Promise<ThreadContext | undefined> {
  const file = s.transcriptPath;
  if (!file || !existsSync(file)) return;
  const st = await fsp.stat(file);
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = cached(file, s.id, key);
  if (hit) return hit;
  const tailBytes = 8 * MB;
  const whole = st.size <= 256 * 1024 + tailBytes;
  const { head, tail } = await readHeadTail(file, whole ? st.size : 256 * 1024, whole ? 0 : tailBytes);
  // The first line holds the session's start; later ones are kept only when they carry counts, settings or calls.
  const keep = (l: string) => /"type":"(session_meta|turn_context|compacted)"|"token_count"|"context_compacted"|"(function_call|custom_tool_call)"/.test(l.slice(0, 600));
  const first = head.split('\n', 1)[0];
  const recs = parseJsonLines(whole ? head.slice(first.length + 1) : tail, keep);
  recs.unshift(...parseJsonLines(first));
  const value = codexContext(recs, s, whole ? 'the whole session file' : `the last ${Math.round(tailBytes / MB)} MB of a ${Math.round(st.size / MB)} MB session file`);
  try {
    const configured = codexConfigured(readFileSync(path.join(home, 'config.toml'), 'utf8'));
    if (configured.length) Object.assign(value, { configured, configuredFrom: 'Codex’s config' });
  } catch {
    /* no config, or unreadable: the list is simply left out */
  }
  return remember(file, s.id, key, value);
}

// ---- Cursor ----

/** Server names from a Cursor mcp.json: the keys only. */
export function cursorConfigured(json: string): string[] {
  try {
    const servers = (JSON.parse(json) as { mcpServers?: Record<string, unknown> }).mcpServers;
    return servers && typeof servers === 'object' ? Object.keys(servers).filter((n) => SERVER.test(n)).sort() : [];
  } catch {
    return [];
  }
}

/** Cursor keeps a percentage per chat and nothing finer; its chats' tool calls are not read. */
export function cursorThreadContext(s: Session, home = HOME): ThreadContext {
  const pct = Number(s.meta?.contextPercent);
  const mode = typeof s.meta?.mode === 'string' && /^[\w-]{1,24}$/.test(s.meta.mode) ? s.meta.mode : undefined;
  const configured = new Set<string>();
  for (const f of [path.join(home, '.cursor', 'mcp.json'), path.join(s.worktreePath ?? s.cwd, '.cursor', 'mcp.json')]) {
    try {
      for (const n of cursorConfigured(readFileSync(f, 'utf8'))) configured.add(n);
    } catch {
      /* not there */
    }
  }
  return {
    ...(Number.isFinite(pct) && pct >= 0 && s.meta?.contextPercent !== undefined ? { percent: Math.min(100, Math.round(pct * 10) / 10), windowFrom: 'reported' as const } : {}),
    runner: { tool: 'cursor', name: NAME.cursor, app: 'Cursor', model: s.model, permissions: mode ? `${mode} mode` : undefined },
    session: [],
    ...(configured.size ? { configured: [...configured].sort(), configuredFrom: 'Cursor’s mcp.json' } : {}),
    coverage: 'the chat’s header in Cursor’s store; Cursor records a percentage and no token counts',
  };
}

/** The thread's context as the window shows it: what the tool's files say, plus what Nethos knows around it. */
export interface ThreadContextView extends ThreadContext {
  /** Whether this thread calls Nethos's own tool server, and when it last did. */
  nethos: { calls: number; seenAt?: number };
  /** What Nethos reads itself for this thread's project, with no agent in between. */
  direct: string[];
  /** What Nethos reads for the project through Claude Code's connections. */
  throughAgent: string[];
}
