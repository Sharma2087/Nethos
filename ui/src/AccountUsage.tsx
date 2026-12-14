// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { AccountUsage, UsageProvider } from '../../src/core/account-usage';
import { api } from './api';
import { allowanceView } from './accountAllowance';
import './account-usage.css';

const names = { claude: 'Claude', codex: 'Codex' };
interface State { data?: AccountUsage; loading: boolean; now: number }

// One timer and one request per visible provider, shared by the sidebar, drawers and selectors.
function providerFeed(provider: UsageProvider) {
  let state: State = { loading: false, now: Date.now() };
  let completedAt = 0;
  const listeners = new Set<() => void>();
  let timer: number | undefined;
  const publish = (next: State) => { state = next; listeners.forEach(fn => fn()); };
  async function refresh(force = false) {
    if (state.loading) return;
    publish({ ...state, loading: true, now: Date.now() });
    let data: AccountUsage;
    try { data = await api.accountUsage(provider, force); } catch { data = { windows: [] }; }
    completedAt = Date.now();
    publish({ data, loading: false, now: completedAt });
  }
  function tick() {
    if (document.hidden) return;
    if (Date.now() - completedAt >= (state.data?.windows.length ? 300_000 : 60_000)) void refresh();
    else publish({ ...state, now: Date.now() });
  }
  return { snapshot: () => state, refresh, subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
      tick();
      timer = window.setInterval(tick, 15_000);
      document.addEventListener('visibilitychange', tick);
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
      }
    };
  } };
}
const feeds = { claude: providerFeed('claude'), codex: providerFeed('codex') };
const date = (ms: number) => new Date(ms).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

export function UsageBadge({ tool, named, inline }: { tool?: string; named?: boolean; inline?: boolean }) {
  if (tool !== 'claude' && tool !== 'codex') return null;
  return <Allowance key={tool} provider={tool} named={named} inline={inline} />;
}

function Allowance({ provider, named, inline }: { provider: UsageProvider; named?: boolean; inline?: boolean }) {
  const feed = feeds[provider];
  const { data, loading, now } = useSyncExternalStore(feed.subscribe, feed.snapshot);
  const { stale, windows, summary, current } = allowanceView(data, Math.max(now, Date.now()));
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { dialog.current?.close(); setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  const title = useId();
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  const caption = !data ? 'Checking usage…' : summary;
  const label = names[provider] + ' subscription · ' + caption;
  const tone = !stale && current && current.remaining <= 10 ? ' usage-low' : '';
  if (inline) return <span className={'usage-inline' + tone} title={label}>{caption}</span>;
  return <>
    <button ref={trigger} type="button" className={'usage-badge' + tone} aria-label={label} aria-haspopup="dialog"
      title={label} onClick={() => setOpen(true)}>
      {current && <span aria-hidden="true" className="usage-meter"><i style={{ width: current.remaining + '%' }} /></span>}
      {named && names[provider] + ' · '}{caption}
    </button>
    {open && <dialog ref={dialog} className="usage-dialog" aria-labelledby={title}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
      onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}
      onClick={e => { e.stopPropagation(); if (e.target === dialog.current) {
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      } }}>
      <header><h2 id={title}>{names[provider]} subscription usage</h2>
        <button className="btn small ghost" type="button" aria-label="Close usage details" onClick={close}>×</button></header>
      <p>Shared across projects and threads on the signed-in {names[provider]} account.</p>
      {windows.map((w, i) => <div className="usage-window" key={w.label + i}>
        <div><strong>{w.label}</strong><b>{w.remaining}% left</b></div>
        <meter min={0} max={100} value={w.remaining} aria-label={w.label + ' remaining percent'} />
        <small>{w.resetsAt ? 'Resets ' + date(w.resetsAt) : 'Reset time unavailable'}</small>
      </div>)}
      {!windows.length && <p role="status">{loading ? 'Reading account limits…' : 'No current allowance is available.'}</p>}
      <footer><p>{provider === 'claude' ? 'From Claude Code’s local usage snapshot. Run /usage in Claude Code to update it, then reread here.'
        : 'From the local Codex CLI. Refresh to check the signed-in account.'}</p>
        {data?.observedAt && <small>{stale ? 'Last known reading' : 'Observed'} · {date(data.observedAt)}</small>}
        <button type="button" className="btn small" disabled={loading} onClick={() => void feed.refresh(true)}>
          {loading ? 'Checking…' : provider === 'claude' ? 'Reread snapshot' : 'Refresh usage'}</button>
      </footer>
    </dialog>}
  </>;
}
