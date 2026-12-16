// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RecordCall, RecordMessage } from '../record/schema';
import type { ThreadDetail } from './types';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { run } from '../util';
import { freshStatus } from '../status';
import type { Session } from '../types';
import { childEnv, claudeBinary, claudeError, codexBinary } from '../agent/cli';

/**
 * Getting an answer to a thread. Sending from
 * here resumes the thread headless (`claude -p --resume`, `codex exec resume`),
 * which only stays one conversation when no app has the thread open: an open
 * window would not see the reply and would carry on from where it was.
 */

const APP: Record<string, string> = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor' };
const sessionUUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function needsNativePrompt(s: Session) {
  return s.waiting || (s.status?.status === 'needs-you' && s.status.reason !== 'question');
}

export function canSend(s: Session, enabled: boolean): { ok: boolean; why: string } {
  if (s.tool === 'cursor') return { ok: false, why: 'Reply in the Cursor conversation or leave a message for a Nethos check-in.' };
  if (s.tool !== 'claude' && s.tool !== 'codex') return { ok: false, why: `Sending to ${s.tool} isn’t supported.` };
  if (s.status?.status === 'unknown' || s.status?.disagreement || (s.status && !freshStatus(s.status, Date.now())))
    return { ok: false, why: 'Refresh the thread before starting a turn.' };
  if (s.closed) return { ok: false, why: 'Restore tracking before starting a turn.' };
  if (s.kind !== 'main') return { ok: false, why: 'Only main conversations can start a turn here.' };
  if (needsNativePrompt(s)) return { ok: false, why: 'Review the pending prompt in the original app.' };
  if (s.busy || s.status?.status === 'working' || s.status?.status === 'self-waiting') return { ok: false, why: 'This thread already has a turn in progress.' };
  if (s.live) return { ok: false, why: `This thread is open in ${APP[s.tool]}. Starting another session could split its history.` };
  if (!existsSync(s.worktreePath ?? s.cwd)) return { ok: false, why: 'Its folder no longer exists.' };
  if (!sessionUUID.test(s.nativeId) || s.id !== s.tool + ':' + s.nativeId)
    return { ok: false, why: 'Nethos could not verify the original thread ID.' };
  if (!enabled) return { ok: false, why: 'Sending is off. Turn it on under Coordinate → Rules.' };
  return {
    ok: true,
    why:
      s.tool === 'claude'
        ? 'Runs the thread’s next turn in the background (claude -p --resume). Tools your Claude settings don’t already allow are refused, since no one is there to approve them.'
        : 'Runs the thread’s next turn in the background (codex exec resume), with your Codex sandbox and approval settings.',
  };
}

/** Codex can accept a follow-up for an open session without launching a competing turn.
 * Bind the action to the observed destination. Never resolve an ID from a display name. */
export function codexQueueTarget(s: Session, phase: ThreadDetail['phase']): string | undefined {
  if (s.tool !== 'codex' || s.kind !== 'main' || s.closed || !(s.live || s.busy) ||
      !s.projectId || phase === 'approval' || needsNativePrompt(s) || s.status?.status === 'unknown' || s.status?.disagreement ||
      (s.status && !freshStatus(s.status, Date.now())) || s.id !== 'codex:' + s.nativeId ||
      !sessionUUID.test(s.nativeId)) return;
  const cwd = s.worktreePath ?? s.cwd;
  if (!cwd || !existsSync(cwd)) return;
  return createHash('sha256').update(JSON.stringify([s.id, s.projectId, cwd, s.branch, s.reportedBranch])).digest('hex');
}

let queueProbe: { bin: string; version: number; supported: Promise<boolean> } | undefined;
export async function codexQueueBinary(): Promise<string | undefined> {
  const bin = codexBinary();
  if (!bin) return;
  try {
    const version = statSync(bin).mtimeMs;
    if (queueProbe?.bin !== bin || queueProbe.version !== version) {
      const supported = run(bin, ['queue', '--help'], { env: childEnv(bin), timeoutMs: 3000, maxBuffer: 65536 })
        .then(r => r.code === 0 && /codex queue\b/i.test(r.stdout) && r.stdout.includes('--thread') && r.stdout.includes('--message'));
      queueProbe = { bin, version, supported };
    }
    const probe = queueProbe;
    if (await probe.supported) return bin;
    if (queueProbe === probe) queueProbe = undefined;
  } catch {
    return;
  }
}

/** A successful command confirms queue acceptance only. Never retry or echo CLI errors
 * (execFile can put the entire user message in an error). */
export async function enqueueCodex(bin: string, session: Session, text: string): Promise<void> {
  if (!text.trim() || text.includes('\0') || Buffer.byteLength(text) > 32_768)
    throw new Error('Enter a text message up to 32 KB for Codex.');
  const result = await run(bin, ['queue', '--thread', session.nativeId, '--message=' + text], {
    cwd: session.worktreePath ?? session.cwd, env: childEnv(bin), timeoutMs: 15_000, maxBuffer: 65536,
  });
  if (result.code !== 0) throw new Error('Couldn’t confirm the queue. Check this thread in Codex before retrying.');
}

