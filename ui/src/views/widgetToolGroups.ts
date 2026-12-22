// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetInventory, WidgetSourceTool, WidgetToolRef } from '../../../src/core/widget-sources/providers';
import { toolNamespace } from '../../../src/core/widget-sources/tool-plan';
import { serviceNames } from '../../../src/core/tools-discovery';

const names = new Map(Object.entries({
  ...serviceNames, github: 'GitHub', gitlab: 'GitLab', googlecalendar: 'Google Calendar',
  googledrive: 'Google Drive', gdrive: 'Google Drive', aws: 'AWS', awsmcp: 'AWS MCP', bugx: 'BugX',
  codexapps: 'Codex apps',
}));

function displayName(raw: string) {
  const words = raw.trim().replace(/[_-]+/g, ' ');
  return names.get(words.toLowerCase().replaceAll(' ', '')) ?? words.replace(/^./, c => c.toUpperCase());
}

// The same service can be present in Claude.ai and in more than one plugin.
// Keep the exact server as the import identity, including for custom servers.
export function connectionLabel(server: string) {
  const plugin = /^plugin:([^:]+):(.+)$/i.exec(server);
  if (plugin) return { label: displayName(plugin[2]), via: displayName(plugin[1]) + ' plugin' };
  if (/^claude\.ai\s+/i.test(server)) return { label: displayName(server.slice(10)), via: 'Claude.ai' };
  return { label: displayName(server), via: '' };
}

function toolParts(t: WidgetToolRef, savedService?: WidgetSourceTool['service']) {
  let { service, action } = toolNamespace(t, savedService);
  // Preserve display groups for legacy actions without a recognizable namespace boundary.
  if (t.provider === 'codex' && service === t.server && /^(codex_)?apps$/.test(service)) {
    const hint = /^(github|gitlab|gmail|slack|google_drive|google_calendar|atlassian|linear|notion)[_-]/i.exec(action)?.[1];
    if (hint) ({ service, action } = toolNamespace(t, hint));
  }
  const words = action.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.-]+/g, ' ').toLowerCase();
  const label = words.replace(/^./, c => c.toUpperCase()).replace(/\b(jql|url|id|pr|api|jira|github|gitlab)\b/gi,
    s => names.get(s.toLowerCase()) ?? s.toUpperCase());
  return { service, label: t.provider === 'hub' && service !== t.server ? t.server + ' · ' + label : label };
}

export function widgetSourceLabel(ref: WidgetToolRef) {
  const { service, label } = toolParts(ref);
  const origin = ref.provider === 'hub' ? { label: ref.server, via: '' } : connectionLabel(service);
  return { ...origin, action: label };
}

type Entry = { tool: WidgetSourceTool; label: string };
export type WidgetService = { key: string; label: string; via: string; server: string; reads: Entry[]; unavailable: Entry[] };

// Labels are for browsing only. The caller always selects the original object.
export function widgetServices(inventory: WidgetInventory) {
  const groups = new Map<string, WidgetService>();
  function group(server: string, service: string) {
    const key = JSON.stringify([inventory.provider === 'hub' ? '' : server, service]);
    let row = groups.get(key);
    if (!row) {
      row = { key, ...connectionLabel(service), server, reads: [], unavailable: [] };
      groups.set(key, row);
    }
    return row;
  }
  const populated = new Set<string>();
  for (const tool of inventory.tools) {
    const { service, label } = toolParts(tool, tool.service);
    const row = group(tool.server, service);
    populated.add(tool.server);
    (tool.callable ? row.reads : row.unavailable).push({ tool, label });
  }
  for (const server of inventory.servers) if (!populated.has(server)) group(server, server);
  const result = [...groups.values()];
  const compare = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  const labels = new Map<string, WidgetService>();
  for (const row of result) {
    const name = row.label + ' ' + row.via;
    const same = labels.get(name);
    if (same) {
      same.via = same.server;
      row.via = row.server;
    } else labels.set(name, row);
    for (const list of [row.reads, row.unavailable]) {
      list.sort(compare);
      const seen = new Map<string, Entry>();
      for (const entry of list) {
        const duplicate = seen.get(entry.label);
        if (duplicate) {
          duplicate.label = duplicate.tool.tool;
          entry.label = entry.tool.tool;
        } else seen.set(entry.label, entry);
      }
    }
  }
  return result.sort((a, b) => Number(!!b.reads.length) - Number(!!a.reads.length) || compare(a, b));
}

export function filterServices(groups: WidgetService[], query: string): WidgetService[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  if (!words[0]) return groups;
  return groups.flatMap(row => {
    const source = [row.label, row.via, row.server].join(' ').toLowerCase();
    const rest = words.filter(s => !source.includes(s));
    if (!rest.length) return [row];
    const matches = ({ tool, label }: Entry) => {
      const text = [tool.server, tool.tool, label].join(' ').toLowerCase();
      return rest.every(s => text.includes(s));
    };
    const reads = row.reads.filter(matches);
    const unavailable = row.unavailable.filter(matches);
    return reads.length || unavailable.length ? [{ ...row, reads, unavailable }] : [];
  });
}
