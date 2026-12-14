// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { execFile, spawn } from 'node:child_process';
import { childEnv } from '../agent/cli';
import { object } from './provider-schema';

/** Only the selected host handles its account and MCP connections. Never forward the app window's token. */
function hostEnv(binary: string) {
  const env = childEnv(binary);
  for (const key of Object.keys(env)) if (key.startsWith('NETHOS_') || key.startsWith('CROSSOVER_')) delete env[key];
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return env;
}

const MAX_PROTOCOL_BYTES = 12 * 1024 * 1024;
const MAX_FRAME_BYTES = 6 * 1024 * 1024;
export const hostTimeout = (signal?: AbortSignal) => {
  const deadline = AbortSignal.timeout(40_000);
  return signal ? AbortSignal.any([deadline, signal]) : deadline;
};

export function listOutput(binary: string, args: string[], cwd: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Tool discovery was cancelled or timed out.'));
    const child = execFile(binary, args, {
      cwd, env: hostEnv(binary), maxBuffer: 512 * 1024, timeout: 40_000, killSignal: 'SIGKILL', signal,
    }, (error, stdout) => {
      if (error) reject(new Error('The host could not list its tools. Check its connection and try again.'));
      else resolve(stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''));
    });
    child.stdin?.end();
  });
}

export type CodexToolRequest = (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Run one visitor on a private, initialized stdio connection. Account reads need no thread. */
export async function withCodexConnection<T>(binary: string, cwd: string, signal: AbortSignal,
  visit: (request: CodexToolRequest) => Promise<T>, codexHome?: string): Promise<T> {
  if (signal.aborted) throw new Error('The source check was cancelled or timed out.');
  const child = spawn(binary, ['-c', 'features.hooks=false', 'app-server', '--listen', 'stdio://'], {
    cwd, env: { ...hostEnv(binary), ...(codexHome ? { CODEX_HOME: codexHome } : {}) }, stdio: ['pipe', 'pipe', 'ignore'], shell: false,
  });
  let nextId = 0;
  let pending: { id: number; resolve(value: Record<string, unknown>): void; reject(reason: Error): void } | undefined;
  let closed: Error | undefined;
  const fail = (message: string) => {
    closed ??= new Error(message);
    pending?.reject(closed);
    pending = undefined;
  };
  const abort = () => fail('The source check was cancelled or timed out.');
  signal.addEventListener('abort', abort, { once: true });
  let bytes = 0;
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (part: string) => {
    if (closed) return;
    bytes += Buffer.byteLength(part);
    if (bytes > MAX_PROTOCOL_BYTES) return fail('The host returned too much data. Narrow the tool search.');
    buffer += part;
    let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (Buffer.byteLength(line) > MAX_FRAME_BYTES) return fail('The host returned too much data. Narrow the tool search.');
      if (!line.trim()) continue;
      let frame: unknown;
      try { frame = JSON.parse(line); } catch { return fail('The host returned an unreadable response.'); }
      if (!object(frame)) return fail('The host returned an unreadable response.');
      if ('method' in frame) {
        if ('id' in frame) return fail('The host requires an approval or sign-in. Resolve it in the host and retry.');
        continue; // Host notifications carry no tool output.
      }
      if (!pending || pending.id !== frame.id) return fail('The host response did not match the source request.');
      if (frame.error || !object(frame.result)) return fail('Codex rejected the source request. Check the connection and update Codex if needed.');
      const listener = pending;
      pending = undefined;
      listener.resolve(frame.result);
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME_BYTES) fail('The host returned too much data. Narrow the tool search.');
  });
  child.on('error', () => fail('Codex could not start. Check the CLI path in Settings.'));
  child.stdin.on('error', () => fail('The source connection closed.'));
  child.on('close', () => fail('The source connection closed.'));
  const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + '\n');
  const request: CodexToolRequest = (method, params) => new Promise((resolve, reject) => {
    if (closed) return reject(closed);
    if (signal.aborted) return reject(new Error('The source check was cancelled or timed out.'));
    const id = ++nextId;
    pending = { id, resolve, reject };
    send({ id, method, params });
  });
  try {
    await request('initialize', { clientInfo: { name: 'nethos_widgets', version: '1' }, capabilities: { experimentalApi: true } });
    send({ method: 'initialized' });
    return await visit(request);
  } finally {
    signal.removeEventListener('abort', abort);
    fail('The source connection closed.');
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const force = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 500);
      force.unref();
      child.once('close', () => clearTimeout(force));
    }
  }
}

/** Tool discovery runs on its own verified, ephemeral, read-only thread. */
export function withCodexTools<T>(binary: string, cwd: string, signal: AbortSignal,
  visit: (request: CodexToolRequest, threadId: string) => Promise<T>): Promise<T> {
  return withCodexConnection(binary, cwd, signal, async request => {
    const started = await request('thread/start', { cwd, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only' });
    const { thread, sandbox } = started;
    if (!object(thread) || typeof thread.id !== 'string' || !/^[\w-]{1,128}$/.test(thread.id) ||
        thread.ephemeral !== true || thread.cwd !== cwd || started.cwd !== cwd || started.approvalPolicy !== 'never' ||
        !object(sandbox) || sandbox.type !== 'readOnly' || sandbox.networkAccess === true)
      throw new Error('Codex could not confirm a private, read-only source session.');
    return await visit(request, thread.id);
  });
}
