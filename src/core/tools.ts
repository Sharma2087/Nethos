// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { childEnv, claudeBinary } from './agent/cli';
import { DATA_DIR } from './settings';
import { HOME, run } from './util';

/**
 * Connected tools: every MCP server and claude.ai connector Claude Code can use, with its state,
 * where it is set up, and which projects it matters to. Read from `claude mcp list` (which checks
 * each one) and Claude Code's own config files; Nethos stores none of their credentials.
 */

export type ToolState = 'connected' | 'needs-sign-in' | 'failed' | 'not-configured' | 'pending' | 'signing-in';

export interface ConnectedTool {
  /** As Claude Code names it: "claude.ai Gmail", "plugin:design:atlassian", "bugs". */
  name: string;
  /** The server part of its tool names (mcp__<key>__tool). */
  key: string;
  /** claude.ai: a connector on your account. plugin: from a Claude Code plugin. user: every project. local: one project, private. project: the repo's .mcp.json. */
  scope: 'claude.ai' | 'plugin' | 'user' | 'local' | 'project';
  target: string;
  state: ToolState;
  detail?: string;
  /** Projects whose Claude Code has it; empty means every project. */
  projects: string[];
}

const STATES: [string, ToolState][] = [
  ['✔ Connected', 'connected'],
  ['✓ Connected', 'connected'],
  ['Connected', 'connected'],
  ['! Connected', 'connected'],
  ['! Needs authentication', 'needs-sign-in'],
  ['✘ Failed to connect', 'failed'],
  ['- Not configured', 'not-configured'],
  ['⏸ Pending approval', 'pending'],
];

export const toolKey = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_');

/** `claude mcp list` lines: "name: target - ✔ Connected", with " — detail" after a failure. */
export function parseMcpList(out: string): Omit<ConnectedTool, 'scope' | 'projects'>[] {
  const tools: Omit<ConnectedTool, 'scope' | 'projects'>[] = [];
  for (const line of out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n')) {
    const colon = line.indexOf(': ');
    if (colon <= 0) continue;
    const hit = STATES.map(([label, state]) => ({ at: line.lastIndexOf(` - ${label}`), label, state })).find((x) => x.at > colon);
    if (!hit) continue;
    const name = line.slice(0, colon).trim();
    const rest = line.slice(hit.at + 3 + hit.label.length);
    const detail = rest.replace(/^\s*—\s*/, '').trim();
    tools.push({ name, key: toolKey(name), target: line.slice(colon + 2, hit.at).replace(/\s*\((HTTP|SSE|stdio)\)\s*$/i, '').trim(), state: hit.state, detail: detail ? detail.slice(0, 200) : undefined });
  }
  return tools;
}

function claudeConfig(): { mcpServers?: Record<string, unknown>; projects?: Record<string, { mcpServers?: Record<string, unknown> }> } {
  const file = process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(HOME, '.claude.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function repoServers(root: string): string[] {
  try {
    return Object.keys(JSON.parse(readFileSync(path.join(root, '.mcp.json'), 'utf8')).mcpServers ?? {});
  } catch {
    return [];
  }
}

const listed = new Map<string, { at: number; tools: Omit<ConnectedTool, 'scope' | 'projects'>[] }>();
const listings = new Map<string, symbol>();
const pending = new Map<string, Promise<Omit<ConnectedTool,'scope'|'projects'>[]>>();

/** Discovery and approved connector reads must use the same Claude account.
 * An incidental API key hides claude.ai connectors. Explicit gateways and cloud
 * providers retain their authentication; ordinary model turns keep childEnv. */
export function claudeConnectorEnv(input: NodeJS.ProcessEnv, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...input };
  for (const key of ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']) {
    if (env[key] === undefined && source[key] !== undefined) env[key] = source[key];
  }
  if (!env.ANTHROPIC_BASE_URL && !env.ANTHROPIC_PROFILE && !env.ANTHROPIC_AUTH_TOKEN && !env.CLAUDE_CODE_USE_BEDROCK &&
      !env.CLAUDE_CODE_USE_VERTEX && !env.CLAUDE_CODE_USE_FOUNDRY) delete env.ANTHROPIC_API_KEY;
  const auth = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
  if (env.CLAUDE_CODE_USE_BEDROCK) {
    for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK']) auth.add(key);
  }
  if (env.CLAUDE_CODE_USE_FOUNDRY) {
    for (const key of ['ANTHROPIC_FOUNDRY_API_KEY', 'AZURE_CLIENT_SECRET', 'AZURE_CLIENT_CERTIFICATE_PASSWORD']) auth.add(key);
  }
  // Hooks and local MCP servers inherit this process. Keep unrelated app and
  // service secrets out without dropping the selected provider's credentials.
  for (const key of Object.keys(env)) {
    if (/^NETHOS_|^CROSSOVER_/i.test(key) || !auth.has(key) && /TOKEN|SECRET|PASSWORD|API_KEY/i.test(key)) delete env[key];
  }
  return env;
}

