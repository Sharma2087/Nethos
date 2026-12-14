// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from './product-env';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexBinary } from './agent/cli';
import { HOME } from './util';
import { withCodexConnection } from './widget-sources/provider-rpc';
import { object } from './widget-sources/provider-schema';

export type UsageProvider = 'claude' | 'codex';
export interface UsageWindow {
  label: string;
  weekly: boolean; // The shared weekly allowance only. Model-specific limits have their own rows.
  remaining: number;
  resetsAt?: number;
}
export interface AccountUsage {
  observedAt?: number;
  windows: UsageWindow[];
}

// Discard malformed measurements instead of interpreting missing data as a full allowance.
function window(label: string, weekly: boolean, used: unknown, reset: unknown, seconds = false): UsageWindow[] {
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) return [];
  let resetsAt: number | undefined;
  if (reset != null) {
    resetsAt = seconds && typeof reset === 'number' ? reset * 1000 :
      !seconds && typeof reset === 'string' ? Date.parse(reset) : NaN;
    if (!Number.isSafeInteger(resetsAt) || resetsAt <= 0 || !Number.isFinite(new Date(resetsAt).getTime())) return [];
  }
  return [{ label, weekly, remaining: Math.round((100 - used) * 10) / 10, resetsAt }];
}

export function claudeUsage(config: unknown, now: number): AccountUsage {
  if (!object(config) || !object(config.oauthAccount) || !object(config.cachedUsageUtilization)) return { windows: [] };
  const saved = config.cachedUsageUtilization;
  if (typeof saved.accountUuid !== 'string' || !saved.accountUuid || saved.accountUuid !== config.oauthAccount.accountUuid ||
      typeof saved.fetchedAtMs !== 'number' || !Number.isSafeInteger(saved.fetchedAtMs) || saved.fetchedAtMs <= 0 ||
      saved.fetchedAtMs > now || !object(saved.utilization)) return { windows: [] };
  const data = saved.utilization;
  const windows: UsageWindow[] = [];
  for (const [key, label] of [['seven_day', 'Weekly'], ['five_hour', '5 hours']]) {
    const w = data[key];
    if (object(w)) windows.push(...window(label, key === 'seven_day', w.utilization, w.resets_at));
  }
  if (Array.isArray(data.limits)) for (const w of data.limits.slice(0, 32)) {
    if (!object(w) || w.group !== 'weekly') continue;
    if (w.kind === 'weekly_all' && !windows.some(row => row.weekly)) {
      windows.push(...window('Weekly', true, w.percent, w.resets_at));
    } else if (w.kind === 'weekly_scoped' && object(w.scope) && object(w.scope.model)) {
      const name = w.scope.model.display_name;
      if (typeof name === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,47}$/u.test(name)) {
        windows.push(...window(name + ' weekly', false, w.percent, w.resets_at));
      }
    }
  }
  return { observedAt: saved.fetchedAtMs, windows };
}

export function codexUsage(data: unknown, now: number): AccountUsage {
  if (!object(data)) return { windows: [] };
  const map = data.rateLimitsByLimitId;
  const fallback = data.rateLimits;
  const named = object(map) && Object.keys(map).length > 0;
  const snapshot = named ? map.codex ?? (object(fallback) && fallback.limitId === 'codex' ? fallback : undefined) : fallback;
  if (!object(snapshot) || (snapshot.limitId != null && snapshot.limitId !== 'codex')) return { windows: [] };
  const windows: UsageWindow[] = [];
  for (const w of [snapshot.primary, snapshot.secondary]) {
    if (!object(w)) continue;
    const mins = w.windowDurationMins;
    if (typeof mins !== 'number' || !Number.isSafeInteger(mins) || mins <= 0) continue;
    const label = mins === 10080 ? 'Weekly' : mins % 60 === 0 ? (mins / 60) + ' hours' : mins + ' minutes';
    windows.push(...window(label, mins === 10080, w.usedPercent, w.resetsAt, true));
  }
  return { observedAt: now, windows };
}

async function readAccountUsage(tool: UsageProvider): Promise<AccountUsage> {
  if (productEnv('NO_SECRETS') === '1') return { windows: [] };
  if (tool === 'claude') {
    const dir = productEnv('CLAUDE_HOME') || process.env.CLAUDE_CONFIG_DIR || HOME;
    const f = await fs.open(path.join(dir, '.claude.json'), 'r');
    try {
      const stat = await f.stat();
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return { windows: [] };
      return claudeUsage(JSON.parse(await f.readFile('utf8')), Date.now());
    } finally { await f.close(); }
  }
  const bin = codexBinary();
  if (!bin) return { windows: [] };
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'nethos-account-'));
  try {
    return await withCodexConnection(bin, cwd, AbortSignal.timeout(15_000), async request =>
      codexUsage(await request('account/rateLimits/read', { excludeResetCreditDetails: true }), Date.now()),
    productEnv('CODEX_HOME'));
  } finally { await fs.rm(cwd, { recursive: true, force: true }); }
}

/** Share concurrent reads across windows. A failed refresh cannot carry over another account's balance. */
export function usageReader(read = readAccountUsage, now = Date.now) {
  const cache = new Map<UsageProvider, { at: number; result: AccountUsage }>();
  const pending = new Map<UsageProvider, Promise<AccountUsage>>();
  return (tool: UsageProvider, refresh = false): Promise<AccountUsage> => {
    const running = pending.get(tool);
    if (running) return running;
    const last = cache.get(tool);
    const ttl = refresh ? 5_000 : last?.result.windows.length ? 300_000 : 60_000;
    if (last && now() - last.at < ttl) return Promise.resolve(last.result);
    const job = read(tool).catch((): AccountUsage => ({ windows: [] })).then(result => {
      cache.set(tool, { at: now(), result });
      return result;
    }).finally(() => pending.delete(tool));
    pending.set(tool, job);
    return job;
  };
}
