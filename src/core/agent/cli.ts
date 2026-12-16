// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, AgentProvider, AskInput } from './types';
import { claudeContent } from './image-content';
import { HOME, run } from '../util';
import { DATA_DIR, loadSettings } from '../settings';

/** Apps launched from Finder get a bare PATH, so look in the usual install spots too. */
function findBinary(name: string, configured: string, extra: string[]): string | undefined {
  if (configured && existsSync(configured)) return configured;
  const dirs = [
    ...(process.env.PATH ?? '').split(':'),
    path.join(HOME, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(HOME, '.bun', 'bin'),
  ];
  for (const d of dirs) {
    const p = path.join(d, name);
    if (d && existsSync(p)) return p;
  }
  return extra.find((p) => existsSync(p));
}

/** Newest Claude Code binary bundled with the Claude desktop app. */
function desktopClaude(): string[] {
  const base = path.join(HOME, 'Library', 'Application Support', 'Claude', 'claude-code');
  try {
    const versions = readdirSync(base).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const v of versions) {
      for (const h of readdirSync(path.join(base, v))) {
        const p = path.join(base, v, h, 'claude.app', 'Contents', 'MacOS', 'claude');
        if (existsSync(p)) return [p];
      }
    }
  } catch {
    /* no desktop app */
  }
  return [];
}

function nvmBins(name: string): string[] {
  const base = path.join(HOME, '.nvm', 'versions', 'node');
  try {
    return readdirSync(base)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((v) => path.join(base, v, 'bin', name))
      .filter((p) => existsSync(p) && statSync(p).isFile());
  } catch {
    return [];
  }
}

export function claudeBinary(): string | undefined {
  return findBinary('claude', loadSettings().agent.claudePath, [path.join(HOME, '.claude', 'local', 'claude'), ...desktopClaude()]);
}

export function codexBinary(): string | undefined {
  return findBinary('codex', loadSettings().agent.codexPath, nvmBins('codex'));
}

