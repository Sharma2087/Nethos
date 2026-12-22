// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { BrandMark } from '../BrandMark';
import { ago } from '../format';
import { Icon } from '../icons';
import type { HomeItem, HomeView } from '../api';
import { branchLabels, waitingBranches } from './HomeRequest';

type Conversation = NonNullable<HomeView['recentSessions']>[number];

export function RecentConversation({ session, request, openThread }: {
  session: Conversation;
  request?: HomeItem;
  openThread: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { related } = session;
  const name = session.title || 'Untitled thread';
  const branches = waitingBranches(session);
  const identity = [name, ...branches.map(b => (b.label + ' ' + b.name).trim())].join(' · ');
  const question = !request?.approval && request?.snippet?.trim();
  const source = question && question !== name ? name : session.parentTitle && 'Under ' + session.parentTitle;
  return <>
    <div className="home-session-row">
      <button className="home-project-link home-session" onClick={() => openThread(session.id)}>
        <BrandMark name={session.tool}/>
        <span className="home-lines">
          <strong title={question || name}>{question || name}</strong>
          <span className="home-session-meta home-request">
            <span>{session.project}</span>
            {branchLabels(branches)}
            {session.first && <span>Merge first</span>}
            {request && <span className="warn-text" title={request.snippet}>{request.approval ? 'Review approval' : 'Waiting for you'}</span>}
            {source && <span className="home-session-origin" title={source}>{source}</span>}
          </span>
        </span>
        <time title={new Date(session.at).toLocaleString()}>{ago(session.at)}</time>
        {!related?.length && <Icon name="chevronRight" size={14}/>}
      </button>
      {!!related?.length && <button className="home-session-toggle" aria-expanded={expanded}
        aria-label={(expanded ? 'Hide' : 'Show') + ' related sessions for ' + identity}
        onClick={() => setExpanded(value => !value)}>
        {expanded ? 'Hide' : related.length + ' related'}
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14}/>
      </button>}
    </div>
    {expanded && !!related?.length && <div className="home-session-related" role="group" aria-label={'Related sessions for ' + identity}>
      {related.map(other => <button className="home-project-link home-session" key={other.id} onClick={() => openThread(other.id)}>
        <span className="home-lines">
          <strong title={other.title}>{other.title || 'Untitled thread'}</strong>
          <span className="home-session-meta home-request">
            {other.id === session.parentId && <span>Parent</span>}
            {branchLabels(waitingBranches(other))}
          </span>
        </span>
        <time title={new Date(other.at).toLocaleString()}>{ago(other.at)}</time>
        <Icon name="chevronRight" size={14}/>
      </button>)}
    </div>}
  </>;
}
