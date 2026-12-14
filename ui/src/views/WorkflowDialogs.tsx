// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { LoopView, MeetingNoteDraft } from '../../../src/core/loops/preview';
import { workflowBriefing } from '../workflowBriefing';
import { previewEnd, type PreviewDuration } from '../previewWindow';
import './workflow-dialogs.css';

export function WorkflowDialog({ title, close, children, busy }: { title: string; close: () => void; children: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog className="workflow-dialog" aria-labelledby={titleId} ref={ref}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2 id={titleId}>{title}</h2></header>
    {children}
  </dialog>;
}

export function MeetingNoteDialog({ initial, inDraft, save, close, conflict, question }: {
  question?:string;
  initial?: MeetingNoteDraft; inDraft?: boolean;
  conflict?: {latest?: MeetingNoteDraft; accept: () => void};
  save: (note: MeetingNoteDraft | null) => Promise<void>; close: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? question?.slice(0,100) ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const apply = async (value: MeetingNoteDraft | null) => {
    if (submitting.current || conflict) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await save(value);
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return <WorkflowDialog title={initial ? 'Edit meeting note' : question ? 'Pin your answer' : 'Pin a meeting note'} close={close} busy={busy}>
    {question && <p>{question}</p>}
    <form onSubmit={e => { e.preventDefault(); if (title.trim() && text.trim()) void apply({id: initial?.id, title: title.trim(), text: text.trim()}); }}>
      <fieldset disabled={busy}>
        <label>Title<input className="field" required maxLength={100} value={title} autoFocus onChange={e => setTitle(e.target.value)} placeholder="Client compatibility decision" /></label>
        <label>Note<textarea className="field" required maxLength={1800} rows={5} value={text} onChange={e => setText(e.target.value)} placeholder="What did the team agree, and why?" /></label>
        <p className="muted small">Pinned to this project workflow. Review in Ask includes the text. Sending it to a coding thread is a separate action.</p>
        {error && <p className="loop-error" role="alert">{error}</p>}
        {conflict && <div className="note-conflict" role="status">
          <strong>{conflict.latest ? 'Another window edited this note' : 'Another window removed this note'}</strong>
          {conflict.latest && <><small>Latest saved text</small><b>{conflict.latest.title}</b><p>{conflict.latest.text}</p></>}
          <button type="button" className="btn small" onClick={() => { setRemove(false); setError(''); conflict.accept(); }}>
            {conflict.latest ? 'Keep my draft against this revision' : 'Keep my draft as a new note'}
          </button>
        </div>}
        {remove && !conflict ? <div className="workflow-dialog-actions"><span>Remove this note from the workflow?</span>
          <button type="button" className="btn small" onClick={() => setRemove(false)}>Keep note</button>
          <button type="button" className="btn small" onClick={() => void apply(null)}>Remove note</button></div>
          : <div className="workflow-dialog-actions">
              {initial && !conflict && <button type="button" className="link-quiet" onClick={() => setRemove(true)}>Remove…</button>}
              <span className="spacer" />
              <button type="button" className="btn" onClick={close}>Cancel</button>
              <button className="btn primary" disabled={!!conflict || !title.trim() || !text.trim()}>{busy ? 'Saving…' : inDraft ? 'Apply to draft' : initial ? 'Save changes' : 'Pin note'}</button>
            </div>}
      </fieldset>
    </form>
  </WorkflowDialog>;
}

export function BriefingDialog({ project, view, thread, stale, close, copied }: {
  project: { id: string; name: string }; view: LoopView; thread: string; stale: boolean; close: () => void; copied: () => void;
}) {
  const [includeNotes, setIncludeNotes] = useState(false);
  const [failed, setFailed] = useState(false);
  const text = workflowBriefing(project, view, thread, includeNotes);
  const copy = async () => {
    if (!text || stale) return;
    try {
      await navigator.clipboard.writeText(text);
      copied();
      close();
    } catch {
      setFailed(true);
    }
  };
  return <WorkflowDialog title="Thread briefing" close={close}>
    <p className="muted small">Review the text to take back to your terminal or coding tool.</p>
    {view.policy.references.some(ref => ref.note) && <label className="workflow-check"><input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} /> Include pinned meeting notes</label>}
    <textarea className="field workflow-brief-text" aria-label="Briefing preview" readOnly value={text ?? ''} rows={12}/>
    {stale && <p role="status" className="muted">The workflow changed or lost its connection. Reopen the briefing after updates resume.</p>}
    {failed && <p role="alert">Clipboard access is unavailable. Select and copy the preview text.</p>}
    <div className="workflow-dialog-actions"><span className="spacer" /><button className="btn" onClick={close}>Close</button>
      <button className="btn primary" disabled={stale || !text} onClick={() => void copy()}>Copy briefing</button></div>
  </WorkflowDialog>;
}

export function WorkflowProjectPicker({ projects, open, close }: {
  projects: { id: string; name: string }[]; open: (id: string) => void; close: () => void;
}) {
  const [selected, setSelected] = useState('');
  return <WorkflowDialog title="Open a project workflow" close={close}>
    <form onSubmit={event => { event.preventDefault(); if (selected) open(selected); }}>
      <label>Project<select className="field" value={selected} required autoFocus onChange={event => setSelected(event.target.value)}>
        <option value="">Choose a project…</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select></label>
      <div className="workflow-dialog-actions"><span className="spacer" /><button type="button" className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!selected}>Open workflow</button></div>
    </form>
  </WorkflowDialog>;
}

export function PreviewWindowDialog({ start, close, canKeepAwake, manualScans, reviewer }: {
  reviewer?:import('../../../src/core/record/merge-review').ReviewProvider|null;
  start: (until: number | undefined, awake: boolean) => Promise<void>; close: () => void; canKeepAwake: boolean; manualScans: boolean;
}) {
  const [duration, setDuration] = useState<PreviewDuration | 'custom'>('hour');
  const [awake, setAwake] = useState(false);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selectedEnd = () => duration === 'custom' ? new Date(custom).getTime() : previewEnd(duration, new Date());
  const end = selectedEnd();
  const invalidEnd = end !== undefined && (!Number.isFinite(end) || end <= Date.now());
  const startPreview = async () => {
    if (busy || invalidEnd) return;
    setBusy(true);
    try {
      await start(selectedEnd(), awake && canKeepAwake);
      close();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return <WorkflowDialog title="Start workflow preview" close={close} busy={busy}>
    <form onSubmit={event => { event.preventDefault(); void startPreview(); }}>
      <label>Observe selected threads<select className="field" value={duration} disabled={busy} autoFocus onChange={e => setDuration(e.target.value as PreviewDuration | 'custom')}>
        <option value="hour">For an hour</option><option value="morning">Until 7:30 AM</option><option value="open">Until I pause</option><option value="custom">Choose a date and time…</option>
      </select></label>
      {duration === 'custom' && <label>End time<input className="field" type="datetime-local" required value={custom} onChange={e => setCustom(e.target.value)} /></label>}
      {canKeepAwake && <label className="workflow-check"><input type="checkbox" checked={awake} disabled={busy} onChange={e=>setAwake(e.target.checked)}/>Keep this Mac awake during preview</label>}
      {awake && <p className="muted small">The display can turn off. Keep Nethos open and the laptop lid raised.</p>}
      {reviewer && <p className="small"><b>{reviewer==='claude-cli'?'Claude Code':'Codex'} decision reviews enabled.</b> Questions and branch conflicts can trigger a read-only review using this workflow’s code and context.</p>}
      {manualScans && <p className="muted small">Scanning is manual. For overnight updates, choose an interval under Settings → Rescan every.</p>}
      <p className="muted small">{end && !invalidEnd ? 'Ends ' + new Date(end).toLocaleString(undefined, {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) + '. ' : ''}
        Nethos observes while the app is running. Replies go to you for review.</p>
      {error && <p role="alert" className="loop-error">{error}</p>}
      <div className="workflow-dialog-actions"><span className="spacer" /><button type="button" className="btn" onClick={close} disabled={busy}>Cancel</button>
        <button className="btn primary" disabled={busy || invalidEnd}>{busy ? 'Starting…' : 'Start preview'}</button></div>
    </form>
  </WorkflowDialog>;
}
