// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { JiraProgressView, JiraProgressRequest } from '../../../src/core/work/jira-progress-types';
import { api, type Project, type ThreadDetail } from '../api';
import { WorkflowDialog } from './WorkflowDialogs';
import './jira-progress.css';

type Mode = 'updates' | 'stop';
type Selection = { project: string; initial: JiraProgressView; mode: Mode };
type Action = 'post' | 'enable' | 'disable' | 'finish' | 'stop' | 'acknowledge';

/** A stop is local. Only a verified Jira transition can chain a remote request to a local stop. */
export async function applyJiraProgress(
  action: Action, preview: string | undefined,
  send: (request: JiraProgressRequest) => Promise<JiraProgressView>, stop: (receipt?: string) => Promise<void>,
): Promise<{ view?: JiraProgressView; stopped?: boolean; error?: string }> {
  if (action === 'stop') {
    await stop();
    return {stopped: true};
  }
  let request: JiraProgressRequest;
  if (action === 'disable') request = {action};
  else if (preview) request = {action, preview};
  else throw new Error('Check Jira again before updating the issue.');
  const result = await send(request);
  if (typeof result?.auto !== 'boolean' || typeof result.enabled !== 'boolean') {
    throw new Error('Could not confirm the update. Check Jira before trying again.');
  }
  // Consume the preview even if the server declines a write or only part of it succeeds.
  const view = {...result, preview: undefined, comment: undefined, transition: undefined};
  if (action !== 'finish') return {view};
  if (result.finished !== true) return {view, error: 'Jira completion is unconfirmed. Tracking is still on.'};
  try {
    await stop(result.receipt);
    return {view, stopped: true};
  } catch (e) {
    return {view, error: 'Jira was updated. Could not confirm that tracking stopped. ' + (e as Error).message};
  }
}

/** Inspect local settings only. A Jira read requires opening the dialog. */
export function useJiraProgress(project: string | undefined, thread: string, stamp: unknown) {
  const [inspection, setInspection] = useState<{project: string; thread: string; view: JiraProgressView}>();
  const [dialog, setDialog] = useState<Selection & {thread: string}>();
  useEffect(() => {
    if (!project || dialog) return;
    let active = true;
    api.jiraProgress(project, thread, {action: 'inspect'}).then(
      view => { if (active) setInspection(view.enabled ? {project, thread, view} : undefined); },
      () => { if (active) setInspection(undefined); },
    );
    return () => { active = false; };
  }, [project, thread, stamp, dialog]);
  useEffect(() => { setDialog(undefined); }, [project, thread]);
  const view = inspection && inspection.project === project && inspection.thread === thread ? inspection.view : undefined;
  return {
    view, dialog: dialog?.project === project && dialog?.thread === thread ? dialog : undefined,
    open: (mode: Mode) => { if (project && view) setDialog({project, thread, initial: view, mode}); },
    close: () => setDialog(undefined),
  };
}

