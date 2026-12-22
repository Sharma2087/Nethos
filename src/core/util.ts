// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { execFile, spawn } from 'node:child_process';
import { promises as fsp, existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Turn, TurnQuestion } from './types';
import { recordFolderAccess } from './folder-access';

export const HOME = os.homedir();

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a command without a shell. Never throws on a non-zero exit; check `code`. */
export function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number; maxBuffer?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd: opts.cwd,
        signal: opts.signal,
        timeout: opts.timeoutMs ?? 20_000,
        maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024,
        env: opts.env ?? process.env,
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? Number((err as NodeJS.ErrnoException).code) : 1) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) || (err ? err.message : '') });
      },
    );
  });
}

export async function git(cwd: string, args: string[], timeoutMs = 20_000): Promise<RunResult> {
  const result = await run('git', ['-C', cwd, '--no-optional-locks', ...args], { timeoutMs });
  // Git may reach a protected HEAD, objects or checkout after .git itself was
  // readable. Keep this local filesystem failure distinct from an empty repo.
  if (result.code !== 0 && /fatal:.*(?:permission denied|operation not permitted)/i.test(result.stderr) && !/publickey|authentication/i.test(result.stderr)) {
    recordFolderAccess({ code: /operation not permitted/i.test(result.stderr) ? 'EPERM' : 'EACCES' }, cwd, 'read');
  }
  return result;
}

/**
 * Read-only SQLite query through the macOS `sqlite3` CLI (`-json`).
 * Avoids native Node modules, so the same code runs under Node and Electron.
 */
export async function sqliteJson<T = Record<string, unknown>>(dbPath: string, sql: string, timeoutMs = 15_000): Promise<T[]> {
  if (!existsSync(dbPath)) return [];
  const uri = `file:${encodeURI(dbPath)}?mode=ro`;
  const query = (u: string) => run('sqlite3', ['-readonly', '-json', '-cmd', '.timeout 3000', u, sql], { timeoutMs });
  let res = await query(uri);
  // Some SQLite builds cannot open a checkpointed database read-only after its
  // sidecars disappear. Never retry as immutable while a WAL exists.
  if (res.code !== 0 && /unable to open database file/i.test(res.stderr) && !existsSync(`${dbPath}-wal`)) res = await query(`${uri}&immutable=1`);
  if (res.code !== 0) {
    // execFile's fallback includes the entire command, database path and SQL.
    const reason = /^Command failed/i.test(res.stderr) ? 'Could not finish reading the database.'
      : /unable to open database file/i.test(res.stderr) ? 'unable to open database file'
      : /syntax error/i.test(res.stderr) ? 'syntax error'
      : /locked|busy/i.test(res.stderr) ? 'Database is busy. Try scanning again.'
      : /no such (column|table)/i.test(res.stderr) ? 'Unsupported database layout.'
      : /spawn sqlite3 ENOENT/.test(res.stderr) ? 'SQLite is unavailable.'
      : 'Could not finish reading the database.';
    throw new Error(`sqlite3 ${path.basename(dbPath)}: ${reason}`);
  }
  const out = res.stdout.trim();
  return out ? (JSON.parse(out) as T[]) : [];
}

export function sqlString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** Map over items with at most `limit` promises in flight. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Read up to `bytes` from the start and end of a file without loading the middle. */
export async function readHeadTail(file: string, headBytes: number, tailBytes: number): Promise<{ head: string; tail: string; size: number }> {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const headLen = Math.min(size, headBytes);
    const head = Buffer.alloc(headLen);
    await fh.read(head, 0, headLen, 0);
    let tail = '';
    if (size > headLen) {
      const start = Math.max(headLen, size - tailBytes);
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      tail = buf.toString('utf8');
    }
    return { head: head.toString('utf8'), tail, size };
  } finally {
    await fh.close();
  }
}

/** Parse JSONL text, skipping partial or malformed lines (head/tail cuts produce both). */
export function parseJsonLines(text: string, keep?: (line: string) => boolean): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  // A transcript can contain millions of lines. Filter in place without holding
  // an array of every line or joining a second copy of the selected text.
  for (let start = 0; start < text.length;) {
    const end = text.indexOf('\n', start);
    const line = text.slice(start, end === -1 ? text.length : end);
    start = end === -1 ? text.length : end + 1;
    if (keep && !keep(line)) continue;
    const t = line.trim();
    if (!t || t[0] !== '{') continue;
    try {
      out.push(JSON.parse(t));
    } catch {
      /* cut line */
    }
  }
  return out;
}

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch (error) {
    recordFolderAccess(error, p, 'stat');
    return false;
  }
}

