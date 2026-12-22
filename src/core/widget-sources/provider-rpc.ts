// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { execFile, spawn } from 'node:child_process';
import { childEnv } from '../agent/cli';
import { claudeConnectorEnv } from '../tools';
import { object } from './provider-schema';

/** Only the selected host handles its account and MCP connections. Never forward the app window's token. */
function hostEnv(binary: string, connector?: 'claude') {
  const env = connector === 'claude' ? claudeConnectorEnv(childEnv(binary)) : childEnv(binary);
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

export function listOutput(binary: string, args: string[], cwd: string, signal: AbortSignal, connector?: 'claude'): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Tool discovery was cancelled or timed out.'));
    const child = execFile(binary, args, {
      cwd, env: hostEnv(binary, connector), maxBuffer: 512 * 1024, timeout: 40_000, killSignal: 'SIGKILL', signal,
    }, (error, stdout) => {
      if (error) reject(new Error('The host could not list its tools. Check its connection and try again.'));
      else resolve(stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''));
    });
    child.stdin?.end();
  });
}

export type CodexToolRequest = (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>;

export type CodexSourceFailure = 'unsupported' | 'policy' | 'approval' | 'timeout' | 'connection' | 'protocol' | 'rejected';
/** Host diagnostics can contain account data. Carry only a safe category and numeric RPC code. */
export class CodexSourceError extends Error {
  constructor(readonly kind: CodexSourceFailure, message: string, readonly rpcCode?: number) { super(message); }
}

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
  const fail = (message: string, kind: CodexSourceFailure = 'protocol') => {
    closed ??= new CodexSourceError(kind, message);
    pending?.reject(closed);
    pending = undefined;
  };
  const abort = () => fail('The source check was cancelled or timed out.', 'timeout');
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
        // Never answer a host approval, elicitation or sign-in request. Closing
        // this owned connection cannot affect a user's existing threads.
        if ('id' in frame) return fail('The host requires an approval or sign-in. Resolve it in the host and retry.', 'approval');
        continue; // Host notifications carry no tool output.
      }
      if (!pending || pending.id !== frame.id) return fail('The host response did not match the source request.');
      const listener = pending;
      pending = undefined;
      if (frame.error) {
        const code = object(frame.error) && typeof frame.error.code === 'number' ? frame.error.code : undefined;
        // A JSON-RPC error rejects this request, not the initialized connection.
        // Only method-not-found permits optional protocol feature fallback.
        listener.reject(new CodexSourceError(code === -32601 ? 'unsupported' : 'rejected', code === -32601
          ? 'This Codex version does not support the requested source operation. Update Codex and retry.'
          : 'Codex rejected the source request. Check its managed requirements and connection.', code));
      } else if (!object(frame.result)) {
        const error = new CodexSourceError('protocol', 'Codex returned an unreadable source response.');
        listener.reject(error);
        closed = error;
      } else listener.resolve(frame.result);
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME_BYTES) fail('The host returned too much data. Narrow the tool search.');
  });
  child.on('error', () => fail('Codex could not start. Check the CLI path in Settings.', 'connection'));
  child.stdin.on('error', () => fail('The source connection closed.', 'connection'));
  child.on('close', () => fail('The source connection closed.', 'connection'));
  const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + '\n');
  const request: CodexToolRequest = (method, params) => new Promise((resolve, reject) => {
    if (closed) return reject(closed);
    if (signal.aborted) return reject(new CodexSourceError('timeout', 'The source check was cancelled or timed out.'));
    if (pending) return reject(new CodexSourceError('protocol', 'Wait for the current source request to finish.'));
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
    fail('The source connection closed.', 'connection');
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
    let approvalPolicy = 'never';
    try {
      const result = await request('configRequirements/read', {});
      const requirements = result.requirements;
      if (requirements !== null && !object(requirements))
        throw new CodexSourceError('protocol', 'Codex did not return readable managed requirements.');
      if (object(requirements)) {
        const allowed = requirements.allowedApprovalPolicies;
        const sandboxes = requirements.allowedSandboxModes;
        if (requirements.allowLocal === false || sandboxes !== undefined && sandboxes !== null &&
            (!Array.isArray(sandboxes) || !sandboxes.includes('read-only')))
          throw new CodexSourceError('policy', 'Managed Codex requirements do not allow a local read-only source session.');
        if (allowed !== undefined && allowed !== null) {
          if (!Array.isArray(allowed)) throw new CodexSourceError('protocol', 'Codex did not return readable approval requirements.');
          const selected = ['never', 'on-request', 'untrusted'].find(policy => allowed.includes(policy));
          if (!selected) throw new CodexSourceError('policy', 'Managed Codex requirements do not allow a supported source approval policy.');
          approvalPolicy = selected;
        }
      }
    } catch (error) {
      // Older hosts may lack this optional read. Never turn auth, policy,
      // transport or malformed-response failures into a less constrained retry.
      if (!(error instanceof CodexSourceError && error.kind === 'unsupported' && error.rpcCode === -32601)) throw error;
    }
    const started = await request('thread/start', { cwd, ephemeral: true, approvalPolicy, sandbox: 'read-only',
      ...(approvalPolicy === 'never' ? {} : { approvalsReviewer: 'user' }) });
    const { thread, sandbox } = started;
    if (!object(thread) || typeof thread.id !== 'string' || !/^[\w-]{1,128}$/.test(thread.id) ||
        thread.ephemeral !== true || thread.cwd !== cwd || started.cwd !== cwd || started.approvalPolicy !== approvalPolicy ||
        !object(sandbox) || sandbox.type !== 'readOnly' || sandbox.networkAccess !== undefined && sandbox.networkAccess !== false ||
        approvalPolicy !== 'never' && started.approvalsReviewer !== undefined && started.approvalsReviewer !== 'user')
      throw new CodexSourceError('policy', 'Codex could not confirm a private, read-only source session without automatic approval.');
    return await visit(request, thread.id);
  });
}
