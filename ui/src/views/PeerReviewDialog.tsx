// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { MAX_BRIEF, MAX_FINDINGS, type PeerReview, type Reviewer } from '../../../src/core/coord/types';
import { api, type ThreadDetail } from '../api';
import { peerReviewBrief, reviewerNames, reviewerSites, suggestedReviewer } from '../peerReviewBrief';
import { WorkflowDialog } from './WorkflowDialogs';
import './peer-review.css';

export function PeerReviewDialog({ detail, close }: { detail: ThreadDetail; close: () => void }) {
  const thread = detail.session.id;
  const identity = detail.threadLinkIdentity!;
  const [reviews, setReviews] = useState<PeerReview[]>();
  const [selection, select] = useState('');
  const [reviewer, setReviewer] = useState<Reviewer>(() => suggestedReviewer(detail.session.tool));
  const [brief, setBrief] = useState(() => peerReviewBrief(detail));
  const [findings, setFindings] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const attempt = useRef<{id: string; reviewer: Reviewer; brief: string}>();
  const saved = reviews?.find(row => row.id === selection);
  const destination = saved?.reviewer ?? reviewer;
  const name = reviewerNames[destination];

  useEffect(() => {
    let live = true;
    setError('');
    api.peerReviews(thread, identity).then(rows => {
      if (live) { setReviews(rows); select(rows[0]?.id ?? ''); }
    }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [thread, identity, retry]);

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setNotice('Brief copied.'); }
    catch { setNotice('Select the saved brief and copy it manually.'); }
  };
  const submit = async (attach: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      if (attach && saved) {
        const rows = await api.peerReviews(thread, identity, { action: 'attach', id: saved.id, findings: findings.trim() });
        setReviews(rows); setFindings(''); setNotice('Findings attached.');
      } else {
        if (!attempt.current || attempt.current.brief !== brief || attempt.current.reviewer !== reviewer) {
          attempt.current = { id: crypto.randomUUID(), brief, reviewer };
        }
        const next = attempt.current;
        const rows = await api.peerReviews(thread, identity, { action: 'prepare', ...next });
        setReviews(rows); select(next.id); attempt.current = undefined;
        await copy(next.brief);
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); pending.current = false; }
  };
  return <WorkflowDialog title="Second opinion" close={close} busy={busy}>
    <p className="peer-review-source">{detail.session.title}</p>
    {!reviews && !error && <p role="status">Reading saved reviews…</p>}
    {!!reviews?.length && <label>Review<select className="field" value={selection} disabled={busy || !!findings.trim()} onChange={e => {
      select(e.target.value); setError(''); setNotice(''); setFindings('');
    }}>
      <option value="">New review</option>
      {reviews.map(row => <option value={row.id} key={row.id}>{reviewerNames[row.reviewer]} · {row.attachedAt ? 'Findings attached' : 'Brief ready'} · {new Date(row.preparedAt).toLocaleString()}</option>)}
    </select></label>}
    {reviews && !saved && <>
      <label>Reviewer<select className="field" value={reviewer} disabled={busy} onChange={e => setReviewer(e.target.value as Reviewer)}>
        <option value="claude">Claude Code</option><option value="codex">Codex</option>
      </select></label>
      <label>Review brief<textarea className="field" rows={8} maxLength={MAX_BRIEF} value={brief} disabled={busy} onChange={e => setBrief(e.target.value)} /></label>
      <p className="muted small">Edit the excerpts or add a diff. Nethos saves the brief on this Mac. You choose the model and submit it in {name} using your own account.</p>
    </>}
    {saved && <>
      {!saved.findings && <p>Paste the brief into a new {name} chat in your terminal, desktop app, or <a href={reviewerSites[destination]} target="_blank" rel="noreferrer">on the web ↗</a>. Bring the answer back here.</p>}
      <details className="peer-review-brief" open={notice.includes('manually') || undefined}>
        <summary>Saved brief</summary><pre tabIndex={0}>{saved.brief}</pre>
        <button className="btn small" onClick={() => void copy(saved.brief)}>Copy brief again</button>
      </details>
      {saved.findings ? <section className="peer-review-findings"><h3>Attached findings</h3>
        <p className="muted small">Added by you · {name}</p><pre>{saved.findings}</pre></section>
        : <label>Reviewer’s findings<textarea className="field" rows={5} maxLength={MAX_FINDINGS} value={findings} disabled={busy}
          onChange={e => setFindings(e.target.value)} placeholder={`Paste the answer from ${name}…`} /></label>}
    </>}
    {notice && <p role="status" className="muted small">{notice}</p>}
    {error && <p role="alert">{error} {!reviews && <button className="link-quiet" onClick={() => setRetry(retry+1)}>Try again</button>}</p>}
    <div className="workflow-dialog-actions"><span className="spacer" />
      <button className="btn" disabled={busy} onClick={close}>Close</button>
      {reviews && !saved && <button className="btn primary" disabled={busy || !brief.trim()} onClick={() => void submit(false)}>{busy ? 'Preparing…' : 'Save and copy brief'}</button>}
      {saved && !saved.findings && <button className="btn primary" disabled={busy || !findings.trim()} onClick={() => void submit(true)}>{busy ? 'Saving…' : 'Attach findings'}</button>}
    </div>
  </WorkflowDialog>;
}
