// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SpaceReceipt, SpaceRow, SpaceView } from '../../../src/core/thread-space';
import { api } from '../api';
import { toolLabel } from '../bits';
import { since } from '../format';
import { Icon } from '../icons';
import { cleanupSelection, disposable, eligible } from '../threadStorage';
import { WorkflowDialog } from './WorkflowDialogs';
import './thread-storage.css';

const changed = 'nethos:thread-storage';
const pageSize = 50;
const count = (n: number, label: string) => n + ' ' + label + (n === 1 ? '' : 's');
const entries = (n: number) => n + (n === 1 ? ' memory entry' : ' memory entries');
function size(n?: number) {
  if (n === undefined) return 'Unknown';
  if (n < 1024) return n + ' B';
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return Number((n / 1024 ** i).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i];
}
function measured(row: SpaceRow) {
  const n = (row.conversation ?? 0) + row.saved + disposable(row) + (row.scratch ?? 0);
  const partial = row.conversation === undefined || row.scratch === undefined || row.partial;
  return partial ? n ? 'At least ' + size(n) : 'Unknown' : size(n);
}
function action(row: SpaceRow, memoryOnly: boolean) {
  if (row.hold === 'active') return 'In use';
  if (row.hold === 'writing') return 'Saving summary';
  if (row.hold) return 'Unverified';
  if (row.files && !memoryOnly) return disposable(row) ? size(disposable(row)) + ' cache' : 'Empty temp file';
  return row.memory ? entries(row.memory) : 'Nothing to clear';
}
function Breakdown({ row }: { row: SpaceRow }) {
  return <dl className="space-sizes">
    <dt>Conversation</dt><dd>{size(row.conversation)}</dd>
    {!!row.saved && <><dt>Reviews and reply logs</dt><dd>{size(row.saved)}</dd></>}
    <dt>Summary cache</dt><dd>{size(row.partial && !row.summary ? undefined : row.summary)}</dd>
    <dt>Temporary files</dt><dd>{size(row.scratch === undefined || row.partial ? undefined : row.scratch + row.temporary)}</dd>
    <dt>Memory cache</dt><dd>{row.memory === 1 ? '1 entry' : row.memory + ' entries'}</dd>
  </dl>;
}

function useStorage(project: string, enabled: boolean, thread?: string) {
  const [view, setView] = useState<SpaceView>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  function refresh() { setAttempt(n => n + 1); }
  useEffect(() => {
    setView(undefined);
    setError('');
    if (!enabled) return;
    const controller = new AbortController();
    api.threadSpace(project, thread, controller.signal).then(v => {
      if (!controller.signal.aborted) setView(v);
    }, () => {
      if (!controller.signal.aborted) setError('Couldn’t verify storage. Refresh to try again.');
    });
    const invalidate = (event: Event) => {
      const detail = (event as CustomEvent<{ project: string; threads: string[] }>).detail;
      if (thread && detail.project === project && detail.threads.includes(thread)) refresh();
    };
    if (thread) window.addEventListener(changed, invalidate);
    return () => {
      controller.abort();
      if (thread) window.removeEventListener(changed, invalidate);
    };
  }, [project, enabled, thread, attempt]);
  return { view, error, refresh };
}

export function ThreadStorage({ project, thread }: { project: string; thread: string }) {
  const [expanded, setExpanded] = useState(false);
  const storage = useStorage(project, expanded, thread);
  const { view, error, refresh } = storage;
  const [review, setReview] = useState(false);
  const row = view?.rows[0];
  return <>
    <details className="thread-disclosure" onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary><span>Storage</span>{expanded && <span className="muted num">{row ? measured(row) : error ? 'Unavailable' : 'Checking…'}</span>}</summary>
      <div className="thread-disclosure-body space-single">
        {row && <>
          <Breakdown row={row}/>
          <p>{row.hold === 'unverified' ? 'Rescan to verify recent activity. Shared or unreadable files stay protected.'
            : row.hold ? 'This thread is in use. Check again when it’s idle.'
            : eligible(row) ? 'Cleanup keeps the conversation and project files.' : 'No disposable cache for this thread.'}</p>
        </>}
        {error && <p role="status">{error}</p>}
        <div className="space-controls">
          {row && eligible(row) && <button type="button" className="btn small" onClick={() => setReview(true)}>Review cleanup</button>}
          {(row || error) && <button type="button" className="link-quiet" onClick={refresh}>Refresh</button>}
        </div>
      </div>
    </details>
    {review && <StorageDialog project={project} thread={thread} storage={storage}
      close={used => { setReview(false); if (used) refresh(); }}/>}
  </>;
}

