// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { memo, useEffect, useRef, useState } from 'react';
import { loadPreviewRuntime, previewFrameDocument, previewPalette } from '../previewFrame';
import { MAX_VIEW_LENGTH, type ReplyViewKind } from '../replyVisual';
import { renderVectorSnapshot } from '../snapshotImage';
import { CopyImage } from './CopyImage';

type Props = { kind: ReplyViewKind; source: string; codeExample: boolean; widgetTitle?: string; copyLabel?: string; onReadyChange?: (ready:boolean) => void };
export const ReplyView = memo(function ReplyView({kind, source, codeExample, widgetTitle, copyLabel, onReadyChange}: Props) {
  const [preview, setPreview] = useState(!codeExample);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState('');
  const [error, setError] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const channel = useRef<MessagePort>();
  const snapshot = useRef<(svg?: string) => void>();
  const liveSource = useRef(source);
  const readiness = useRef(onReadyChange);
  readiness.current = onReadyChange;
  liveSource.current = source;
  const frameSource = widgetTitle ? undefined : source;
  const limit = source.length > MAX_VIEW_LENGTH || /^\[…\]$/m.test(source);
  useEffect(() => {
    if (!preview || limit || !host.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, {rootMargin:'160px'});
    observer.observe(host.current);
    return () => observer.disconnect();
  },[preview,limit]);

  useEffect(() => {
    const node = host.current;
    if (!visible || !preview || !node || limit) return;
    setReady(''); setError(''); readiness.current?.(false);
    let live = true;
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.title = kind === 'vega-lite' ? 'Chart from this reply' : 'View from this reply';
    const {port1,port2} = new MessageChannel();
    channel.current = port1;
    const fail = (message: string) => { live = false; frame.remove(); port1.close(); setError(message); readiness.current?.(false); };
    const timeout = window.setTimeout(() => fail('The preview took too long to open.'),15000);
    port1.onmessage = event => {
      if (!live) return;
      const m = event.data;
      if (m?.type === 'size' && Number.isFinite(m.height)) frame.style.height = Math.min(widgetTitle ? 1200 : 680,Math.max(36,m.height+2))+'px';
      if (m?.type === 'snapshot') snapshot.current?.(typeof m.svg === 'string' && m.svg.length <= 2_000_000 ? m.svg : undefined);
      if (m?.type === 'ready') {
        clearTimeout(timeout);
        frame.title = String(widgetTitle || m.title || frame.title).slice(0,160);
        setError(''); setReady(frame.title); readiness.current?.(true);
      } else if (m?.type === 'error') { clearTimeout(timeout); fail(String(m.message).slice(0,180)); }
    };
    frame.onload = () => { if (live) frame.contentWindow?.postMessage({type:'show',kind,source:liveSource.current,widget:!!widgetTitle,palette:previewPalette(node)},'*',[port2]); };
    void loadPreviewRuntime(kind).then(bundle => {
      if (!live) return;
      frame.srcdoc = previewFrameDocument(bundle);
      node.append(frame);
    }).catch(() => { if (live) {clearTimeout(timeout); fail('The local preview renderer could not be loaded.');} });
    const theme = new MutationObserver(() => port1.postMessage({type:'theme',palette:previewPalette(node)}));
    theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-scheme','data-glass','data-sky']});
    return () => {
      live = false; clearTimeout(timeout); theme.disconnect(); snapshot.current?.(); frame.onload = null;
      port1.close(); port2.close(); channel.current = undefined; frame.remove();
    };
  },[visible,preview,kind,frameSource,limit,widgetTitle]);

  useEffect(() => {
    if (widgetTitle && ready) channel.current?.postMessage({type:'update',source});
  },[widgetTitle,source,ready]);

  async function copyChart() {
    const svg = await new Promise<string>((resolve,reject) => {
      const timer = window.setTimeout(() => snapshot.current?.(),5000);
      snapshot.current = result => {
        clearTimeout(timer); snapshot.current = undefined;
        if (result) resolve(result); else reject(Error('The chart could not be copied.'));
      };
      channel.current?.postMessage({type:'snapshot'});
    });
    return renderVectorSnapshot(svg,widgetTitle || ready,host.current?.clientWidth ?? 500);
  }
  if (!preview) return <div className="reply-view-example"><pre className="reply-code"><code>{source}</code></pre>
    {!limit && <button className="btn small" onClick={() => setPreview(true)}>{kind === 'html-preview' ? 'Preview HTML' : 'Preview chart'}</button>}</div>;
  const problem = limit ? 'The source is clipped or too large for a preview.' : error;
  const type = kind === 'vega-lite' ? 'Chart' : 'View';
  return <figure className="reply-view" aria-label={ready || type+' preview'}>
    <div hidden={!!problem} className="reply-view-host" ref={host}/>
    {problem ? <><figcaption>{problem}</figcaption>{!widgetTitle && <pre><code>{source}</code></pre>}</>
      : <>{!ready && <div className="muted small" role="status">Preparing {type.toLowerCase()}…</div>}
        <div className="snapshot-heading">{!widgetTitle && <details><summary>{type} source</summary><pre><code>{source}</code></pre></details>}
        {ready && (widgetTitle || kind === 'vega-lite') && <CopyImage title={ready} capture={copyChart} label={copyLabel}/>}</div></>}
  </figure>;
});
