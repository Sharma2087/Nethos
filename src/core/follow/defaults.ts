// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { namedService } from '../tools-discovery';
import type { TrackerConfig } from '../work/trackers/types';
import type { FollowFile, FollowSource, SourceDefault } from './types';

type Defaults = Record<string, SourceDefault>;

// Reuse a saved destination, never the contents, schedule, filters or permissions
// of a different view. Fresh reads still require preview and account verification.
function routes(source: FollowSource): [string, string, SourceDefault][] {
  if (source.kind === 'slack') return [['slack', 'direct', { kind:'slack' }]];
  if (source.kind === 'codex') {
    const scope = source.binding?.scope;
    if (!scope) return [];
    const target = scope.service === 'jira' ? [scope.site, scope.key]
      : scope.service === 'slack' ? scope.workspace : source.binding?.account;
    const draft = scope.service === 'jira'
      ? { service:scope.service, site:scope.site, key:scope.key, allDates:true }
      : scope.service === 'slack' ? { service:scope.service, channel:'', workspace:scope.workspace } : undefined;
    return [[scope.service, JSON.stringify(['codex',target]), { kind:'codex', ...(draft && {scope:draft}) }]];
  }
  // A Claude view may use several services. Only carry tools the user previously
  // selected for this service and server. A custom view label is never evidence.
  const servers = new Map<string,string[]>();
  for (const tool of source.tools ?? []) {
    const server = /^mcp__([\w-]+?)__[\w-]+$/.exec(tool)?.[1];
    if (!server) continue;
    const names = servers.get(server) ?? [];
    names.push(tool);
    servers.set(server,names);
  }
  const result: [string, string, SourceDefault][] = [];
  for (const [server, names] of servers) {
    const service = namedService(server);
    if (!service) continue;
    const tools = names.filter(t => service !== 'jira' || !/confluence/i.test(t)).sort();
    if (tools.length) result.push([service, JSON.stringify(['claude',server,tools]), {kind:'claude',tools}]);
  }
  return result;
}

export function sourceDefaults(file: Pick<FollowFile,'sources'|'defaultSlack'>, trackers?: Record<string,TrackerConfig>): Defaults {
  const defaults: Defaults = {};
  const saved = new Map<string, string>();
  const primary = file.sources.find(s => s.id === file.defaultSlack);
  const hasPrimary = primary && routes(primary).some(([service]) => service === 'slack');
  for (const source of file.sources) {
    for (const [service, key, value] of routes(source)) {
      if (service === 'slack' && hasPrimary && source !== primary) continue;
      if (!saved.has(service)) {
        saved.set(service,key);
        defaults[service] = value;
      } else if (saved.get(service) !== key) defaults[service] = { ambiguous:true };
    }
  }
  // The selected planning connection is authoritative for new views. Direct
  // trackers don't authorize Inbox to read through an older agent connection.
  for (const service of ['jira','linear']) {
    const config = trackers?.[service];
    if (!config?.enabled) continue;
    if (service === 'jira' && config.jiraSource === 'codex') {
      const site = String(config.site || '').replace(/^https:\/\//,'');
      const key = String(config.projects || '');
      defaults.jira = { kind:'codex', tracker:'codex',
        scope:{service:'jira',site,key,allDates:true,currentSprint:config.periods === 'current'} };
    } else defaults[service] = { tracker:'direct' };
  }
  return defaults;
}
