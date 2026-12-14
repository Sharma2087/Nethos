// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../settings';
import type { RecordCall } from './schema';

/**
 * The record's own files. Everything an agent writes lands here and nowhere else:
 *
 *   data/record/<project slug>/claims.jsonl    "I am about to change these files"
 *   data/record/<project slug>/notes.jsonl     decision, handoff and risk notes agents left
 *   data/record/<project slug>/reports.jsonl   what an agent says it did when it finished
 *   data/record/<project slug>/overlaps.jsonl  when a collision was first seen and when it ended
 *   data/record/<project slug>/messages.jsonl messages queued by the window, delivered or cancelled
 *   data/record/calls.jsonl                    who called the record, the newest 2,000
 *
 * One JSON object per line, appended. Lines are only removed by the memory rules (hygiene.ts).
 */
export type RecordFile = 'claims' | 'notes' | 'reports' | 'overlaps' | 'messages';

export const recordRoot = () => path.join(DATA_DIR, 'record');
export const recordFile = (slug: string, file: RecordFile) => path.join(recordRoot(), slug, `${file}.jsonl`);
export const callsFile = () => path.join(recordRoot(), 'calls.jsonl');

export function readLines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  const out: T[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      /* torn line */
    }
  }
  return out;
}

export function appendLine(file: string, row: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(row) + '\n');
}

export const readRecord = <T>(slug: string, file: RecordFile): T[] => readLines<T>(recordFile(slug, file));
export const appendRecord = (slug: string, file: RecordFile, row: unknown): void => appendLine(recordFile(slug, file), row);

const CALLS_KEEP = 2000;
let callsSince = 0;

/** Who called what. Trimmed back to the newest 2,000 every few hundred calls. */
export function logCall(call: RecordCall): void {
  try {
    appendLine(callsFile(), call);
    if (++callsSince < 400) return;
    callsSince = 0;
    const all = readLines<RecordCall>(callsFile());
    if (all.length <= CALLS_KEEP) return;
    const tmp = `${callsFile()}.${process.pid}.tmp`;
    writeFileSync(tmp, all.slice(-CALLS_KEEP).map((c) => JSON.stringify(c)).join('\n') + '\n');
    renameSync(tmp, callsFile());
  } catch {
    /* a log line is never worth failing a call for */
  }
}

export const readCalls = (): RecordCall[] => readLines<RecordCall>(callsFile());