/** Quoted in full: the CLI found may be the Claude app's copy, which is on no one's PATH. */
function loginCommand(bin: string): string {
  return `"${bin}" auth login`;
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** What each CLI provider's own sign-in is called and run with. */
const SIGN_IN: Record<string, { name: string; args: string[]; bin: () => string | undefined; file: string }> = {
  'claude-cli': { name: 'Claude Code', args: ['auth', 'login'], bin: () => claudeBinary(), file: 'sign-in-claude-code.command' },
  'codex-cli': { name: 'Codex', args: ['login'], bin: () => codexBinary(), file: 'sign-in-codex.command' },
};

/** The script Terminal runs: the tool's own sign-in command and nothing else. */
export function signInScript(bin: string, name = 'Claude Code', args = ['auth', 'login']): string {
  const shown = `"${bin}" ${args.join(' ')}`;
  return [
    '#!/bin/zsh',
    'clear',
    `echo ${shellQuote(`Nethos opened this window to sign ${name} in.`)}`,
    `echo ${shellQuote(`This is ${name}’s own sign-in. Nethos does not see or store your password or token.`)}`,
    `echo ${shellQuote(`Running: ${shown}`)}`,
    'echo',
    // A CLI installed beside its own `node` needs that folder on PATH.
    `PATH=${shellQuote(path.dirname(bin))}:"$PATH" ${shellQuote(bin)} ${args.join(' ')}`,
    'echo',
    `echo ${shellQuote('Done. You can close this window and go back to Nethos.')}`,
    '',
  ].join('\n');
}

/**
 * Opens Terminal on a CLI provider's own sign-in. The sign-in happens between the user, the CLI and
 * the browser; this process only starts it. Returns the command so the window can show it.
 */
export async function openSignIn(id: string, opener: (file: string) => Promise<void> = async (file) => {
  const r = await run('/usr/bin/open', ['-a', 'Terminal', file], { timeoutMs: 10_000 });
  if (r.code !== 0) throw new Error((r.stderr || 'Terminal did not open.').trim());
}): Promise<{ command: string; opened: boolean }> {
  const how = SIGN_IN[id];
  if (!how) throw new Error('This provider has no sign-in to open.');
  const bin = how.bin();
  if (!bin) throw new Error(`${how.name} CLI not found. Set its path in Settings.`);
  const command = `"${bin}" ${how.args.join(' ')}`;
  if (process.platform !== 'darwin') return { command, opened: false };
  const file = path.join(DATA_DIR, how.file);
  writeFileSync(file, signInScript(bin, how.name, how.args), { mode: 0o700 });
  await fs.chmod(file, 0o700);
  await opener(file);
  return { command, opened: true };
}

/** `codex login status` says "Not logged in" when signed out; anything else is left to the ask itself. */
export function codexSignedOut(output: string): boolean {
  return /not logged in/i.test(output);
}

/**
 * Claude Code signed in only inside the Claude app works there and nowhere else: the app passes
 * its sign-in to the CLI it starts. Nethos opened from the Dock needs the CLI signed in itself.
 */
export function claudeError(message: string, bin: string): string {
  if (/not logged in|\/login/i.test(message)) {
    return `Claude Code isn’t signed in outside the Claude app. Sign it in once from Terminal with ${loginCommand(bin)}, or switch the agent to Codex or an API key in Settings.`;
  }
  // A sign-in that lapsed fails as an authentication error, not as "not logged in".
  if (/failed to authenticate|oauth (session|token)|session expired|authentication_error|invalid (api key|bearer token)/i.test(message)) {
    return `Claude Code’s sign-in has expired. Sign in again from Terminal with ${loginCommand(bin)}, then ask again. Until then, choose Codex or an API key from the model menu.`;
  }
  return message;
}

/**
 * Child env: the binary's own folder on PATH (Codex needs `node` beside it), no nested-session markers,
 * and no optional git locks: the agent's `git status` must not take the index lock in a folder where
 * another agent is committing (Nethos's own git calls already pass --no-optional-locks).
 */
export function childEnv(bin: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete env[k];
  env.GIT_OPTIONAL_LOCKS = '0';
  env.PATH = [path.dirname(bin), env.PATH, '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');
  return env;
}

/** Spawn one owned child, feed the prompt on stdin, and hand each stdout line to `onLine`. */
export function runLines(
  bin: string,
  args: string[],
  input: string,
  cwd: string,
  signal: AbortSignal,
  onLine: (line: string) => void,
): Promise<{ code: number; stderr: string }> {
  if (signal.aborted) return Promise.resolve({ code: 1, stderr: '' });
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, env: childEnv(bin), stdio: ['pipe', 'pipe', 'pipe'] });
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const kill = () => {
      child.kill('SIGTERM');
      // The timeout must also finish when this child ignores TERM. Never address a process
      // group or look up another thread: both signals target only the child spawned above.
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 1000);
      killTimer.unref();
    };
    signal.addEventListener('abort', kill, { once: true });
    let buf = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-4000);
    });
    child.on('error', (e) => {
      stderr += String(e);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', kill);
      if (killTimer) clearTimeout(killTimer);
      if (buf.trim()) onLine(buf.trim());
      resolve({ code: code ?? 1, stderr });
    });
    // A CLI that rejects an unsupported flag may exit before reading the prompt.
    child.stdin.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') stderr += e.message; });
    child.stdin.end(input);
  });
}

export function composePrompt(input: AskInput): string {
  const parts = [input.context, ''];
  if (input.history.length) {
    parts.push('## Conversation so far');
    for (const h of input.history) parts.push(`${h.role === 'user' ? 'Q' : 'A'}: ${h.text}`);
    parts.push('');
  }
  parts.push('## Question', input.question);
  return parts.join('\n');
}

export function claudeStdin(input: AskInput): string {
  const content = claudeContent(composePrompt(input), input.images);
  if (typeof content === 'string') return content;
  return JSON.stringify({type: 'user', message: {role: 'user', content}, parent_tool_use_id: null}) + '\n';
}

/** Read-only tools granted to CLI agents: they may look at code and git history but not change anything. */
const CLAUDE_READ_ONLY = [
  'Read',
  'Grep',
  'Glob',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git diff:*)',
  'Bash(git status:*)',
  'Bash(git branch:*)',
  'Bash(git worktree list:*)',
  'Bash(git rev-list:*)',
];

// Prefix permissions cannot make a git shell command read-only (for example, git diff --output).
// Across-project history is prepared by the server; this agent gets file readers only.
const CLAUDE_ACROSS_TOOLS = 'Read,Grep,Glob';

export interface ClaudePolicyPaths { files: string[]; directories?: string[]; opaqueFiles?: string[] }