export async function listClaudeServers(cwd: string, fresh: boolean): Promise<Omit<ConnectedTool, 'scope' | 'projects'>[]> {
  // Opening Connected tools while the startup check is running shares that check.
  if (!fresh && pending.has(cwd)) return pending.get(cwd)!;
  const query = queryClaudeServers(cwd, fresh);
  pending.set(cwd, query);
  try { return await query; }
  finally { if (pending.get(cwd) === query) pending.delete(cwd); }
}

async function queryClaudeServers(cwd: string, fresh: boolean): Promise<Omit<ConnectedTool, 'scope' | 'projects'>[]> {
  const hit = listed.get(cwd);
  if (hit && !fresh && Date.now() - hit.at < 5 * 60_000) return hit.tools;
  const bin = claudeBinary();
  if (!bin) throw new Error('Claude Code CLI not found. Set its path in Settings.');
  const request = Symbol();
  listings.set(cwd, request);
  if (fresh) listed.delete(cwd);
  const res = await run(bin, ['mcp', 'list'], { cwd, env: claudeConnectorEnv(childEnv(bin)), timeoutMs: 90_000 });
  const tools = parseMcpList(res.stdout);
  const current = listings.get(cwd) === request;
  if (current) listings.delete(cwd);
  if (!tools.length && res.code !== 0) throw new Error('Claude Code didn’t list its tools. Check its CLI path and sign-in, then choose Check again.');
  if (current) listed.set(cwd, { at: Date.now(), tools });
  return tools;
}

/** Every tool, across your home folder (account-wide ones) and each project with servers of its own. */
export async function connectedTools(projects: { id: string; root: string }[], fresh = false): Promise<ConnectedTool[]> {
  const cfg = claudeConfig();
  const user = new Set(Object.keys(cfg.mcpServers ?? {}));
  const out = new Map<string, ConnectedTool>();
  for (const t of await listClaudeServers(HOME, fresh)) {
    const scope: ConnectedTool['scope'] = t.name.startsWith('claude.ai ') ? 'claude.ai' : t.name.startsWith('plugin:') ? 'plugin' : user.has(t.name) ? 'user' : 'local';
    if (scope === 'local') continue;
    out.set(t.name, { ...t, scope, projects: [] });
  }
  // Only projects with servers of their own need their own (slow) listing.
  const own = projects.filter((p) => Object.keys(cfg.projects?.[p.root]?.mcpServers ?? {}).length || repoServers(p.root).length);
  await Promise.all(
    own.map(async (p) => {
      const local = new Set(Object.keys(cfg.projects?.[p.root]?.mcpServers ?? {}));
      const repo = new Set(repoServers(p.root));
      for (const t of await listClaudeServers(p.root, fresh).catch(() => [])) {
        if (!local.has(t.name) && !repo.has(t.name)) continue;
        const prev = out.get(`${p.id}\0${t.name}`);
        if (prev) continue;
        out.set(`${p.id}\0${t.name}`, { ...t, scope: local.has(t.name) ? 'local' : 'project', projects: [p.id] });
      }
    }),
  );
  const rank = { connected: 0, 'needs-sign-in': 1, pending: 2, failed: 3, 'not-configured': 4, 'signing-in': 1 };
  return [...out.values()].sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));
}

