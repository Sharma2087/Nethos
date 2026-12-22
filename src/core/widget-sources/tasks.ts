// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import type { WidgetData } from '../widgets/types';
import { isTaskScopeArgument, type TaskBinding, type TaskCacheEntry, type TaskCounts, type TaskField, type TaskSample } from './types';
export type { TaskBinding, TaskCacheEntry, TaskCounts, TaskField, TaskSample } from './types';

type ObjectValue = Record<string, unknown>;
const isObject = (v: unknown): v is ObjectValue => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (v: ObjectValue, key: string) => Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined;
const reserved = new Set(['__proto__', 'constructor', 'prototype']);
const privateKey = /^(?:api[_-]?(?:key|token)|(?:personal[_-]?access|access|refresh|bearer|session|auth)[_-]?token|token|password|passwd|secret|client[_-]?secret|private[_-]?key|auth(?:orization)?|cookies?|credentials?|headers?|env)$/i;
const fieldKey = (key: string) => /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(key) && !reserved.has(key) && !privateKey.test(key);
const maxRows = 10_000;

function textValue(raw: unknown, label: string, max = 160): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > max || /[\u0000-\u001f\u007f]/u.test(raw)) throw new Error('Choose a valid ' + label + '.');
  return raw.trim();
}

export function fieldPath(raw: unknown, label: string, root = false): string {
  if (root && raw === '') return '';
  const path = textValue(raw, label, 220);
  const keys = path.split('.');
  if (keys.length > 12 || !keys.every(fieldKey)) throw new Error('Use dotted field names for the ' + label + '.');
  return path;
}

export function field(row: unknown, path = ''): unknown {
  let value = row;
  if (path) for (const name of path.split('.')) {
    if (!isObject(value)) return undefined;
    value = own(value, name);
  }
  return value;
}

export function validateTaskArgs(raw: unknown): ObjectValue {
  if (!isObject(raw)) throw new Error('Enter tool arguments as a JSON object.');
  let nodes = 0;
  function clean(v: unknown, depth: number): unknown {
    if (++nodes > 400 || depth > 8) throw new Error('Use a smaller set of tool arguments.');
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
    if (typeof v === 'string' && v.length <= 4096) return v;
    if (Array.isArray(v)) return v.map(item => clean(item, depth + 1));
    if (!isObject(v)) throw new Error('Use ordinary JSON values in tool arguments.');
    const entries = Object.entries(v);
    for (const [key] of entries) {
      if (reserved.has(key) || privateKey.test(key)) throw new Error('Keep credentials and connection settings in the provider.');
      if (!key || key.length > 100 || /[\u0000-\u001f]/u.test(key)) throw new Error('A tool argument has an invalid name.');
    }
    return Object.fromEntries(entries.map(([key, value]) => [key, clean(value, depth + 1)]));
  }
  const result = clean(raw, 0) as ObjectValue;
  if (Buffer.byteLength(JSON.stringify(result)) > 16_384) throw new Error('Tool arguments are too large to save.');
  return result;
}

function labelList(raw: unknown, name: string): string[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 32) throw new Error('Enter 1–32 ' + name + ' status values.');
  return [...new Set(raw.map(v => textValue(v, name + ' status', 100).toLowerCase()))].sort();
}

function scalar(v: unknown): string | undefined {
  if (typeof v === 'string' && v.trim() && v.length <= 512) return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  if (typeof v === 'boolean') return String(v);
}

