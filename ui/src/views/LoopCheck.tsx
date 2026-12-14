// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, subscribe } from '../api';
import type { CheckEvidence, SavedCheck } from '../../../src/core/loops/check-receipts';
import { ToolTag, toolLabel } from '../bits';

type Provider = 'claude' | 'codex' | 'cursor';
type Check = NonNullable<Awaited<ReturnType<typeof api.loopCheck>>>;

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const stamp = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function CheckTrail({ evidence }: { evidence: CheckEvidence }) {
  const steps = [
    [evidence.questionAt, 'Question observed'],
    [evidence.reservedAt, 'Answer reserved for submission'],
    [evidence.closedAt, 'Provider closed the question'],
    [evidence.matchedAt, 'Tool result matched the selected option'],
    [evidence.finishedAt, 'Turn completed'],
  ] as const;
  return (
    <>
      <ol className="loop-check-trail">
        {steps.map(([at, label]) =>
          at === undefined ? null : (
            <li key={label}>
              <time dateTime={new Date(at).toISOString()}>{clock(at)}</time>
              <span>{label}</span>
            </li>
          ),
        )}
      </ol>
      {evidence.reservedAt !== undefined && evidence.closedAt !== undefined && evidence.matchedAt === undefined && (
        <p className="muted small">The provider reported closure. The winning answer is unknown.</p>
      )}
    </>
  );
}

function CheckMeta({ record }: { record: Pick<SavedCheck, 'at' | 'version'> }) {
  return (
    <small className="muted">
      {stamp(record.at)}
      {record.version && ' · CLI ' + record.version}
    </small>
  );
}

export function LoopCheck({ project }: { project: string }) {
  const [check, setCheck] = useState<Check | null>();
  const [provider, setProvider] = useState<Provider>('codex');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const inFlight = useRef(false);
  const seq = useRef(0);
  const read = useCallback(async () => {
    const request = ++seq.current;
    try {
      const next = await api.loopCheck(project);
      if (request === seq.current) {
        setCheck(next);
        setLoadError('');
      }
    } catch (e) {
      if (request === seq.current) setLoadError((e as Error).message);
    }
  }, [project]);
  useEffect(() => {
    void read();
    const off = subscribe((e) => {
      if (e.type === 'loop-check' && e.project === project) void read();
    }, read);
    return () => {
      off();
      ++seq.current;
    };
  }, [project, read]);
  const act = async (answer?: string) => {
    if (inFlight.current || (answer && !check?.request)) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api.runLoopCheck(
        project,
        answer === undefined ? { action: 'start', provider } : { action: 'answer', run: check!.run, request: check!.request!, answer },
      );
      setCheck((current) => (current?.run === result.run && current.at > result.at ? current : result));
      void read();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const stop = async () => {
    if (!check || ending) return;
    setEnding(true);
    setError('');
    try {
      await api.runLoopCheck(project, { action: 'stop', run: check.run });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnding(false);
      void read();
    }
  };
  const evidence = check?.evidence;
  const hasEvidence = evidence && Object.values(evidence).some((at) => at !== undefined);
  const mayStart = check === null || (check && ['failed', 'finished', 'unconfirmed', 'stopped'].includes(check.phase));
  return (
    <details className="loop-disclosure">
      <summary>Supervised provider check</summary>
      <p className="muted small">Start a new read-only chat in a scratch folder and answer its sample question.</p>
      {check === undefined && !loadError && (
        <p role="status" className="muted small">
          Loading the latest check…
        </p>
      )}
      {mayStart && (
        <div className="loop-actions loop-provider-select">
          <label>
            Provider{' '}
            <select className="field small" disabled={busy} value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
              <option value="cursor">Cursor</option>
            </select>
          </label>
          <button className="btn small" disabled={busy || !!loadError} onClick={() => void act()}>
            {busy ? 'Starting…' : check ? 'Start a new scratch chat' : 'Start scratch check'}
          </button>
        </div>
      )}
      {check && (
        <div className="loop-check-status">
          <ToolTag tool={check.provider ?? 'codex'} />
          <div>
            <p role="status">{check.detail}</p>
            <CheckMeta record={check} />
            {!mayStart && (
              <div>
                <button className="btn small ghost" disabled={ending || check.phase === 'stopping' || !!loadError} onClick={() => void stop()}>
                  {ending || check.phase === 'stopping' ? 'Ending…' : 'End scratch check'}
                </button>
              </div>
            )}
            {hasEvidence && (
              <details className="loop-check-proof">
                <summary>Receipt details</summary>
                <CheckTrail evidence={evidence} />
              </details>
            )}
            {check.output && <p className="loop-check-output">{check.output}</p>}
          </div>
        </div>
      )}
      {!!check?.previous.length && (
        <details className="loop-check-proof">
          <summary>Previous checks · {check.previous.length}</summary>
          <ol className="loop-check-history">
            {check.previous.map((entry) => (
              <li key={entry.run}>
                <div>
                  <ToolTag tool={entry.provider} /> <CheckMeta record={entry} />
                </div>
                <p>{entry.detail}</p>
                <CheckTrail evidence={entry.evidence} />
              </li>
            ))}
          </ol>
        </details>
      )}
      {error && (
        <p role="alert" className="loop-error">
          {error}
        </p>
      )}
      {loadError && (
        <p role="alert" className="loop-error">
          {loadError}{' '}
          <button className="link-quiet" onClick={() => void read()}>
            Refresh check
          </button>
        </p>
      )}
      {check?.phase === 'question' && (
        <fieldset className="loop-check-options" disabled={busy || ending || !!loadError}>
          <legend>Answer {toolLabel(check.provider ?? 'codex')}</legend>
          {['Legacy', 'New'].map((a) => (
            <button key={a} className="btn small" onClick={() => void act(a)}>
              {a}
            </button>
          ))}
        </fieldset>
      )}
    </details>
  );
}
