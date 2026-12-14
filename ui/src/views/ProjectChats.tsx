// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { StatusChip, useStatusClock } from '../StatusChip';
import { useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import type { Session, ThreadView } from '../api';
import { toolColor, toolLabel } from '../bits';
import { since } from '../format';
import { Icon } from '../icons';
import { projectSessions } from '../projectSessions';
import { ThreadDrawer } from './ThreadDrawer';
import './project-chats.css';

type Props = Pick<ComponentProps<typeof ThreadDrawer>, 'projects' | 'askAbout' | 'stamp' | 'notify' | 'openBranch'> & {
  sessions: Session[];
  threads: ThreadView[];
  selected?: string;
  select: (id?: string) => void;
  openOriginal: (id: string) => void;
};

const groups = ['Needs you', 'Working', 'Recent'] as const;

export function ProjectChats({ sessions, threads, selected, select, openOriginal, ...reader }: Props) {
  const [query, setQuery] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const list = useRef<HTMLElement>(null);
  const clock = useStatusClock();
  const rows = useMemo(() => projectSessions(sessions, threads, query), [sessions, threads, query, clock]);
  const waiting = rows.filter(row => row.group === 'Needs you');
  const next = query.trim() ? rows[0] : waiting[0] ?? rows[0];
  const current = sessions.find(s => s.id === selected && !s.closed);
  const close = () => {
    select(undefined);
    requestAnimationFrame(() => {
      const button = list.current?.querySelector<HTMLButtonElement>('[data-session="' + CSS.escape(selected ?? '') + '"]');
      (button ?? list.current?.querySelector('input'))?.focus();
    });
  };
  return <div className={'project-chats' + (current ? ' has-chat' : '')}>
    <nav className="chat-list" aria-label="Project chats" ref={list}>
      <label className="chat-search"><Icon name="search" size={16} /><input type="search" placeholder="Find a chat…" aria-label="Search by chat, tool, branch or client" value={query} onChange={e => { setQuery(e.target.value); setLimits({}); }} /></label>
      <div className="chat-rows">{groups.map(group => {
        const matches = rows.filter(row => row.group === group);
        if (!matches.length) return null;
        const limit = limits[group] ?? 12;
        return <section key={group}><h3>{group}<span>{matches.length}</span></h3>
          {matches.slice(0, limit).map(({ session, client, location, disambiguation }) =>
            <button type="button" className="chat-row" data-session={session.id} key={session.id} title={[session.title, session.cwd, session.id].join(' · ')}
              aria-current={session.id === current?.id ? 'true' : undefined} onClick={() => select(session.id)}>
              <strong>{session.title || 'Untitled chat'}</strong>
              <span className="chat-row-context"><i style={{ background: toolColor(session.tool) }} />{toolLabel(session.tool)}{client ? ' · ' + client : ''}</span>
              <span className="chat-row-location" title={location || session.cwd}><StatusChip status={session.status} /> {location || (session.updatedAt ? since(session.updatedAt) : '')}{disambiguation && ' · ' + disambiguation}</span>
            </button>)}
          {matches.length > limit && <button className="link-quiet chat-more" onClick={() => setLimits(prev => ({ ...prev, [group]: limit + 24 }))}>Show more {group === 'Recent' ? 'recent chats' : 'chats'}</button>}
        </section>;
      })}
      {!rows.length && <p className="chat-list-empty">{query ? 'No matching chats.' : 'No tracked chats in this project yet.'}</p>}
      </div>
    </nav>
    {current ? <ThreadDrawer {...reader} embedded id={current.id} close={close}
      openThread={id => sessions.some(s => s.id === id && !s.closed) ? select(id) : openOriginal(id)} />
      : <div className="chat-placeholder">
          <h3>{query.trim() ? (rows.length ? 'Search results' : 'No matching chats')
            : waiting.length ? (waiting.length === 1 ? 'One chat needs you' : `${waiting.length} chats need you`)
            : next ? 'Continue a conversation' : 'Project conversations'}</h3>
          {next ? <>
            <p>Choose a chat on the left or open {query.trim() ? 'the latest match' : waiting.length ? 'the latest request' : 'your most recent chat'}.</p>
            <button className="chat-jump" onClick={() => select(next.session.id)}
              title={next.session.title || next.session.cwd}>
              <i style={{background: toolColor(next.session.tool)}} />
              <span>{toolLabel(next.session.tool)}</span>
              <strong>{next.session.title || 'Untitled chat'}</strong>
              <Icon name="chevronRight" />
            </button>
          </> : <p>{query.trim() ? 'Try a tool, a branch or a few words from the title.' : 'Chats appear here when Nethos finds sessions in this project’s folders.'}</p>}
        </div>}
  </div>;
}
