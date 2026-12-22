// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { connectionService } from '../../../src/core/tool-hub/defaults';
import type { HubView } from '../../../src/core/tool-hub/types';
import type { ActivityFilter } from '../../../src/core/widget-sources/activity';
import { serviceNames } from '../../../src/core/tools-discovery';
import { widgetHosts } from '../toolConnectionDiscovery';
import type { api } from '../api';

export interface ActivitySource {
  id: string;
  label: string;
  scope: string;
}
type Host = 'codex'|'claude';
export interface RouteInfo {
  source?: ActivitySource;
  error?: string;
  hosts: Host[];
  hub: HubView;
}

export async function activityRoute(project:string, service:ActivityFilter['service'], prior:string|undefined,
  client:Pick<typeof api,'toolHub'|'tools'|'followCatalog'>, signal:AbortSignal, refresh=false):Promise<RouteInfo> {
  const hub = await client.toolHub({action:'list', project}, signal);
  signal.throwIfAborted();
  const selected = prior || hub.defaults?.[service];
  const name = serviceNames[service];
  const saved = hub.connections.filter(c=> c.project === project && c.grants.widgets && connectionService(c) === service);
  const eligible = saved.filter(c => c.provider !== 'claude' && !/thread/i.test(c.tool));
  const row = selected ? saved.find(c=> c.id === selected) : eligible.length === 1 ? eligible[0] : undefined;
  const route = selected ?? row?.id;
  const hosts:Host[] = [];
  const unavailable = !!selected && !row && selected !== 'codex' && selected !== 'claude';
  if (!route || unavailable || refresh) {
    const [codex,claude] = await Promise.allSettled([client.followCatalog(project,refresh),client.tools(refresh)]);
    signal.throwIfAborted();
    const catalog = codex.status === 'fulfilled' ? codex.value : undefined;
    const view = claude.status === 'fulfilled' ? claude.value : undefined;
    hosts.push(...widgetHosts(service,project,view,catalog));
  }
  if (!refresh && (selected === 'codex' || selected === 'claude')) hosts.push(selected);
  const info = {hosts,hub};
  if (unavailable) return {...info,error:'The selected connection is unavailable. Review widget access in Connected tools.'};
  if (row) {
    if (row.provider === 'claude' || /thread/i.test(row.tool)) return {...info,error:'This connection returns conversations. Use a message search for daily counts.'};
    return {...info, source:{id:row.id,label:[row.label,row.account?.display].filter(Boolean).join(' · '),
      scope:row.provider === 'gmail' ? 'Latest 100 Inbox emails. Filters apply within that sample.' :
        'Only messages returned by this saved read. Its existing filters still apply.'}};
  }
  if (!route && eligible.length > 1) return {...info,error:'Several saved accounts match. Set the project default once in Connected tools.'};
  const host = route ?? hosts[0];
  if (!host && saved.length) return {...info,error:'The saved read returns conversations. Use a message search for daily counts.'};
  if (!host) return {...info,error:'No verified ' + name + ' message source yet. Check this project in Connected tools.'};
  return {...info,source:{id:host,label:host === 'codex' ? 'Codex' : 'Claude',
    scope:(service === 'gmail' ? 'Incoming mail, including archived messages.' : 'Channel posts only.') +
      (host === 'claude' ? ' Claude processes the read and returns one page.' : '')}};
}
