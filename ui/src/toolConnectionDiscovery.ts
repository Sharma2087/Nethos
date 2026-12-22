// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ToolsView } from './api';
import type { ReadCatalog } from '../../src/core/follow/types';
import type { HubView, Provider } from '../../src/core/tool-hub/types';
import { connectionService } from '../../src/core/tool-hub/defaults';
import { namedService, serviceNames, type DetectedService } from '../../src/core/tools-discovery';

export function isDetectedService(key: string): key is DetectedService {
  return Object.hasOwn(serviceNames, key);
}

export function providerName(provider: Provider) {
  return provider === 'claude' ? 'Claude' : provider === 'codex' ? 'Codex' : provider === 'mcp' ? 'Custom MCP' : 'Direct';
}

export function claudeDiscoveryVerified(view: Pick<ToolsView, 'checkedAt' | 'error'>, requestError?: string): boolean {
  return !!view.checkedAt && !view.error && !requestError;
}

/** A failed refresh cannot establish that previously discovered connections were removed. */
export function retainKnownTools(previous: ToolsView | undefined, next: ToolsView): ToolsView {
  return next.error && !next.tools.length && previous?.tools.length
    ? {...next, tools: previous.tools, checkedAt: next.checkedAt || previous.checkedAt}
    : next;
}

/** Known routes remain useful for display, but only a successful check enables their actions. */
export function claudeServiceDiscovery(view: ToolsView, focus: string, service: {key: string; match?: RegExp}, requestError?: string) {
  const routes = view.tools.filter(tool =>
    (!focus || !tool.projects.length || tool.projects.includes(focus)) &&
    (!focus || !view.hidden[focus]?.includes(tool.key)) &&
    !!(focus || !tool.projects.length) &&
    (isDetectedService(service.key) ? namedService(tool.name) === service.key : service.match?.test(tool.name)));
  const verified = claudeDiscoveryVerified(view, requestError);
  return {routes, verifiedRoutes: verified ? routes : [], stale: !verified && routes.length > 0};
}

/** The caller supplies a catalog for this project only. Presence does not grant a read. */
export function widgetHosts(service: DetectedService, project: string, view?: ToolsView, catalog?: ReadCatalog, requestError?: string) {
  const hosts: Array<'codex' | 'claude'> = [];
  if (!project) return hosts;
  const messages = service === 'gmail' || service === 'slack';
  if (catalog?.services.includes(service) || (!messages && catalog?.hubServices?.includes(service))) hosts.push('codex');
  if (view && claudeServiceDiscovery(view, project, {key:service}, requestError)
    .verifiedRoutes.some(tool => tool.state === 'connected')) hosts.push('claude');
  return hosts;
}

export function widgetDefaultOptions(
  service: DetectedService, project: string, hosts: ReturnType<typeof widgetHosts>,
  hub?: Pick<HubView, 'connections' | 'defaults'> & { project: string },
) {
  if (!project || !hub || project !== hub.project) return;
  const selected = hub.defaults?.[service] || '';
  const options = [
    ...hosts.map(id => ({id, label:id === 'codex' ? 'Codex' : 'Claude'})),
    ...hub.connections.filter(row => row.project === project && row.grants.widgets && connectionService(row) === service)
      .map(row => ({id:row.id, label:[row.label,providerName(row.provider),row.account?.display].filter(Boolean).join(' · ')})),
  ];
  if (!options.length && !selected) return;
  // Never display Automatic in place of a saved choice. It may come back on the next check.
  const unavailable = !!selected && !options.some(option => option.id === selected);
  return {service, options, selected, unavailable};
}
