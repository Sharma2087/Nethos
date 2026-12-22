/// <reference types="vite/client" />
// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import mark from '../../assets/icon.svg?no-inline';
import type { SourceHealth } from './api';
import { FolderAccessNotice, isFolderAccessError } from './FolderAccessNotice';
import './launch-intro.css';

export function LaunchIntro({ sources, error, onEnter, onRetry }: {
  sources?: SourceHealth[];
  error?: string;
  onEnter: () => void;
  onRetry: () => void | Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string>();
  const ready = sources !== undefined;
  useEffect(() => {
    if (ready) onEnter();
  }, [ready,onEnter]);
  const retry = async () => {
    setRetrying(true); setRetryError(undefined);
    try { await onRetry(); }
    catch (error) { setRetryError(error instanceof Error ? error.message : 'Couldn’t reload the workspace. Please try again.'); }
    finally { setRetrying(false); }
  };
  const checked = sources?.filter(s => !s.disabled);
  return <main className="launch-intro" aria-label="Nethos startup">
    <div className="launch-content">
      <img width="56" height="56" src={mark} alt=""/>
      <h1>Nethos</h1>
      {isFolderAccessError(error) ? <FolderAccessNotice error={error} onRetry={onRetry}/> : error ? <div className="launch-error">
        <p role="alert">Couldn’t load the workspace.</p>
        <details><summary>Error details</summary><p>{error}</p></details>
        <button className="btn" disabled={retrying} onClick={retry}>{retrying ? 'Trying again…' : 'Try again'}</button>
        {retryError && <p role="alert">{retryError}</p>}
      </div> : <div role="status" className="launch-status" aria-live="polite">
        <p>{ready ? 'Workspace ready' : 'Reading local agent sessions…'}</p>
        {!!checked?.length && <ul aria-label="Session sources">{checked.map(s =>
          <li key={s.tool} title={s.label + (s.ok ? s.degraded?.length ? ' · Partial' : ' · Checked' : ' · Unavailable')}>
            <span aria-hidden="true" className="launch-source-dot" data-tool={s.tool} />
            {s.label}{!s.ok ? ' · unavailable' : s.degraded?.length ? ' · partial' : ''}
          </li>)}</ul>}
      </div>}
    </div>
  </main>;
}
