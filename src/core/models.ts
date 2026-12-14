// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from './product-env';
import { spawn } from 'node:child_process';
import { closeSync, openSync, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Session } from './types';
import { childEnv, claudeBinary } from './agent/cli';
import { HOME } from './util';
import { positiveTokenCount, type ModelContextWindow } from './modelContext';

/**
 * The models and reasoning efforts each tool really has on this Mac, for the pickers in Ask and
 * in a thread's reply box. Nothing here is a guess:
 *
 *   Codex   the picker-visible entries in its local model catalog, with each model's display
 *           name, supported efforts and default. The CLI catalog has priority for CLI runs.
 *   Claude  versioned model IDs from its cached account offers and local threads. The CLI's
 *           help supplies the accepted effort levels. Family aliases carry no version evidence.
 */
export interface ModelOption {
  /** What is passed to the tool. */
  id: string;
  label: string;
  note?: string;
  /** catalog: the tool's own list. alias: a name the CLI resolves to its latest model. account: offered to your account. threads: your threads have run on it. */
  from: 'catalog' | 'alias' | 'account' | 'threads';
  /** Efforts this model takes; empty when the tool doesn't say (any of the tool's efforts may be tried). */
  efforts: string[];
  defaultEffort?: string;
  /** Known CLI capacity for context selection, or Claude Code's auto-compact window ceiling. */
  contextWindow?: ModelContextWindow;
  /** How many of your threads in the window last used it. */
  threads?: number;
}

export interface ToolModels {
  tool: 'claude' | 'codex';
  catalogOrigin?: 'cli' | 'desktop';
  models: ModelOption[];
  /** Every effort the tool accepts, weakest first. */
  efforts: string[];
  /** What the tool itself starts a new thread with. */
  preset?: { model?: string; effort?: string; contextWindow?: number };
  /** Where the list came from, in a sentence. */
  source: string;
  updatedAt?: number;
  error?: string;
  /** Part of the list couldn't be read this time; it is read again on the next look. */
  partial?: boolean;
}

/**
 * A CLI's `--help`, through a file: Claude Code exits as soon as it has written its help, and a
 * pipe then delivers only the first 16 KB of 22.
 */
