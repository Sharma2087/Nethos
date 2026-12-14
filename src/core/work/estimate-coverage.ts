// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { PopulationItem } from './population';

export interface EstimateScale {
  key: string;
  label: string;
  example: string;
  unit: 'story points' | 'estimate units';
  done: number;
  left: number;
}

export function estimateCoverage(items: PopulationItem[]) {
  const scales = new Map<string, EstimateScale>();
  let estimateTotal = 0;
  let estimated = 0;
  let unestimatedLeft = 0;
  let latestChange = 0;
  for (const { ticket, tracker } of items) {
    if (ticket.updatedAt && Number.isFinite(ticket.updatedAt)) latestChange = Math.max(latestChange, ticket.updatedAt);
    if (ticket.status === 'dropped') continue;
    estimateTotal++;
    if (ticket.sp === undefined || !Number.isFinite(ticket.sp) || ticket.sp < 0) {
      if (ticket.status !== 'done') unestimatedLeft++;
      continue;
    }
    estimated++;
    const key = ticket.estimateUnit || tracker;
    let scale = scales.get(key);
    if (!scale) {
      const prefix = /^([A-Z][\w]*)-\d+$/i.exec(ticket.id)?.[1];
      const label = [prefix, ticket.estimateField?.label].filter(Boolean).join(' · ');
      scale = { key, label, example: ticket.id, unit: ticket.estimateField?.unit === 'points' ? 'story points' : 'estimate units', done: 0, left: 0 };
      scales.set(key, scale);
    }
    scale[ticket.status === 'done' ? 'done' : 'left'] += ticket.sp;
  }
  return { scales: [...scales.values()], estimated, estimateTotal, unestimatedLeft, latestChange: latestChange || undefined };
}
