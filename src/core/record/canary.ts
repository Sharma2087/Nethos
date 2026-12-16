// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ScanReport } from '../sources/types';

/**
 * Says when a tool's store has probably changed shape. The readers open files and tables their
 * tools treat as internal, so the first sign of a new format is a count: entries were there and
 * none could be read, or far fewer read than a moment ago.
 */
export const FORMAT_CHANGED = 'The format may have changed';

/** A drop this steep between two scans is not people closing threads. */
const DROP = 5;
/** Below this many threads a drop to a fifth is ordinary. */
const MIN_BASELINE = 10;

export function judgeScan(report: ScanReport | undefined, lastParsed: number | undefined): { ok: boolean; detail?: string } {
  if (!report) return { ok: true };
  if (report.found > 0 && report.parsed === 0) return { ok: false, detail: `${FORMAT_CHANGED}: ${report.found} found, none could be read.` };
  if (lastParsed !== undefined && lastParsed >= MIN_BASELINE && report.parsed < lastParsed / DROP) {
    return { ok: false, detail: `${FORMAT_CHANGED}: ${report.parsed} read, ${lastParsed} on the last scan.` };
  }
  return { ok: true };
}

/** A store whose tables or columns moved fails the query itself; say what that most likely means. */
export function explainReadError(message: string): string {
  return /no such (column|table)|unsupported database layout|malformed|not a database|unexpected token|json/i.test(message) ? `${FORMAT_CHANGED}: ${message.slice(0, 200)}` : message;
}