async function helpText(bin: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nethos-model-help-')).catch(() => undefined);
  if (!dir) return '';
  const file = path.join(dir, 'help.txt');
  try {
    const fd = openSync(file, 'wx', 0o600);
    try {
      await new Promise<void>((resolve) => {
        const env = childEnv(bin);
        if (productEnv('CLAUDE_HOME')) env.CLAUDE_CONFIG_DIR = productEnv('CLAUDE_HOME');
        const child = spawn(bin, ['--help'], { env, stdio: ['ignore', fd, 'ignore'] });
        const timer = setTimeout(() => child.kill('SIGTERM'), 30_000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        child.on('error', done);
        child.on('close', done);
      });
    } finally {
      closeSync(fd);
    }
    return await fsp.readFile(file, 'utf8');
  } catch {
    return '';
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const MODEL_ID = /^[\w.:[\]-]{1,80}$/;
const EFFORT = /^[a-z]{2,12}$/;

export const validModel = (m?: string): m is string => !!m && MODEL_ID.test(m);
export const validEffort = (e?: string): e is string => !!e && EFFORT.test(e);

/** "claude-opus-5-5" → "Opus 5.5"; "claude-fable-5-1[1m]" → "Fable 5.1 · 1M context"; others as they are. */
export function claudeLabel(id: string): string {
  // Older IDs put the version first, e.g. claude-3-5-sonnet-20241022.
  const name = id.replace(/^claude-(\d+(?:-\d{1,2})?)-([a-z]+)(?=-\d{8}|\[|$)/i, 'claude-$2-$1');
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i.exec(name);
  if (!m) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}${m[4] ? ' · 1M context' : ''}`;
}

/** What `claude --help` says about --model (its "latest" aliases) and --effort (its levels). */
export function parseClaudeHelp(help: string): { aliases: string[]; efforts: string[] } {
  const flat = help.replace(/\s+/g, ' ');
  const model = /--model <model>(.*?)(?= -[-\w]|$)/.exec(flat)?.[1] ?? '';
  const effort = /--effort <level>.*?\(([a-z, ]+)\)/.exec(flat)?.[1] ?? '';
  return {
    aliases: [...model.matchAll(/'([a-z][a-z0-9-]{1,20})'/g)].map((x) => x[1]),
    efforts: effort
      .split(',')
      .map((x) => x.trim())
      .filter((x) => EFFORT.test(x)),
  };
}

interface CodexCacheModel {
  slug?: string;
  display_name?: string;
  description?: string;
  default_reasoning_level?: string;
  supported_reasoning_levels?: ({ effort?: string } | string)[];
  visibility?: string;
  priority?: number;
  context_window?: number;
  max_context_window?: number;
}

function codexContext(model: CodexCacheModel): ModelContextWindow | undefined {
  const normal = model.context_window;
  const max = model.max_context_window ?? normal;
  if (!positiveTokenCount(max)) return;
  if (normal == null) return { maxTokens: max };
  if (positiveTokenCount(normal) && normal <= max) return { maxTokens: max, defaultTokens: normal };
}

/** Codex's model catalog as picker options: the ones it lists, in its own order. */
export function parseCodexCatalog(raw: unknown): ModelOption[] {
  const models = (Array.isArray(raw) ? raw : ((raw as { models?: unknown })?.models ?? [])) as CodexCacheModel[];
  const seen = new Set<string>();
  return (Array.isArray(models) ? models : [])
    .filter((m) => typeof m?.slug === 'string' && MODEL_ID.test(m.slug) && (m.visibility === 'list' || m.visibility === undefined))
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999))
    .flatMap((m): ModelOption[] => {
      const id = m.slug!;
      if (seen.has(id)) return [];
      seen.add(id);
      const levels = Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [];
      const efforts = [...new Set(levels.map(e => typeof e === 'string' ? e : e?.effort).filter(validEffort))];
      return [{
        id,
        label: typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : id,
        note: typeof m.description === 'string' ? m.description.slice(0, 160) : undefined,
        from: 'catalog',
        efforts,
        contextWindow: codexContext(m),
        defaultEffort: validEffort(m.default_reasoning_level) && (!efforts.length || efforts.includes(m.default_reasoning_level)) ? m.default_reasoning_level : undefined,
      }];
    });
}

/** `model = "…"` and `model_reasoning_effort = "…"` from the top of Codex's config.toml (before any [section]). */
export function parseCodexConfig(toml: string): NonNullable<ToolModels['preset']> {
  const top = toml.split(/^\s*\[/m)[0];
  const get = (key: string) => new RegExp(`^\\s*${key}\\s*=\\s*"([^"\\n]{1,80})"`, 'm').exec(top)?.[1];
  const model = get('model');
  const effort = get('model_reasoning_effort');
  const configuredWindow = /^\s*model_context_window\s*=\s*([1-9]\d*(?:_\d+)*)[ \t]*(?:#[^\n]*)?$/m.exec(top)?.[1];
  const contextWindow = Number(configuredWindow?.replace(/_/g, ''));
  return {
    model: validModel(model) ? model : undefined, effort: validEffort(effort) ? effort : undefined,
    ...(positiveTokenCount(contextWindow) ? { contextWindow } : {}),
  };
}

const readJson = async (file: string): Promise<unknown> => JSON.parse(await fsp.readFile(file, 'utf8'));

const used = (sessions: Session[], tool: string) => {
  const n = new Map<string, number>();
  for (const s of sessions) if (s.tool === tool && s.kind === 'main' && validModel(s.model)) n.set(s.model, (n.get(s.model) ?? 0) + 1);
  return n;
};

/** Family aliases and pricing entries do not establish that an exact model is available. */
function versionedClaudeId(value: unknown): value is string {
  return typeof value === 'string' && validModel(value)
    && /^claude-[a-z0-9]+(?:[-.][a-z0-9]+)+(?:\[1m\])?$/.test(value)
    && /[-.]\d+(?=[.\[\-]|$)/.test(value) && !value.includes('-latest');
}

export function claudeCatalogOptions(account: unknown, sessions: Session[]): ModelOption[] {
  const options = new Map<string, ModelOption>();
  const offered = (account as { additionalModelOptionsCache?: unknown } | null)?.additionalModelOptionsCache;
  if (Array.isArray(offered)) {
    for (const entry of offered) {
      const id: unknown = entry?.value;
      if (versionedClaudeId(id)) options.set(id, { id, label: claudeLabel(id), from: 'account', efforts: [] });
    }
  }
  for (const session of sessions) {
    if (session.tool !== 'claude' || session.kind !== 'main') continue;
    const observed = session.meta?.observedModel ?? session.model;
    if (!versionedClaudeId(observed)) continue;
    const option = options.get(observed) ?? { id: observed, label: claudeLabel(observed), from: 'threads', efforts: [] };
    option.threads = (option.threads ?? 0) + 1;
    options.set(observed, option);
  }

  // A natural version order within each family keeps e.g. 5.10 ahead of 5.9.
  const collator = new Intl.Collator('en', { numeric: true });
  return [...options.values()].sort((a, b) =>
    collator.compare(a.label.split(' ')[0], b.label.split(' ')[0])
    || collator.compare(b.label, a.label) || collator.compare(b.id, a.id));
}

/** Known native Claude windows, from the Extended context section of the Claude Code model reference. */
export function claudeWindow(id: string, disable1m: boolean): ModelContextWindow | undefined {
  if (!versionedClaudeId(id)) return;
  const release = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  if (!release) return;
  const [, family, majorText, minorText, extended] = release;
  const major = Number(majorText), minor = Number(minorText || 0);
  const native1m = family === 'fable'
    || (family === 'opus' && (major > 4 || (major === 4 && minor >= 7)))
    || (family === 'sonnet' && major >= 5)
    || (family === 'haiku' && major === 5 && minor === 5);
  if (extended || native1m) {
    return { maxTokens: disable1m ? 200_000 : 1_000_000 };
  }
  if ((family === 'opus' || family === 'sonnet') && major === 4 && minor === 6) return { maxTokens: 200_000 };
}

interface ClaudeContextSettings { autoCompactEnabled?: boolean; env?: Record<string, unknown> }

/** Read only the decisions that affect the context flag, in Claude's user/project/local order. */
async function claudeContextPolicy(configDir: string, projectRoot: string | undefined, account: unknown) {
  const files = [path.join(configDir, 'settings.json')];
  if (projectRoot) files.push(path.join(projectRoot, '.claude/settings.json'), path.join(projectRoot, '.claude/settings.local.json'));
  const keys = ['DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_DISABLE_1M_CONTEXT', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'];
  const env: Record<string, unknown> = {};
  // childEnv removes an inherited CLAUDE_CODE_AUTO_COMPACT_WINDOW before the launch.
  for (const key of keys) if (key !== 'CLAUDE_CODE_AUTO_COMPACT_WINDOW') env[key] = process.env[key];
  let autoCompact = (account as ClaudeContextSettings | null)?.autoCompactEnabled;
  for (const file of files) {
    let settings;
    try { settings = await readJson(file) as ClaudeContextSettings; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return;
    }
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
    if (typeof settings.autoCompactEnabled === 'boolean') autoCompact = settings.autoCompactEnabled;
    for (const key of keys) if (settings.env && Object.hasOwn(settings.env, key)) env[key] = settings.env[key];
  }
  const enabled = (value: unknown) => typeof value === 'string' && /^(?:1|true|yes|on)$/i.test(value);
  if (autoCompact === false || enabled(env.DISABLE_COMPACT) || enabled(env.DISABLE_AUTO_COMPACT)) return;
  if (env.ANTHROPIC_BASE_URL && !/^https:\/\/api\.anthropic\.com\/?$/.test(String(env.ANTHROPIC_BASE_URL))) return;
  const override = env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  // The env value wins over --autocompact. Only plain counts work across CLI versions.
  let fixedTokens: number | undefined;
  if (override !== undefined && override !== '') {
    if (typeof override !== 'string' || !/^\d+$/.test(override)) return;
    fixedTokens = Number(override);
    if (!positiveTokenCount(fixedTokens) || fixedTokens < 100_000) return;
  }
  return { disable1m: enabled(env.CLAUDE_CODE_DISABLE_1M_CONTEXT), fixedTokens };
}

const helpCache = new Map<string, { efforts: string[]; autoCompact: boolean }>();

export async function claudeModels(sessions: Session[], projectRoot?: string, bin = claudeBinary()): Promise<ToolModels> {
  const accountDir = productEnv('CLAUDE_HOME') || process.env.CLAUDE_CONFIG_DIR || HOME;
  const account = await readJson(path.join(accountDir, '.claude.json')).catch(() => undefined);
  const out: ToolModels = {
    tool: 'claude', models: claudeCatalogOptions(account, sessions), efforts: [],
    source: 'Versioned names from Claude Code’s cached account choices and local threads. Claude Code selects the provider default.',
  };
  if (!bin) {
    out.error = 'Claude Code CLI not found. Set its path in Settings.';
  } else {
    const stat = await fsp.stat(bin).catch(() => undefined);
    const key = bin + ':' + (stat?.mtimeMs ?? '');
    let flags = helpCache.get(key);
    if (!flags) {
      const help = await helpText(bin);
      flags = { efforts: parseClaudeHelp(help).efforts, autoCompact: /(?:^|\s)--autocompact\s+<[^>]+>/m.test(help) };
      if (flags.efforts.length) helpCache.set(key, flags);
      else out.partial = true;
    }
    out.efforts = flags.efforts;
    if (flags.autoCompact) {
      const configDir = productEnv('CLAUDE_HOME') || process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
      const policy = await claudeContextPolicy(configDir, projectRoot, account);
      if (policy) {
        for (const model of out.models) {
          const window = claudeWindow(model.id, policy.disable1m);
          if (window) model.contextWindow = { ...window, fixedTokens: policy.fixedTokens };
        }
      }
    }
    if (!out.models.length) out.error = 'Claude Code has no recorded model versions here yet. You can use its default.';
  }
  return out;
}

async function readCodexCache(dir: string, name: string) {
  const file = path.join(dir, name);
  try {
    const raw = await readJson(file) as { models?: unknown; fetched_at?: string; identity?: unknown };
    if (!Array.isArray(raw) && !Array.isArray(raw?.models)) return;
    const fetched = Date.parse(raw.fetched_at ?? '');
    const at = Number.isFinite(fetched) ? fetched : (await fsp.stat(file)).mtimeMs;
    return { at, models: parseCodexCatalog(raw), identity: typeof raw.identity === 'string' ? raw.identity : undefined };
  } catch {
    // A missing or partially written cache can be read again on the next refresh.
    return;
  }
}

export async function codexModels(sessions: Session[], dir = productEnv('CODEX_HOME') || process.env.CODEX_HOME || path.join(HOME, '.codex')): Promise<ToolModels> {
  const out: ToolModels = { tool: 'codex', models: [], efforts: [], source: '' };
  const [cli, desktop] = await Promise.all([
    readCodexCache(dir, 'models_cache.json'),
    readCodexCache(dir, 'models_cache.codex_work_desktop.json'),
  ]);
  // A more recent Desktop cache may describe a different client or account.
  const sameIdentity = cli?.identity && cli.identity === desktop?.identity;
  const best = cli && desktop && sameIdentity && desktop.at > cli.at ? desktop : cli ?? desktop;
  if (best) {
    out.catalogOrigin = best === desktop ? 'desktop' : 'cli';
    out.models = best.models;
    out.updatedAt = best.at;
    out.source = best === desktop ? 'Models listed by Codex Desktop. Codex CLI checks access when you run a question.' : 'Model names and reasoning efforts from the local Codex CLI catalog.';
    if (!out.models.length) out.error = 'This Codex catalog has no selectable models. You can use the provider default.';
  } else {
    out.source = 'Codex has no readable local model catalog.';
    out.error = 'Open the model picker in Codex, then refresh the list here. You can also use the provider default.';
  }
  const order = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
  out.efforts = [...new Set(out.models.flatMap((m) => m.efforts))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const counts = used(sessions, 'codex');
  for (const m of out.models) if (counts.has(m.id)) m.threads = counts.get(m.id);
  try {
    out.preset = parseCodexConfig(await fsp.readFile(path.join(dir, 'config.toml'), 'utf8'));
  } catch {
    /* no config */
  }
  return out;
}

export interface ModelCatalog {
  claude: ToolModels;
  codex: ToolModels;
  checkedAt: number;
}

let cached: { at: number; value: ModelCatalog } | undefined;

export async function modelCatalog(sessions: Session[], fresh = false, projectRoot?: string): Promise<ModelCatalog> {
  if (!projectRoot && cached && !fresh && Date.now() - cached.at < 60_000) return cached.value;
  const [claude, codex] = await Promise.all([claudeModels(sessions, projectRoot), codexModels(sessions)]);
  const value = { claude, codex, checkedAt: Date.now() };
  // A list that came back short is not held on to.
  if (!projectRoot) cached = claude.partial ? undefined : { at: Date.now(), value };
  return value;
}

/**
 * Whether a model and effort can be sent to a tool, and why not. Codex's catalog is complete, so
 * a model outside it is refused (unless it is the thread's own); Claude's is not, so any well-formed
 * name goes through and the CLI has the last word.
 */
export function checkChoice(t: ToolModels, model?: string, effort?: string, own?: { model?: string; effort?: string }): string | undefined {
  if (model !== undefined && !validModel(model)) return 'That model name doesn’t look right.';
  if (effort !== undefined && !validEffort(effort)) return 'That effort doesn’t look right.';
  const m = model ? t.models.find((x) => x.id === model) : undefined;
  if (t.tool === 'codex' && model && !m && model !== own?.model && t.models.length) return `Codex doesn’t list ${model} for your account.`;
  const allowed = m?.efforts.length ? m.efforts : t.efforts;
  if (effort && allowed.length && !allowed.includes(effort) && effort !== own?.effort) return `${m?.label ?? (t.tool === 'codex' ? 'Codex' : 'Claude Code')} doesn’t take “${effort}” effort (it takes ${allowed.join(', ')}).`;
  return undefined;
}

/**
 * The effort to send with a picked model when none was picked: the thread's own if that model
 * takes it, else the model's default. Nothing when the tool doesn't say what the model takes.
 */
export function effortFor(t: ToolModels, model: string | undefined, own?: string): string | undefined {
  const m = model ? t.models.find((x) => x.id === model) : undefined;
  if (!m?.efforts.length) return undefined;
  if (own && m.efforts.includes(own)) return own;
  return m.defaultEffort ?? m.efforts[0];
}
