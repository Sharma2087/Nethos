// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState } from 'react';
import type { ThreadChoice, ThreadChoices } from '../../../src/core/project-members';
import { api } from '../api';
import { BrandMark } from '../BrandMark';
import { toolLabel } from '../bits';
import { ago, tildify } from '../format';
import { Icon } from '../icons';
import './add-threads.css';

const page = 30;
export function AddThreads({ project, close, saved }: {
  project: { id: string; name: string; unassigned?: boolean };
  close: () => void;
  saved: (added: number, selected: number) => void;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const filterField = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(project.unassigned ? 'unassigned' : 'all');
  const [limit, setLimit] = useState(page);
  const [view, setView] = useState<ThreadChoices>();
  const [selected, setSelected] = useState(new Map<string, ThreadChoice>());
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const reviewing = filter === 'selected';
  const query = search.trim();
  const target = useRef<string>();

  useEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    filterField.current?.focus({ preventScroll: true });
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (reviewing) return;
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const next = await api.threadChoices(project.id, query, limit, filter);
        if (!current) return;
        if (target.current && target.current !== next.key) throw Error('The project changed. Reopen Add threads.');
        target.current = next.key;
        setView(next);
      } catch (e) {
        if (current) setError((e as Error).message);
      } finally { if (current) setLoading(false); }
    }, query && limit === page ? 140 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [project.id, query, filter, reviewing, limit, attempt]);

  const resetPage = () => {
    list.current?.scrollTo(0, 0);
    setLimit(page);
    setView(undefined);
    setLoading(true);
  };
  const toggle = (row: ThreadChoice) => {
    const next = new Map(selected);
    if (next.has(row.id)) next.delete(row.id);
    else next.set(row.id, row);
    setSelected(next);
  };
  const chosen = [...selected.values()];
  const rows = reviewing ? chosen : view?.rows ?? [];
  const moving = chosen.filter(t => t.origin);
  const origins = new Set(moving.map(t => t.origin));
  const restores = chosen.filter(t => t.stopped).length;
  const summary = [moving.length && (moving.length + ' will move from ' + (origins.size === 1 ? moving[0].origin : 'other projects')),
    restores && restores + ' will resume tracking'].filter(Boolean).join(' · ');
  const duplicates = new Map<string, number>();
  const labelKey = (row: ThreadChoice) => JSON.stringify([row.tool, row.title, row.origin, row.branch || row.folder]);
  for (const row of rows) duplicates.set(labelKey(row), (duplicates.get(labelKey(row)) ?? 0) + 1);
  const save = async () => {
    if (!target.current || !chosen.length || busy || error) return;
    setBusy(true);
    try {
      const selections = chosen.map(({id, identity, stopped}) => ({id, identity, stopped}));
      const { added } = await api.addThreads({ project: project.id, key: target.current, selections });
      saved(added, chosen.length);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return <dialog className="modal project-editor add-threads" ref={dialog} aria-labelledby={title}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}>
    <header className="modal-head">
      <h3 id={title}>Add threads to {project.name}</h3>
      <button className="btn ghost small" aria-label="Close" disabled={busy} onClick={close}><Icon name="close"/></button>
    </header>
    <div className="add-thread-tools">
      <input ref={filterField} className="field" type="search" aria-label="Filter available threads" placeholder="Filter by title, project, folder or tool"
        value={search} disabled={busy || reviewing} onChange={e => {
          if (query !== e.target.value.trim()) resetPage();
          setSearch(e.target.value);
        }}/>
      <select className="field" aria-label="Show threads" disabled={busy} value={filter}
        onChange={e => { setFilter(e.target.value); resetPage(); }}>
        <option value="all">All threads</option>
        <option value="unassigned">Unassigned</option>
        <option value="stopped">Stopped tracking</option>
        <option value="selected">Selected ({selected.size})</option>
      </select>
    </div>
    <div className="add-thread-list" ref={list} role="group" aria-label="Available threads" aria-busy={!reviewing && loading}>
      {rows.map(row => {
        const path = tildify(row.folder);
        const info = [toolLabel(row.tool), row.origin ?? (row.here ? project.name : 'Unassigned'),
          duplicates.get(labelKey(row))! > 1 && row.id.slice(-8), row.branch || path].filter(Boolean).join(' · ');
        return <label key={row.id} className="add-thread-row" title={[row.title, info, path, row.id.slice(-8)].join('\n')}>
          <input type="checkbox" disabled={busy || !!error} checked={selected.has(row.id)} onChange={() => toggle(row)}/>
          <BrandMark name={row.tool} size={16}/>
          <span><strong>{row.title || 'Untitled thread'}</strong><small>{row.stopped && <em>Stopped · </em>}{info}</small></span>
          <time>{row.updatedAt ? ago(row.updatedAt) : ''}</time>
        </label>;
      })}
      {!error && !rows.length && <p className="muted" role="status">{reviewing ? 'No threads selected.' : loading ? 'Loading threads…'
        : query ? 'No matches. Try a different title, project or folder.'
        : filter === 'stopped' ? 'No stopped threads in this scan.'
        : filter === 'unassigned' ? 'No unassigned threads in this scan.'
        : 'No other threads found. Check Sources or extend the scan window in Settings.'}</p>}
      {!reviewing && view && rows.length < view.total &&
        <button className="link-quiet" disabled={loading || busy} onClick={() => setLimit(limit + page)}>
          {loading ? 'Loading…' : 'Show more threads'} · {rows.length} of {view.total}
        </button>}
    </div>
    {error && <div className="project-editor-error warn-text" role="alert">{error}{' '}
      <button className="link-quiet" onClick={() => {
        setError(''); setSelected(new Map()); setFilter('all'); resetPage(); setAttempt(a => a + 1);
      }}>Reload list</button>
    </div>}
    <footer className="modal-foot">
      <span role="status">{summary || 'Changes stay in Nethos.'}</span>
      <button className="btn" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={busy || !chosen.length || !!error}>
        {busy ? 'Adding…' : chosen.length ? 'Add ' + chosen.length + (chosen.length === 1 ? ' thread' : ' threads') : 'Add threads'}
      </button>
    </footer>
  </dialog>;
}
