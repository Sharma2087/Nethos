// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Session } from '../api';
import { toolLabel } from '../bits';
import { ago } from '../format';
import { Icon } from '../icons';
import { BrandMark } from '../BrandMark';

type Choice = { project: string; provider: string; model: string };
const setting = (project: string) => 'nethos:thread-lines:' + project;
export function useThreadLines(project?: string) {
  const [choice, setChoice] = useState<Choice>();
  const [prompt, setPrompt] = useState(false);
  const [enabled, enable] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    enable(false); setPrompt(false); setChoice(undefined); setFailed(false);
    if (!project) return;
    let active = true;
    api.settings().then(({settings: {agent}}) => {
      if (!active) return;
      const next = { project, provider: agent.provider, model: agent.quickModel };
      setChoice(next);
      try { enable(localStorage.getItem(setting(project)) === JSON.stringify(next)); } catch { /* window only */ }
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [project]);
  const change = (value: boolean) => {
    if (!project || !choice) return;
    try {
      if (value) localStorage.setItem(setting(project), JSON.stringify(choice));
      else localStorage.removeItem(setting(project));
    } catch { /* window only */ }
    enable(value); setPrompt(false);
  };
  const provider = choice?.provider === 'codex-cli' ? 'Codex' : choice?.provider === 'claude-cli' ? 'Claude Code' :
    choice?.provider === 'anthropic-api' ? 'Anthropic' : choice?.provider;
  return {
    active: enabled && choice?.project === project ? choice : undefined,
    button: project && <button className="line-toggle" type="button" aria-pressed={enabled} aria-expanded={prompt}
      onClick={() => enabled ? change(false) : setPrompt(!prompt)}>{enabled ? '✓ Summaries on' : 'Quick summaries'}</button>,
    notice: prompt && <div className="line-notice">
      <span>{failed || (choice && !provider) ? 'Choose a quick model in Settings.' : !choice ? 'Checking model…' :
        <>Summarize visible threads in this project with {provider}{choice.provider !== 'codex-cli' && choice.model ? ' · ' + choice.model : ''}? Recent requests and replies go to this provider. Summaries are cached locally. Model usage may count toward your plan.</>}</span>
      {provider && <button className="btn small" onClick={() => change(true)}>Enable</button>}
      <button className="link-quiet" onClick={() => setPrompt(false)}>Cancel</button>
    </div>,
  };
}

/** Observe only mounted rows. Debounce scrolling and rescans, and never let a
 * delayed response for an old exchange overwrite a newer line. */
export function ThreadLine({ choice, session, children }: { choice?: Choice; session: Session; children?: ReactNode }) {
  const el = useRef<HTMLSpanElement>(null);
  const [line, update] = useState<{key:string; line:string}>();
  const key = JSON.stringify([choice, session.id, session.updatedAt]);
  const ready = line?.key === key ? line.line : undefined;
  useEffect(() => {
    if (!choice || !el.current || ready !== undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const observer = new IntersectionObserver(([row]) => {
      clearTimeout(timer);
      if (row.isIntersecting) timer = setTimeout(() => {
        observer.disconnect();
        api.threadSummary({ ...choice, thread: session.id, updatedAt: session.updatedAt }, controller.signal)
          .then(({line}) => { if (!controller.signal.aborted) update({key, line}); },
            () => { if (!controller.signal.aborted) update({key, line:''}); });
      }, 500);
    });
    observer.observe(el.current);
    return () => { clearTimeout(timer); observer.disconnect(); controller.abort(); };
  }, [key, choice, session.id, session.updatedAt, ready]);
  if (!choice) return <>{children}</>;
  return <span ref={el} className="activity-context" aria-busy={ready === undefined} title={ready ? 'Quick summary · ' + ready : ready === '' ? 'Quick summary unavailable. Showing local context when available.' : undefined}>
    {ready || (ready === undefined ? 'Summarizing…' : children || 'Summary unavailable')}
  </span>;
}

type GroupProps = {
  title: string; items: Session[]; tree: Map<string, Session[]>; open: (id: string) => void; choice?: Choice;
  initialOpen?: boolean;
  statuses?: ReadonlyMap<string, { status: { kind: string; label: string } }>;
};
export function AgentGroup({title, items, tree, open, choice, initialOpen, statuses}: GroupProps) {
  const [shown, show] = useState(!!initialOpen);
  const [limit, setLimit] = useState(8);
  return <div className="agent-group">
    <button type="button" className="agent-trigger" aria-expanded={shown} onClick={() => show(!shown)}>
      <Icon name={shown ? 'chevronDown' : 'chevronRight'} size={14}/>{title}<span>{items.length.toLocaleString()}</span>
    </button>
    {shown && items.slice(0,limit).map(s => {
      const child = tree.get(s.id);
      const status = statuses?.get(s.id)?.status;
      const activity = status && (status.kind === 'running' || status.kind === 'paused') ? status.label : undefined;
      return <div key={s.id} className="agent-item">
        <button type="button" className="agent-link" onClick={() => open(s.id)} title={[s.title, s.branch, toolLabel(s.tool), s.id].filter(Boolean).join(' · ')}>
          <BrandMark name={s.tool} size={15}/>
          <span><strong>{s.title || toolLabel(s.tool)}</strong>
            <ThreadLine session={s} choice={choice}>{s.lastPrompt && s.lastPrompt !== s.title && <span className="activity-context">{s.lastPrompt}</span>}</ThreadLine>
          </span>
          <code>{activity ?? (s.branch || s.id.slice(-8))}</code>
          <time title={new Date(s.updatedAt).toLocaleString()}>{ago(s.updatedAt)}</time><Icon name="arrowUpRight" size={14}/>
        </button>
        {child && <AgentGroup title="Subthreads" items={child} tree={tree} open={open} choice={choice} statuses={statuses}/>}
      </div>;
    })}
    {shown && limit < items.length && <button className="activity-more" onClick={() => setLimit(limit + 12)}>Show more ({items.length - limit})</button>}
  </div>;
}
