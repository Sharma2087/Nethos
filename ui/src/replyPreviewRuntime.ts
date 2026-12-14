// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// The parent supplies one reply on a private port after this opaque frame loads.
import type { View } from 'vega';
import { MAX_VIEW_LENGTH, type ReplyPalette } from './replyVisual';

function setTheme(p: ReplyPalette) {
  document.documentElement.style.colorScheme = p.dark ? 'dark' : 'light';
  for (const key of ['ink','muted','surface','line','accent'] as const) document.documentElement.style.setProperty('--'+key,p[key]);
}

type PreviewView = Pick<View, 'resize' | 'toSVG' | 'finalize'>;
type Preview = {title: string; update?: (source:string) => void | Promise<void>; view?: PreviewView; snapshot?: () => Promise<string>};

export function startPreview(render: (root: HTMLElement, source: string, widget:boolean) => Preview | Promise<Preview>) {
  function receive(event: MessageEvent) {
    if (event.source !== parent || event.data?.type !== 'show' || !event.ports[0]) return;
    window.removeEventListener('message', receive);
    const port = event.ports[0];
    const root = document.createElement('main');
    document.body.append(root);
    let view: PreviewView | undefined;
    let capture: Preview['snapshot'];
    let update: Preview['update'];
    let lastSource = event.data.source;
    let lastWidth = 0;
    let lastHeight = 0;
    let palette: ReplyPalette = event.data.palette;
    setTheme(palette);

    function size() {
      const h = Math.ceil(root.getBoundingClientRect().height);
      if (h !== lastHeight) { lastHeight = h; port.postMessage({type:'size',height:h}); }
    }
    port.onmessage = async ({data}) => {
      if (data.type === 'theme') { palette = data.palette; setTheme(palette); return; }
      if (data.type === 'update' && update && lastSource !== data.source && typeof data.source === 'string' && data.source.length <= MAX_VIEW_LENGTH) {
        try { lastSource=data.source; await update(data.source); size(); }
        catch { port.postMessage({type:'error',message:'This layout could not display the updated data.'}); }
        return;
      }
      if (data.type !== 'snapshot' || (!view && !capture)) return;
      try {
        const svg = (await (capture ? capture() : view!.toSVG())).replace(/var\(--(ink|muted|line|surface|accent)\)/g,(_,k:keyof Omit<ReplyPalette,'dark'>) => palette[k]);
        port.postMessage({type:'snapshot',svg:svg.length<=2_000_000 ? svg : undefined});
      } catch { port.postMessage({type:'snapshot'}); }
    };
    async function show() {
      const source = event.data.source;
      if (typeof source !== 'string' || source.length > MAX_VIEW_LENGTH) throw Error('This view is too large to preview.');
      return render(root, source, event.data.widget === true);
    }
    void show().then(result => {
      view = result.view; capture = result.snapshot; update = result.update;
      const title = result.title;
      size();
      port.postMessage({type:'ready',title:title.slice(0,160)});
      new ResizeObserver(() => {
        if (view && root.clientWidth !== lastWidth) {
          lastWidth = root.clientWidth;
          void view.resize().runAsync().then(size, () => {});
        }
        size();
      }).observe(root);
    }).catch((reason: unknown) => {
      view?.finalize();
      root.replaceChildren();
      const message = reason instanceof Error && /^(This |Use |Charts use)/.test(reason.message) ? reason.message : 'The preview could not read this format.';
      port.postMessage({type:'error',message});
    });
  }
  window.addEventListener('message', receive);
}
