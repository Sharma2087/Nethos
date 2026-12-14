// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { object } from './provider-schema';
import { assertTaskListStart, checkTaskMetadata, cursorInputs, isOpaqueCursor, mapTaskResult, taskMetadata, taskRows, validateTaskBinding } from './tasks';
import type { TaskBinding, TaskCounts } from './types';

const MAX_PAGES = 10;
const MAX_ROWS = 10_000;
const MAX_BYTES = 4 * 1024 * 1024;
const unsupported = 'The source uses ambiguous or unsupported pagination. Narrow the query or choose a complete list.';
const inconsistent = 'The source changed its pagination or returned an incomplete result. Refresh the widget again.';
const tooLarge = 'The project result exceeds the widget’s paging limit. Narrow the source filters.';

interface Marker {
  path: string;
  name: string;
  token?: string;
}

function nextMarker(metadata: ReturnType<typeof taskMetadata>): Marker | undefined {
  let marker: Marker | undefined;
  for (const meta of metadata) {
    for (const [name, value] of Object.entries(meta.value)) {
      if (!cursorInputs(name).length) continue;
      if (marker || !meta.adjacent || /(?:^|\.)(_?links)$/.test(meta.path)) throw new Error(unsupported);
      marker = { path: meta.path, name };
      if (value === '' || value === null) continue;
      if (!isOpaqueCursor(value)) throw new Error(unsupported);
      marker.token = value;
    }
  }
  return marker;
}

function cursorArgument(schema: Record<string, unknown>, name: string): string {
  if (schema.type !== 'object' || !object(schema.properties)) throw new Error(unsupported);
  const properties = schema.properties;
  const keys = cursorInputs(name).filter(key => Object.hasOwn(properties, key));
  if (keys.length !== 1) throw new Error(unsupported);
  const prop = properties[keys[0]];
  if (!object(prop)) throw new Error(unsupported);
  const types = Array.isArray(prop.type) ? prop.type : [prop.type];
  if (!types.includes('string') || types.some(type => type !== 'null' && type !== 'string')) throw new Error(unsupported);
  return keys[0];
}

interface PageTotal { path: string; value: number }

/** During traversal, inspect totals against the entire sequence and all other signals on their original page. */
function pageSignals(metadata: ReturnType<typeof taskMetadata>, rows: unknown[], marker: Marker | undefined, page: number) {
  const other: [string, unknown][] = [];
  let total: PageTotal | undefined;
  let explicitEnd = false;
  for (const meta of metadata) {
    for (const [name, value] of Object.entries(meta.value)) {
      if (marker?.path === meta.path && marker.name === name) continue;
      const key = name.toLowerCase().replace(/[_-]/g, '');
      if (['total', 'totalcount', 'totalrecords', 'totalitems', 'totaltasks', '@odata.count'].includes(key)) {
        if (total || !meta.adjacent) throw new Error(unsupported);
        const n = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new Error(inconsistent);
        if (n > MAX_ROWS) throw new Error(tooLarge);
        total = { path: meta.path + '.' + name, value: n };
      } else if (['hasmore', 'hasnext', 'hasnextpage', 'islast', 'complete', 'iscomplete'].includes(key)) {
        if (!meta.adjacent || typeof value !== 'boolean') throw new Error(unsupported);
        const more = ['islast', 'complete', 'iscomplete'].includes(key) ? !value : value;
        if (more !== Boolean(marker?.token) || (more && ['complete', 'iscomplete'].includes(key))) throw new Error(inconsistent);
        explicitEnd ||= !more;
      } else if (key === 'haspreviouspage') {
        if (!meta.adjacent || value !== (page > 1)) throw new Error(inconsistent);
      } else if (['prevcursor', 'previouscursor', 'prevpagetoken', 'previouspagetoken'].includes(key)) {
        if (!meta.adjacent || (value != null && value !== '' && (page === 1 || !isOpaqueCursor(value)))) throw new Error(inconsistent);
      } else if (['next', 'nextpage', 'nexturl', 'nextpageurl', 'nextlink', '@odata.nextlink', 'continuationtoken', 'nextcursor', 'nextpagetoken'].includes(key)) {
        throw new Error(unsupported);
      } else {
        other.push([name, value]);
      }
    }
  }
  checkTaskMetadata(other, rows.length);
  return { total, explicitEnd };
}

/**
 * A complete traversal follows one schema-declared cursor input from the beginning to a proved end.
 * Endpoint tokens, cancellation, and errors stay within this read. An opaque provider cannot certify
 * an atomic snapshot if tasks change during traversal; exact totals, when supplied, must stay stable.
 */
export async function countTaskPages(binding: TaskBinding, schema: Record<string, unknown>,
  read: (args: Record<string, unknown>) => Promise<unknown>): Promise<TaskCounts> {
  const b = validateTaskBinding(binding);
  if (b.mode === 'snapshot') throw new Error('Import a new result to update this snapshot.');
  assertTaskListStart(b.args);
  let args = b.args;
  let protocol: { path: string; name: string; input: string; total?: PageTotal } | undefined;
  const seenTokens = new Set<string>();
  const allRows: unknown[] = [];
  let bytes = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const payload = await read(args);
    if (!object(payload) && !Array.isArray(payload)) throw new Error('The source returned no structured task list.');
    bytes += Buffer.byteLength(JSON.stringify(payload));
    if (bytes > MAX_BYTES) throw new Error(tooLarge);
    const rows = taskRows(payload, b.rowsPath);
    if (allRows.length + rows.length > MAX_ROWS) throw new Error(tooLarge);
    const metadata = taskMetadata(payload, b.rowsPath);
    const marker = nextMarker(metadata);
    if (!protocol && !marker?.token) return mapTaskResult(b, payload);
    const { total, explicitEnd } = pageSignals(metadata, rows, marker, page);
    if (!protocol && marker) {
      protocol = { path: marker.path, name: marker.name, input: cursorArgument(schema, marker.name), total };
    }
    if (!protocol || (marker && (marker.name !== protocol.name || marker.path !== protocol.path)) ||
        total?.path !== protocol.total?.path || total?.value !== protocol.total?.value) throw new Error(inconsistent);
    allRows.push(...rows);
    if (!marker?.token) {
      if (total && allRows.length !== total.value) throw new Error(inconsistent);
      if (!marker && !explicitEnd && !total) throw new Error(inconsistent);
      // Apply one project filter and one de-duplication pass across every returned row.
      return { ...mapTaskResult({ ...b, rowsPath: '' }, allRows), coverage: 'complete' };
    }
    if (total && allRows.length >= total.value) throw new Error(inconsistent);
    if (seenTokens.has(marker.token)) throw new Error(inconsistent);
    if (page === MAX_PAGES || allRows.length >= MAX_ROWS) throw new Error(tooLarge);
    seenTokens.add(marker.token);
    args = { ...b.args, [protocol.input]: marker.token };
  }
  throw new Error(tooLarge);
}