export function validateTaskBinding(raw: unknown): TaskBinding {
  if (!isObject(raw) || !isObject(raw.tool)) throw new Error('Choose a discovered task tool.');
  if (raw.mode !== undefined && raw.mode !== 'snapshot') throw new Error('Choose a live tool or a snapshot.');
  const snapshot = raw.mode === 'snapshot';
  const t = raw.tool;
  const provider = t.provider;
  if (provider !== 'codex' && provider !== 'claude' && provider !== 'cursor' && (provider !== 'hub' || snapshot)) throw new Error('Choose a supported coding tool.');
  const tool: TaskBinding['tool'] = {
    provider, server: textValue(t.server, 'source name', snapshot ? 80 : 240),
    tool: textValue(t.tool, 'tool name', snapshot ? 80 : 240), fingerprint: textValue(t.fingerprint, 'tool fingerprint', 240),
  };
  const args = validateTaskArgs(raw.args);
  if (snapshot) {
    if (tool.fingerprint !== 'user-import' || Object.keys(args).length || !raw.scopePath || raw.scopeArgPath !== undefined) {
      throw new Error('An imported snapshot needs a project field and an empty set of tool arguments.');
    }
  } else if (tool.fingerprint === 'user-import') {
    throw new Error('Choose a discovered tool for a live read.');
  }
  const rowsPath = fieldPath(raw.rowsPath, 'task list', true);
  const idPath = fieldPath(raw.idPath, 'task ID');
  const statusPath = fieldPath(raw.statusPath, 'task status');
  if (idPath === statusPath) throw new Error('Choose separate task ID and status fields.');
  const scopeValue = textValue(raw.scopeValue, 'project scope', 240);
  const scopePath = raw.scopePath ? fieldPath(raw.scopePath, 'project field') : undefined;
  const scopeArgPath = raw.scopeArgPath ? fieldPath(raw.scopeArgPath, 'project argument') : undefined;
  if (!scopePath && !scopeArgPath) throw new Error('Identify the project using a task field or a fixed tool argument.');
  if (scopeArgPath) {
    const supplied = field(args, scopeArgPath);
    const fixed = Array.isArray(supplied) && supplied.length === 1 ? supplied[0] : supplied;
    if (!isTaskScopeArgument(scopeArgPath) || typeof fixed === 'boolean' || scalar(fixed) !== scopeValue) {
      throw new Error('Choose a project, team or equivalent argument that exactly matches the selected scope.');
    }
  }
  const openValues = labelList(raw.openValues, 'open');
  const doneValues = labelList(raw.doneValues, 'finished');
  if (openValues.some(v => doneValues.includes(v))) throw new Error('A status can belong to only one group.');
  return {
    ...(snapshot ? { mode: 'snapshot' as const } : {}),
    tool, args, rowsPath, idPath, statusPath, scopeValue, openValues, doneValues,
    ...(scopePath ? { scopePath } : {}),
    ...(scopeArgPath ? { scopeArgPath } : {}),
  };
}

const positive = (v: unknown) => v === true || v === 1 || v === 'true' || v === '1';
const present = (v: unknown) => v !== null && v !== undefined && v !== false && v !== '' && !(Array.isArray(v) && v.length === 0);
const normalizeKey = (s: string) => s.replace(/[_-]/g, '').toLowerCase();
function integer(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d{1,15}$/.test(value)) return Number(value);
}
const partialMessage = 'The tool returned a partial task list. Narrow the project query or choose a tool that returns the full list.';
const totalMismatch = 'The tool’s reported total does not match the returned rows. Narrow the scope or choose a complete list.';

export function cursorInputs(name: string): string[] {
  if (name === 'nextPageToken' || name === 'next_page_token') return ['pageToken', 'page_token'];
  if (name === 'nextCursor' || name === 'next_cursor') return ['cursor'];
  return [];
}

