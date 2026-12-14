// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';

/**
 * Tickets done per day as thin bars, newest on the right. One series, so the
 * title names it and there is no legend; hover shows the day's numbers.
 */
export function Throughput({ days, values, extra, unit = 'tickets' }: { days: number[]; values: number[]; extra?: (i: number) => string; unit?: string }) {
  const [hover, setHover] = useState<number>();
  const max = Math.max(1, ...values);
  const H = 72;
  const W = 100 / values.length;
  return (
    <div data-snapshot-content="" className="tp">
      <div className="tp-plot" onMouseLeave={() => setHover(undefined)}>
        {values.map((v, i) => (
          <div key={i} className={`tp-col${hover === i ? ' hover' : ''}`} style={{ width: `${W}%` }} onMouseEnter={() => setHover(i)}>
            <div className="tp-bar" style={{ height: v ? Math.max(2, (v / max) * H) : 0 }} />
          </div>
        ))}
        {hover !== undefined && (
          <div className="tp-tip" style={{ left: `${Math.min(80, Math.max(0, hover * W - 6))}%` }}>
            <b>{new Date(days[hover]).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</b>
            <div>
              {values[hover]} {unit}
            </div>
            {extra && <div className="muted">{extra(hover)}</div>}
          </div>
        )}
      </div>
      <div className="tp-axis muted">
        <span>{new Date(days[0]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        <span>max {max}/day</span>
        <span>today</span>
      </div>
    </div>
  );
}
