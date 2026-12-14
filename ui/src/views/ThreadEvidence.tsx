// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import type { ThreadEvidence } from '../../../src/core/coord/thread-evidence';
import { api } from '../api';
import { ToolTag } from '../bits';

function SourceLine({ source }: { source: NonNullable<ThreadEvidence['feature']>['source'] }) {
  return <small className="muted">{source.url ? <a href={source.url} target="_blank" rel="noreferrer">{source.label}</a> : source.label}
    {' · '}{source.at ? new Date(source.at).toLocaleString() : 'Read time unknown'}{source.failedRefresh ? ' · Last refresh failed' : source.partial ? ' · Partial data' : ''}</small>;
}

export function EvidenceDetails({ project, thread, dependenciesOnly = false, openThread, useEvidence, selectedKey }: {
  project: string; thread: string; dependenciesOnly?: boolean; openThread?: (id: string) => void; useEvidence?: (evidence: ThreadEvidence) => void; selectedKey?: string;
}) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<ThreadEvidence>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let current = true;
    setData(undefined); setError('');
    api.evidence(project, thread).then(value => { if (current) setData(value); }, e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [project, thread, open, attempt]);
  return <details className="thread-evidence" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{dependenciesOnly ? 'Show dependencies' : 'Review linked evidence'}</summary>
    {open && <div className="thread-evidence-body">
      {error ? <p role="alert">{error} <button className="btn small" onClick={() => setAttempt(attempt + 1)}>Retry</button></p> : !data ? <span role="status">Reading project records…</span> : <>
        {data.feature && <div><strong>{data.feature.title}</strong><SourceLine source={data.feature.source} /></div>}
        {data.dependencies.length ? <ul aria-label="Feature dependencies">{data.dependencies.map(edge => <li key={edge.id}>
          <span>Depends on <strong>{edge.title}</strong> · {edge.status}</span>
          {edge.reason !== edge.source?.label && <small className="muted">{edge.reason}</small>}{edge.source && <SourceLine source={edge.source} />}
          {edge.threads.map(t => openThread
            ? <button key={t.id} className="link-quiet evidence-thread" onClick={() => openThread(t.id)}><ToolTag tool={t.tool} />{t.title}</button>
            : <small key={t.id}>{t.tool} · {t.title}</small>)}
        </li>)}</ul> : <span className="muted">{data.feature ? 'No dependency is recorded for this feature.' : 'No verified thread-to-feature link in the current plan.'}</span>}
        {!dependenciesOnly && <>
          {data.tickets.map(t => <div key={t.id}><strong>{t.id}</strong> · {t.title} · {t.status}<SourceLine source={t.source} /></div>)}
          {data.decisions.map((d, i) => <div key={i}><small className="muted">Your decision · {new Date(d.at).toLocaleString()}</small><strong>{d.question}</strong><div>{d.answer}</div></div>)}
          {!data.tickets.length && !data.decisions.length && <small className="muted">No matching ticket or previous decision found.</small>}
          {selectedKey === data.key && <small className="muted">Included in this question</small>}
          {selectedKey !== data.key && useEvidence && (data.feature || data.tickets.length > 0 || data.decisions.length > 0) && <button className="btn small" onClick={() => useEvidence(data)}>Use these sources in Ask</button>}
        </>}
      </>}
    </div>}
  </details>;
}
