// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetSourceTool, WidgetToolRef } from './providers';

/** Read identities come from a project inventory. Only these calculations can be saved. */
export const calculations = {
  count: 'Count records', daily: 'Count by day', group: 'Group by field',
  sum: 'Sum', average: 'Average', match: 'Match records',
} as const;
export interface ToolInput {
  tool: WidgetToolRef;
  label: string;
  args: Record<string, unknown>;
  rows?: string;
  field?: string;
  date?: string;
  sinceArg?: string;
  untilArg?: string;
}
export interface ToolFilter {
  service: 'tools';
  projectKey?: string;
  sources: ToolInput[];
  operation: keyof typeof calculations;
  days: number;
  compare: boolean;
}
export interface ToolProposal {
  title: string;
  filter?: ToolFilter;
  /** Optional presentation of the aggregate, never part of a read or its identity. */
  html?: string;
  clarify?: boolean;
  /** Reviewed candidates only. Never return the whole host inventory or arbitrary tool output. */
  choices: WidgetSourceTool[][];
  reason?: string;
  designer?: string;
}

export function sameRead(a: WidgetToolRef, b: WidgetToolRef) {
  return a.provider===b.provider && a.server===b.server && a.tool===b.tool && a.fingerprint===b.fingerprint;
}

export function hasWindow(f: ToolFilter) {
  return f.operation==='daily' || f.sources.some(s=>s.date || s.sinceArg || s.untilArg);
}

/** Shared display and planning hints only. A read always uses its original host, server, tool and fingerprint. */
export function toolNamespace(t:WidgetToolRef,savedService?:string) {
  const native=t.tool.replace(/^mcp__(?:codex_apps__)?/i,'');
  const shared=t.provider==='codex' && /^(?:codex_)?apps$/i.test(t.server);
  const prefix=shared && (/^(.+?)(?:\.|__)/.exec(native)?.[1] ??
    /^(.+?)[_-](?=(?:list|get|read|search|fetch|find|count|aggregate|lookup|create|update|delete)(?:[_-]|$))/i.exec(native)?.[1]);
  const service=savedService || prefix || t.server;
  const alias=service.replace(/^claude\.ai\s+|^plugin:[^:]+:/i,'');
  // Shared servers can repeat the service in the native action, e.g. mail.mail_list_messages.
  let action=native;
  for (let i=0;i<2;i++) {
    if (!action.toLowerCase().startsWith(alias.toLowerCase())) break;
    const suffix=action.slice(alias.length);
    if (!/^[._-]+./.test(suffix)) break;
    action=suffix.replace(/^[._-]+/,'');
  }
  return {service,alias,action};
}

/** A single array boundary separates a collection path from its row-relative fields. */
export function toolRowPath(path:string) {
  const match=/^([\w.-]*)\[\]\.([\w.-]+)$/.exec(path);
  return match ? {rows:match[1],field:match[2]} : undefined;
}

export function toolOutputPaths(outputFields:string[]=[],rows?:string) {
  const paths=outputFields.map(toolRowPath);
  const lists=[...new Set(paths.flatMap(p=>p ? [p.rows] : []))];
  const fields=outputFields.flatMap((field,i)=>{
    const row=paths[i];
    if (row) return rows===undefined || rows===row.rows ? [row.field] : [];
    return rows===undefined && !lists.includes(field) && !field.includes('[]') ? [field] : [];
  });
  return {lists,fields:[...new Set(fields)]};
}
