// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { Progress, ProgressPoint } from '../api';

const W = 1000;
const H = 120;
const fmt = (n: number) => n.toLocaleString();
const dayLabel = (ms: number, weekday = false) => new Date(ms).toLocaleDateString(undefined, { weekday: weekday ? 'short' : undefined, month: 'short', day: 'numeric' });

/**
 * Tickets done against tickets in scope, day by day: a burn-up. Done is a filled line; scope is a
 * dashed line drawn only on days it was recorded, so growth in scope shows instead of hiding in a
 * percentage. Hover shows a day's numbers.
 */
export function BurnUp({ progress }: { progress: Progress }) {
  const [which, setWhich] = useState<'planned' | 'all'>('planned');
  const [hover, setHover] = useState<number>();
  if (progress.incomplete) {
    const {last} = progress.incomplete;
    return <div className="muted" role="status">
      <strong>Waiting for a complete source refresh.</strong>
      {last && <p>Last recorded on {new Date(last.day+'T12:00:00').toLocaleDateString(undefined,{month:'short', day:'numeric', year:'numeric'})} · Now + Next {fmt(last.planned[0])} of {fmt(last.planned[1])} done · All features {fmt(last.all[0])} of {fmt(last.all[1])} done.</p>}
    </div>;
  }
  const pts = progress[which];
  const today = pts[pts.length - 1];
  if (!today) return null;
  const max = Math.max(1, ...pts.map((p) => Math.max(p.done ?? 0, p.scope ?? 0))) * 1.08;
  const x = (i: number) => (pts.length === 1 ? W : (i / (pts.length - 1)) * W);
  const y = (v: number) => H - (v / max) * H;
  const runs: { start: number; end: number; path: string }[] = [];
  pts.forEach((p, i) => {
    if (p.done === undefined) return;
    const last = runs.at(-1);
    // Leave gaps between unknown days and between reconstructed and observed history.
    if (!last || last.end !== i - 1 || (pts[last.end].scope === undefined) !== (p.scope === undefined)) {
      runs.push({ start: i, end: i, path: `M${x(i)},${y(p.done)}` });
    } else {
      last.end = i;
      last.path += `L${x(i)},${y(p.done)}`;
    }
  });
  // Scope as steps between recorded days; a gap in the record breaks the line.
  let scopeLine = '';
  pts.forEach((p, i) => {
    if (p.scope === undefined) return;
    const prev = pts[i - 1]?.scope;
    scopeLine += prev === undefined ? `M${x(i)},${y(p.scope)}` : `L${x(i)},${y(prev)}L${x(i)},${y(p.scope)}`;
  });
  const first = pts[0];
  const recorded = pts.filter((p) => p.scope !== undefined);
  const last = recorded[recorded.length - 1];
  const h = hover !== undefined ? pts[hover] : undefined;
  const pct = (p: ProgressPoint) => (p.scope && p.done !== undefined ? ` · ${Math.round((p.done / p.scope) * 100)}%` : '');
  const signed = (value: number) => (value > 0 ? '+' : '') + fmt(value);

  return (
    <div data-snapshot-content="" className="burnup">
      <div className="burnup-head">
        <div>
          <span className="burnup-big num">{today.done === undefined ? '—' : fmt(today.done)}</span>
          {today.scope !== undefined && <span className="muted num"> of {fmt(today.scope)} tickets done{pct(today)}</span>}
          <div className="muted" style={{ fontSize: 12 }}>
            {recorded.length > 1
              ? `Net change since ${dayLabel(recorded[0].day)} · done ${signed(last.done! - recorded[0].done!)} · scope ${signed(last.scope! - recorded[0].scope!)}`
              : recorded.length === 1 && `First observation · ${dayLabel(recorded[0].day)}`}
          </div>
        </div>
        <div className="seg small">
          <button className={which === 'planned' ? 'sel' : ''} onClick={() => setWhich('planned')}>
            Now + Next
          </button>
          <button className={which === 'all' ? 'sel' : ''} onClick={() => setWhich('all')}>
            All features
          </button>
        </div>
      </div>
      <div className="burnup-plot" onMouseLeave={() => setHover(undefined)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label={`Tickets done over the last ${pts.length} days`}>
          {runs.map(run => run.start === run.end
            ? <circle key={run.start} cx={x(run.start)} cy={y(pts[run.start].done!)} r="2.5" className="burnup-done" />
            : <g key={run.start}>
              <path d={`${run.path}L${x(run.end)},${H}L${x(run.start)},${H}Z`} className="burnup-area" />
              <path d={run.path} className="burnup-done" vectorEffect="non-scaling-stroke" />
            </g>)}
          {scopeLine && <path d={scopeLine} className="burnup-scope" vectorEffect="non-scaling-stroke" />}
          {hover !== undefined && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="burnup-cross" vectorEffect="non-scaling-stroke" />}
        </svg>
        {last && (
          <>
            <span className="burnup-dot" style={{ left: `${(x(pts.indexOf(last)) / W) * 100}%`, top: `${(y(last.scope!) / H) * 100}%` }} />
            <span className="burnup-label" style={{ top: `${(y(last.scope!) / H) * 100}%` }}>
              scope {fmt(last.scope!)}
            </span>
          </>
        )}
        <div className="burnup-hits">
          {pts.map((p, i) => (
            <div key={p.day} onMouseEnter={() => setHover(i)} />
          ))}
        </div>
        {h && (
          <div className="tp-tip" style={{ left: `${Math.min(78, Math.max(0, (x(hover!) / W) * 100 - 6))}%`, top: 0 }}>
            <b>{dayLabel(h.day, true)}</b>
            <div>
              {h.done === undefined ? 'Completion total unknown' : `${fmt(h.done)} done`}{h.scope !== undefined ? ` of ${fmt(h.scope)}${pct(h)}` : ''}
            </div>
            {h.scope === undefined && h.done !== undefined && <div className="muted">From completion dates in today’s scope</div>}
          </div>
        )}
      </div>
      <div className="tp-axis muted">
        <span>{dayLabel(first.day)}</span>
        <span className="burnup-legend">
          <span className="key done" /> done <span className="key scope" /> scope
          {pts.some(p => p.done === undefined) && ' · blank days have no verified total'}
          {pts.some(p => p.done !== undefined && p.scope === undefined) && ' · earlier counts follow today’s scope'}
        </span>
        <span>today</span>
      </div>
    </div>
  );
}
