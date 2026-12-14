// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Series, WidgetData, WidgetView } from './types';

/** Local midnights of the last `days` days, oldest first, today last. */
export function dayStarts(now: number, days: number): number[] {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const out: number[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const x = new Date(d);
    x.setDate(d.getDate() - i);
    out.push(x.getTime());
  }
  return out;
}

/** A chart's data as the view asked for: the chart itself, its total as one number, or its figures as a table. */
export function present(view: WidgetView, x: string[], axis: 'day' | 'category', series: Series[], unit: string, statLabel: string, axisLabel?: string): WidgetData {
  const total = series.reduce((total, s) => total + s.values.reduce((sum, n) => sum + n, 0), 0);
  if (view === 'stat') {
    const perDay = axis === 'day' && x.length ? ` · ${(total / x.length).toFixed(1)} a day` : '';
    return { kind: 'stat', value: String(total), label: statLabel, foot: axis === 'day' ? `last ${x.length} days${perDay}` : undefined };
  }
  if (view === 'table') {
    const cols = [{ key: 'x', label: axisLabel ?? (axis === 'day' ? 'Day' : '') }, ...series.map((s) => ({ key: s.key, label: s.label, align: 'r' as const })), ...(series.length > 1 ? [{ key: 'total', label: 'Total', align: 'r' as const }] : [])];
    const rows = x.map((label, i) => ({
      x: axis === 'day' ? new Date(Number(label)).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : label,
      ...Object.fromEntries(series.map((s) => [s.key, s.values[i]])),
      total: series.reduce((sum, s) => sum + s.values[i], 0),
    }));
    return { kind: 'table', columns: cols, rows: axis === 'day' ? rows.reverse() : rows };
  }
  return { kind: 'series', chart: view === 'line' ? 'line' : 'bars', x, axis, ...(axisLabel ? { axisLabel } : {}), series, unit, total };
}
