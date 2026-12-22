// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetHost, WidgetInventory, WidgetSourceTool, WidgetToolRef } from '../../../src/core/widget-sources/providers';
import type { DetectedService } from '../../../src/core/tools-discovery';
import { isTaskScopeArgument, type TaskSample, type TaskBinding } from '../../../src/core/widget-sources/types';
import { widgetSourceLabel } from './widgetToolGroups';

export const hostNames: Record<WidgetHost, string> = { codex: 'Codex', claude: 'Claude Code', cursor: 'Cursor', hub: 'Tools hub' };

export function requestedHost(ask: string): WidgetHost {
  if (/\btools? hub\b/i.test(ask)) return 'hub';
  if (/\bcursor\b/i.test(ask)) return 'cursor';
  if (/\bclaude\b/i.test(ask)) return 'claude';
  return 'codex';
}

const serviceName = /\b(?:slack|g ?mail|outlook|m365|jira|atlassian|linear|notion|git ?lab|git ?hub|bug ?x)\b/gi;
const taskNoun = /\b(?:tasks?|issues?|tickets?)\b/i;

function services(text: string) {
  const words = text.replace(/_/g, ' ').toLowerCase();
  return new Set((words.match(serviceName) ?? [])
    .map(name => name === 'atlassian' ? 'jira' : name === 'm365' ? 'outlook' : name.replace(' ', '')));
}

// Infer a listing only from the advertised operation, never its description.
// An issue detail, comments or repository read cannot supply a task collection.
function uniqueRead(matches: WidgetSourceTool[], ask: string) {
  if (taskNoun.test(ask)) {
    const lists = matches.filter(t => {
      const words = t.tool.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ');
      return /\b(?:list|search|find|get|fetch|read) (?:jira |project |repository )?(?:tasks|issues|tickets|work items)(?: using jql)?$/i.test(words);
    });
    // Prefer the repository listing over search on the same connection for an unfiltered request.
    if (lists.length>1 && lists.every(t=>t.provider==='codex' && t.server===lists[0].server) &&
        /\bissues?\b/i.test(ask) && !/\b(?:my|mine|assign\w*|author\w*|search|query|matching|label\w*|filter\w*)\b/i.test(ask)) {
      const listing=lists.filter(t=>/(?:^|[._-])list[._-]issues$/i.test(t.tool));
      if (listing.length===1) return listing[0];
    }
    return lists.length === 1 ? lists[0] : undefined;
  }
  return matches.length === 1 ? matches[0] : undefined;
}

// A hub inventory is local grant metadata. Never probe a provider to fill in a default.
export async function savedWidgetPreference(project: string, ask: string, signal: AbortSignal,
  list: (project: string, host: 'hub', signal: AbortSignal) => Promise<WidgetInventory>,
  chooseHost?: (host:'codex'|'claude',service:string) => void,
  matchCustom = false, chooseSaved?: (inventory: WidgetInventory) => void) {
  if (!project || signal.aborted || /\b(?:claude|codex|cursor|tools? hub|direct)\b/i.test(ask)) return;
  const names = services(ask);
  // A named, unfamiliar tracker can match an existing project grant. Never
  // use a description, account or arbitrary text to choose a custom server.
  const custom = !names.size && matchCustom && ask.match(/\b(?:tasks?|tickets?|issues?)\s+(?:from|using|via)\s+(?:(?:my|the|connected)\s+)*([a-z0-9_-]{3,60})\b/i)?.[1]?.toLowerCase();
  if (names.size !== 1 && !custom) return;
  const inventory = await list(project, 'hub', signal);
  if (signal.aborted || inventory.provider !== 'hub') return;
  const service = [...names][0] as DetectedService;
  const route = custom ? undefined : inventory.defaults?.[service];
  if (route === 'claude' || route === 'codex') {
    chooseHost?.(route,service);
    return;
  }
  const matches = inventory.tools.filter(t => t.provider === 'hub' && t.callable && !!t.fingerprint &&
    (!route || t.fingerprint === route) && matchesSource(t, custom || service));
  const tool = route && matches.length === 1 ? matches[0] : uniqueRead(matches, ask);
  if (tool) return { inventory, tool };
  if (route) throw Error('The project default is unavailable. Review widget access in Connected tools.');
  // Keep ambiguous grants on screen. Silently falling back to a different
  // account in Codex would bypass the user's project settings.
  if (matches.length > 1) chooseSaved?.(inventory);
}

