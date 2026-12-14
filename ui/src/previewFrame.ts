// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ReplyPalette, ReplyViewKind } from './replyVisual';

const runtimes = new Map<ReplyViewKind, Promise<string>>();
export function loadPreviewRuntime(kind: ReplyViewKind) {
  const cached = runtimes.get(kind);
  if (cached) return cached;
  const asset = kind === 'html-preview' ? 'reply-html.js' : 'reply-chart.js';
  const ready = fetch(new URL('assets/'+asset, document.baseURI), {credentials:'omit',redirect:'error'})
    .then(async response => {
      if (!response.ok || !response.headers.get('content-type')?.includes('javascript')) throw Error('Preview unavailable');
      return response.text();
    }).catch(error => { runtimes.delete(kind); throw error; });
  runtimes.set(kind, ready);
  return ready;
}

export function previewPalette(node: HTMLElement): ReplyPalette {
  const s = getComputedStyle(node);
  const token = (key:string) => s.getPropertyValue(key).trim();
  return {dark:document.documentElement.dataset.scheme === 'dark',ink:token('--ink'),muted:token('--ink-2'),
    surface:token('--panel'),line:token('--line'),accent:token('--accent')};
}

// Only the locally bundled runtime goes into this document. Answer content arrives later
// as data on a dedicated message port. No origin, storage or app capabilities are granted.
export function previewFrameDocument(bundle: string) {
  const nonce = crypto.randomUUID();
  const policy = "default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+
    '<style>*{box-sizing:border-box}html,body{margin:0}body{font:14px/1.5 system-ui,sans-serif;color:var(--ink);overflow-wrap:anywhere}main{display:flow-root;min-width:0}article{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 16px}section+section,article+article{margin-block-start:8px}h1,h2,h3,h4,p,dl,ul,ol{margin:.45em 0}h1{font-size:1.35em}h2{font-size:1.15em}h3{font-size:1.05em}small,dt,figcaption{color:var(--muted)}dd{margin-inline-start:0}summary{cursor:pointer}details{padding-block:5px}table{border-collapse:collapse;width:100%}td,th{text-align:start;padding:6px 9px;border-bottom:1px solid var(--line)}input,select,meter,progress{accent-color:var(--accent);font:inherit}select{color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:5px;padding:3px}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.vega-bindings{display:flex;flex-wrap:wrap;gap:8px 16px}.vega-bind{padding:3px}.vega-bind-name{margin-inline-end:6px}</style>'+
    '<body><script nonce="'+nonce+'">'+bundle.replace(/<\/script/gi,'<\\/script')+'<\/script></body>';
}