/** Cursor arguments are opaque printable tokens. URLs and relative links require different protocols. */
export function isOpaqueCursor(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value) &&
    !/^(?:[a-z][a-z\d+.\-]*:|[\\/?#]|\.\.?\/)/i.test(value);
}

/** Adjacent metadata belongs to the object containing the selected list, or its pagination metadata. */
export function taskMetadata(payload: unknown, rowsPath: string) {
  const containers = new Map<string, { path: string; value: ObjectValue; adjacent: boolean }>();
  const parts = rowsPath ? rowsPath.split('.') : [];
  let current = payload;
  for (let i = 0; i < parts.length && isObject(current); i++) {
    const prefix = parts.slice(0, i).join('.');
    const adjacent = i === parts.length - 1;
    const add = (path: string, value: ObjectValue) => containers.set(path, { path, value, adjacent });
    add(prefix, current);
    for (const name of ['pagination', 'paging', 'pageInfo', 'page_info', 'meta', '_meta', 'metadata', 'links', '_links']) {
      const value = own(current, name);
      if (!isObject(value)) continue;
      const path = prefix ? prefix + '.' + name : name;
      add(path, value);
      for (const nested of ['pagination', 'paging', 'pageInfo', 'page_info']) {
        const item = own(value, nested);
        if (isObject(item)) add(path + '.' + nested, item);
      }
    }
    current = own(current, parts[i]);
  }
  return [...containers.values()];
}

export function checkTaskMetadata(fields: [string, unknown][], rowCount: number): TaskCounts['coverage'] {
  let confirmedEnd = false;
  for (const [name, value] of fields) {
    const key = normalizeKey(name);
    if ((['ok', 'success'].includes(key) && value === false) || (key === 'iserror' && positive(value)) ||
        (['error', 'errors'].includes(key) && present(value)) ||
        (key === 'status' && ['error', 'failed', 'failure'].includes(String(value).toLowerCase()))) {
      throw new Error('The source reported a failed read. Check the connection and try again.');
    }
    if (['hasmore','hasnextpage','hasnext','truncated','istruncated','partial','ispartial','incomplete'].includes(key)) {
      if (positive(value)) throw new Error(partialMessage);
      if (value === false && ['hasmore','hasnextpage','hasnext'].includes(key)) confirmedEnd = true;
    }
    if (['nextcursor','nextpagetoken','nextpage','next','nexturl','nextpageurl','nextlink','@odata.nextlink','continuationtoken'].includes(key)) {
      if (present(value)) throw new Error(partialMessage);
      confirmedEnd = true;
    }
    if (['islast','complete','iscomplete'].includes(key)) {
      if (value === false) throw new Error(partialMessage);
      if (value === true) confirmedEnd = true;
    }
    if (['total','totalcount','totalrecords','totalitems','totaltasks','@odata.count'].includes(key)) {
      const count = integer(value);
      if (count === undefined || count !== rowCount) throw new Error(totalMismatch);
      confirmedEnd = true;
    }
    if ((['offset','skip','startat','pageindex'].includes(key) && Number(value) > 0) ||
        (['page','currentpage','totalpages','pagecount','pages'].includes(key) && Number(value) > 1) ||
        (['prevcursor','previouscursor','prevpagetoken','previouspagetoken','previouspage','prev','previous','prevurl','previouslink'].includes(key) && present(value)) ||
        (key === 'haspreviouspage' && positive(value))) throw new Error(partialMessage);
  }
  return confirmedEnd ? 'complete' : 'returned';
}

// The final page of a read that started mid-collection still omits earlier records.
export function assertTaskListStart(container: unknown): void {
  if (Array.isArray(container)) {
    for (const item of container) assertTaskListStart(item);
    return;
  }
  if (!isObject(container)) return;
  for (const [name, value] of Object.entries(container)) {
    const key = normalizeKey(name);
    if ((['offset','skip','startat','pageindex','pageoffset'].includes(key) && Number(value) > 0) ||
        (['page','pagenumber','currentpage'].includes(key) && Number(value) > 1) ||
        (['after','before'].includes(key) && ('first' in container || 'last' in container) && present(value)) ||
        (['cursor','nextcursor','pagecursor','pagetoken','nextpagetoken','continuationtoken','aftercursor','beforecursor','startingafter','endingbefore'].includes(key) && present(value))) throw new Error(partialMessage);
    assertTaskListStart(value);
  }
}


function coverage(payload: unknown, rowsPath: string, rows: unknown[], args?: ObjectValue): TaskCounts['coverage'] {
  if (args) assertTaskListStart(args);
  const fields = taskMetadata(payload, rowsPath).flatMap(meta => Object.entries(meta.value));
  return checkTaskMetadata(fields, rows.length);
}

export function taskRows(payload: unknown, rowsPath: string): unknown[] {
  const rows = field(payload, rowsPath);
  if (!Array.isArray(rows)) throw new Error('The selected task list is missing or is no longer an array. Review the mapping.');
  if (rows.length > maxRows) throw new Error('The task list is too large. Narrow the project query.');
  return rows;
}

export function mapTaskResult(binding: TaskBinding, payload: unknown): TaskCounts {
  const b = validateTaskBinding(binding);
  const rows = taskRows(payload, b.rowsPath);
  const completeness = coverage(payload, b.rowsPath, rows, b.args);
  const classified = new Map<string, 'open' | 'done' | 'unknown' | 'conflicts'>();
  let foundStatusField = false;
  for (const row of rows) {
    if (!isObject(row)) throw new Error('The selected task list contains a non-record row. Review the mapping.');
    if (b.scopePath) {
      const scope = field(row, b.scopePath);
      const values = Array.isArray(scope) && scope.every(v => typeof v === 'string') ? scope : [scalar(scope)];
      if (values.includes(undefined)) throw new Error('A row is missing its project field. Nethos could not verify the scope.');
      if (!values.includes(b.scopeValue)) continue;
    }
    const rawId = field(row, b.idPath);
    const id = scalar(rawId);
    if (id === undefined || typeof rawId === 'boolean') throw new Error('A task has no usable ID. Review the ID field before counting.');
    const status = field(row, b.statusPath);
    if (status === null || scalar(status) !== undefined || (Array.isArray(status) && status.every(v => typeof v === 'string'))) {
      foundStatusField = true;
    }
    const labels = (Array.isArray(status) ? status : [status]).map(v => scalar(v)?.trim().toLowerCase());
    const open = labels.some(s => s !== undefined && b.openValues.includes(s));
    const done = labels.some(s => s !== undefined && b.doneValues.includes(s));
    const current = open && done ? 'conflicts' : open ? 'open' : done ? 'done' : 'unknown';
    const previous = classified.get(id);
    classified.set(id, previous !== undefined && previous !== current ? 'conflicts' : current);
  }
  if (classified.size && !foundStatusField) throw new Error('The selected status field is missing or changed type on every matching task. Review the mapping.');
  const counts: TaskCounts = { open: 0, done: 0, unknown: 0, conflicts: 0, total: classified.size, coverage: completeness };
  for (const value of classified.values()) counts[value]++;
  return counts;
}

const knownStatuses = new Set(['open','opened','active','in progress','in_progress','in-progress','to do','todo','to_do','backlog','blocked','pending','review','in review','new','ready','working','unresolved','done','completed','complete','closed','resolved','finished','true','false','read','unread','inbox','archived']);
const hiddenFields = /^(?:body|text|description|subject|snippet|title|attachments?|comments?|payload|headers?|email|emailaddress|content|html|raw|history|messagesource)$/i;

function suggested(path: string): TaskField['suggested'] {
  const keys = path.toLowerCase().replace(/[_-]/g,'').split('.');
  const leaf = keys.at(-1) ?? '';
  if (['status','state','isclosed','isdone','completed','iscompleted','done','labelids','labels'].includes(leaf) ||
      (keys.some(k => k === 'status' || k === 'state') && ['id','key','name','value'].includes(leaf))) return 'status';
  if (isTaskScopeArgument(path)) return 'scope';
  if (['id','key','taskid','issueid','messageid'].includes(leaf) &&
      (keys.length === 1 || ['node', 'task', 'issue', 'message'].includes(keys.at(-2) ?? ''))) return 'id';
}

function sampleFields(rows: unknown[]): TaskField[] {
  const fields = new Map<string, TaskField>();
  function visit(row: ObjectValue, prefix: string, depth: number) {
    if (depth > 5 || fields.size >= 80) return;
    for (const [key, value] of Object.entries(row)) {
      if (fields.size >= 80) break;
      if (!fieldKey(key) || hiddenFields.test(key)) continue;
      const path = prefix ? prefix + '.' + key : key;
      if (isObject(value)) {
        visit(value, path, depth + 1);
        continue;
      }
      const kind = typeof value === 'string' ? 'text' : typeof value === 'boolean' ? 'boolean'
        : typeof value === 'number' && Number.isFinite(value) ? 'number'
        : Array.isArray(value) && value.length <= 100 && value.every(v => typeof v === 'string') ? 'labels' : undefined;
      if (!kind) continue;
      const hint = suggested(path);
      const entry: TaskField = fields.get(path) ?? { path, kind, ...(hint ? { suggested: hint } : {}) };
      if (hint === 'status') {
        const labels = (Array.isArray(value) ? value : [value]).map(v => String(v).trim().toLowerCase()).filter(v => knownStatuses.has(v));
        if (labels.length) entry.values = [...new Set([...(entry.values ?? []), ...labels])].sort();
      }
      fields.set(path, entry);
    }
  }
  for (const row of rows.slice(0, 20)) if (isObject(row)) visit(row, '', 0);
  return [...fields.values()];
}

export function taskSample(payload: unknown, options: { live?: boolean } = {}): TaskSample {
  const sample: TaskSample = { collections: [] };
  function visit(value: unknown, path: string, depth: number) {
    if (depth > 8 || sample.collections.length >= 16) return;
    if (Array.isArray(value)) {
      if (value.length && !value.some(isObject)) return;
      sample.collections.push({ path, fields: sampleFields(value) });
      try { coverage(payload, path, value); }
      catch (error) {
        const message = error instanceof Error ? error.message : partialMessage;
        const pageWarning = message === partialMessage || message === totalMismatch;
        const canContinue = options.live && pageWarning && taskMetadata(payload, path).some(meta => meta.adjacent &&
          Object.entries(meta.value).some(([name, token]) => cursorInputs(name).length && isOpaqueCursor(token)));
        sample.coverageWarning = canContinue ? 'This sample is one page. Preview will check whether the tool can return the full list.' : message;
      }
      return;
    }
    if (isObject(value)) for (const [key, child] of Object.entries(value)) {
      if (fieldKey(key) && !hiddenFields.test(key)) visit(child, path ? path + '.' + key : key, depth + 1);
    }
  }
  visit(payload, '', 0);
  if (!sample.collections.length) throw new Error('The tool did not return a structured list of tasks. Choose a listing tool with JSON results.');
  return sample;
}

export function taskData(counts: TaskCounts): WidgetData {
  const groups: [string, number][] = [['Open', counts.open], ['Finished', counts.done]];
  if (counts.unknown) groups.push(['Unmapped', counts.unknown]);
  if (counts.conflicts) groups.push(['Conflicting', counts.conflicts]);
  return {
    kind: 'series', chart: 'bars', axis: 'category', axisLabel: 'Status', unit: 'tasks', total: counts.total,
    x: groups.map(([label]) => label),
    series: [{ key: 'tasks', label: 'Tasks', slot: 0, values: groups.map(([, count]) => count) }],
  };
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
  return value;
}

export function taskBindingKey(binding: TaskBinding, place: string): string {
  const canonical = sorted({ place, binding: validateTaskBinding(binding) });
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function taskCacheSuccess(key: string, counts: TaskCounts, at: number): TaskCacheEntry {
  return { key, counts, successAt: at, attemptedAt: at };
}

export function taskCacheFailure(key: string, previous: TaskCacheEntry | undefined, error: string, at: number): TaskCacheEntry {
  const failed = { key, attemptedAt: at, error: error.slice(0, 350) };
  if (previous?.key === key && previous.activity && previous.successAt !== undefined)
    return { ...failed, activity: previous.activity, successAt: previous.successAt };
  if (previous?.key !== key || !previous.counts || previous.successAt === undefined) return failed;
  return { ...failed, counts: previous.counts, successAt: previous.successAt };
}
