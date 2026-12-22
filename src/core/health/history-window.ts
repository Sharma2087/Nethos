// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export const OVERVIEW_DAYS = 7;
export const HEALTH_DAYS = 10;

/** Calendar days including today, using local midnight even across a DST change. */
export function historyStart(now: number, days: number) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  return start.getTime();
}
