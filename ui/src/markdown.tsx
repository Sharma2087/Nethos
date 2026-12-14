// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createContext, memo, useContext, useId } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ReplyImage, ReplyImageScope, localImagePath, type ImageScope } from './views/ReplyImage';
import { ReplyView } from './views/ReplyView';
import { replyViewKind } from './replyVisual';
import { Diagram } from './views/Diagram';

const plugins = [remarkGfm];
const webLink = (value?: string) => /^https?:\/\//i.test(value ?? '');
const raster = (value?: string) => !!value && value.length <= 2_800_000 && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value);
const LinkedContent = createContext(false);
const ReplyText = createContext('');
const Streaming = createContext(false);
export type ThreadLink = (ref: string) => { title: string; open: () => void } | undefined;
const ThreadLinks = createContext<ThreadLink | undefined>(undefined);
const CodeBlock: NonNullable<Components['pre']> = ({ node, children }) => {
  const text = useContext(ReplyText);
  const streaming = useContext(Streaming);
  const code = node?.children[0];
  if (code?.type === 'element' && code.tagName === 'code') {
    const language = String(code.properties.className ?? '').replace(/^language-/, '').toLowerCase();
    const source = code.children.map(child => child.type === 'text' ? child.value : '').join('').trimEnd();
    const kind = replyViewKind(language,source);
    if (kind || language === 'mermaid' || language === 'svg') {
      const block = text.slice(node?.position?.start.offset, node?.position?.end.offset);
      const fence = /^\s*(`{3,}|~{3,})/.exec(block)?.[1];
      // Streaming replies and clipped transcripts can end inside a diagram.
      if (fence && new RegExp('\\n {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*$').test(block))
        return kind ? <ReplyView key={language+source} kind={kind} source={source} codeExample={language === 'html' || language === 'json'}/>
          : <Diagram kind={language === 'svg' ? 'svg' : 'mermaid'} source={source}/>;
      if (fence && streaming && language !== 'html') return <div role="status" className="muted small">Receiving visual…</div>;
    }
  }
  return <pre className="reply-code">{children}</pre>;
};

const components: Components = {
  pre: CodeBlock,
  a: function Link({ href, children }) {
    const resolve = useContext(ThreadLinks);
    if (href?.startsWith('#home-thread-')) {
      const target = resolve?.(href.slice(1));
      return target ? <button className="home-thread-link" title={target.title} aria-label={`Open thread · ${target.title}`} onClick={target.open}>Open thread →</button> : <span>{children}</span>;
    }
    const path = localImagePath(href);
    const label = <LinkedContent.Provider value={true}>{children}</LinkedContent.Provider>;
    if (path) return <ReplyImage path={path}>{label}</ReplyImage>;
    if (webLink(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{label}</a>;
    return href?.startsWith('#') ? <a href={href}>{label}</a> : <span>{children}</span>;
  },
  img: function Image({ src, alt }) {
    const linked = useContext(LinkedContent);
    if (raster(src)) return <img src={src} alt={alt || 'Embedded image'} loading="lazy" />;
    if (linked) return <span>{alt || 'Image'}</span>;
    const path = localImagePath(src);
    if (path) return <ReplyImage path={path}>{alt || 'Project image'}</ReplyImage>;
    return webLink(src) ? <a href={src} target="_blank" rel="noopener noreferrer">{alt || 'Open image'} ↗</a>
      : <span>{alt || 'Image'} (available in the original chat)</span>;
  },
  table: ({ children }) => <div className="reply-table" role="region" aria-label="Answer table" tabIndex={0}><table>{children}</table></div>,
};

export const Markdown = memo(function Markdown({ text, scope, threadLink, streaming = false }: { text: string; streaming?: boolean; scope?: ImageScope; threadLink?: ThreadLink }) {
  const prefix = useId().replace(/:/g, '');
  return <Streaming.Provider value={streaming}><ThreadLinks.Provider value={threadLink}><ReplyText.Provider value={text}><ReplyImageScope.Provider value={scope}><div className="reply-markdown"><ReactMarkdown remarkPlugins={plugins}
    remarkRehypeOptions={{ clobberPrefix: 'answer-' + prefix + '-' }}
    urlTransform={(url, key) => webLink(url) || localImagePath(url) || (key === 'href' && url.startsWith('#')) || (key === 'src' && raster(url)) ? url : ''}
    components={components}>{text}</ReactMarkdown></div></ReplyImageScope.Provider></ReplyText.Provider></ThreadLinks.Provider></Streaming.Provider>;
});
