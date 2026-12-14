/// <reference types="vite/client" />
// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import mark from '../../assets/icon.svg?no-inline';
import { api, type SourceHealth } from './api';
import { GuideBot } from './GuideBot';
import './launch-intro.css';

const SEQUENCE_MS = 3400;
const EXIT_MS = 220;
const motionPreference = '(prefers-reduced-motion: reduce)';

export function LaunchIntro({ sources, error, onEnter, onRetry }: {
  sources?: SourceHealth[];
  error?: string;
  onEnter: () => void;
  onRetry: () => void;
}) {
  const [still, setStill] = useState(() => matchMedia(motionPreference).matches);
  const [returning, setReturning] = useState(() => {
    try { return !!localStorage.getItem('nethos-entered'); } catch { return false; }
  });
  const [settled, setSettled] = useState(false);
  // Keep the full sequence for a first visit. A repeat visit can enter as
  // soon as the overview arrives, even on a new local server port.
  useEffect(()=>{
    let live=true;
    if (returning || still) return;
    void api.guide().then(p=>{if(live && p.seen)setReturning(true);},()=>{});
    return ()=>{live=false;};
  },[returning, still]);
  const ready = sources !== undefined;
  const leaving = ready && (returning || still || settled);
  useEffect(() => {
    const media = matchMedia(motionPreference);
    const stop = () => { if (media.matches) setStill(true); };
    const skip = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setStill(true);
    };
    const timer = window.setTimeout(() => setSettled(true), SEQUENCE_MS);
    media.addEventListener('change', stop);
    window.addEventListener('keydown', skip);
    return () => {
      window.clearTimeout(timer);
      media.removeEventListener('change', stop);
      window.removeEventListener('keydown', skip);
    };
  }, []);
  useEffect(() => {
    if (!leaving) return;
    try {localStorage.setItem('nethos-entered','1');} catch { /* optional */ }
    if (returning || still) { onEnter(); return; }
    const timer = window.setTimeout(onEnter, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, returning, still, onEnter]);

  const checked = sources?.filter(s => !s.disabled);
  return <main className={'launch-intro' + (still || error ? ' launch-still' : returning ? ' launch-return' : '') + (leaving ? ' launch-leaving' : '')}
    aria-label="Nethos startup">
    <div className="launch-content">
      <div className="launch-art" aria-hidden="true">
        <svg className="launch-mark" viewBox="0 0 240 240" fill="none" focusable="false">
          {/* Local axes a third of a turn apart let all three curves follow one orbit. */}
          <g className="launch-orbit" strokeLinecap="round">
            <g transform="translate(120 120)">
              <path className="launch-strand strand-coral" />
              <path className="launch-strand strand-blue" transform="rotate(120)" />
              <path className="launch-strand strand-jade" transform="rotate(240)" />
            </g>
          </g>
          <image className="launch-tile" href={mark} width="240" height="240" />
        </svg>
        <div className="launch-robot"><GuideBot working={returning && !error && !still} /></div>
      </div>
      <h1>Nethos</h1>
      {error ? <div className="launch-error">
        <p role="alert">Couldn’t load the workspace.</p>
        <details><summary>Error details</summary><p>{error}</p></details>
        <button className="btn" onClick={onRetry}>Try again</button>
      </div> : <div role="status" className="launch-status" aria-live="polite">
        <p>{ready ? 'Workspace ready' : 'Reading local agent sessions…'}</p>
        {!!checked?.length && <ul aria-label="Session sources">{checked.map(s =>
          <li key={s.tool} title={s.label + (s.ok ? s.degraded?.length ? ' · Partial' : ' · Checked' : ' · Unavailable')}>
            <span aria-hidden="true" className="launch-source-dot" data-tool={s.tool} />
            {s.label}{!s.ok ? ' · unavailable' : s.degraded?.length ? ' · partial' : ''}
          </li>)}</ul>}
      </div>}
    </div>
    {!returning && !still && !settled && !error && <button type="button" className="launch-skip" onClick={() => setStill(true)}>Skip intro</button>}
  </main>;
}
