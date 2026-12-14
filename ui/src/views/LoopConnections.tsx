// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import { api } from '../api';
import { ToolTag } from '../bits';

export function LoopConnections({ project }: { project: string }) {
  const [providers, setProviders] = useState<Awaited<ReturnType<typeof api.loopProviders>>>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const check = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setError('');
    try {
      setProviders(await api.loopProviders(project));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  };
  return (
    <details
      className="loop-disclosure"
      onToggle={(e) => {
        if (e.currentTarget.open && !providers && !error) void check();
      }}
    >
      <summary>Provider availability</summary>
      <p className="muted small">Preview uses thread observations. Unattended replies require a verified connection to the selected thread.</p>
      {providers && (
        <ul className="loop-connections">
          {providers.map((p) => (
            <li key={p.provider}>
              <ToolTag tool={p.provider} />
              <div>
                <b>{p.status === 'unavailable' ? 'Unavailable' : 'Unverified for unattended replies'}</b>
                <small>
                  {' '}
                  · {p.surface}
                  {p.version && ' ' + p.version}
                </small>
                <p className="muted small">{p.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="loop-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn small" disabled={checking} onClick={() => void check()}>
        {checking ? 'Checking providers…' : 'Check again'}
      </button>
    </details>
  );
}
