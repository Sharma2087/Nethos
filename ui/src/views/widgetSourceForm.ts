// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetHost, WidgetInventory, WidgetSourceTool, WidgetToolRef } from '../../../src/core/widget-sources/providers';
import { isTaskScopeArgument, type TaskSample, type TaskBinding } from '../../../src/core/widget-sources/types';

export const hostNames: Record<WidgetHost, string> = { codex: 'Codex', claude: 'Claude Code', cursor: 'Cursor', hub: 'Tools hub' };

export function requestedHost(ask: string): WidgetHost {
  if (/\btools? hub\b/i.test(ask)) return 'hub';
  if (/\bcursor\b/i.test(ask)) return 'cursor';
  if (/\bclaude\b/i.test(ask)) return 'claude';
  return 'codex';
}

// A hub inventory is local grant metadata. Never probe a provider to fill in a default.
function services(text: string) {
  const words = text.replace(/_/g, ' ').toLowerCase();
  return new Set((words.match(/\b(?:slack|g ?mail|outlook|m365|jira|atlassian|linear|notion|git ?lab|git ?hub|bug ?x)\b/g) ?? [])
    .map(name => name === 'atlassian' ? 'jira' : name === 'm365' ? 'outlook' : name.replace(' ', '')));
}

export async function savedWidgetPreference(project: string, ask: string, signal: AbortSignal,
  list: (project: string, host: 'hub', signal: AbortSignal) => Promise<WidgetInventory>) {
  if (!project || signal.aborted || /\b(?:claude|codex|cursor|tools? hub|direct)\b/i.test(ask)) return;
  const names = services(ask);
  if (names.size !== 1) return;
  const inventory = await list(project, 'hub', signal);
  if (signal.aborted || inventory.provider !== 'hub') return;
  const matches = inventory.tools.filter(t => {
    if (t.provider !== 'hub' || !t.callable || !t.fingerprint) return false;
    // The hub exposes its server before account details. A user label alone can be misleading.
    const source = services(t.description.split(' · ', 1)[0] + ' ' + t.tool.replace(/([a-z])([A-Z])/g, '$1 $2'));
    const found = source.size ? source : services(t.server);
    return found.size === 1 && names.has([...found][0]);
  });
  if (matches.length === 1) return { inventory, tool: matches[0] };
}

// Keep familiar requests for local thread and ticket charts on their existing path.
export function asksForTool(ask: string): boolean {
  if (/\btools? hub\b|\bmcp\b|\b(?:tool|connector)\s+(?:in|on|under|from)\s+(?:codex|claude|cursor)\b|\b(?:from|using|via)\s+(?:my\s+)?(?:connected\s+)?(?:tool|connector)\b/i.test(ask)) return true;
  if (/\b(?:gmail|bugx)\b/i.test(ask) && /\b(?:tasks?|issues?|tickets?|open|closed|finished|completed|labels?|tracker)\b/i.test(ask)) return true;
  const named = ask.match(/\b(?:tasks?|tickets?|issues?)\b.*?\b(?:from|using|via)\s+([\w.-]+)/i)?.[1];
  return !!named && !/^(?:my|a|an|the|this|last|all|yesterday|today|each|our|project[s]?|epics?|branches|features|jira|linear|git|docs|claude|codex|cursor)$/i.test(named);
}

export function toolRef({ provider, server, tool, fingerprint }: WidgetToolRef): WidgetToolRef {
  return { provider, server, tool, fingerprint };
}

export function suggestedTool(tools: WidgetSourceTool[], ask: string, prior?: WidgetToolRef) {
  if (prior) return tools.find(t => t.callable && t.provider === prior.provider && t.server === prior.server && t.tool === prior.tool && t.fingerprint === prior.fingerprint);
  const query = sourceFilter(tools, ask);
  if (!query) return undefined;
  const matches = tools.filter(t => t.callable && matchesSource(t, query));
  return matches.length === 1 ? matches[0] : undefined;
}

export function matchesSource(tool: WidgetToolRef, query: string) {
  return (tool.server + ' ' + tool.tool).toLowerCase().includes(query.trim().toLowerCase());
}