/** A tool can be connected without a particular thread ever checking its mailbox. */
export function mailboxActivity(calls: RecordCall[], projectId: string | undefined) {
  const connected = new Set<string>();
  const latest = new Map<string, number>();
  for (const call of calls) {
    if (!call.ok || call.via !== 'mcp' || !call.thread) continue;
    connected.add(call.thread.split(':')[0]);
    if (!projectId || call.mailboxProject !== projectId || (call.what !== 'context' && call.what !== 'inbox')) continue;
    latest.set(call.thread, Math.max(latest.get(call.thread) ?? 0, call.at));
  }
  return { connected, latest };
}

/** The server chooses the primary action from observed check-ins, without starting any work. */
export function deliveryChoices(s: Pick<Session, 'id' | 'tool' | 'closed'>, send: ThreadDetail['send'], activity: ReturnType<typeof mailboxActivity>, queued: RecordMessage[], tracked = true, now = Date.now()): ThreadDetail['deliver'] {
  const seen = activity.latest.get(s.id);
  const recent = seen !== undefined && now - seen <= 7 * 86_400_000;
  const ok = tracked && !s.closed;
  let why: string;
  if (!tracked) why = 'That thread is no longer tracked.';
  else if (s.closed) why = 'This thread is closed in Nethos. Reopen it before leaving a message.';
  else if (recent) {
    const minutes = Math.max(1, Math.round((now - seen!) / 60_000));
    const ago = minutes < 90 ? `${minutes} min ago` : minutes < 2160 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
    why = `It gets this the next time it checks in with Nethos (last check-in ${ago}).`;
  } else if (seen !== undefined) why = 'This thread last checked its Nethos inbox more than 7 days ago. Ask it to check again to pick up your message.';
  else if (activity.connected.has(s.tool)) why = 'Mailbox pickup is unconfirmed for this thread. Ask it to check its Nethos inbox or use the check-in block.';
  else why = `No ${APP[s.tool] ?? s.tool} thread has called Nethos. Connect it first (Connected tools).`;
  return { best: ok && send.ok ? 'send' : ok && recent ? 'queue' : 'native', send, queue: { ok, why, ...(seen !== undefined ? { seen } : {}) }, queued };
}

function lastLine(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8').trim().split('\n').pop()?.trim().slice(0, 300) || undefined;
  } catch {
    return undefined;
  }
}

/** A model and effort picked for one reply; left out, the thread keeps its own. */
export interface ReplyChoice {
  model?: string;
  effort?: string;
}

/**
 * The CLI arguments that run a thread's next turn. Unless you pick otherwise the thread keeps the
 * model and effort it is set to: a resumed thread would otherwise take the CLI's defaults, which
 * may not be what its context was built with.
 */
export function replyArgs(s: Pick<Session, 'tool' | 'nativeId' | 'model' | 'effort'>, choice: ReplyChoice = {}): string[] {
  const model = [choice.model, s.model].find((m) => m && /^[\w.:[\]-]{1,80}$/.test(m));
  const effort = [choice.effort, s.effort].find((e) => e && /^[a-z]{2,12}$/.test(e));
  return s.tool === 'claude'
    ? ['-p', '--resume', s.nativeId, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])]
    : ['exec', 'resume', '--skip-git-repo-check', ...(model ? ['-m', model] : []), ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []), s.nativeId, '-'];
}

/** Start the thread's next turn with `text`. Resolves once it is running, or with the error if it fails at once. */
export function sendReply(s: Session, text: string, logFile: string, choice: ReplyChoice = {}): Promise<{ ok: boolean; error?: string }> {
  const bin = s.tool === 'claude' ? claudeBinary() : codexBinary();
  if (!bin) return Promise.resolve({ ok: false, error: `${APP[s.tool]} CLI not found` });
  const args = replyArgs(s, choice);
  const out = openSync(logFile, 'a', 0o600);
  const child = (() => {
    try {
      return spawn(bin, args, { cwd: s.worktreePath ?? s.cwd, env: childEnv(bin), stdio: ['pipe', out, out], detached: true });
    } finally { closeSync(out); }
  })();
  return new Promise((resolve) => {
    // A turn that survives this long has started; it carries on detached and shows up in the transcript.
    const started = setTimeout(() => {
      child.unref();
      resolve({ ok: true });
    }, 15_000);
    child.stdin?.once('error', () => {
      clearTimeout(started);
      resolve({ ok: false, error: 'Couldn’t confirm the reply. Check this thread before retrying.' });
    });
    child.on('error', (e) => {
      clearTimeout(started);
      resolve({ ok: false, error: String(e) });
    });
    child.on('exit', (code) => {
      clearTimeout(started);
      if (code === 0) return resolve({ ok: true });
      const last = lastLine(logFile);
      const why = last && (s.tool === 'claude' ? claudeError(last, bin) : last).replace(/\.$/, '');
      resolve({ ok: false, error: `${APP[s.tool]} exited with code ${code}${why ? `: ${why}` : ''}. Its output is in ${logFile}.` });
    });
    child.stdin?.end(text);
  });
}
