// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { object, supportedWidgetInput } from './provider-schema';
import type { WidgetHost, WidgetInventory } from './providers';

type Host = Exclude<WidgetHost, 'hub'>;
const maxBytes = 6 * 1024 * 1024;

// Providers can embed examples, defaults and connection details in a schema.
// Keep just the field hints used by the picker. Live reads always validate the
// original schema and fingerprint on the host, never against this projection.
function hint(text: unknown) {
  if (typeof text !== 'string' || /https?:\/\/|\bbearer\s|(?:password|token|secret|authorization|api[_ -]?key)["']?\s*[:=]/i.test(text)) return '';
  return text.slice(0, 500);
}

export function formSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const field: Record<string, unknown> = { type: schema.type };
  if (schema.description) field.description = hint(schema.description);
  if (Array.isArray(schema.enum) && schema.enum.every(v => hint(v) === v)) field.enum = schema.enum;
  if (Array.isArray(schema.required)) field.required = schema.required;
  if (object(schema.properties)) field.properties = Object.fromEntries(Object.entries(schema.properties)
    .map(([key, value]) => [key, formSchema(value as Record<string, unknown>)]));
  if (object(schema.items)) field.items = formSchema(schema.items);
  for (const key of ['anyOf', 'oneOf']) if (Array.isArray(schema[key])) field[key] = schema[key].map(formSchema);
  return field;
}

function save(file: string, { provider, servers, connectedServers, message, tools, checkedAt, complete }: WidgetInventory) {
  const body = JSON.stringify({ provider, servers, connectedServers, message, checkedAt, complete, tools: tools.map(tool => ({
    provider, server: tool.server, tool: tool.tool, fingerprint: tool.fingerprint, callable: tool.callable,
    reason: tool.reason, description: tool.callable ? hint(tool.description) : '',
    inputSchema: tool.callable ? formSchema(tool.inputSchema) : {},outputFields:tool.callable ? tool.outputFields : undefined,
  })) });
  if (Buffer.byteLength(body) > maxBytes) throw Error('Tool list too large');
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    writeFileSync(tmp, body, { mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* No temporary file was written. */ }
    throw error;
  }
}

function load(file: string, provider: Host, reads: boolean): WidgetInventory | undefined {
  try {
    if (statSync(file).size > maxBytes) return;
    const saved: WidgetInventory = JSON.parse(readFileSync(file, 'utf8'));
    if (saved.provider !== provider || saved.complete === false || !Number.isSafeInteger(saved.checkedAt) ||
        saved.message !== undefined && typeof saved.message !== 'string' || !Array.isArray(saved.servers) ||
        !saved.servers.every(name => typeof name === 'string') || !Array.isArray(saved.tools) || saved.tools.length > 2000) return;
    const servers = new Set(saved.servers);
    if (saved.connectedServers && (!Array.isArray(saved.connectedServers) || !saved.connectedServers.every(s=>servers.has(s)))) return;
    if (saved.tools.every(t => t.provider === provider && servers.has(t.server) && typeof t.tool === 'string' &&
        typeof t.description === 'string' && (t.reason === undefined || typeof t.reason === 'string') &&
        typeof t.fingerprint === 'string' && typeof t.callable === 'boolean' && object(t.inputSchema) &&
        (t.outputFields===undefined || Array.isArray(t.outputFields) && t.outputFields.length<=60 &&
          t.outputFields.every(k=>typeof k==='string' && /^[\w.\[\]-]{1,180}$/.test(k))) &&
        (!t.callable || (provider === 'codex' || provider === 'claude' && reads) &&
          !!t.fingerprint && supportedWidgetInput(t.inputSchema)))) return saved;
  } catch { /* A missing or damaged list can be discovered again. */ }
}

type Lookup = { controller: AbortController; request: Promise<WidgetInventory>; users: number };

/** Private to the widget picker. Hub grants, samples and scheduled reads stay live. */
export class WidgetInventories {
  private pending = new Map<string, Lookup>();
  constructor(private data: string) {}

  async list(projectKey: string, provider: Host, refresh: boolean, signal: AbortSignal,
    discover: (signal: AbortSignal) => Promise<WidgetInventory>, mode: 'catalog'|'reads' = 'catalog') {
    signal.throwIfAborted();
    const reads = mode === 'reads';
    const file = path.join(this.data, 'widget-tools-v1', projectKey + (reads ? '-reads-' : '-') + provider + '.json');
    const saved = load(file, provider, reads);
    if (saved && !refresh) return saved;

    // Coalesce concurrent lookups. Closing the last picker cancels the CLI
    // and prevents a late response from replacing a newer list.
    let lookup = this.pending.get(file);
    if (!lookup || lookup.controller.signal.aborted) {
      const controller = new AbortController();
      const request = discover(controller.signal).then(found => {
        controller.signal.throwIfAborted();
        if (found.provider !== provider) throw Error('The connection returned a different tool list. Refresh to try again.');
        if (found.complete === false) {
          if (saved) throw Error('The tool list was incomplete. Showing the saved list. Refresh in a moment.');
          return { ...found, message: found.message || 'Some tools are still loading. Refresh in a moment.' };
        }
        const result = { ...found, checkedAt: Date.now() };
        try { save(file, result); }
        catch { return { ...found, message: ['Could not save this list. Refresh next time to see changes.', found.message].filter(Boolean).join(' ') }; }
        return result;
      }).finally(() => {
        if (this.pending.get(file)?.controller === controller) this.pending.delete(file);
      });
      lookup = { controller, request, users: 0 };
      this.pending.set(file, lookup);
    }
    lookup.users++;
    const leave = () => { if (--lookup.users === 0) lookup.controller.abort(); };
    signal.addEventListener('abort', leave, { once: true });
    try {
      const result = await lookup.request;
      signal.throwIfAborted();
      return result;
    } finally {
      signal.removeEventListener('abort', leave);
    }
  }
}
