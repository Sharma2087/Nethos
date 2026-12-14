// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { GuideBot } from './GuideBot';
import { phaseLabel, type AskPhase } from './projectChat';

/** Announce phase changes, never every elapsed second or streamed token. */
export function AskProgress({ phase, pending, status, startedAt, lastActivityAt, ms, scope }: { phase: AskPhase; pending?: boolean; status?: string; startedAt: number; lastActivityAt: number; ms?: number; scope?: 'thread' }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!pending) return;
    setNow(performance.now());
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [pending, startedAt]);
  const seconds = Math.max(0, Math.floor((pending ? now - startedAt : ms ?? 0) / 1000));
  const quiet = Math.max(0, Math.floor((now - lastActivityAt) / 1000));
  return <div className={`ask-progress ${phase}`}>
    <div className="ask-progress-line">
      <span role="status" aria-live="polite" aria-atomic="true">
        {pending ? <GuideBot working /> : <span className="ask-phase-dot" aria-hidden="true" />}
        {phaseLabel(phase, status, scope)}
      </span>
      <span className="muted" aria-hidden="true">{seconds}s{pending && quiet >= 30 ? ` · last update ${quiet}s ago` : ''}</span>
    </div>
    {pending && status && <div className="ask-reported-activity muted">Last reported: {status}</div>}
  </div>;
}
