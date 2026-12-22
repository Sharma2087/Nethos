// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { DetectedService } from '../tools-discovery';
import type { ActivityEvent } from '../widget-sources/activity';
import type { ProjectDefaults } from './defaults';
import type { TaskBinding, TaskCounts } from '../widget-sources/types';
export type Provider = 'gmail' | 'linear' | 'mcp' | 'claude' | 'codex';
export interface Scope {
  id: string;
  name: string;
  root: string;
}
export interface Grants {
  manual: boolean;
  widgets: boolean;
  scheduled: boolean;
}
export interface Choice {
  server: string;
  name: string;
  description: string;
  fingerprint: string;
  schema: Record<string, unknown>;
}
export interface Account {
  id: string;
  display: string;
}
export interface Discovery {
  provider: Provider;
  endpoint?: string;
  account?: Account;
  choices: Choice[];
  credential?: string;
}
export interface Connection {
  id: string;
  project: string;
  rootKey: string;
  provider: Provider;
  label: string;
  account?: Account;
  endpoint?: string;
  server: string;
  tool: string;
  fingerprint: string;
  credential: boolean;
  args: Record<string, unknown>;
  grants: Grants;
  revision: number;
  addedAt: number;
  last?: { at: number; use: keyof Grants; ok: boolean; error?: string };
}
export interface Draft {
  provider: Provider;
  endpoint?: string;
  secret?: string;
  clientId?: string;
}
export interface Catalog {
  ticket: string;
  provider: Provider;
  endpoint?: string;
  account?: Account;
  choices: Choice[];
}
export interface HubRequest {
  project: string;
  action: 'list' | 'discover' | 'cancel' | 'save' | 'update' | 'remove' | 'read' | 'default';
  service?: DetectedService;
  route?: string;
  draft?: Draft;
  ticket?: string;
  choice?: number;
  label?: string;
  args?: Record<string, unknown>;
  grants?: Grants;
  id?: string;
  revision?: number;
}
export interface HubView {
  defaults?: ProjectDefaults;
  connections: Connection[];
  catalog?: Catalog;
  preview?: { id: string; summary: string; lines: string[] };
}
export interface Adapter {
  activity?: (scope:Scope, connection:Connection, credential:string, signal:AbortSignal, since:number) =>
    Promise<{events: ActivityEvent[]; complete:boolean}>;
  // Optional optimized path for adapters that can follow a verified cursor.
  count?: (
    scope: Scope,
    connection: Connection,
    credential: string,
    signal: AbortSignal,
    binding: TaskBinding,
  ) => Promise<TaskCounts>;
  discover: (scope: Scope, draft: Draft, signal: AbortSignal) => Promise<Discovery>;
  read: (
    scope: Scope,
    connection: Connection,
    credential: string,
    signal: AbortSignal,
    preview: boolean,
  ) => Promise<unknown>;
}
export class HubError extends Error {}
