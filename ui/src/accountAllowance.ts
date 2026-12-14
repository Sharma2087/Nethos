// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { AccountUsage, UsageWindow } from '../../src/core/account-usage';

export function allowanceView(data: AccountUsage | undefined, now: number) {
  const observed = data?.observedAt;
  const stale = observed !== undefined && now - observed >= 10 * 60_000;
  const windows = (data?.windows ?? []).filter(w => observed !== undefined &&
    (w.resetsAt !== undefined ? w.resetsAt > now : !stale));
  const weekly = windows.find(w => w.weekly);
  const current = weekly || windows.find(w => w.label === '5 hours');
  const text = (w: UsageWindow) => w.remaining.toLocaleString(undefined, { maximumFractionDigits: 1 }) + '% left';
  const summary = current ? (stale ? 'Last known · ' : '') + current.label + ' · ' + text(current)
    : windows.length ? 'View usage' : 'Usage unavailable';
  return { stale, windows, summary, current };
}