// Keep familiar requests for local thread and ticket charts on their existing path.
export function asksForTool(ask: string): boolean {
  if (taskNoun.test(ask) &&
      /\b(?:connected|via|using|through)\s+(?:(?:my|the|connected)\s+)*(?:gmail|slack|outlook|jira|linear|gitlab|github|notion|codex|claude|cursor)\b/i.test(ask)) return true;
  if (/\btools? hub\b|\bmcp\b|\b(?:tool|connector)\s+(?:in|on|under|from)\s+(?:codex|claude|cursor)\b|\b(?:from|using|via)\s+(?:my\s+)?(?:connected\s+)?(?:tool|connector)\b/i.test(ask)) return true;
  if (taskNoun.test(ask) && /\b(?:git ?hub|git ?lab|notion|slack|outlook)\b/i.test(ask))
    return !/\b(?:local|locally|plan|threads?|commits?|branches)\b/i.test(ask);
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
  return uniqueRead(tools.filter(t => t.callable && !!t.fingerprint && matchesSource(t, query)), ask);
}

export function matchesSource(tool: WidgetSourceTool, query: string) {
  const [service] = services(query);
  if (tool.service) return service === tool.service;
  // Hub labels and account names are user-editable. Only match the source
  // server or the native operation, and match whole names, not substrings.
  // Older hub inventories stored the source before the first account separator.
  const server = tool.provider === 'hub'
    ? tool.sourceServer ?? (tool.description.includes(' · ') ? tool.description.split(' · ', 1)[0] : '')
    : tool.server;
  if (!service) {
    const custom = query.toLowerCase();
    if (tool.provider === 'hub') return !!tool.sourceServer && tool.sourceServer.toLowerCase().split('.').includes(custom);
    if (tool.provider === 'codex' && /^(codex_)?apps$/.test(server)) return widgetSourceLabel(tool).label.toLowerCase() === custom;
    return server.toLowerCase().split('.').includes(custom);
  }
  const found = services(server + ' ' + tool.tool.replace(/([a-z])([A-Z])/g, '$1 $2'));
  return found.size === 1 && found.has(service);
}

export function sourceFilter(tools: WidgetSourceTool[], ask: string) {
  if (services(ask).size > 1) return '';
  const name = ask.match(serviceName)?.[0] ?? ask.match(/\b(?:from|using|via)\s+(?:(?:my|the|connected)\s+)*([\w.-]+)/i)?.[1];
  return name && tools.some(t => matchesSource(t, name)) ? name : '';
}

export function missingTaskSource(inventory: WidgetInventory, ask: string) {
  if (!taskNoun.test(ask) || inventory.complete === false || !['codex', 'hub'].includes(inventory.provider) || services(ask).size !== 1) return;
  const name = ask.match(serviceName)?.[0];
  if (name && !inventory.tools.some(t => t.callable && t.fingerprint && matchesSource(t, name))) return name;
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

/** Suggest only the verified repository, never a guessed path from the display name. */
export function repositoryInputs(tool:WidgetSourceTool, check?:import('../../../src/core/health/discovery').RepositoryCheck):Record<string,string> {
  if (tool.provider!=='codex' || check?.via!=='codex' || check.state!=='verified') return {};
  const {provider,project}=check.target;
  if (!matchesSource(tool,provider)) return {};
  const fields=argumentFields(tool.inputSchema);
  const text=(name:string)=>fields.some(f=>f.name===name && f.type==='string' && !f.choices.length);
  if (provider==='gitlab' && text('project_id')) return {project_id:project};
  if (provider==='github') {
    const [owner,repo,extra]=project.split('/');
    if (owner && repo && !extra && text('owner') && text('repo')) return {owner,repo};
    if (text('repository_full_name')) return {repository_full_name:project};
  }
  return {};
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
