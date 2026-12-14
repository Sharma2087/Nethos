// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import crypto from 'node:crypto';
import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../core/settings';

/**
 * Two tokens, two reaches.
 *
 * The window's token is made at launch, lives only in memory and in the window's own address, and
 * opens everything. The record token is written to run.json so the `nethos` command and the
 * tool server agents call can find the running app; it opens paths under /api/record/ and nothing
 * else. Sending, drafts, settings, connected tools, tokens, transcripts and the Inbox are all
 * outside that prefix, so nothing that reads run.json can reach them.
 */
export const RECORD_PREFIX = '/api/record/';

const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function allowed(pathname: string, given: unknown, windowToken: string, recordToken: string): boolean {
  if (typeof given !== 'string' || !given) return false;
  if (same(given, windowToken)) return true;
  return pathname.startsWith(RECORD_PREFIX) && same(given, recordToken);
}

export interface RunFile {
  pid: number;
  port: number;
  recordToken: string;
  startedAt: number;
  version: string;
}

export const runFile = () => path.join(DATA_DIR, 'run.json');

/** Where the running server is, readable only by you. */
export function writeRunFile(run: RunFile): void {
  const f = runFile();
  writeFileSync(f, JSON.stringify(run) + '\n', { mode: 0o600 });
  chmodSync(f, 0o600);
}

/** Remove run.json on the way out, unless another server has taken it over since. */
export function removeRunFile(pid: number): void {
  try {
    const f = runFile();
    if (existsSync(f) && (JSON.parse(readFileSync(f, 'utf8')) as RunFile).pid === pid) unlinkSync(f);
  } catch {
    /* already gone */
  }
}
