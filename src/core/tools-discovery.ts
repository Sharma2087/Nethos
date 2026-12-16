// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetInventory } from './widget-sources/providers';
import type { ConnectedTool } from './tools';

export const serviceNames = { jira: 'Jira', linear: 'Linear', outlook: 'Outlook', gmail: 'Gmail', slack: 'Slack' };
export type DetectedService = keyof typeof serviceNames;

// Labels are hints for setup only. Never derive permissions or a tool binding
// from names. Match providers rather than arbitrary mentions in descriptions.
export const namedService = (name: string): DetectedService | undefined => {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (/\b(jira|atlassian)\b/.test(normalized) && (!/\bconfluence\b/.test(normalized) || /\bjira\b/.test(normalized))) return 'jira';
  if (/\blinear\b/.test(normalized)) return 'linear';
  if (/\b(outlook|m365|microsoft ?365|office ?365|work ?iq)\b/.test(normalized)) return 'outlook';
  if (/\bgmail\b/.test(normalized)) return 'gmail';
  if (/\bslack\b/.test(normalized)) return 'slack';
};

export function claudeServices(tools: Pick<ConnectedTool, 'name' | 'state'>[]): DetectedService[] {
  const services = new Set<DetectedService>();
  for (const tool of tools) {
    const key = tool.state === 'connected' && namedService(tool.name);
    if (key) services.add(key);
  }
  return [...services];
}

export function codexService(server: string, name: string) {
  const prefix = server === 'codex_apps' ? name.split('.')[0] : server;
  const key = namedService(prefix);
  // A Confluence-only or directory-only Atlassian connection cannot read Jira issues.
  if (key === 'jira' && !/jira/i.test(prefix) && !/jira/i.test(name)) return;
  return key;
}

export function hubServices(inventory: Pick<WidgetInventory, 'tools'>): DetectedService[] {
  const services = new Set<DetectedService>();
  for (const tool of inventory.tools) {
    const key = tool.callable && tool.tool.length <= 160 && codexService(tool.server, tool.tool);
    if (key) services.add(key);
  }
  return [...services];
}