export function ProjectStorage({ project }: { project: string }) {
  const [open, setOpen] = useState(false);
  const storage = useStorage(project, open);
  return <>
    <button type="button" className="btn small ghost space-trigger" onClick={() => setOpen(true)}
      aria-label="Review thread storage" title="Review thread storage" aria-haspopup="dialog"><Icon name="storage" size={17}/></button>
    {open && <StorageDialog project={project} storage={storage} close={() => setOpen(false)}/>}
  </>;
}

type Filter = 'all' | 'older' | 'eligible';
function RowDetails({ row, single, memoryOnly }: { row: SpaceRow; single: boolean; memoryOnly: boolean }) {
  const [expanded, setExpanded] = useState(single);
  const total = measured(row);
  return <details open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>
      <span><strong>{row.title || 'Untitled thread'}</strong><span>{[toolLabel(row.tool), since(row.updatedAt), row.closed && 'Closed'].filter(Boolean).join(' · ')}</span></span>
      <span className="space-amount"><strong>{action(row, memoryOnly)}</strong><span>{total === 'Unknown' ? 'Size unknown' : total + ' measured'}</span></span>
      <Icon name="chevronDown" size={13}/>
    </summary>
    {expanded && <>
      <Breakdown row={row}/>
      {row.hold === 'unverified' && <p className="space-note">Rescan to verify activity. Shared or unreadable files stay protected.</p>}
    </>}
  </details>;
}

