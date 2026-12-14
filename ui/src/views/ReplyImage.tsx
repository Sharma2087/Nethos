// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export interface ImageScope { project: string; thread?: string }
export const ReplyImageScope = createContext<ImageScope | undefined>(undefined);

export function localImagePath(value?: string): string | undefined {
  if (!value || value.length > 4096 || value.startsWith('//')) return;
  try {
    if (/^file:\/\/\//i.test(value)) value = new URL(value).pathname;
    if (/^[a-z][a-z\d+.-]*:/i.test(value)) return;
    const decoded = decodeURIComponent(value);
    if (!decoded.startsWith('//') && !/[\x00-\x1f]/.test(decoded) && /\.(?:png|jpe?g|gif|webp)$/i.test(decoded)) return decoded;
  } catch { /* Invalid paths stay as text. */ }
}

export function ReplyImage({ path, children }: { path: string; children: ReactNode }) {
  const scope = useContext(ReplyImageScope);
  if (!scope) return <span title={path}>{children} (open in the original chat)</span>;
  return <ProjectImage key={JSON.stringify([scope.project, scope.thread, path])} {...scope} path={path}>{children}</ProjectImage>;
}

function ProjectImage({ project, thread, path, children }: ImageScope & { path: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    let url: string | undefined;
    void (async () => {
      const { TOKEN } = await import('../api');
      const reply = await fetch('/api/project/image', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nethos-token': TOKEN },
        body: JSON.stringify({ project, thread, path }), signal: abort.signal });
      if (!reply.ok) throw new Error(reply.status === 404 ? 'Image unavailable in this project (6 MB limit).' : 'Could not read this image.');
      const data = await reply.blob();
      if (abort.signal.aborted) return;
      url = URL.createObjectURL(data);
      setImage(url);
    })().catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url); };
  }, [open, project, thread, path]);
  return <span className="reply-local-image">
    <button className="link-quiet" aria-expanded={open} title={path} onClick={() => { setImage(''); setError(''); setOpen(!open); }}>
      {open ? 'Hide image' : 'View image'} · {children}</button>
    {open && (error ? <span role="status">{error}</span> : image ? <img src={image} alt={typeof children === 'string' ? children : path.split('/').pop()} onError={() => setError('This image could not be displayed.')} />
      : <span role="status">Reading image…</span>)}
  </span>;
}