function claudePolicyPaths(): ClaudePolicyPaths {
  const config = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
  const system = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : process.platform === 'win32' ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode') : '/etc/claude-code';
  return {
    files: [path.join(system, 'managed-settings.json'), path.join(config, 'remote-settings.json')],
    directories: [path.join(system, 'managed-settings.d')],
    // macOS may deliver the same managed preference domain through MDM. Do not try to
    // interpret or print plist values: an existing opaque policy cannot be attested here.
    opaqueFiles: process.platform === 'darwin' ? [
      '/Library/Managed Preferences/com.anthropic.claudecode.plist',
      path.join('/Library/Managed Preferences', os.userInfo().username, 'com.anthropic.claudecode.plist'),
    ] : [],
  };
}

/** A bounded local check, not an attestation of policies an organization may deliver at startup. */
export function claudeAcrossPolicyError(paths: ClaudePolicyPaths = claudePolicyPaths(), label = 'Claude Deep'): string | undefined {
  const unavailable = `${label} cannot verify the local managed policy without running it. Use the API provider for this request.`;
  const active = `${label} is unavailable because local managed policy can run hooks or a policy helper. Use the API provider for this request.`;
  const absent = (file: string, error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
    try { lstatSync(file); return false; }
    catch (missing) { return (missing as NodeJS.ErrnoException).code === 'ENOENT'; }
  };
  const inspect = (file: string): string | undefined => {
    try {
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) return unavailable;
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return unavailable;
      const text = readFileSync(file, 'utf8').trim();
      const doc: unknown = text ? JSON.parse(text) : {};
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return unavailable;
      let visited = 0;
      const unsafe = (value: unknown, depth = 0): boolean => {
        if (++visited > 10000 || depth > 32) throw new Error('Policy exceeds inspection bounds');
        if (!value || typeof value !== 'object') return false;
        return Object.entries(value).some(([key, child]) => {
          if (key === 'policyHelper' && child) return true;
          if (key === 'hooks' && child && typeof child === 'object' && Object.keys(child).length) return true;
          return unsafe(child, depth + 1);
        });
      };
      return unsafe(doc) ? active : undefined;
    } catch (error) { return absent(file, error) ? undefined : unavailable; }
  };
  for (const file of paths.files) { const error = inspect(file); if (error) return error; }
  for (const dir of paths.directories ?? []) {
    try {
      const stat = lstatSync(dir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) return unavailable;
      for (const name of readdirSync(dir).filter((name) => !name.startsWith('.') && name.endsWith('.json')).sort()) {
        const error = inspect(path.join(dir, name)); if (error) return error;
      }
    } catch (error) { if (!absent(dir, error)) return unavailable; }
  }
  for (const file of paths.opaqueFiles ?? []) {
    try { statSync(file); return unavailable; }
    catch (error) { if (!absent(file, error)) return unavailable; }
  }
  return undefined;
}

/**
 * `claude -p` for one answer. Deep: read-only tools on top of Claude Code's own prompt. Quick: no
 * tools, no MCP servers to connect and no skills to load, so the first words arrive in seconds.
 */
export function claudeAskArgs(input: Pick<AskInput, 'system' | 'model' | 'effort' | 'contextWindow' | 'quick' | 'dirs' | 'transcriptOnly' | 'images'>): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence'];
  if (input.images?.length) args.push('--input-format', 'stream-json');
  if (input.transcriptOnly) args.push('--system-prompt', input.system, '--tools', '', '--strict-mcp-config', '--disallowedTools', '*', '--disable-slash-commands', '--restricted', '--settings', JSON.stringify({ disableAllHooks: true, disableClaudeAiConnectors: true }));
  else if (input.quick) args.push('--system-prompt', input.system, '--tools', '', '--strict-mcp-config', '--disable-slash-commands');
  else if (input.dirs !== undefined) {
    if (input.dirs.length) args.push('--add-dir', ...input.dirs.map((d) => d.path));
    args.push('--append-system-prompt', input.system,
      '--tools', CLAUDE_ACROSS_TOOLS, '--allowedTools', CLAUDE_ACROSS_TOOLS,
      '--strict-mcp-config', '--disallowedTools', 'mcp__*', '--disable-slash-commands',
      '--restricted', '--settings', JSON.stringify({ disableAllHooks: true }));
  } else args.push('--append-system-prompt', input.system, '--allowedTools', CLAUDE_READ_ONLY.join(','));
  if (input.model) args.push('--model', input.model);
  if (input.effort) args.push('--effort', input.effort);
  if (input.contextWindow !== undefined) args.push('--autocompact', String(input.contextWindow));
  return args;
}

