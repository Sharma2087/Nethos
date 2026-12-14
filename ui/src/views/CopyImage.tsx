// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { renderSnapshot, snapshotFileName } from '../snapshotImage';
import './snapshot-image.css';

export function CopyImage({ title, context, capture, label:idleLabel = 'Copy image' }: { title: string; label?: string; context?: string; capture?: () => Promise<Blob> }) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'fallback' | 'error'>('idle');
  const [error, setError] = useState('');
  const fallback = useRef<Blob>();
  const busy = useRef(false);
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = window.setTimeout(() => setState('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy(button: HTMLButtonElement) {
    const root = button.closest<HTMLElement>('[data-snapshot-root]');
    if (busy.current || (!capture && !root)) return;
    busy.current = true;
    fallback.current = undefined;
    setState('copying');
    // Start the system clipboard write in the click gesture, even if rasterizing takes time.
    const image = capture ? capture() : renderSnapshot(root!, title, context);
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
      setState('copied');
    } catch {
      try {
        fallback.current = await image;
        setState('fallback');
      } catch (e) {
        setError(e instanceof Error && /^(This view|The chart|The image)/.test(e.message) ? e.message : 'Couldn’t create the image. Try again.');
        setState('error');
      }
    } finally {
      busy.current = false;
    }
  }
  function save() {
    if (!fallback.current) return;
    const url = URL.createObjectURL(fallback.current);
    const link = document.createElement('a');
    link.href = url;
    link.download = snapshotFileName(title);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const label = state === 'copied' ? 'Image copied' : state === 'copying' ? 'Copying image…' : idleLabel;
  return <span className="snapshot-action" data-snapshot-omit="">
    <button type="button" className="btn small ghost snapshot-copy" aria-label={label} title={label + ' · PNG'} disabled={state === 'copying'} onClick={e => void copy(e.currentTarget)}>
      <Icon name={state === 'copied' ? 'check' : 'image'} size={15}/><span>{label}</span>
    </button>
    <span role="status" className={state === 'error' || state === 'fallback' ? 'snapshot-feedback' : 'snapshot-sr'}>
      {state === 'fallback' ? <>Clipboard unavailable. <button className="link-quiet" type="button" onClick={save}>Save PNG</button></> : state === 'error' ? error : state === 'copied' ? 'Image copied. Ready to paste.' : ''}
    </span>
  </span>;
}
