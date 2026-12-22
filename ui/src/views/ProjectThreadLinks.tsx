// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { LinkView } from '../../../src/core/project-links';
import { api, subscribe } from '../api';
import { BrandMark } from '../BrandMark';
import { toolLabel } from '../bits';
import { ago } from '../format';
import { Icon } from '../icons';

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

type Row = LinkView['choices'][number] & { available?: boolean };

function LinkRow({ row, siblings, busy, open, change }: {
  row: Row; siblings: Row[]; busy: boolean; open?: () => void; change: () => void;
}) {
  const similar = siblings.some(t => t.id !== row.id && t.title === row.title && t.origin === row.origin && t.tool === row.tool);
  const detail = [toolLabel(row.tool), row.origin, row.updatedAt && ago(row.updatedAt)].filter(Boolean).join(' · ');
  const hint = [row.title, detail, row.branch, row.updatedAt && new Date(row.updatedAt).toLocaleString()].filter(Boolean).join('\n');
  const linked = row.available !== undefined;
  return <div className="project-link-row">
    <BrandMark name={row.tool} size={14}/>
    <div title={hint}>
      {open ? <button className="link-quiet" type="button" onClick={open} disabled={busy} title={'Open original\n' + hint}
        aria-label={'Open original · ' + row.title}>{row.title} <Icon name="arrowUpRight" size={13}/></button>
        : <strong>{row.title}</strong>}
      <small>{row.available === false && 'Original unavailable · '}{detail}</small>
      {similar && <small>{[row.branch, row.id.slice(-8)].filter(Boolean).join(' · ')}</small>}
    </div>
    <button type="button" className={'btn small' + (linked ? ' ghost' : '')} disabled={busy}
      aria-label={(linked ? 'Remove link to ' : 'Link ') + row.title + ' · ' + detail} onClick={change}>{linked ? 'Unlink' : 'Link'}</button>
  </div>;
}

export function ThreadLinkChoices({ view, term, busy, go, link }: {
  view: LinkView; term: string; busy: boolean; go: (page: number) => void; link: (row: Row) => void;
}) {
  const page = view.choicePage ?? 0;
  if (!view.choices.length) return <p className="muted" role="status">{term ? 'No matching threads.' : 'No other tracked threads to link.'}</p>;
  return <div>
    <div className="project-link-paging">
      <span role="status">{term ? 'Matches' : page ? 'Older threads' : 'Recent threads'}</span>
      {page > 0 && <button className="link-quiet" type="button" disabled={busy} onClick={() => go(page - 1)}>Newer</button>}
      {view.moreChoices && <button className="link-quiet" type="button" disabled={busy} onClick={() => go(page + 1)}>Older</button>}
    </div>
    {view.choices.map(row => <LinkRow key={row.id} row={row} siblings={view.choices} busy={busy} change={() => link(row)}/>)}
  </div>;
}

export function ProjectThreadLinks({ project, openThread, addThreads }: {
  project: string; openThread: (id: string) => void; addThreads?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [view, setView] = useState<LinkView>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [resolved, setResolved] = useState<{term?: string; page: number}>();
  const currentRequest = useRef(0);
  const search = useRef<HTMLInputElement>(null);
  const reveal = useRef(false);
  const term = open ? query.trim() : undefined;
  const ready = resolved?.term === term && resolved?.page === page;
  useEffect(() => {
    // This section sits below the project list. Leave room for the first few
    // choices when it expands, without moving the sidebar on background scans.
    if (open && reveal.current && (ready || error)) {
      search.current?.scrollIntoView({ block: 'nearest' });
      reveal.current = false;
    }
  }, [open, ready, error]);
  useEffect(() => {
    const refresh = () => setAttempt(n => n + 1);
    return subscribe(e => { if (e.type === 'updated' || (e.type === 'thread-links' && e.project === project)) refresh(); }, refresh);
  }, [project]);
  useEffect(() => {
    if (busy) return;
    const request = ++currentRequest.current;
    const timer = window.setTimeout(() => {
      api.projectLinks(project, term, undefined, page).then(result => {
        if (request === currentRequest.current) { setView(result); setResolved({ term, page }); setError(''); }
      }, e => { if (request === currentRequest.current) setError(e.message); });
    }, term ? 120 : 0);
    return () => { currentRequest.current++; clearTimeout(timer); };
  }, [project, term, page, attempt, busy]);
  const change = async (action: 'link' | 'unlink', row: Row) => {
    if (!view || busy) return;
    currentRequest.current++;
    setBusy(true); setError('');
    try {
      const updated = await api.changeLink({ project, key: view.key, revision: view.revision, id: row.id, identity: row.identity, action });
      setView(updated); setResolved(undefined); setNotice(action === 'link' ? 'Linked ' + row.title : 'Removed the link to ' + row.title);
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); setAttempt(n => n + 1); }
  };
  const openOriginal = async (row: LinkView['links'][number]) => {
    setBusy(true);
    try {
      const latest = await api.projectLinks(project, undefined, row.id);
      if (!latest.links.some(t => t.id === row.id && t.available && t.identity === row.identity)) {
        setNotice('The original thread changed. Review this reference before opening it.');
        return;
      }
      openThread(row.id);
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  };
  return <details className="project-thread-links" onToggle={e => {
    reveal.current = e.currentTarget.open;
    setOpen(e.currentTarget.open);
    if (!e.currentTarget.open) { setQuery(''); setPage(0); setNotice(''); }
  }}>
    <summary>Linked threads{view?.links.length ? <span className="n">{view.links.length}</span> : null}</summary>
    {term !== undefined && <div className="project-link-body">
      <p className="muted">Links keep threads in place.{addThreads && <> Use <button type="button" className="link-quiet" aria-haspopup="dialog"
        disabled={busy} onClick={addThreads}>Add threads</button> to move them here.</>}</p>
      {view?.links.map(t => <LinkRow key={t.id} row={t} siblings={view.links} busy={busy} change={() => change('unlink', t)}
        open={t.available ? () => openOriginal(t) : undefined}/>)}
      <input ref={search} type="search" className="field" value={query} aria-label="Find a thread to link" placeholder="Find a thread to link…" onChange={e => {
        reveal.current = e.target.value.trim() !== term || page > 0;
        setQuery(e.target.value); setPage(0); setNotice('');
      }} />
      {notice && <p role="status">{notice}</p>}
      {error ? <p role="alert">{error} <button className="btn small" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>
        : view && ready
          ? <ThreadLinkChoices view={view} term={term} busy={busy} go={next => { reveal.current = true; setPage(next); }} link={row => change('link', row)}/>
          : <p className="muted" role="status">{term ? 'Searching…' : 'Loading recent threads…'}</p>}
    </div>}
  </details>;
}