export function sourceFilter(tools: WidgetSourceTool[], ask: string) {
  const name = ask.match(/\b(?:gmail|bugx)\b/i)?.[0] ?? ask.match(/\b(?:from|using|via)\s+([\w.-]+)/i)?.[1];
  return name && tools.some(t => matchesSource(t, name)) ? name : '';
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function argumentFields(schema: Record<string, unknown>) {
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(record(schema.properties)).map(([name, prop]) => {
    const field = record(prop);
    const choices = (Array.isArray(field.anyOf) ? field.anyOf : Array.isArray(field.oneOf) ? field.oneOf : []).map(record);
    const nonNull = choices.filter(choice => choice.type !== 'null');
    const shape = choices.length > 0 && nonNull.length === 1 ? nonNull[0] : field;
    const types = (Array.isArray(shape.type) ? shape.type : [shape.type]).filter(t => typeof t === 'string' && t !== 'null');
    const type = types.length === 1 ? types[0] as string : 'json';
    return {
      name, required: required.includes(name),
      type, stringList: type === 'array' && record(shape.items).type === 'string',
      choices: Array.isArray(shape.enum) && shape.enum.every(v => typeof v === 'string') ? shape.enum as string[] : [],
      description: typeof field.description === 'string' ? field.description : '',
    };
  });
}

export function readArguments(fields: ReturnType<typeof argumentFields>, inputs: Record<string, string>): Record<string, unknown> {
  const args = Object.create(null) as Record<string, unknown>;
  for (const field of fields) {
    const raw = inputs[field.name]?.trim();
    if (!raw) {
      if (field.required) throw Error('Enter a value for ' + field.name + '.');
      continue;
    }
    if (field.stringList) {
      args[field.name] = raw.split(/\r?\n/).map(v => v.trim()).filter(Boolean);
      continue;
    }
    if (field.type === 'string' || field.choices.length) {
      args[field.name] = raw;
      continue;
    }
    try {
      const value: unknown = JSON.parse(raw);
      if (field.type === 'integer' ? !Number.isSafeInteger(value) :
          field.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) :
          field.type === 'object' ? !value || typeof value !== 'object' || Array.isArray(value) :
          field.type === 'array' ? !Array.isArray(value) : field.type === 'boolean' && typeof value !== 'boolean') throw Error();
      args[field.name] = value;
    } catch { throw Error('Enter a valid ' + (field.type === 'json' ? 'JSON value' : field.type) + ' for ' + field.name + '.'); }
  }
  return args;
}

export function typedArguments(tool: WidgetSourceTool, args?: Record<string, unknown>): Record<string, string> {
  const fields = argumentFields(tool.inputSchema);
  return Object.fromEntries(Object.entries(args ?? {}).map(([key, value]) => {
    const field = fields.find(f => f.name === key);
    const text = field?.stringList && Array.isArray(value) ? value.join('\n')
      : typeof value === 'string' && (field?.type === 'string' || field?.choices.length) ? value : JSON.stringify(value);
    return [key, text];
  }));
}

export function scalarArguments(args: Record<string, unknown>, path = ''): { path: string; value: string }[] {
  return Object.entries(args).flatMap(([key, value]) => {
    const name = path ? path + '.' + key : key;
    if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string' && isTaskScopeArgument(name)) {
      return [{ path: name, value: value[0] }];
    }
    if (value === '' || (typeof value !== 'string' && typeof value !== 'number')) {
      return value && typeof value === 'object' && !Array.isArray(value) ? scalarArguments(value as Record<string, unknown>, name) : [];
    }
    return isTaskScopeArgument(name) ? [{ path: name, value: String(value) }] : [];
  });
}

type Fields = TaskSample['collections'][number]['fields'];

export function suggestedPath(fields: Fields, usage: 'status' | 'id' | 'scope') {
  const likely = fields.filter(f => f.suggested === usage);
  return likely.length === 1 ? likely[0].path : '';
}

export function suggestedStatuses(field?: Fields[number]) {
  if (field?.kind === 'boolean' && /^(is)?(done|closed|finished|completed)$/i.test(field.path.split('.').at(-1)?.replace(/[_-]/g, '') ?? '')) {
    return { open: 'false', done: 'true' };
  }
  const values = field?.values ?? [];
  return {
    open: values.filter(v => /^(open|todo|to do|backlog|in progress|in_progress|in-progress|pending|blocked|reopened)$/i.test(v)).join('\n'),
    done: values.filter(v => /^(done|closed|complete|completed|resolved|finished)$/i.test(v)).join('\n'),
  };
}

/** Reuse a reviewed mapping when an update returns an empty list. The preview still validates every returned row. */
export function withSavedFields(sample: TaskSample, prior?: TaskBinding): TaskSample {
  if (!prior) return sample;
  const paths = [...new Set([prior.idPath, prior.statusPath, ...(prior.scopePath ? [prior.scopePath] : [])])];
  return { ...sample, collections: sample.collections.map(c => c.path === prior.rowsPath && !c.fields.length
    ? { ...c, fields: paths.map(path => ({ path, kind: 'text' as const })) } : c) };
}

export function statusLines(text: string) { return [...new Set(text.split(/\r?\n/).map(s => s.trim()).filter(Boolean))]; }

export const snapshotLimit = 256 * 1024;
export function snapshotValue(raw: string): unknown {
  if (new TextEncoder().encode(raw).byteLength > snapshotLimit) throw Error('Choose a JSON result under 256 KiB.');
  if (!raw.trim()) throw Error('Choose a JSON file or paste the tool result.');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw Error('The result must be valid JSON.'); }
  if (value === null || typeof value !== 'object') throw Error('Use a JSON object or an array of task records.');
  return value;
}