export function pidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function clip(s: string | undefined, n: number): string | undefined {
  if (!s) return s;
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1) + '…' : one;
}

function normalizeMessage(s: string) {
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

function clipMessage(t: string, n: number) {
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

/** Like clip, but keeps line breaks: for messages shown as written. */
export function clipText(s: string | undefined, n: number): string | undefined {
  return s && clipMessage(normalizeMessage(s), n);
}

export const REQUEST_LIMIT = 3000;

/** Preserve a single choice form for review. Joining two forms or silently
 * dropping a malformed option could make an unsafe alternative look unique. */
export function turnQuestion(input: unknown, wrapUp = false): TurnQuestion | undefined {
  if (!input || typeof input !== 'object') return;
  const form = input as Record<string, unknown>;
  const questions = wrapUp ? [form] : Array.isArray(form.questions) ? form.questions : [];
  const text = questions.map(q => q?.[wrapUp ? 'ask' : 'question'])
    .filter((q): q is string => typeof q === 'string' && !!q.trim()).join('\n').trim();
  if (!text) return;
  const result: TurnQuestion = { text, options: [] };
  if (questions.length !== 1) return { ...result, incomplete: true };
  const q = questions[0];
  if (q.multiSelect === true) result.multiSelect = true;
  else if (q.multiSelect !== undefined && q.multiSelect !== false) result.incomplete = true;
  const choices = wrapUp ? q.actions : q.options;
  if (choices === undefined) return result;
  if (!Array.isArray(choices)) return { ...result, incomplete: true };

  const descriptions: string[] = [];
  const labels = new Set<string>();
  const recommendations: number[] = [];
  const suffix = /\s*\(recommended\)\s*$/i;
  for (const choice of choices) {
    const action = wrapUp ? choice?.action : undefined;
    const label = choice?.label ?? action;
    if (typeof label !== 'string' || !label.trim()) {
      result.incomplete = true;
      continue;
    }
    const key = label.normalize('NFKC').replace(suffix, '').trim().toLowerCase();
    if (!key || labels.has(key)) result.incomplete = true;
    labels.add(key);
    if (choice.recommended === true || suffix.test(label)) recommendations.push(result.options.length);
    if (choice.recommended !== undefined && typeof choice.recommended !== 'boolean') result.incomplete = true;
    const details = new Set<string>();
    for (const value of [choice.description, action]) {
      if (value === undefined) continue;
      if (typeof value !== 'string') result.incomplete = true;
      else if (value.trim() && value.trim() !== label.trim()) details.add(value.trim());
    }
    result.options.push(label);
    descriptions.push([...details].join('\n'));
  }
  if (descriptions.some(Boolean)) result.descriptions = descriptions;
  if (recommendations.length === 1) result.recommended = recommendations[0];
  if (recommendations.length > 1) result.incomplete = true;
  return result;
}

/** Clip only the final exchange. A literal ellipsis is not evidence of lost instructions. */
export function finishExchange(turn: Turn, reply: string | undefined) {
  const replyLimit = 8000;
  const ask = turn.lastAsk && normalizeMessage(turn.lastAsk);
  if (ask) turn.lastAsk = clipMessage(ask, REQUEST_LIMIT);
  turn.reply = clipEnds(reply, replyLimit);
  if ((ask?.length ?? 0) > REQUEST_LIMIT || (reply?.length ?? 0) > replyLimit) turn.exchangeTruncated = true;
}

/** Keep the start and the end of a long message: the headline and the closing question. */
export function clipEnds(s: string | undefined, n: number): string | undefined {
  if (!s || s.length <= n) return s?.trim();
  const head = Math.floor(n * 0.35);
  return `${s.slice(0, head).trimEnd()}\n\n[…]\n\n${s.slice(s.length - (n - head)).trimStart()}`;
}

export function tildify(p: string): string {
  return p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p;
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
}

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;
