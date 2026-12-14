// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Project } from '../api';
import type { MemoryReview, MemorySuggestion } from '../../../src/core/memory-review';
import { removalWarning } from '../../../src/core/memory-receipts';
import { tildify } from '../format';
import { Icon } from '../icons';
import './project-memory.css';

type Tab = 'notes' | 'review' | 'reviewed';
type Props = { project: Project; initial: 'notes' | 'review'; close: () => void };
type Note = Awaited<ReturnType<typeof api.memory>>;
const changed = () => window.dispatchEvent(new Event('nethos-memory-changed'));

export function NotesView({project, initial, close}: Props) {
  const [tab, setTab] = useState<Tab>(initial);
  const [note, setNote] = useState<Note>();
  const [text, setText] = useState('');
  const [review, setReview] = useState<MemoryReview>();
  const [selected, setSelected] = useState<MemorySuggestion>();
  const [wording, setWording] = useState('');
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<'close' | 'revert'>();
  const dialog = useRef<HTMLDialogElement>(null);
  const nav = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const request = useRef(0);
  const dirty = !!note && text !== note.text;
  const draft = dirty || (!!selected && wording !== selected.previous);

  function showNote(value: Note) {
    setNote(value);
    setText(value.text);
    setSelected(undefined);
    setReview(undefined);
    setProblem('');
  }

  // Keep the user's draft intact on conflicts. Never pair evidence with a different revision.
  async function load(refresh = false, saved?: Note) {
    const id = ++request.current;
    setBusy(true);
    setStatus('');
    try {
      const value = saved ?? await api.memory(project.id);
      if (id !== request.current) return;
      showNote(value);
      const result = await api.memoryReview(project.id, undefined, refresh);
      if (id !== request.current) return;
      if (result.revision !== value.revision) throw Error('The notes changed during review. Reload to see the latest version.');
      setReview(result);
      if (refresh) {
        changed();
        if (result.total) setTab('review');
        setStatus(result.coverage ? '' : 'Evidence refreshed');
      } else if (saved) setStatus('Notes saved');
    } catch (error) {
      if (id === request.current) setProblem((error as Error).message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  // Close while the element is still attached so the browser restores the opener's focus.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void load();
    return () => { request.current++; element.close(); };
  }, []);
  useEffect(() => {
    body.current?.scrollTo(0, 0);
    if (selected) editor.current?.focus();
  }, [tab, selected]);
  useLayoutEffect(() => {
    if (nav.current) nav.current.inert = !!confirm;
    if (body.current) body.current.inert = !!confirm;
  }, [confirm]);

  async function save() {
    if (!note || busy || !dirty || confirm) return;
    setBusy(true);
    setStatus('');
    try {
      const value = await api.saveMemory(project.id, text, note.revision);
      changed();
      if (dialog.current) await load(false, value);
    } catch (error) { setProblem((error as Error).message); setBusy(false); }
  }

  async function decide(item: MemorySuggestion, action: 'accept' | 'dismiss') {
    if (!review || dirty || busy || confirm) return;
    setBusy(true);
    setStatus('');
    try {
      const result = await api.memoryReview(project.id, {
        id:item.id, revision:review.revision, action, replacement:action === 'accept' ? wording : undefined,
      });
      changed();
      if (action === 'accept') {
        setSelected(undefined);
        setNote(undefined);
        setReview(undefined);
        const value = await api.memory(project.id);
        showNote(value);
        if (value.revision !== result.revision) throw Error('Notes changed after saving. Reload to review them.');
      }
      setReview(result);
      setProblem('');
      setStatus(item.reference + (action === 'accept' ? ' saved' : ' dismissed'));
      if (!result.total && action === 'accept') setTab('reviewed');
    } catch (error) { setProblem((error as Error).message); }
    finally { setBusy(false); }
  }

  function exit(action: 'close' | 'revert') {
    if (draft && !confirm) { setConfirm(action); return; }
    if (action === 'close') return close();
    setConfirm(undefined);
    setSelected(undefined);
    setText(note?.text ?? '');
    setStatus('');
  }
  function keepEditing() {
    setConfirm(undefined);
    requestAnimationFrame(() => editor.current?.focus());
  }
  const suggestions = selected ? [selected] : review?.suggestions ?? [];
  const warning = dirty ? removalWarning(text, review?.reviewed) : '';
  const tabs = [['notes','Notes'], ['review','Needs review'], ['reviewed','Reviewed']] as const;
  return <dialog ref={dialog} className="modal project-memory" aria-labelledby="memory-title"
    onCancel={e => { e.preventDefault(); if (confirm) keepEditing(); else exit('close'); }}
    onKeyDown={e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (tab === 'notes') void save();
      }
    }}>
    <header className="modal-head">
      <h3 id="memory-title">Project notes <span className="muted">· {project.name}</span></h3>
      <button className="btn small ghost" aria-label="Close" onClick={() => confirm ? keepEditing() : exit('close')}><Icon name="close"/></button>
    </header>
    <div className="memory-nav" ref={nav}>
      <div className="seg" role="group" aria-label="Project memory">
        {tabs.map(([id,label]) => <button key={id} className={id === tab ? 'sel' : ''} aria-pressed={id === tab}
          disabled={!!selected || dirty} onClick={() => { setTab(id); setStatus(''); }}>{label}
          {review && id !== 'notes' && <span className="n">{id === 'review' ? review.total : review.reviewed.length}</span>}
        </button>)}
      </div>
      <button className="btn small" disabled={busy || dirty || !!selected} onClick={() => void load(true)}><Icon name="refresh" size={14}/> Refresh evidence</button>
    </div>
    <div className="modal-body" ref={body}>
      {problem && <div role="alert" className="memory-issue">{problem}
        <button className="btn small" disabled={busy} onClick={() => void load()}>{draft ? 'Discard draft and reload' : 'Reload notes'}</button></div>}
      {tab === 'notes' ? <label className="memory-editor">
        <span className="muted">Project Ask uses these notes across sessions. Include a ticket key or branch name to track changes.</span>
        <textarea ref={editor} className="field" aria-label="Project notes" disabled={!note || busy} value={text}
          placeholder={'Decisions, handoffs and things to remember about '+project.name+'…'}
          onChange={e => { setText(e.target.value); setStatus(''); }}/>
      </label> : tab === 'review' ? <section className="memory-review">
        {review?.coverage && <div className="memory-issue">{review.coverage}</div>}
        {review && !selected && <p className="muted">{!review.total
          ? 'No pending updates. Nethos looks for exact branch names and ticket keys in notes and recorded decisions.'
          : review.total > suggestions.length ? 'Showing the first '+suggestions.length+' of '+review.total+' updates. More appear as you review.'
          : 'Compare each change with your original note before saving.'}</p>}
        <ul>{suggestions.map(s => <li key={s.id}>
          <div className="memory-fact">
            <strong><Icon name={s.source === 'Git' ? 'merge' : 'check'}/> {s.reference}</strong>
            <p>{s.evidence} {s.url && <a href={s.url} target="_blank" rel="noopener noreferrer">Open in {s.source} ↗</a>}</p>
          </div>
          {selected ? <div className="memory-comparison">
            <div><span className="muted">{s.origin}</span><blockquote>{s.previous}</blockquote></div>
            <label>Wording to save<textarea className="field" ref={editor} rows={2} value={wording} maxLength={1200} disabled={busy}
              onChange={e => setWording(e.target.value.replace(/[\r\n]+/g,' '))}/></label>
            <p className="muted small">Project Ask uses your wording. Connected agents get the dated observation at check-in.</p>
          </div> : <div className="memory-actions">
            <button className="btn small ghost" disabled={busy} onClick={() => void decide(s,'dismiss')}>Dismiss</button>
            <button className="btn small" disabled={busy} onClick={() => {setSelected(s);setWording(s.previous);setStatus('');}}>Review update</button>
          </div>}
        </li>)}</ul>
      </section> : <section className="memory-review">
        {review && <p className="muted">{review.reviewed.length
          ? 'Agents receive up to three dated snapshots. Matching branch and ticket references take priority, then recent observations.'
          : 'Accepted observations appear here. Your notes stay separate from the check-in.'}</p>}
        <ul>{review?.reviewed.map(f => <li key={f.reference}>
          <div className="memory-fact"><strong><Icon name={f.source === 'Git' ? 'merge' : 'check'}/> {f.reference}</strong><p>{f.evidence}</p></div>
          {f.inCheckIn && <span className="memory-checkin">Recent</span>}
        </li>)}</ul>
      </section>}
    </div>
    <footer className="modal-foot">
      {confirm ? <>
        <strong role="alert">Discard unsaved changes?</strong>
        <button className="btn" onClick={() => exit(confirm)}>Discard changes</button>
        <button className="btn primary" autoFocus onClick={keepEditing}>Keep editing</button>
      </> : <>
        <span className="muted small" role="status">{busy ? 'Working…' : warning || (draft ? 'Unsaved changes' : status)}</span>
        {selected ? <>
          <button className="btn" disabled={busy} onClick={() => exit('revert')}>Cancel</button>
          <button className="btn primary" disabled={busy || !wording.trim()} onClick={() => void decide(selected,'accept')}>Accept update</button>
        </> : tab === 'notes' ? <>
          {note && !dirty && <button className="btn ghost" title={tildify(note.path)} onClick={() => api.open(note.path.replace(/\/[^/]+$/, ''),'reveal')}>Show in Finder</button>}
          {dirty && <button className="btn" disabled={busy} onClick={() => exit('revert')}>Revert</button>}
          <button className="btn primary" disabled={!dirty || busy} onClick={() => void save()}>Save notes</button>
        </> : <button className="btn" onClick={close}>Done</button>}
      </>}
    </footer>
  </dialog>;
}
