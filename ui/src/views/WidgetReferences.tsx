// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../icons';
import './widget-references.css';

/** In-memory inputs for a single design request. Never part of a widget definition. */
export type DesignReferences = { references?: string[]; designNotes?: string };
const imageLimit = 3;
const noteLimit = 2000;
const byteLimit = 512 * 1024;

async function screenshot(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024)
    throw Error('Choose PNG, JPEG or WebP images up to 16 MB each.');
  const image = await createImageBitmap(file).catch(() => { throw Error('Could not read that screenshot. Try another image.'); });
  const canvas = document.createElement('canvas');
  try {
    // Draw only the image pixels. Never upload the original file, path or metadata.
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Cannot prepare screenshots in this window.');
    for (const size of [1600, 1200, 900]) {
      const ratio = Math.min(1, size / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      // Prefer crisp lossless text when it fits. Bound the request even for noisy images.
      for (const quality of size === 1600 ? [1, .88, .72] : [.8, .65]) {
        const blob = await new Promise<Blob | null>(resolve =>
          canvas.toBlob(resolve, quality === 1 ? 'image/png' : 'image/jpeg', quality));
        if (blob && blob.size <= byteLimit) {
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(Error('Could not prepare this screenshot.'));
            reader.readAsDataURL(blob);
          });
        }
      }
    }
    throw Error('Crop this screenshot to the part of the design you want to use.');
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}

export async function addReferences(previous: DesignReferences, files: File[], notes: boolean): Promise<DesignReferences> {
  if (notes) {
    const file = files[0];
    if (!/\.(txt|md)$/i.test(file.name) || file.size > 8192)
      throw Error('Choose a short .md or .txt file, or paste the relevant design notes.');
    const text = (await file.text()).trim();
    if (!text || /[\u0000\uFFFD]/.test(text)) throw Error('Choose a plain text file with design notes.');
    const designNotes = [previous.designNotes, text].filter(Boolean).join('\n\n');
    if (designNotes.length > noteLimit) throw Error('Paste the relevant notes to stay within 2,000 characters.');
    return {...previous, designNotes};
  }
  const references = [...(previous.references ?? [])];
  if (files.length + references.length > imageLimit) throw Error('Choose up to three screenshots in total.');
  for (const file of files) references.push(await screenshot(file));
  return {...previous, references};
}

export function WidgetReferences({value, onChange, disabled, onProcessing, designer}: {
  value: DesignReferences;
  onChange: (value: DesignReferences) => void;
  disabled: boolean;
  onProcessing: (active: boolean) => void;
  designer: string;
}) {
  const id = useId();
  const images = useRef<HTMLInputElement>(null);
  const notes = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const {references = [], designNotes = ''} = value;
  const count = references.length;
  const summary = [count ? count + (count === 1 ? ' image' : ' images') : '', designNotes.trim() ? 'notes' : ''].filter(Boolean);
  useEffect(() => () => {
    if (pending.current) { pending.current = false; onProcessing(false); }
  }, []);

  async function select(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || pending.current || disabled) return;
    pending.current = true;
    setLoading(true);
    onProcessing(true);
    setError('');
    try {
      const next = await addReferences(value, files, input === notes.current);
      if (pending.current) onChange(next);
    } catch (e) {
      if (pending.current) setError((e as Error).message);
    } finally {
      if (pending.current) { pending.current = false; setLoading(false); onProcessing(false); }
    }
  }
  return <details className="wm-references">
    <summary>Design references{summary.length > 0 && <span> · {summary.join(' + ')}</span>}</summary>
    <fieldset disabled={disabled || loading} aria-label="Style guidance">
      <p>{designer} receives these references when you request a preview or change. They guide the layout for this request only.</p>
      <div className="wm-ref-files">
        <input ref={images} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={e => void select(e.currentTarget)}/>
        <button type="button" className="btn small" disabled={count >= imageLimit} onClick={() => images.current?.click()}>
          <Icon name="image"/> Add screenshots
        </button>
        <span role="status">{loading ? 'Preparing…' : count + ' of ' + imageLimit}</span>
      </div>
      {count > 0 && <div className="wm-ref-thumbs">
        {references.map((src,i) => <button type="button" key={i} aria-label={'Remove screenshot ' + (i+1)}
          title={'Remove screenshot ' + (i+1)} onClick={() => {
            const remaining = references.filter((_,index) => i !== index);
            onChange({...value, references: remaining.length ? remaining : undefined});
            setError('');
          }}>
          <img src={src} alt=""/><Icon name="close"/>
        </button>)}
      </div>}
      <div className="wm-ref-files">
        <label htmlFor={id}>Style notes</label>
        <input ref={notes} type="file" hidden accept=".md,.txt" onChange={e => void select(e.currentTarget)}/>
        <button type="button" className="btn ghost small" onClick={() => notes.current?.click()}>Import .md or .txt</button>
      </div>
      <textarea id={id} className="field" rows={2} maxLength={noteLimit} value={designNotes}
        placeholder="Use a compact chart with labels on the left"
        onChange={e => { onChange({...value,designNotes:e.target.value || undefined}); setError(''); }}/>
      {designNotes.length > 1600 && <span>{designNotes.length.toLocaleString()} / 2,000</span>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </details>;
}
