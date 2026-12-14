// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { CopyImage } from './CopyImage';
import { useEffect, useRef, useState } from 'react';
import { renderDiagram } from '../renderDiagram';
import { diagramSupported, type DiagramKind } from '../diagram';

export function Diagram({ kind, source }: { kind: DiagramKind; source: string }) {
  const frame = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.dataset.scheme === 'dark');
  const [image, setImage] = useState<{ source: string; url?: string }>();
  const supported = diagramSupported(kind, source);
  useEffect(() => {
    if (!frame.current || !supported) return;
    const view = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); view.disconnect(); }
    });
    view.observe(frame.current);
    const root = document.documentElement;
    const theme = new MutationObserver(() => setDark(root.dataset.scheme === 'dark'));
    theme.observe(root, { attributes: true, attributeFilter: ['data-scheme'] });
    return () => { view.disconnect(); theme.disconnect(); };
  }, [supported]);

  useEffect(() => {
    if (!supported || !visible) return;
    let url: string | undefined;
    const abort = new AbortController();
    const done = (svg?: string) => {
      if (abort.signal.aborted) return;
      // SVG is displayed as an image. Its scripts and external resources cannot run.
      url = svg ? URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) : undefined;
      setImage({ source, url });
    };
    if (kind === 'svg') done(source);
    else void renderDiagram(source, dark, abort.signal).then(done, () => done());
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source, kind, supported, visible, dark]);

  const title = /^\s*(?:accTitle\s*:\s*|(?:pie\s+(?:showData\s+)?)?title\s+)["']?([^"'\n]+)["']?\s*$/im.exec(source)?.[1]?.trim();
  const result = image?.source === source ? image : undefined;
  const failed = !supported || (result && !result.url);
  return <figure data-snapshot-root="" className="reply-diagram" ref={frame}>
    {failed ? <><figcaption>Diagram source · preview unavailable</figcaption><pre>{source}</pre></>
      : <>{result?.url ? <img data-snapshot-content="" src={result.url} alt={title || (kind === 'svg' ? 'Generated illustration' : 'Diagram from this reply')} onError={() => setImage({ source })} />
        : <div className="muted small" role="status">Preparing diagram…</div>}
        <div className="snapshot-heading"><details><summary>Diagram source</summary><pre>{source}</pre></details>
          {result?.url && <CopyImage title={title || (kind === 'svg' ? 'Generated illustration' : 'Reply diagram')} />}</div></>}
  </figure>;
}