export function JiraProgress({ project, initial, mode, detail, snapshot, unavailable, stopNotice, stop, close }: Selection & {
  detail: Pick<ThreadDetail, 'session' | 'threadLinkIdentity' | 'verifiedBranch' | 'checkoutBranch'>;
  snapshot?: Project; unavailable: boolean;
  stopNotice: string; stop: (receipt?: string) => Promise<void>; close: () => void;
}) {
  const s = detail.session;
  const [view, setView] = useState(initial);
  const [stopping, setStopping] = useState(mode === 'stop');
  const [editing, setEditing] = useState(!!initial.branch && !initial.key && !initial.auto && mode === 'updates');
  const [key, setKey] = useState(initial.key ?? '');
  const [move, setMove] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Action | 'preview'>();
  const [checkedAt, setCheckedAt] = useState<string>();
  const writing = useRef(false);
  const read = useRef(0);
  const busy = !!pending && pending !== 'preview';

  // Discard stale previews locally as well as revalidating on the server.
  const repo = snapshot?.id === project ? snapshot : undefined;
  const branch = repo?.branches.find(b => b.name === detail.verifiedBranch);
  const revision = JSON.stringify([detail.threadLinkIdentity, s.updatedAt, s.closed, s.tracking, s.busy, s.waiting,
    detail.verifiedBranch, detail.checkoutBranch, s.reportedBranch, s.branch, repo?.baseBranch,
    branch?.head, branch?.state, branch?.dirty, branch?.needsYou, repo?.branches.find(b => b.isBase)?.head]);
  const stale = checkedAt !== undefined && checkedAt !== revision;
  const preview = view.enabled && view.site && view.key && !s.closed && !unavailable && !stale && !editing && !pending ? view.preview : undefined;
  const canMove = !!(preview && view.transition && !view.done);

  const check = async () => {
    if (writing.current || unavailable) return;
    const serial = ++read.current;
    setPending('preview');
    setMove(false);
    setError('');
    setCheckedAt(undefined);
    setView({...view, preview: undefined, comment: undefined, transition: undefined, note: undefined});
    try {
      const result = await api.jiraProgress(project, s.id, {action: 'preview', key: view.auto ? undefined : key.trim() || undefined});
      if (serial !== read.current) return;
      setView(result);
      setKey(result.key ?? key);
      setEditing(!!result.branch && !result.key && !result.auto);
      setCheckedAt(revision);
    } catch (e) {
      if (serial === read.current) setError((e as Error).message);
    } finally {
      if (serial === read.current) setPending(undefined);
    }
  };
  useEffect(() => {
    if (initial.key && initial.branch && !s.closed) void check();
    return () => { read.current++; };
  }, []);

  const submit = async (action: Action) => {
    if (writing.current || (unavailable && action !== 'disable')) return;
    if (action !== 'stop' && action !== 'disable' && !preview) return;
    if (action === 'finish' && (!move || !canMove)) return;
    writing.current = true;
    read.current++;
    setPending(action);
    setError('');
    setCheckedAt(undefined);
    setView({...view, preview: undefined, comment: undefined, transition: undefined, note: undefined});
    try {
      const outcome = await applyJiraProgress(action, preview, request => api.jiraProgress(project, s.id, request), stop);
      if (outcome.view) setView(outcome.view);
      if (outcome.error) setError(outcome.error);
      if (outcome.stopped) close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMove(false);
      setPending(undefined);
      writing.current = false;
    }
  };

  const canCheck = view.branch && !s.closed && !view.finished && !pending && !editing;
  const showCheck = canCheck && view.key && !view.done && !view.canAcknowledge && (!preview || (!canMove && (stopping || !view.comment)));
  const changeIssue = canCheck && !view.auto && !view.keyFixed;
  return <WorkflowDialog title={stopping ? 'Stop tracking this thread?' : 'Jira updates'} close={close} busy={busy}>
    <div className="jira-progress">
      {stopping && <p>{stopNotice} {view.auto && (move ? 'Finishing turns off automatic comments.' : 'Automatic comments pause until you restore tracking.')}</p>}
      <div className="jp-scope muted small">
        {view.site && <span>{view.site}</span>}
        {view.branch && <code>{view.branch}</code>}
      </div>
      {editing ? <form className="jp-key" onSubmit={e => {
        e.preventDefault();
        if (!pending && key.trim()) void check();
      }}>
        <label>Jira issue key<input className="field" value={key} placeholder="PROJ-123" maxLength={100} autoComplete="off"
          disabled={!!pending} onChange={e => setKey(e.target.value.toUpperCase())}/></label>
        <button className="btn" disabled={!!pending || !key.trim() || unavailable}>Check issue</button>
      </form> : <div className="jp-row">
        {view.key && <strong>{view.url ? <a href={view.url} target="_blank" rel="noreferrer"
          aria-label={'Open ' + view.key + ' in Jira'}>{view.key} ↗</a> : view.key}{view.title && ' · ' + view.title}</strong>}
        {view.status && <span className="small muted">{view.status}</span>}
        {changeIssue && <button className="link-quiet small" onClick={() => {
          setEditing(true);
          setError('');
          setMove(false);
          setView({...view, note: undefined, preview: undefined, receipt: undefined, url: undefined});
        }}>{view.key ? 'Change issue' : 'Check a Jira issue'}</button>}
      </div>}
      <div role="status">
        {pending === 'preview' && <p className="muted small">Checking Jira…</p>}
        {pending === 'acknowledge' && <p className="muted small">Saving your check…</p>}
        {pending === 'enable' && <p className="muted small">Turning on automatic comments…</p>}
        {pending === 'disable' && <p className="muted small">Turning off automatic comments…</p>}
        {stale && <p>The thread or branch changed. Check again before updating Jira.</p>}
        {!stale && !editing && !(stopping && canMove) && view.note && <p>{view.note}</p>}
        {(!stopping || view.finished) && view.receipt && view.receipt !== view.note && <p className="muted small">{view.receipt}</p>}
      </div>
      {error && <p className="warn-text" role="alert">{error}</p>}
      {preview && view.canAcknowledge && !stopping && <button className="btn small" disabled={busy}
        onClick={() => void submit('acknowledge')}>I checked Jira · Skip this update</button>}
      {showCheck && <button className="link-quiet small" disabled={unavailable} onClick={() => void check()}>Check again</button>}
      {stopping ? <>
        {(canMove || (move && !pending)) && <label className="workflow-check">
          <input type="checkbox" checked={move} disabled={!!pending} onChange={e => setMove(e.target.checked)}/>
          Move {view.key} to {view.transition}
        </label>}
        {canMove && view.outstanding && <p className="muted small">{view.outstanding}{move && ' Moving the issue won’t merge code.'}</p>}
        <div className="workflow-dialog-actions">
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={close}>Cancel</button>
          <button className="btn primary" disabled={busy || unavailable || !!s.closed || (move && !canMove)}
            onClick={() => void submit(move ? 'finish' : 'stop')}>
            {pending === 'finish' ? 'Updating Jira…' : pending === 'stop' ? 'Stopping…' :
              move ? 'Move ' + view.key + ' to ' + view.transition + ' & stop tracking' : 'Stop tracking only'}
          </button>
        </div>
      </> : <>
        {preview && view.comment && <section className="jp-comment" aria-label="Comment preview">
          <strong>Comment preview</strong>
          <pre tabIndex={0}>{view.comment}</pre>
        </section>}
        {(view.auto || (preview && view.canEnable && !s.closed)) && <div className="jp-auto">
          <div><strong>Automatic comments</strong>
            <div className="muted small">{s.closed ? 'Paused while tracking is off.' :
              'Share new milestones on ' + (view.key || 'the linked issue') + ' once. No per-commit posts or status changes.'}</div>
          </div>
          <button className="btn small" aria-label={(view.auto ? 'Turn off' : 'Turn on') + ' automatic comments'} disabled={busy}
            onClick={() => void submit(view.auto ? 'disable' : 'enable')}>{view.auto ? 'Turn off' : 'Turn on'}</button>
        </div>}
        <div className="workflow-dialog-actions">
          {canMove && <button className="link-quiet" onClick={() => setStopping(true)}>Finish in Jira…</button>}
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={close}>Close</button>
          {((preview && view.comment) || pending === 'post') && <button className="btn primary" disabled={busy}
            onClick={() => void submit('post')}>{pending === 'post' ? 'Posting…' : 'Post comment'}</button>}
        </div>
      </>}
    </div>
  </WorkflowDialog>;
}