/** Browser sign-in through Claude Code; it keeps the tokens. */
export async function signInTool(cwd: string, name: string): Promise<void> {
  const bin = claudeBinary();
  if (!bin) throw new Error('Claude Code CLI not found. Set its path in Settings.');
  const res = await run(bin, ['mcp', 'login', name], { cwd, env: childEnv(bin), timeoutMs: 5 * 60_000 });
  listed.clear();
  listings.clear();
  pending.clear();
  if (res.code !== 0) throw new Error((res.stderr || res.stdout).trim().slice(0, 300) || 'Sign-in didn’t finish.');
}

// ---- Which tools matter to which project ----

const RELEVANCE = () => path.join(DATA_DIR, 'tools.json');

/** Tool keys you marked "not relevant" per project: hidden from its tool picker. */
export function hiddenTools(): Record<string, string[]> {
  try {
    const raw = JSON.parse(readFileSync(RELEVANCE(), 'utf8')).hidden ?? {};
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).map(String)]));
  } catch {
    return {};
  }
}

export function setRelevant(projectId: string, key: string, relevant: boolean): Record<string, string[]> {
  const hidden = hiddenTools();
  const now = new Set(hidden[projectId] ?? []);
  if (relevant) now.delete(key);
  else now.add(key);
  hidden[projectId] = [...now].filter((k) => /^[\w-]{1,120}$/.test(k));
  if (!hidden[projectId].length) delete hidden[projectId];
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${RELEVANCE()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ hidden }, null, 2));
  renameSync(tmp, RELEVANCE());
  return hidden;
}

export const relevanceSaved = () => existsSync(RELEVANCE());

// ---- The overview the Connected tools page shows ----

export interface ToolUse {
  projectId: string;
  project: string;
  source: string;
}

export interface ToolsView {
  tools: (ConnectedTool & { usedBy: ToolUse[] })[];
  /** Projects you can mark each tool relevant or not for. */
  projects: { id: string; name: string; root: string; baseBranch?:string; trackers?: string[];
    trackerRoutes?:Record<string,'codex'|'direct'>; repositories?: {
    provider:string;host:string;project:string;via:string; verified?:boolean; problem?:boolean; issues?:boolean; primary?:boolean; sourceId?:string;
    requestsVerified?: boolean; noPipelines?: boolean;
  }[] }[];
  hidden: Record<string, string[]>;
  slack: { saved: boolean; from?: string };
  /** When Claude Code last listed them; 0 before the first listing has come back. */
  checkedAt: number;
  /** A listing is under way; the page shows what it has and updates when this one lands. */
  checking?: boolean;
  error?: string;
}

export function toolsView(
  tools: ConnectedTool[],
  projects: { id: string; name: string; root: string }[],
  sources: { projectId: string; project: string; label: string; tools?: string[] }[],
  slack: { saved: boolean; from?: string },
  error?: string,
  meta: { checkedAt?: number; checking?: boolean } = {},
): ToolsView {
  const uses = new Map<string, ToolUse[]>();
  for (const s of sources) {
    for (const key of new Set((s.tools ?? []).map((t) => t.split('__')[1]).filter(Boolean))) {
      uses.set(key, [...(uses.get(key) ?? []), { projectId: s.projectId, project: s.project, source: s.label }]);
    }
  }
  return {
    tools: tools.map(({target, detail: _detail, ...t}) => {
      // CLI commands, endpoint parameters and sign-in errors may contain credentials.
      let origin = '';
      try {
        const url = new URL(target);
        if (url.protocol === 'https:' || url.protocol === 'http:') origin = url.origin;
      } catch { /* stdio */ }
      return { ...t, target: origin, usedBy: uses.get(t.key) ?? [] };
    }),
    projects,
    hidden: hiddenTools(),
    slack,
    checkedAt: meta.checkedAt ?? Date.now(),
    checking: meta.checking,
    error,
  };
}
