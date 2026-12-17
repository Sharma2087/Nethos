// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { Attempt, DeskView, Request } from '../../../src/core/integration/desk';
import { api } from '../api';
import { Spinner } from '../bits';
import { CombinedCiAction } from './CombinedCi';

const states = {
  pending: 'Push unconfirmed',
  pushed: 'Branch published · draft unconfirmed',
  draft: 'Draft',
  open: 'Open',
  closed: 'Closed',
  merged: 'Merged',
};
export function requestLabel(row: Attempt) {
  const p = row.publication;
  if (!p) return '';
  return states[p.state] + (p.number ? ' ' + (p.destination.provider === 'gitlab' ? '!' : '#') + p.number : '');
}
export function DraftRequest({
  moved = false,
  row,
  remotes,
  sources,
  refresh,
  disabled,
}: {
  moved?: boolean;
  row: Attempt;
  remotes: string[];
  sources: DeskView['sources'];
  refresh: () => void;
  disabled: boolean;
}) {
  const [approval, preview] = useState<DeskView['approval']>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const p = row.publication,
    c = row.candidate;
  const [choice, select] = useState(remotes.length === 1 ? remotes[0] : '');
  const remote = p?.destination.remote ?? choice;
  const source = sources.find(s => s.remote === remote &&
    (!p || s.repository === p.destination.host + '/' + p.destination.project));
  if (!c || (!p && (row.stage !== 'verified' || !remotes.length))) return null;
  const url = p?.number
    ? 'https://' +
      p.destination.host +
      '/' +
      p.destination.project +
      (p.destination.provider === 'gitlab' ? '/-/merge_requests/' : '/pull/') +
      p.number
    : undefined;
  async function submit(action: Request['action'], intent?: Request['intent']) {
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    preview(undefined);
    try {
      const response = await api.integration({
        project: row.pair.project,
        id: row.id,
        remote,
        source: action === 'ci' ? source?.key : undefined,
        action,
        intent,
        approval: approval?.id,
      });
      preview(response.approval);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  }
  const d = approval?.destination,
    close = approval?.intent === 'close-draft';
  const kind = d?.provider === 'gitlab' ? 'MR' : 'PR';
  const cli = d?.provider === 'gitlab' ? 'glab' : 'gh';
  const canPublish = !moved && row.stage === 'verified' && !p?.number;
  const ci = source && row.ci?.remote === remote && row.ci.sha === c.sha && row.ci.source === source.key ? row.ci : undefined;
  return (
    <div className="ig-publish">
      {p && (
        <div className="ig-line">
          <span>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {requestLabel(row)} ↗
              </a>
            ) : (
              requestLabel(row)
            )}{' '}
            · {p.destination.host}/{p.destination.project}
          </span>
          <small>Checked {new Date(p.checked).toLocaleString()}</small>
        </div>
      )}
      {approval && d ? (
        <div className="ig-preview">
          <strong>
            {close ? 'Close ' + requestLabel(row) + '?' : 'Publish this branch and open a draft ' + kind + '?'}
          </strong>
          <p>
            {d.host}/{d.project} · {d.remote}
          </p>
          <p>
            <code>
              {c.branch} · {c.sha.slice(0, 10)}
            </code>{' '}
            →{' '}
            <code>
              {row.base} · {row.baseHead.slice(0, 10)}
            </code>
          </p>
          {close ? (
            <p>Closing requires {kind} write access through <code>{cli}</code>. The branch and local checkout stay in place.</p>
          ) : (
            <>
              <p>
                Requires Git push access and {kind} write access through <code>{cli}</code>. Health checks grant neither.
              </p>
              <p>
                Git sends both branches’ history. The draft includes branch names, commit IDs and a test summary. This may start CI.
              </p>
              <p>No thread excerpts are included. Nethos won’t merge it.</p>
              {ci && ci.state !== 'passed' && <strong>CI {ci.state}. Resolve this before landing.</strong>}
            </>
          )}
          <div className="ig-line">
            <button type="button" className="btn small" onClick={() => preview(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn primary small"
              disabled={busy || disabled}
              onClick={() => void submit(approval.intent)}
            >
              {close ? 'Confirm close' : 'Publish & create draft ' + kind}
            </button>
          </div>
        </div>
      ) : (
        <div className="ig-line">
          {!p && remotes.length > 1 && (
            <select
              className="field"
              aria-label="Publication remote"
              value={remote}
              onChange={(e) => select(e.target.value)}
              disabled={busy || disabled}
            >
              <option value="">Select remote</option>
              {remotes.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
          {canPublish && (
            <button
              className="btn small"
              type="button"
              disabled={busy || disabled || !remote}
              onClick={() => void submit('preview-draft', 'publish')}
            >
              {p ? 'Review retry' : 'Preview draft request'}
            </button>
          )}
          {p && (
            <button
              type="button"
              className="btn small"
              disabled={busy || disabled}
              onClick={() => void submit('refresh-draft')}
            >
              Refresh status
            </button>
          )}
          {p?.state === 'draft' && (
            <button
              className="btn ghost small"
              type="button"
              disabled={busy || disabled}
              onClick={() => void submit('preview-draft', 'close-draft')}
            >
              Close draft…
            </button>
          )}
          {!moved && row.stage === 'verified' && source && (
            <CombinedCiAction source={source} branch={c.branch} disabled={busy || disabled}
              onCheck={() => void submit('ci')} />
          )}
          {busy && <Spinner />}
        </div>
      )}
      {ci && (
        <small>
          {(moved || error || busy) && 'Previous '}{source?.pushOnly ? 'Push CI' : 'CI'} {ci.state} · {remote} · {ci.sha.slice(0, 8)} · {new Date(ci.at).toLocaleString()}
        </small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