/** `codex exec` for one answer, read-only, on the model and effort picked (its own defaults when left out). */
export function codexAskArgs(input: Pick<AskInput, 'cwd' | 'model' | 'effort' | 'contextWindow' | 'widgetOnly'>, imageFiles: string[] = []): string[] {
  const args = ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--json', '-C', input.cwd];
  if (input.widgetOnly) {
    args.unshift('--ask-for-approval', 'never');
    args.push('--ignore-user-config', '--ignore-rules', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0');
    for (const feature of ['apps', 'plugins', 'hooks', 'shell_tool', 'unified_exec', 'multi_agent', 'memories']) {
      args.push('-c', `features.${feature}=false`);
    }
  }
  if (input.model) args.push('-m', input.model);
  if (input.effort) args.push('-c', `model_reasoning_effort="${input.effort}"`);
  if (input.contextWindow !== undefined) args.push('-c', `model_context_window=${input.contextWindow}`);
  for (const file of imageFiles) args.push('--image', file);
  args.push('-');
  return args;
}

/** codex exec accepts local files. widgetText owns a unique temporary cwd and
 * removes it in finally, including on an interrupted or partially written run. */
export async function codexWidgetArgs(input: AskInput): Promise<string[]> {
  if (!input.images?.length) return codexAskArgs(input);
  if (!input.widgetOnly) throw Error('Attach screenshots in the widget designer.');
  const files: string[] = [];
  for (const image of input.images) {
    const file = 'reference-' + (files.length + 1) + (image.mediaType === 'image/png' ? '.png' : '.jpg');
    await fs.writeFile(path.join(input.cwd, file), image.data, {encoding:'base64', mode:0o600, flag:'wx'});
    files.push(file);
  }
  return codexAskArgs(input, files);
}

function quickDir(): string {
  const dir = path.join(os.tmpdir(), 'nethos-quick');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export const claudeCliProvider: AgentProvider = {
  id: 'claude-cli',
  supportsImages: true,
  label: 'Claude Code (subscription)',
  description: 'Runs `claude -p` with your Claude sign-in. Read-only: it can read files and git history in the project.',
  supportsThreadAsk: true,

  async available() {
    const bin = claudeBinary();
    if (!bin) return { ok: false, detail: 'Claude Code CLI not found. Set its path in Settings.' };
    // Installed is not enough: a signed-out CLI fails every ask.
    const r = await run(bin, ['auth', 'status', '--json'], { env: childEnv(bin), timeoutMs: 10_000 });
    let status: { loggedIn?: boolean } = {};
    try {
      status = JSON.parse(r.stdout);
    } catch {
      /* a CLI without `auth status`: let the ask itself say */
    }
    return status.loggedIn === false ? { ok: false, signIn: true, detail: `Claude Code is not signed in for use outside the Claude app. Sign it in once from Terminal with ${loginCommand(bin)}.` } : { ok: true, detail: bin };
  },

  async ask(input, emit, signal) {
    if (signal.aborted) return;
    if (input.transcriptOnly || (input.dirs !== undefined && !input.quick)) {
      const label = input.widgetOnly ? 'Widgets with Claude Code' : input.transcriptOnly ? 'Thread Ask with Claude Code' : undefined;
      const error = claudeAcrossPolicyError(undefined, label);
      if (error) return emit({ type: 'error', message: error });
    }
    const bin = claudeBinary();
    if (!bin) return emit({ type: 'error', message: 'Claude Code CLI not found' });
    const args = claudeAskArgs(input);
    emit({ type: 'status', text: 'Asking Claude…' });
    let gotText = false;
    let failed = false;
    // Text arrives as it is written; the whole message that follows repeats it.
    let streamed = false;
    // A quick answer reads nothing in the project, so it starts in an empty folder: no project
    // instructions, hooks or settings to load first (about half the wait for the first words).
    const cwd = input.transcriptOnly ? mkdtempSync(path.join(os.tmpdir(), 'nethos-thread-ask-')) : input.quick ? quickDir() : input.cwd;
    const res = await runLines(bin, args, claudeStdin(input), cwd, signal, (line) => {
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (ev.type === 'stream_event') {
        const e = ev.event as { type?: string; content_block?: { type?: string }; delta?: { type?: string; text?: string } } | undefined;
        if (e?.type === 'content_block_start' && e.content_block?.type === 'text' && gotText) emit({ type: 'text', text: '\n\n' });
        else if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
          emit({ type: 'text', text: e.delta.text });
          gotText = true;
          streamed = true;
        }
      } else if (ev.type === 'assistant') {
        // The CLI's own notices ("Not logged in") come as synthetic messages; the result below reports them as errors.
        if ((ev.message as { model?: string })?.model === '<synthetic>') return;
        const content = (ev.message as { content?: { type: string; text?: string; name?: string; input?: Record<string, unknown> }[] })?.content ?? [];
        for (const b of content) {
          if (b.type === 'text' && b.text) {
            if (streamed) continue;
            emit({ type: 'text', text: (gotText ? '\n\n' : '') + b.text });
            gotText = true;
          } else if (b.type === 'tool_use') {
            const arg = (b.input?.command ?? b.input?.file_path ?? b.input?.pattern ?? '') as string;
            emit({ type: 'status', text: `${b.name} ${String(arg).slice(0, 80)}` });
          }
        }
      } else if (ev.type === 'result') {
        const u = ev.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number } | undefined;
        failed = ev.is_error === true;
        if (failed) emit({ type: 'error', message: claudeError(String(ev.result ?? 'Claude returned an error'), bin) });
        else if (!gotText && typeof ev.result === 'string') emit({ type: 'text', text: ev.result });
        emit({
          type: 'done',
          usage: { inputTokens: (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0), outputTokens: u?.output_tokens, costUsd: ev.total_cost_usd as number | undefined },
        });
      }
    }).finally(() => input.transcriptOnly ? fs.rm(cwd, { recursive: true, force: true }).catch(() => {}) : undefined);
    // The result already said what went wrong; the exit code adds nothing.
    if (res.code !== 0 && !signal.aborted && !failed) emit({ type: 'error', message: res.stderr.trim().split('\n').slice(-3).join(' ') || `claude exited ${res.code}` });
  },
};

