// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../core/settings';
import { pidAlive } from '../core/util';

/**
 * The thin client behind the `nethos` command and the tool server. It does no scanning of its
 * own: it finds the running Nethos through run.json and asks it. Every agent session starts
 * its own tool-server process, so a scan per process would be slow and would hammer git.
 */
export const NOT_RUNNING = "Nethos isn't running. Open the app, or run `nethos serve`.";

export class NotRunning extends Error {
  constructor() {
    super(NOT_RUNNING);
  }
}

/** The server answered, and said no: an unknown project, a bad request. */
export class RecordFailure extends Error {
  constructor(
    public status: number,
    public code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export interface Running {
  pid: number;
  port: number;
  recordToken: string;
  startedAt: number;
  version: string;
}

export function findServer(): Running | undefined {
  try {
    const run = JSON.parse(readFileSync(path.join(DATA_DIR, 'run.json'), 'utf8')) as Running;
    if (!run || typeof run.port !== 'number' || typeof run.recordToken !== 'string' || !pidAlive(run.pid)) return;
    return run;
  } catch {
    return;
  }
}

export type Params = Record<string, string | number | boolean | string[] | undefined>;

/** Ask the record. GET sends `params` as a query (a list repeats its key); POST sends `body` as JSON. */
export async function call<T>(method: 'GET' | 'POST', what: string, via: 'cli' | 'mcp', params: Params = {}, body?: unknown, timeoutMs = 45_000): Promise<T> {
  const run = findServer();
  if (!run) throw new NotRunning();
  const url = new URL(`http://127.0.0.1:${run.port}/api/record/${what}`);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || v === false) continue;
    if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, x);
    else url.searchParams.set(k, v === true ? '1' : String(v));
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { 'x-nethos-token': run.recordToken, 'x-nethos-via': via, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    // A stale run.json (the app was killed and its pid reused) reads as a refused connection.
    if ((e as Error).name === 'TimeoutError') throw new RecordFailure(504, 'timeout', 'Nethos took too long to answer. It may still be scanning; try again in a moment.');
    throw new NotRunning();
  }
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) throw new RecordFailure(res.status, data?.code, String(data?.error ?? `Nethos answered ${res.status}.`));
  return data as T;
}
