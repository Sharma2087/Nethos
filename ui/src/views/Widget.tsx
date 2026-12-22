// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { activityColors } from '../../../src/core/widgets/appearance';
import { LinkedView, linkedLayout } from './LinkedView';
import { WidgetHtml } from './WidgetHtml';
import { Icon } from '../icons';
import { CopyImage } from './CopyImage';
import { lazy, Suspense, useState, useMemo } from 'react';
import type { Series, WidgetData, WidgetResult } from '../api';
import { BranchName, Spinner, ToolTag, toolLabel } from '../bits';
import { Markdown } from '../markdown';
import { since } from '../format';

import { chartLabel, installedLayout } from '../../../src/core/widgets/chart-spec';
const DesignedChart = lazy(() => import('./DesignedChart'));

/** Where a click on a widget's row goes. */
export interface WidgetNav {
  preview?:boolean;
  project: (id: string, tab?: string, branch?: string) => void;
  thread: (id: string) => void;
}

/** A series' colour: a tool by name, a project by its place in the validated palette, grey for "Other". */
const colour = (s: Series) => (s.tool ? `var(--${s.tool})` : s.slot < 0 ? 'var(--cat-other)' : `var(--cat-${(s.slot % 5) + 1})`);

const dayLabel = (ms: string, long = false) => new Date(Number(ms)).toLocaleDateString(undefined, long ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' });

/** The same figures as rows, for the table view every chart has. */
export function seriesTable(d: Extract<WidgetData, { kind: 'series' }>): Extract<WidgetData, { kind: 'table' }> {
  const rows = d.x.map((x, i) => ({
    x: d.axis === 'day' ? dayLabel(x, true) : x,
    ...Object.fromEntries(d.series.map((s) => [s.key, s.values[i]])),
    total: d.series.reduce((n, s) => n + s.values[i], 0),
  }));
  return {
    kind: 'table',
    columns: [{ key: 'x', label: d.axisLabel ?? (d.axis === 'day' ? 'Day' : '') }, ...d.series.map((s) => ({ key: s.key, label: s.label, align: 'r' as const })), ...(d.series.length > 1 ? [{ key: 'total', label: 'Total', align: 'r' as const }] : [])],
    rows: d.axis === 'day' ? rows.reverse() : rows,
  };
}

function Legend({ d }: { d: Extract<WidgetData, { kind: 'series' }> }) {
  if (d.series.length < 2) return null;
  return (
    <div className="wg-legend">
      {d.series.map((s) => (
        <span key={s.key} className="wg-key">
          <span className="sw" style={{ background: colour(s) }} />
          {s.label}
          <span className="num muted">{s.values.reduce((a, b) => a + b, 0)}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * Stacked bars or lines over days or categories. Thin marks with a gap between segments, a legend
 * for two or more series, a tooltip on hover, and no number on every mark. One axis.
 */
function Chart({ d }: { d: Extract<WidgetData, { kind: 'series' }> }) {
  const [probe, setProbe] = useState<{data:typeof d; index:number; pinned:boolean}>();
  const hover = probe?.data === d ? probe.index : undefined;
  const pinned = hover !== undefined && probe?.pinned;
  const inspect = (index:number, pin = false) => setProbe({data:d, index, pinned:pin});
  const toggle = (index:number) => pinned && hover === index ? setProbe(undefined) : inspect(index,true);
  const n = d.x.length;
  const totals = d.x.map((_, i) => d.series.reduce((a, s) => a + s.values[i], 0));
  const max = Math.max(1, ...(d.chart === 'line' ? d.series.flatMap((s) => s.values) : totals));
  const H = 96;
  const label = (i: number) => (d.axis === 'day' ? dayLabel(d.x[i], true) : d.x[i]);
  const tip = hover !== undefined && hover<n && (
    <div className="wg-tip" style={hover < n/2 ? {left: `${hover*50/n}%`} : {right: `${(n-1-hover)*50/n}%`}} role="status">
      <b>{label(hover)}</b>{pinned && <small className="muted"> · Pinned</small>}
      {d.series
        .filter((s) => d.series.length === 1 || s.values[hover] > 0)
        .map((s) => (
          <div key={s.key} className="wg-tip-row">
            {d.series.length > 1 && <span className="sw" style={{ background: colour(s) }} />}
            <span>{d.series.length > 1 ? s.label : d.unit}</span>
            <span className="num">{s.values[hover]}</span>
          </div>
        ))}
      {d.series.length > 1 && (
        <div className="wg-tip-row total">
          <span>total</span>
          <span className="num">{totals[hover]}</span>
        </div>
      )}
    </div>
  );
  return (
    <div className="wg-chart">
      <Legend d={d} />
      <div className="wg-plot" style={{ height: H }} onMouseLeave={() => { if (!pinned) setProbe(undefined); }}>
        {d.chart === 'line' && (
          <svg className="wg-lines" viewBox={`0 0 ${Math.max(1, n - 1) * 10} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            {d.series.map((s) => (
              <polyline key={s.key} fill="none" stroke={colour(s)} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" points={s.values.map((v, i) => `${i * 10},${H - 3 - (v / max) * (H - 8)}`).join(' ')} />
            ))}
          </svg>
        )}
        {d.x.map((x, i) => (
          <div key={x + i} className={`wg-col${hover === i ? ' hover' : ''}`} role="button"
            aria-pressed={!!pinned && hover===i} tabIndex={hover===i || (hover===undefined && i===0) ? 0 : -1}
            onMouseEnter={() => { if (!pinned) inspect(i); }} onClick={e => {e.currentTarget.focus({preventScroll:true});toggle(i);}}
            onFocus={() => { if (!pinned) inspect(i); }} onBlur={() => setProbe(undefined)}
            onKeyDown={e => {
              if (e.key==='Escape' && hover!==undefined) setProbe(undefined);
              else if (e.key==='Enter'||e.key===' ') toggle(i);
              else if (e.key==='ArrowRight'||e.key==='ArrowLeft') {
                const next=Math.min(n-1, Math.max(0, i + (e.key==='ArrowRight'?1:-1)));
                e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('.wg-col')[next]?.focus({preventScroll:true});
                inspect(next,pinned);
              } else return;
              e.preventDefault();e.stopPropagation();
            }} aria-label={`${label(i)}: ${totals[i]} ${totals[i] === 1 && d.unit === 'tickets' ? 'ticket' : d.unit}`}>
            {d.chart === 'bars' && (
              <>
                {d.axis === 'category' && n <= 6 && <span className="wg-top num">{totals[i]}</span>}
                <div className="wg-stack" style={{ height: totals[i] ? Math.max(3, (totals[i] / max) * (H - (d.axis === 'category' ? 16 : 2))) : 0 }}>
                  {[...d.series].reverse().map((s) => (s.values[i] > 0 ? <span key={s.key} className="wg-seg" style={{ flex: s.values[i], background: d.categoryTones?.[i] ? 'var(--ticket-bar-' + d.categoryTones[i] + ')' : colour(s) }} /> : null))}
                </div>
              </>
            )}
          </div>
        ))}
        {tip}
      </div>
      {d.axis === 'day' ? (
        <div className="wg-axis muted">
          <span>{n > 1 && dayLabel(d.x[0])}</span>
          <span>
            {d.total} {d.unit} · most in a day {Math.max(...totals)}
          </span>
          <span>{new Date(Number(d.x.at(-1))).toDateString() === new Date().toDateString() ? 'today' : dayLabel(d.x.at(-1)!)}</span>
        </div>
      ) : (
        <div className="wg-cats muted">
          {d.x.map((x) => (
            <span key={x} title={x}>
              {x}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Table({ d, nav }: { d: Extract<WidgetData, { kind: 'table' }>; nav: WidgetNav }) {
  if (!d.rows.length) return <div className="empty small">Nothing to show right now.</div>;
  const go = (r: Record<string, string | number | undefined>) => {
    if (nav.preview) return;
    if (typeof r._thread === 'string') return () => nav.thread(r._thread as string);
    if (typeof r._url === 'string' && r._url) return () => window.open(r._url as string, '_blank');
    if (typeof r._project === 'string' && !r._project.startsWith('~')) return () => nav.project(r._project as string, typeof r._tab === 'string' ? r._tab : typeof r._branch === 'string' ? 'overview' : undefined, typeof r._branch === 'string' ? r._branch : undefined);
    return undefined;
  };
  const cell = (r: Record<string, string | number | undefined>, key: string) => {
    const v = r[key];
    if (key === 'at' && typeof v === 'number') return <span title={new Date(v).toLocaleString()}>{since(v).replace(' ago', '')}</span>;
    if (key === 'tool' && typeof v === 'string') return <ToolTag tool={v} />;
    if (key === 'branch' && typeof v === 'string') return <BranchName name={v} />;
    if (key === 'status' && typeof v === 'string')
      return (
        <span className={`wg-status ${r._tone ?? ''}`}>
          <span className="dot" />
          {v}
        </span>
      );
    return v === undefined || v === '' ? '—' : v;
  };
  return (
    <>
      <table className="table compact wg-table">
        {d.columns.some((c) => c.label) && (
          <thead>
            <tr>
              {d.columns.map((c) => (
                <th key={c.key} className={c.align === 'r' ? 'r' : undefined}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {d.rows.map((r, i) => {
            const click = go(r);
            return (
              <tr key={i} className={click ? undefined : 'static'} onClick={click}>
                {d.columns.map((c, j) => (
                  <td key={c.key} className={`${c.align === 'r' ? 'r num' : ''}${j === 0 ? ' grow lead' : ''}`} title={j === 0 && typeof r[c.key] === 'string' ? (r[c.key] as string) : undefined}>
                    {cell(r, c.key)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {d.more ? <div className="muted wg-more">+{d.more} more</div> : null}
    </>
  );
}

/** One widget's content: a number, a chart (or its table), a table, or a written brief. */
export function WidgetBody({ r, nav, asTable, onPlotReady, onCanvasLayout }: { onCanvasLayout?:(html:string)=>void; r: WidgetResult; nav: WidgetNav; asTable?: boolean; onPlotReady?: (design?:string) => void }) {
  const chart=useMemo(()=>{
    const {appearance:a,chart:design}=r.spec;
    if (!design || !a) return design;
    const overrides=[...(design.overrides??[])];
    const status:Record<string,string>=design.dimensions.includes('statusClass')?activityColors(a):{};
    for (const [value,color] of Object.entries(status)) {
      const index=overrides.findIndex(o=>o.field==='statusClass' && o.value===value);
      if(index>=0) overrides.splice(index,1);
      overrides.push({field:'statusClass',value,color});
    }
    return {...design,colors:[a.start,a.end],overrides,layers:design.layers.map((l,i)=>({...l,opacity:a.opacity/100,...(!l.color?{fill:i%2?a.end:a.start}:{})}))};
  },[r.spec]);
  const [tableOpen,setTableOpen] = useState(false);
  if ((r.spec.kind === 'connector' || r.spec.kind === 'activity') && r.error && r.data) return <>
    <div className="wg-error" role="status" title={r.attemptedAt ? 'Refresh attempted ' + new Date(r.attemptedAt).toLocaleString() : undefined}>Showing the last successful read{r.at ? ' from ' + new Date(r.at).toLocaleString() : ''}. {r.error}</div>
    <WidgetBody r={{ ...r, error: undefined }} nav={nav} asTable={asTable} />
  </>;
  if (r.error && !r.data) return <div className="wg-error">{r.error}</div>;
  const d = r.data;
  if (!d)
    return (
      <div className="empty small">
        <Spinner /> {r.spec.kind === 'brief' ? 'Writing it…' : 'Working it out…'}
      </div>
    );
  const linked=linkedLayout(r.spec);
  if ((r.spec.html || linked) && !r.layoutUnavailable && !asTable) return <>
    {linked?<LinkedView key={JSON.stringify([r.spec.id,r.spec.query,r.spec.projects,r.spec.appearance?.initial])} spec={r.spec} data={d} at={r.at} ready={onPlotReady}/>
      :<WidgetHtml key={JSON.stringify([r.spec.id,r.spec.html,r.spec.query,r.spec.projects])} spec={r.spec} data={d} onPlotReady={onPlotReady} onCanvasLayout={onCanvasLayout}/>}
    <details className="wm-options" onToggle={e => setTableOpen(e.currentTarget.open)}>
      <summary>Source data</summary>{tableOpen && <WidgetBody r={{...r,spec:{...r.spec,html:undefined}}} nav={nav} asTable/>}
    </details>
  </>;
  if (d.kind === 'stat')
    return (
      <div className={`wg-stat ${d.tone ?? ''}`}>
        <span className="wg-value num">{d.value}</span>
        <span className="wg-label">{d.label}</span>
        {d.foot && <span className="wg-foot muted">{d.foot}</span>}
      </div>
    );
  if (d.kind === 'chart') {
    if (r.spec.kind === 'snapshot') return <Table d={{kind:'table',columns:d.columns.map((label,i)=>({key:'col'+i,label})),
      rows:d.rows.map(row=>Object.fromEntries(d.columns.map((key,i)=>['col'+i,row[key]])))}} nav={nav}/>;
    const source = r.spec.kind === 'connector' ? 'tasks' : r.spec.query?.source;
    const countLabel = source && source[0].toUpperCase() + source.slice(1);
    const table = <Table d={{kind:'table',columns:d.columns.map(key => ({key,label:key === 'count' && countLabel ? countLabel : chartLabel(key)})),
      rows:d.rows.map(row => Object.fromEntries(Object.entries(row).map(([key,value]) =>
        [key,key === 'day' ? dayLabel(String(value),true) : key === 'statusClass' ? chartLabel(String(value)) : value])))}} nav={nav}/>;
    if (asTable || !r.spec.chart || !chart) return table;
    if (r.spec.chart.renderer && !installedLayout(r.spec.chart.renderer)) return <><p>This renderer is unavailable in this version. Your chart definition is preserved.</p>{table}</>;
    return <><Suspense fallback={<Spinner/>}><DesignedChart chart={chart} data={d} title={r.spec.title} countLabel={countLabel} onPlotReady={onPlotReady}/></Suspense>
      <details className="wm-options" onToggle={e => setTableOpen(e.currentTarget.open)}><summary>Data table</summary>{tableOpen && table}</details>
      {r.at > 0 && <small className="muted">Source as of <time dateTime={new Date(r.observedAt ?? r.at).toISOString()}>{new Date(r.observedAt ?? r.at).toLocaleTimeString()}</time></small>}</>;
  }
  if (d.kind === 'series') {
    if (asTable) return <Table d={seriesTable(d)} nav={nav} />;
    // A sum of zero (for example, commits behind base) can be a valid measured result.
    if (!d.x.length || (d.total === 0 && r.spec.kind !== 'query' && r.spec.kind !== 'connector' && r.spec.kind !== 'activity')) return <div className="empty small">Nothing in this window yet.</div>;
    return <Chart d={d} />;
  }
  if (!asTable && d.kind==='table' && r.spec.metric==='waiting_on_you' && r.spec.appearance?.checklist)
    return <Checklist key={JSON.stringify([r.spec.id,r.spec.place,r.spec.projects])} d={d} nav={nav}/>;
  if (d.kind === 'table') return <Table d={d} nav={nav} />;
  return (
    <div className="wg-brief">
      <Markdown scope={r.spec.place ? { project: r.spec.place } : undefined} text={d.text} />
      {r.error && <div className="wg-error">Couldn’t write it again: {r.error}</div>}
    </div>
  );
}

/** The same controls in Home's section title and a project's widget card. */
export function WidgetHead({ r, compact, scope, asTable, refreshing, toggleTable, refresh, edit, importUpdate, notify }: { r: WidgetResult; compact?:boolean; scope?: string; asTable?: boolean; refreshing?: boolean; toggleTable: () => void; refresh: () => void; edit: () => void; importUpdate?: () => void; notify: (m: string) => void }) {
  const chart = (!r.spec.html || r.layoutUnavailable) && r.data?.kind === 'series';
  return (
    <span className="wg-head">
      <span className="muted wg-asof" title={r.spec.kind==='snapshot'||r.spec.connector?.mode === 'snapshot' ? 'Time of the last import' : `Refreshes ${refreshLabel(r.spec.refreshMin)}${r.spec.ask ? ` · you asked: ${r.spec.ask}` : ''}`}>
        {r.running ? ((r.spec.kind === 'connector' || r.spec.kind === 'activity') ? 'refreshing…' : 'writing…') : r.at ? ((r.spec.kind === 'connector' || r.spec.kind === 'activity')
          ? <time title={new Date(r.at).toLocaleString()}>{since(r.at)}</time> : since(r.at)) : ''}
      </span>
      {chart && (
        <button className="btn ghost small" onClick={toggleTable} title="The same figures as a table">
          {asTable ? 'Chart' : 'Table'}
        </button>
      )}
      {r.data && (!r.spec.html || r.layoutUnavailable || linkedLayout(r.spec)) && <CopyImage title={r.spec.title} context={scope} />}
      {r.data?.kind === 'brief' && (
        <button className="btn ghost small" onClick={() => navigator.clipboard.writeText(r.data?.kind === 'brief' ? r.data.text : '').then(() => notify('Copied'), () => notify('Couldn’t reach the clipboard'))}>
          Copy text
        </button>
      )}
      {r.spec.kind==='snapshot' ? <span className="muted">Snapshot</span> : r.spec.connector?.mode === 'snapshot' ? <button className="btn ghost small" onClick={importUpdate ?? edit} title="Preview a new JSON result for this snapshot">Import update</button> : <button className="btn ghost small" disabled={refreshing || r.running} onClick={refresh} title={r.spec.kind === 'brief' ? 'Write it again now' : (r.spec.kind === 'connector' || r.spec.kind === 'activity') ? 'Read the connected tool now' : 'Work it out again now'}>
        {refreshing || r.running ? <Spinner /> : compact ? <><Icon name="refresh" size={15}/><span className="snapshot-sr">Refresh</span></> : 'Refresh'}
      </button>}
      <button className="btn ghost small" onClick={edit} title="Change what it shows or how often it refreshes">
        {compact ? <><Icon name="compose" size={15}/><span className="snapshot-sr">Edit</span></> : 'Edit'}
      </button>
    </span>
  );
}

export const refreshLabel = (min: number) => (min === 0 ? 'only when I ask' : min < 60 ? `every ${min} min` : min === 60 ? 'every hour' : min < 1440 ? `every ${min / 60} hours` : 'once a day');

export { toolLabel };

function Checklist({d,nav}:{d:Extract<WidgetData,{kind:'table'}>;nav:WidgetNav}) {
  const [read,mark]=useState<string[]>([]);
  const [hide,filter]=useState(false);
  if (!d.rows.length) return <p>No questions waiting in this scope.</p>;
  const active=d.rows.map(r=>String(r._event));
  const count=active.filter(id=>read.includes(id)).length;
  return <section className="wg-checks">
    <div className="wa-line"><b role="status">{count} of {active.length} reviewed</b>
      <label><input type="checkbox" checked={hide} onChange={e=>filter(e.target.checked)}/> Hide reviewed</label>
    </div>
    <small>Only for this open view. Checking an item leaves its reply and approval pending.</small>
    {d.rows.map((r,i)=>{
      const id=active[i], checked=read.includes(id);
      if (hide && checked) return null;
      return <div className="wg-check" key={id}>
        <label><input type="checkbox" aria-label={'Reviewed '+r.what} checked={checked}
          onChange={()=>mark(prev=>checked?prev.filter(x=>x!==id):[...prev.filter(x=>active.includes(x)),id])}/>
          <span>{r.what}<small>{r.where}{r._priority?' · '+r._priority:''}</small></span></label>
        {!nav.preview && typeof r._thread==='string' && <button type="button" className="btn small"
          onClick={()=>nav.thread(String(r._thread))}>Open thread</button>}
      </div>;
    })}
    {(d.more??0)>0 && <small>{d.more} more outside this page. Open Home for the queue.</small>}
  </section>;
}