export const codexCliProvider: AgentProvider = {
  id: 'codex-cli',
  supportsImages: true,
  label: 'Codex (subscription)',
  description: 'Runs `codex exec` in a read-only sandbox with your ChatGPT sign-in.',

  async available() {
    const bin = codexBinary();
    if (!bin) return { ok: false, detail: 'Codex CLI not found. Set its path in Settings.' };
    // Installed is not enough: a signed-out CLI fails every ask.
    const r = await run(bin, ['login', 'status'], { env: childEnv(bin), timeoutMs: 10_000 });
    return codexSignedOut(`${r.stdout}\n${r.stderr}`)
      ? { ok: false, signIn: true, detail: `Codex is not signed in. Sign it in once from Terminal with "${bin}" login.` }
      : { ok: true, detail: bin };
  },

  async ask(input, emit, signal) {
    if (input.transcriptOnly) return emit({ type: 'error', message: 'Thread-only Ask needs an answer provider that can disable all tools.' });
    // An empty mcp_servers override merges with the user's config rather than clearing it.
    // Until Codex has a verified invocation-wide all-off switch, do not start a cross-project
    // run which might connect to Slack, mail or another configured server.
    if (input.dirs !== undefined && !input.quick) return emit({ type: 'error', message: 'Codex Deep across projects is unavailable because this CLI has no verified way to disable every connected tool server for one run. Choose Claude Code or the API.' });
    const bin = codexBinary();
    if (!bin) return emit({ type: 'error', message: 'Codex CLI not found' });
    const args = await codexWidgetArgs(input);
    emit({ type: 'status', text: 'Asking Codex…' });
    let gotText = false;
    let done = false;
    const prompt = `${input.system}\n\n${composePrompt(input)}`;
    const res = await runLines(bin, args, prompt, input.cwd, signal, (line) => {
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      const item = ev.item as { type?: string; text?: string; command?: string } | undefined;
      if (ev.type === 'item.completed' && item?.type === 'agent_message' && item.text) {
        emit({ type: 'text', text: (gotText ? '\n\n' : '') + item.text });
        gotText = true;
      } else if (ev.type === 'item.started' && item?.type === 'command_execution') {
        emit({ type: 'status', text: String(item.command ?? 'running a command').slice(0, 100) });
      } else if (ev.type === 'turn.completed') {
        const u = ev.usage as { input_tokens?: number; output_tokens?: number } | undefined;
        done = true;
        emit({ type: 'done', usage: { inputTokens: u?.input_tokens, outputTokens: u?.output_tokens } });
      } else if (ev.type === 'turn.failed' || ev.type === 'error') {
        emit({ type: 'error', message: String((ev.error as { message?: string })?.message ?? ev.message ?? 'Codex failed') });
      }
    });
    if (res.code !== 0 && !signal.aborted) emit({ type: 'error', message: res.stderr.trim().split('\n').slice(-3).join(' ') || `codex exited ${res.code}` });
    else if (!done) emit({ type: 'done' });
  },
};