function StorageDialog({ project, thread, storage, close }: {
  project: string; thread?: string; storage: ReturnType<typeof useStorage>; close: (used: boolean) => void;
}) {
  const { view, error, refresh } = storage;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [ids, setIds] = useState(new Set<string>());
  const [confirm, setConfirm] = useState(!!thread);
  const [includeDisk, setIncludeDisk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<SpaceReceipt>();
  const sending = useRef(false);
  const reviewText = useRef<HTMLParagraphElement>(null);
  const leave = () => close(!!result || failed);
  const rows = useMemo(() => [...(view?.rows ?? [])].sort((a,b) =>
    Number(eligible(b)) - Number(eligible(a)) || disposable(b) - disposable(a) ||
    (b.conversation ?? 0) - (a.conversation ?? 0)), [view]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (filter === 'all' && !term) return rows;
    return rows.filter(r => (filter === 'all' || (filter === 'older'
      ? r.closed || (r.updatedAt > 0 && (view!.checkedAt - r.updatedAt) >= 14 * 86400000) : eligible(r))) &&
      (!term || (r.title + ' ' + toolLabel(r.tool)).toLowerCase().includes(term)));
  }, [rows, filter, query, view]);
  const { picked, selected, bytes, files, memory, optionalDisk, memoryOnly } = useMemo(
    () => cleanupSelection(visible, ids, includeDisk, thread), [visible, ids, includeDisk, thread]);
  const kept = picked.length - selected.length;
  const summary = [!memoryOnly && count(files, 'file') + ' (' + size(bytes) + ')', memory && entries(memory)].filter(Boolean).join(' and ');
  useEffect(() => {
    if (confirm) reviewText.current?.focus({ preventScroll: true });
  }, [confirm, view]);
  useEffect(() => {
    if (!view || thread) return;
    setIds(previous => {
      if (!previous.size) return previous;
      const next = new Set(view.rows.filter(r => eligible(r) && previous.has(r.id)).map(r => r.id));
      return next.size === previous.size ? previous : next;
    });
  }, [view, thread]);
  const changeList = () => {
    setIds(new Set());
    setPage(0);
    setIncludeDisk(false);
  };
  const reset = () => {
    if (result) changeList();
    setPage(0);
    setIncludeDisk(false);
    setFailed(false);
    setConfirm(!!thread);
    setResult(undefined);
    refresh();
  };
  const clear = async () => {
    if (!view || !confirm || sending.current || !selected.length) return;
    sending.current = true;
    setBusy(true);
    try {
      const receipt = await api.clearThreadSpace({ project, threads: selected.map(r => r.id), review: view.review,
        scope: memoryOnly ? 'memory' : 'all', confirmed: true });
      setResult(receipt);
    } catch { setFailed(true); }
    finally {
      if (!thread) window.dispatchEvent(new CustomEvent(changed, { detail: { project, threads: selected.map(r => r.id) } }));
      setBusy(false);
      sending.current = false;
    }
  };
  const shown = confirm ? selected : visible;
  const pageRows = shown.slice(page * pageSize, (page + 1) * pageSize);
  const selectable = pageRows.filter(eligible);
  const pageSelected = selectable.every(r => ids.has(r.id));
  const togglePage = () => {
    const next = new Set(ids);
    for (const r of selectable) {
      if (pageSelected) next.delete(r.id);
      else if (next.size < 500) next.add(r.id);
    }
    setIds(next);
  };
  const { disk, available } = useMemo(() => {
    let disk = 0, available = 0;
    for (const row of visible) if (eligible(row)) { available++; disk += disposable(row); }
    return { disk, available };
  }, [visible]);
  const free = result ? result.free : view?.free;
  return <WorkflowDialog title={result ? 'Cleanup results' : confirm ? 'Review cleanup' : 'Thread storage'} close={leave} busy={busy}>
    <div className="space-review">
      {view && <div className="space-volume"><span>{view.name}</span>
        {free !== undefined && <span className="num">{size(free)} free on disk</span>}</div>}
      {failed || error ? <p role="alert">{error || 'Couldn’t confirm cleanup. Refresh to review which threads are still eligible.'}</p>
      : !view ? <p role="status">Checking file sizes…</p>
      : result ? <div role="status">
        <p>{result.files || result.entries
          ? [result.files && 'Removed ' + count(result.files, 'file') + ' (' + size(result.bytes) + ').',
             result.entries && 'Released ' + entries(result.entries) + '.'].filter(Boolean).join(' ')
          : 'Nothing was cleared.'}</p>
        {!!result.skipped.length && <details><summary>{count(result.skipped.length, 'thread')} changed or couldn’t be fully cleared</summary>
          <ul>{selected.filter(r => result.skipped.includes(r.id)).map(r => <li key={r.id}>{r.title}</li>)}</ul></details>}
        <p className="space-note">Conversations and project files are intact. {result.entries > 0 && 'A later scan can rebuild memory entries.'}</p>
      </div> : <>
        {!confirm && <>
          <div className="space-controls">
            <input type="search" className="field" value={query} placeholder="Find a thread…" aria-label="Find a thread in storage"
              onChange={e => { setQuery(e.target.value); changeList(); }}/>
            <select className="field" value={filter} aria-label="Filter threads by storage"
              onChange={e => { setFilter(e.target.value as Filter); changeList(); }}>
              <option value="all">All threads</option><option value="eligible">Can clear</option><option value="older">14+ days or closed</option>
            </select>
          </div>
          <div className="space-volume">
            <span>{view.days}-day scan · {count(visible.length,'thread')}{disk > 0 && ' · ' + size(disk) + ' removable'}</span>
            {selectable.length > 1 && <button type="button" className="link-quiet" onClick={togglePage} disabled={!pageSelected && ids.size >= 500}>
              {pageSelected ? 'Deselect' : 'Select eligible'}{shown.length > pageSize ? ' on page' : ''}
            </button>}
          </div>
        </>}
        {confirm && selected.length > 0 && <p ref={reviewText} tabIndex={-1} className="space-confirm">
          {memoryOnly ? 'Release ' : 'Clear '}{summary}{selected.length > 1 ? ' across ' + count(selected.length, 'thread') : ''}?
        </p>}
        <div className="space-list" key={String(confirm) + ':' + page + ':' + filter + ':' + query}>
          {pageRows.map(r => <div className="space-row" key={r.id}>
            {!confirm && <input type="checkbox" aria-label={'Select ' + r.title} checked={ids.has(r.id)}
              disabled={!eligible(r) || (ids.size >= 500 && !ids.has(r.id))}
              onChange={e => { const next = new Set(ids); if (e.target.checked) next.add(r.id); else next.delete(r.id); setIds(next); }}/>}
            <RowDetails row={r} single={confirm && selected.length === 1} memoryOnly={confirm && memoryOnly}/>
          </div>)}
          {!shown.length && <p>{confirm ? 'There is no longer anything safe to clear.' : 'No threads match this view.'}</p>}
        </div>
        {shown.length > pageSize && <div className="space-volume">
          <button type="button" className="link-quiet" disabled={!page} onClick={() => setPage(page-1)}>Previous</button>
          <span className="num">{page*pageSize+1}–{page*pageSize + pageRows.length} of {shown.length}</span>
          <button type="button" className="link-quiet" disabled={(page+1)*pageSize >= shown.length} onClick={() => setPage(page+1)}>Next</button>
        </div>}
        {confirm && selected.length > 0 && <>
          {optionalDisk && <label className="workflow-check"><input type="checkbox" disabled={busy}
            checked={includeDisk} onChange={e => { setPage(0); setIncludeDisk(e.target.checked); }}/>Also clear disk cache ({size(bytes)})</label>}
          {kept > 0 && <p className="space-note">{count(kept, 'disk-only thread')} will stay unchanged.</p>}
          <p className="space-note">Conversations and project files stay intact.
            {memoryOnly ? ' The system decides when RAM returns.' : selected.some(r => r.summary) && ' Rebuilding summaries may use model credits.'}</p>
        </>}
        {!confirm && <details className="space-note"><summary>What counts toward storage?</summary>
          <p>File sizes include the transcript, saved reviews, reply logs, summary cache and known temporary files. Shared databases and untracked folders are excluded.</p>
          <p>Only replaceable summaries, abandoned summary writes and Nethos memory entries can be cleared. Agent RAM is shared. The system decides when memory returns.</p>
        </details>}
      </>}
      <div className="space-actions">
        {!thread && !result && !confirm && !failed && !error && view && <span>{picked.length ?
          picked.length + ' selected' + (picked.length >= 500 ? ' (limit)' : '') :
          count(available, 'thread') + ' eligible'}</span>}
        {error || failed || (result && !thread) ? <button type="button" className="btn small" onClick={reset}>Refresh</button>
          : confirm && !thread && <button type="button" className="link-quiet" onClick={() => { setPage(0); setConfirm(false); setIncludeDisk(false); }} disabled={busy}>Back</button>}
        <button type="button" className="btn small" onClick={leave} disabled={busy}>{result ? 'Done' : 'Cancel'}</button>
        {view && !failed && !result && (!confirm || !!selected.length) && <button key={confirm ? 'apply' : 'review'} type="button"
          className="btn primary small" disabled={busy || !selected.length}
          onClick={event => {
            if (!confirm) { setPage(0); setConfirm(true); }
            else if (event.detail < 2) void clear();
          }}>{busy ? 'Working…' : !confirm ? 'Review cleanup' : memoryOnly ? 'Release memory' : 'Clear cache'}</button>}
      </div>
    </div>
  </WorkflowDialog>;
}
