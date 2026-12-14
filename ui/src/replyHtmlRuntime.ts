// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { startPreview } from './replyPreviewRuntime';

const htmlTags = new Set(('article section aside header footer main nav div span p h1 h2 h3 h4 h5 h6 strong b em i small code pre blockquote hr br ul ol li dl dt dd time figure figcaption table thead tbody tfoot tr th td caption colgroup col details summary meter progress label input select option style mark sub sup kbd').split(' '));
const htmlAttrs = new Set('class id style title role aria-label aria-live aria-labelledby aria-describedby open name for value max min low high optimum step colspan rowspan scope checked selected type'.split(' '));

function htmlView(root: HTMLElement, source: string) {
  const template = document.createElement('template');
  template.innerHTML = source;
  // Never adopt the original nodes or copy attributes provisionally. In particular the
  // frame receives no navigable links, embedded documents, executable code or event handlers.
  const error = 'This view needs unsupported content. Use self-contained HTML, CSS and native controls.';
  const title = template.content.querySelector('title,h1,h2,h3,caption')?.textContent?.trim();
  let count = 0;
  function copy(node: Node, parent: Node, depth: number) {
    if (++count > 1400 || depth > 40) throw Error('This view is too large to preview.');
    if (node.nodeType === Node.TEXT_NODE) { parent.appendChild(document.createTextNode(node.textContent || '')); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const from = node as Element;
    const tag = from.localName;
    if (tag === 'title' || tag === 'meta' && !from.hasAttribute('http-equiv')) return;
    if (!htmlTags.has(tag) || from.namespaceURI !== 'http://www.w3.org/1999/xhtml') throw Error(error);
    if (tag === 'input' && !['radio','checkbox','range'].includes(from.getAttribute('type') || '')) throw Error(error);
    if (tag === 'style' && /@import|url\s*\(/i.test(from.textContent ?? '')) throw Error(error);
    const el = document.createElement(tag);
    for (const {name,value} of Array.from(from.attributes)) {
      if (name.startsWith('on') || name === 'style' && /url\s*\(/i.test(value)) throw Error(error);
      if (htmlAttrs.has(name)) el.setAttribute(name,value);
    }
    for (const child of Array.from(from.childNodes)) copy(child,el,depth+1);
    parent.appendChild(el);
  }
  const fragment = document.createDocumentFragment();
  for (const child of Array.from(template.content.childNodes)) copy(child,fragment,0);
  if (!(fragment.textContent || '').trim() || !fragment.querySelector(':not(style)')) throw Error('This document has no visible view.');
  root.replaceChildren(fragment);
  return title || 'Reply view';
}

startPreview((root, source) => ({
  title:htmlView(root, source),
  update(next) {
    // Rows may reorder on a refresh. Restore a control only when its identity is unique.
    const controls = () => Array.from(root.querySelectorAll<HTMLDetailsElement | HTMLInputElement | HTMLSelectElement>('details,input,select'));
    const keyed = () => {
      const map = new Map<string, ReturnType<typeof controls>[number] | null>();
      for (const el of controls()) {
        const key = el.tagName+' '+(el.id || (el instanceof HTMLDetailsElement ? el.querySelector('summary')?.textContent :
          el.getAttribute('name')+(el instanceof HTMLInputElement && el.type==='radio' ? el.value : '')));
        map.set(key,map.has(key) ? null : el);
      }
      return map;
    };
    const before = keyed(), focused=document.activeElement;
    htmlView(root,next);
    for (const [key,el] of keyed()) {
      const prev = before.get(key);
      if (el instanceof HTMLDetailsElement && prev instanceof HTMLDetailsElement) el.open=prev.open;
      if (el instanceof HTMLInputElement && prev instanceof HTMLInputElement) {
        if (el.type===prev.type && ['radio','checkbox'].includes(el.type)) el.checked=prev.checked;
        if (el.type==='range' && prev.type==='range') el.value=prev.value;
      }
      if (el instanceof HTMLSelectElement && prev instanceof HTMLSelectElement && Array.from(el.options).some(o=>o.value===prev.value)) el.value=prev.value;
      if (el && prev && (prev===focused || prev instanceof HTMLDetailsElement && prev.querySelector('summary')===focused))
        (el instanceof HTMLDetailsElement ? el.querySelector('summary') : el)?.focus({preventScroll:true});
    }
  },
  async snapshot() {
    const {toSvg} = await import('html-to-image');
    const uri = await toSvg(root,{skipFonts:true,backgroundColor:getComputedStyle(document.documentElement).getPropertyValue('--surface')});
    return decodeURIComponent(uri.slice(uri.indexOf(',')+1));
  },
}));
