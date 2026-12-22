// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { WidgetToolRef } from './providers';

export interface TaskBinding {
  /** Imported JSON is reviewed again when the user supplies an updated snapshot. */
  mode?: 'snapshot';
  tool: WidgetToolRef;
  args: Record<string, unknown>;
  rowsPath: string;
  idPath: string;
  statusPath: string;
  openValues: string[];
  doneValues: string[];
  scopeValue: string;
  scopePath?: string;
  scopeArgPath?: string;
}

export interface TaskField {
  path: string;
  kind: 'text' | 'number' | 'boolean' | 'labels';
  suggested?: 'id' | 'status' | 'scope';
  /** Conventional status labels only. */
  values?: string[];
}

export interface TaskSample {
  /** A fixed, project-local filter supplied by the selected hub adapter. */
  fixedRead?: { scope:string; kind:'gmail'|'claude' };
  collections: { path: string; fields: TaskField[] }[];
  coverageWarning?: string;
}

export interface TaskCounts {
  open: number;
  done: number;
  unknown: number;
  conflicts: number;
  total: number;
  coverage: 'complete' | 'returned';
}

export interface TaskCacheEntry {
  key: string;
  attemptedAt: number;
  successAt?: number;
  counts?: TaskCounts;
  activity?: import('./activity').ActivityCounts;
  error?: string;
}

/** Use a scope-like tool input for argument-only scoping. Filters such as page size do not identify a project. */
export function isTaskScopeArgument(path: string): boolean {
  const parts = path.toLowerCase().replace(/[_-]/g, '').split('.');
  // An excluded project or an OR clause can select work outside the named project.
  if (parts.some(part => /^(?:not|ne|neq|nin|or|none|except|without|exclude|excludes|excluded|excludeany|excludeall)$/.test(part))) return false;
  const scope = /^(?:project|team|workspace|repo|repository|initiative|epic|board|folder|product|milestone|list|label)(?:id|ids|key|name|slug)?$/;
  if (parts.at(-1) === 'eq') parts.pop();
  if (scope.test(parts.at(-1) ?? '')) return true;
  return scope.test(parts.at(-2) ?? '') && /^(?:id|key|name|slug)$/.test(parts.at(-1) ?? '');
}
