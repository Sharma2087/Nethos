// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export type ActivityFilter = 'waiting' | 'recent' | 'messages' | 'working' | 'merge' | 'health';
const labels: Record<ActivityFilter, string> = {
  waiting:'Waiting on you', recent:'Recent sessions', messages:'Messages',
  working:'Working', merge:'Merge candidates', health:'Checks',
};

export function requestFilter(key: ActivityFilter) {
  return key === 'waiting' || key === 'messages';
}

/** Keep the original reading order even if Home has reordered or regrouped the queue. */
export function returningRequest(order: string[], opened: string, visible: string[]) {
  const index = order.indexOf(opened);
  if (index < 0 || !visible.length) return;
  const available = new Set(visible);
  return order.slice(index).find(key => available.has(key))
    // Removing the fourth row can reveal a previously hidden fifth request.
    ?? visible[index] ?? order.slice(0,index).findLast(key => available.has(key)) ?? visible.at(-1);
}

/** When Needs you has its own section, its shortcuts scroll there instead of repeating its rows. */
export function homeActivity(counts: Record<ActivityFilter, number>, selected: ActivityFilter | undefined,
  section: 'combined' | 'requests' | 'activity') {
  const available = (Object.keys(labels) as ActivityFilter[])
    .filter(key => counts[key] > 0 && (section !== 'requests' || requestFilter(key)))
    .map(key => [key, labels[key], counts[key]] as const);
  const local = available.filter(([key]) => section !== 'activity' || !requestFilter(key));
  const current = local.find(([key]) => key === selected)?.[0] ?? local[0]?.[0];
  const extra = available.length > 3
    ? available.filter(([key]) => key === 'working' || key === 'merge' || key === 'health') : [];
  return {available, current, extra};
}
