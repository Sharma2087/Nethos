// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import type { TrackerConfig } from './types';

export interface TrackerAccess { value?: string; source?: 'env' | 'keychain' }
export interface TrackerAccessStore {
  read(account: string, env?: string[]): Promise<TrackerAccess>;
  save(account: string, value: string): Promise<boolean>;
}
export interface TrackerAccessKeys { scoped?: string; legacy?: string; env: string[]; allowLegacy: boolean }
const LINEAR = 'https://api.linear.app/graphql';
export const jiraUsesScopedToken = (config: TrackerConfig) => config.scopedToken === true || config.scopedToken === 'true';

function destination(raw: string): string {
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) throw new Error('Use a verified tracker destination without credentials, query or fragment.');
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/** Credentials follow an account/destination, not mutable project filters or grouping. */
export function trackerCredentialIdentity(id: string, config: TrackerConfig, linearEndpoint = LINEAR): string | undefined {
  if (id === 'jira') {
    if (!config.site) return undefined;
    const email = String(config.email ?? '').trim();
    const classic = [id, destination(String(config.site)), email ? 'cloud' : 'data-center', email];
    return JSON.stringify(jiraUsesScopedToken(config) ? [...classic, 'scoped-token'] : classic);
  }
  if (id === 'linear') return JSON.stringify([id, destination(linearEndpoint)]);
  return undefined;
}
export function trackerAccessKeys(id: string, projectId: string | undefined, config: TrackerConfig, legacy: string | undefined, env: string[], linearEndpoint = LINEAR): TrackerAccessKeys {
  const identity = trackerCredentialIdentity(id, config, linearEndpoint);
  const scoped = projectId && identity ? `tracker-project-v2:${id}:${createHash('sha256').update(JSON.stringify([projectId, identity])).digest('hex')}` : undefined;
  // A runtime fixture/custom endpoint must never inherit the production Linear key.
  const allowLegacy = !(id === 'jira' && jiraUsesScopedToken(config)) && (id !== 'linear' || destination(linearEndpoint) === LINEAR);
  return { scoped, legacy, env:id==='github' && config.api ? [] : env, allowLegacy };
}
const encode = (value: string) => JSON.stringify({ kind: 'Nethos tracker override', version: 1, value });
function decode(raw: string): string | undefined {
  try {
    const stored = JSON.parse(raw) as { kind?: unknown; version?: unknown; value?: unknown };
    if ((stored.kind === 'Nethos tracker override' || stored.kind === 'CrossOver tracker override') && stored.version === 1) return typeof stored.value === 'string' && stored.value ? stored.value : undefined;
  } catch { /* An earlier raw scoped token remains an explicit override. */ }
  return raw || undefined;
}

export async function readTrackerAccessWithStore(keys: TrackerAccessKeys, store: TrackerAccessStore): Promise<TrackerAccess> {
  if (keys.scoped) {
    const scoped = await store.read(keys.scoped, []);
    // Even an explicitly cleared override suppresses env/global legacy fallback.
    if (scoped.value !== undefined) { const value = decode(scoped.value); return value ? { value, source: 'keychain' } : {}; }
  }
  return keys.allowLegacy && keys.legacy ? store.read(keys.legacy, keys.env) : {};
}
export async function saveTrackerAccessWithStore(keys: TrackerAccessKeys, value: string, store: TrackerAccessStore): Promise<boolean> {
  if (typeof value !== 'string' || value.length > 20_000 || /[\r\n]/.test(value)) throw new Error('Provide a valid tracker token.');
  if (keys.scoped) return store.save(keys.scoped, encode(value.trim()));
  if (!keys.allowLegacy) throw new Error('A local project is required to save access for this tracker destination and token mode.');
  if (!keys.legacy) throw new Error('Save the tracker destination first.');
  return store.save(keys.legacy, value.trim());
}
