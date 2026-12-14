// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { LinkView } from '../../../src/core/project-links';
import { api, subscribe } from '../api';
import { ToolTag } from '../bits';

export function ThreadLinkPicker({ thread, identity, projects, notify }: {
  thread: string; identity: string; projects: { id: string; name: string }[]; notify: (message: string) => void;
}) {
  const [target, setTarget] = useState('');
  const [view, setView] = useState<LinkView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!target) return;
    let current = true;
    api.projectLinks(target, undefined, thread).then(result => { if (current) setView(result); }, e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [target, thread, attempt]);
  const choice = view?.choices.find(t => t.id === thread && t.identity === identity);
  if (!projects.length) return null;
  const add = async () => {
    if (!view || !choice) return;
    setBusy(true);
    try {
      setView(await api.changeLink({ project: target, id: thread, key: view.key, identity: choice.identity, revision: view.revision, action: 'link' }));
      notify('Thread linked to ' + projects.find(p => p.id === target)?.name + '.');
    } catch (e) { setError((e as Error).message); setView(undefined); setAttempt(a => a + 1); }
    finally { setBusy(false); }
  };
  return <div className="thread-link-picker">
    <label>Link to another project
      <select className="field" value={target} disabled={busy} onChange={e => { setTarget(e.target.value); setView(undefined); setError(''); }}>
        <option value="">Choose project…</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
    {target && <>{choice ? <button className="btn small" disabled={busy} onClick={add}>Link thread</button>
      : <span className="muted" role="status">{view?.links.some(l => l.id === thread) ? 'Already linked' : view ? 'Thread unavailable' : error ? '' : 'Checking…'}</span>}</>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function ProjectThreadLinks({ project, openThread }: { project: string; openThread: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<LinkView>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [resolvedTerm, setResolvedTerm] = useState<string>();
  const currentRequest = useRef(0);
  const term = open && query.trim() ? query.trim() : undefined;
  useEffect(() => {
    const refresh = () => setAttempt(n => n + 1);
    return subscribe(e => { if (e.type === 'updated' || (e.type === 'thread-links' && e.project === project)) refresh(); }, refresh);
  }, [project]);
  useEffect(() => {
    const request = ++currentRequest.current;
    const timer = window.setTimeout(() => {
      api.projectLinks(project, term).then(result => {
        if (request === currentRequest.current) { setView(result); setResolvedTerm(term); setError(''); }
      }, e => { if (request === currentRequest.current) setError(e.message); });
    }, term ? 120 : 0);
    return () => { currentRequest.current++; clearTimeout(timer); };
  }, [project, term, attempt]);
  const change = async (action: 'link' | 'unlink', row: LinkView['choices'][number]) => {
    if (!view || busy) return;
    currentRequest.current++;
    setBusy(true); setError('');
    try {
      const updated = await api.changeLink({ project, key: view.key, revision: view.revision, id: row.id, identity: row.identity, action });
      setView(updated); setQuery(''); setNotice(action === 'link' ? 'Linked ' + row.title : 'Removed the link to ' + row.title);
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); setAttempt(n => n + 1); }
  };
  const openOriginal = async (row: LinkView['links'][number]) => {
    setBusy(true);
    try {
      const latest = await api.projectLinks(project, undefined, row.id);
      setView(latest);
      if (!latest.links.some(t => t.id === row.id && t.available && t.identity === row.identity)) {
        setNotice('The original thread changed. Review this reference before opening it.');
        return;
      }
      openThread(row.id);
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  };
  const subtitle = (row: LinkView['choices'][number]) => {
    const similar = [...(view?.links ?? []), ...(view?.choices ?? [])].some(t => t.id !== row.id && t.title === row.title && t.origin === row.origin && t.tool === row.tool);
    if (!similar) return row.origin;
    return [row.origin, row.branch, row.updatedAt ? new Date(row.updatedAt).toLocaleString() : undefined, row.id.slice(-8)].filter(Boolean).join(' · ');
  };
  return <details className="project-thread-links" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Linked threads{view?.links.length ? <span className="n">{view.links.length}</span> : null}</summary>
    {open && <div className="project-link-body">
      <p className="muted">Reference an individual conversation here. Replies and workflow settings belong to its original thread.</p>
      {error && <p role="alert">{error} <button className="btn small" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>}
      {view?.links.map(t => <div key={t.id} className="project-link-row"><ToolTag tool={t.tool} /><div><strong>{t.title}</strong><small>{t.available ? subtitle(t) : 'Original unavailable · ' + t.origin}</small></div>
        {t.available && <button className="btn small" disabled={busy} onClick={() => openOriginal(t)}>Open original</button>}
        <button className="btn small ghost" disabled={busy} aria-label={'Remove link to ' + t.title} onClick={() => change('unlink', t)}>Remove link</button></div>)}
      <label className="project-link-search">Find a thread to link<input type="search" className="field" value={query} placeholder="Thread title, branch, project or tool" onChange={e => {
        currentRequest.current++; setView(v => v && { ...v, choices: [], moreChoices: false }); setResolvedTerm(undefined); setNotice(''); setQuery(e.target.value);
      }} /></label>
      {term && view?.choices.map(t => <div key={t.id} className="project-link-row"><ToolTag tool={t.tool} /><div><strong>{t.title}</strong><small>{subtitle(t)}</small></div>
        <button className="btn small" disabled={busy} aria-label={'Link ' + t.title} onClick={() => change('link', t)}>Link</button></div>)}
      {term && !error && <small className="muted" role="status">{resolvedTerm !== term ? 'Searching…' : view?.moreChoices ? 'Showing the 30 most recent matches. Refine your search to find an older thread.' : !view?.choices.length ? 'No matching threads.' : ''}</small>}
      <span role="status">{notice}</span>
    </div>}
  </details>;
}
