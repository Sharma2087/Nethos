// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import type { ModelUsageRow, ModelUsageView } from '../../../src/core/agent/usage';
import './model-usage.css';

const providers: Record<string, string> = {
  'claude-cli': 'Claude CLI', 'codex-cli': 'Codex CLI', 'anthropic-api': 'Anthropic API',
  'cursor-cli': 'Cursor CLI', other: 'Other',
};
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
const monthName = (month: string) => new Date(month + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
type Counts = Omit<ModelUsageRow, 'provider' | 'model' | 'purpose'>;

function Figures({ row }: { row: Counts }) {
  const reported = (value: string, reports: number) => reports
    ? <>{value}{reports < row.calls && <small>{reports.toLocaleString()} of {row.calls.toLocaleString()} calls</small>}</>
    : <span title="Unreported">—</span>;
  return <>
    <td>{row.calls.toLocaleString()}{row.failed > 0 && <small className="usage-failed">{row.failed.toLocaleString()} failed</small>}</td>
    <td>{reported(row.inputTokens.toLocaleString(), row.tokenReports)}</td>
    <td>{reported(row.outputTokens.toLocaleString(), row.tokenReports)}</td>
    <td>{reported(row.costUsd > 0 && row.costUsd < 0.0001 ? '<$0.0001' : usd.format(row.costUsd), row.costReports)}</td>
  </>;
}

export function UsageTable({ view }: { view: ModelUsageView }) {
  const month = monthName(view.month);
  if (!view.rows.length) return <p role="status">No Nethos calls recorded for {month} on this device.</p>;
  const total: Counts = { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, tokenReports: 0, costUsd: 0, costReports: 0 };
  for (const row of view.rows) {
    total.calls += row.calls;
    total.failed += row.failed;
    total.inputTokens += row.inputTokens;
    total.outputTokens += row.outputTokens;
    total.tokenReports += row.tokenReports;
    total.costUsd += row.costUsd;
    total.costReports += row.costReports;
  }
  const sorted = [...view.rows].sort((a,b) => a.purpose.localeCompare(b.purpose) ||
    a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  return <>
    <div className="usage-scroll" tabIndex={0} role="region" aria-label="Monthly usage breakdown">
      <table aria-label={'Nethos usage for ' + month}>
        <thead><tr>
          <th scope="col">Task and model</th><th scope="col">Calls</th><th scope="col">Input tokens</th>
          <th scope="col">Output tokens</th><th scope="col">Cost (USD)</th>
        </tr></thead>
        <tbody>{sorted.map(row => <tr key={[row.purpose, row.provider, row.model].join('/')}>
          <th scope="row">{row.purpose}<small>{providers[row.provider] ?? row.provider} · {row.model}</small></th>
          <Figures row={row}/>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Total</th><Figures row={total}/></tr></tfoot>
      </table>
    </div>
    <p>Totals cover Nethos calls on this device. A dash means the provider reported no value. Check your account for billing.</p>
  </>;
}

interface UsageActions {
  read(month?: string): Promise<ModelUsageView>;
  clear(month: string): Promise<ModelUsageView>;
}

export function ModelUsage({ read, clear }: UsageActions) {
  const [view, setView] = useState<ModelUsageView>();
  const [month, setMonth] = useState<string>();
  const [status, setStatus] = useState<'idle' | 'loading' | 'clearing' | 'error'>('idle');
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState('');
  const request = useRef(0);
  const clearing = useRef(false);

  async function load(next?: string, remove = false) {
    if (clearing.current || (remove && (!next || next !== view?.month || !confirm))) return;
    const id = ++request.current;
    clearing.current = remove;
    setMonth(next);
    setConfirm(false);
    setNotice('');
    setStatus(remove ? 'clearing' : 'loading');
    try {
      const result = remove && next ? await clear(next) : await read(next);
      if (id !== request.current) return;
      setView(result);
      setMonth(result.month);
      setStatus('idle');
      if (remove && next) setNotice('Cleared local usage for ' + monthName(next) + '.');
    } catch {
      if (id !== request.current) return;
      setStatus('error');
      setNotice(remove ? 'Couldn’t confirm the clear. Reload to check this month.' : 'Couldn’t load local usage.');
    } finally {
      if (id === request.current) clearing.current = false;
    }
  }

  return <details className="model-usage" onToggle={event => {
    if (event.currentTarget.open) void load(month);
    else setConfirm(false);
  }}>
    <summary>Nethos usage</summary>
    {view && month && <div className="usage-actions">
      <select className="field small" aria-label="Usage month" value={month} disabled={status === 'clearing'}
        onChange={event => void load(event.target.value)}>
        {Array.from(new Set([month, ...view.months])).sort().reverse().map(key =>
          <option key={key} value={key}>{monthName(key)}</option>)}
      </select>
      {status === 'idle' && !!view.rows.length && !confirm &&
        <button type="button" className="link-quiet" onClick={() => setConfirm(true)}>Clear month…</button>}
    </div>}
    {confirm && month && <div className="usage-actions" role="group" aria-label="Confirm local cleanup">
      <span>Clear {monthName(month)} statistics now? Your bill and threads stay unchanged.</span>
      <button type="button" className="btn small" autoFocus onClick={() => setConfirm(false)}>Cancel</button>
      <button type="button" className="btn small" onClick={() => void load(month, true)}>Clear local statistics</button>
    </div>}
    {status === 'loading' || status === 'clearing'
      ? <p role="status">{status === 'loading' ? 'Loading usage…' : 'Clearing local statistics…'}</p>
      : notice && <p role="status">{notice} {status === 'error' &&
        <button type="button" className="link-quiet" onClick={() => void load(month)}>Reload</button>}</p>}
    {view && status === 'idle' && <UsageTable view={view}/>}
  </details>;
}
