// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// A single locally bundled renderer is loaded on the first visible diagram. Its opaque origin
// has no access to the app, its window token or storage. Each job owns its own message port.
const bootstrap = `
const nonce = document.currentScript.nonce;
addEventListener('message', async event => {
  if (event.source !== parent) return;
  if (event.data?.type === 'install' && typeof mermaid === 'undefined') {
    const script = document.createElement('script');
    script.nonce = nonce;
    script.textContent = event.data.bundle;
    document.head.append(script);
    script.remove();
    return;
  }
  if (!event.ports[0]) return;
  const port = event.ports[0];
  try {
    const { source, dark } = event.data;
    const ink = dark ? '#edf0f6' : '#222937';
    const panel = dark ? '#1b1e25' : '#f7f8fb';
    const accent = dark ? '#a1afff' : '#485fba';
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', maxTextSize: 20000, maxEdges: 300, suppressErrorRendering: true, htmlLabels: false,
      theme: 'base', themeVariables: { darkMode: dark, fontFamily: 'system-ui, sans-serif', fontSize: '14px',
        primaryColor: dark ? '#30374f' : '#e9edff', primaryTextColor: ink, primaryBorderColor: accent, lineColor: accent, background: panel,
        pieTitleTextColor: ink, pieLegendTextColor: ink, pieSectionTextColor: '#182137', pieStrokeColor: panel,
        pie1: '#93a2f6', pie2: '#64c8ab', pie3: '#edb37b', pie4: '#dca2c4', pie5: '#77bde5',
        xyChart: { backgroundColor: panel, titleColor: ink, xAxisLabelColor: ink, yAxisLabelColor: ink, xAxisTitleColor: ink, yAxisTitleColor: ink,
          xAxisLineColor: ink, yAxisLineColor: ink, plotColorPalette: accent + ', #52ad90, #d99561' } } });
    const { svg } = await mermaid.render('reply-diagram', source);
    port.postMessage(svg.length <= 2000000 ? svg : null);
  } catch { port.postMessage(null); }
  finally { port.close(); document.body.replaceChildren(); }
});`;

let frame: HTMLIFrameElement | undefined;
let ready: Promise<void> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let idle: ReturnType<typeof setTimeout>;

function reset() {
  frame?.remove();
  frame = undefined;
  ready = undefined;
}

function renderer() {
  if (!frame) {
    const node = document.createElement('iframe');
    node.sandbox.add('allow-scripts');
    node.setAttribute('aria-hidden', 'true');
    node.tabIndex = -1;
    node.className = 'diagram-renderer';
    node.referrerPolicy = 'no-referrer';
    const nonce = crypto.randomUUID();
    const asset = new URL('../../node_modules/mermaid/dist/mermaid.min.js', import.meta.url).href;
    const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`;
    const loaded = new Promise<void>(resolve => { node.onload = () => resolve(); });
    // An opaque frame cannot fetch a loopback script in newer Chromium. The app reads its
    // own fixed asset and sends it once, before any diagram jobs on the same message queue.
    const bundle = fetch(asset, { credentials: 'omit', redirect: 'error' }).then(response => {
      if (!response.ok) throw new Error('Diagram renderer unavailable');
      return response.text();
    });
    ready = Promise.all([loaded, bundle]).then(([, source]) => {
      if (frame === node) node.contentWindow?.postMessage({ type: 'install', bundle: source }, '*');
    });
    node.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><body><script nonce="${nonce}">${bootstrap}</script></body>`;
    document.body.append(node);
    frame = node;
  }
  return { frame, ready: ready! };
}

export function renderDiagram(source: string, dark: boolean, signal: AbortSignal): Promise<string | undefined> {
  const job = queue.then(() => new Promise<string | undefined>(resolve => {
    if (signal.aborted) { resolve(undefined); return; }
    clearTimeout(idle);
    const { frame: node, ready: loaded } = renderer();
    const channel = new MessageChannel();
    let settled = false;
    const finish = (value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      channel.port1.close();
      channel.port2.close();
      idle = setTimeout(reset, 30_000);
      resolve(value);
    };
    const cancel = () => { reset(); finish(); };
    const timeout = setTimeout(cancel, 8000);
    signal.addEventListener('abort', cancel, { once: true });
    channel.port1.onmessage = e => finish(typeof e.data === 'string' ? e.data : undefined);
    void loaded.then(() => {
      if (!settled) node.contentWindow?.postMessage({ source, dark }, '*', [channel.port2]);
    }).catch(() => { if (!settled) cancel(); });
  }));
  queue = job.catch(() => undefined);
  return job;
}
