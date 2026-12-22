// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { branchByThread, commitStatus } from '../../../src/core/commit-status';
import { AgentGroup, useThreadLines, ThreadLine } from './ThreadLines';
import type { Project, Session } from '../api';
import { activityCopy, type overviewActivity } from '../overviewFocus';
import { activityScopes, overviewGroups } from '../overviewGroups';
import { BrandMark } from '../BrandMark';
import { ClientLabel, toolLabel } from '../bits';
import { ago } from '../format';
import { Icon } from '../icons';
import { conflictsForThread, sessionClient } from '../projectSessions';

const pageSize = 12;

interface ListProps {
  focus: ReturnType<typeof overviewActivity>;
  open: (id: string) => void;
  projectId?: string;
  project?: Project;
  focusDays?: number;
  detail?: (session: Session) => ReactNode;
  viewSwitch?: ReactNode;
  resetFilters?: () => void;
  heading?: ReactNode;
}

/** Keep the thread list and its per-row summary observers idle until opened.
 * Project filters should immediately reveal all matching threads. */
export function ProjectActivity(props:ListProps) {
  const [shown,setShown] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const fold = !!props.focusDays && !props.resetFilters;
  const heading = fold && <button ref={toggle} className="recent-disclosure" type="button"
    aria-expanded={shown} onClick={()=>{
      setShown(!shown);
      requestAnimationFrame(()=>toggle.current?.focus({preventScroll:true}));
    }}>
    <Icon name={shown?'chevronDown':'chevronRight'} size={15}/>Recent sessions
  </button>;
  if (fold && !shown) return <div className="activity-title recent-closed"><h3>{heading}</h3></div>;
  return <ActivityList {...props} heading={heading} focusDays={fold ? props.focusDays : undefined}/>;
}

/** A single disclosure across requests and ordinary threads. Only
 * extract reply lines or mount branch details for entries the reader can see. */
export function ActivityList({ focus, open, projectId, project, focusDays, detail, viewSwitch, resetFilters, heading }: ListProps) {
  const [expanded, expand] = useState<string>();
  const [choice, setScope] = useState<string>();
  const scope = !focusDays && (choice === 'current' || choice === 'recent') ? 'all'
    : choice ?? (focusDays ? project ? 'recent' : 'current' : 'all');
  const [limit, setLimit] = useState(pageSize);
  const root = useRef<HTMLElement>(null);
  const detailId = useId();
  const summaries = useThreadLines(projectId);
  const linked = useMemo(()=>branchByThread(project),[project]);
  const recent = scope === 'recent';
  const { visible, tree, parents, latest, selected, agents, reviews } =
    useMemo(() => overviewGroups(focus, scope, focusDays), [focus, scope, focusDays]);
  const total = visible.length;
  const toggle = (key: string) => expand(prev => prev === key ? undefined : key);
  const change = (value: string) => { setScope(value); expand(undefined); setLimit(pageSize); };
  useLayoutEffect(() => {
    if (expanded?.startsWith('thread:')) root.current?.querySelector('.activity-toggle[aria-expanded=true]')?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);
  return <section className="activity-list" aria-label="Threads" ref={root} onKeyDown={event => {
    if (event.key !== 'Escape' || !expanded || event.defaultPrevented || !(event.target instanceof HTMLElement) ||
      !event.target.closest('.activity-row') || event.target.closest('dialog, input, select, textarea')) return;
    event.stopPropagation();
    root.current?.querySelector<HTMLButtonElement>('.activity-toggle[aria-expanded=true]')?.focus();
    expand(undefined);
  }}>
    <div className="activity-title">
      <h3>{heading || (recent ? 'Recent sessions' : 'Threads')}</h3>
      <select aria-label="Filter activity" value={scope} onChange={event => change(event.target.value)}>
        {focusDays && project && <option value="recent">Last {focusDays} {focusDays === 1 ? 'day' : 'days'} + active</option>}
        {focusDays && <option value="current">Current work</option>}
        {activityScopes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      {(summaries.button || viewSwitch) && <details className="activity-settings" onKeyDown={e => {
        if (e.key === 'Escape' && e.currentTarget.open) {
          e.stopPropagation(); e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary title="Session display options" aria-label="Session display options"><Icon name="more" size={17}/></summary>
        <div onClick={e => {
          if (e.target instanceof Element && e.target.closest('button')) {
            const menu = e.currentTarget.closest('details')!;
            menu.open = false;
            menu.querySelector('summary')?.focus();
          }
        }}>{viewSwitch}{summaries.button}</div>
      </details>}
    </div>
    {summaries.notice}
    {visible.slice(0, limit).map(({entry, status}) => {
      const { session, request, priority } = entry;
      const key = 'thread:' + session.id, active = expanded === key;
      const copy = activityCopy(entry);
      const tool = toolLabel(session.tool);
      const children = tree.get(session.id);
      const count = children && children.length + (children.length === 1 ? ' subthread' : ' subthreads');
      const parent = parents.get(session.id);
      const showOrigin = recent && !active && request?.kind === 'asked' && copy.title !== copy.headline;
      const similar = (focus.names.get(session.tool + ':' + session.title) ?? 0) > 1;
      const time = latest.get(session.id) ?? request?.at ?? session.updatedAt;
      const childTime = recent && time > session.updatedAt;
      const showStatus = active || !recent || (status.kind !== 'finished' && status.kind !== 'idle');
      const b = linked(session);
      const landed = project && b?.ahead === 0 ? commitStatus(project,b) : undefined;
      const first = !landed && project?.mergePriority?.thread === session.id;
      const clashes = project && session.branch ? conflictsForThread(project,session,session.branch).filter(pair => {
        const peer = project.branches.find(b=>b.name===pair.peer);
        return peer && peer.ahead !== 0 && peer.lastActivityAt <= focus.now && focus.now - peer.lastActivityAt <= 2*86_400_000;
      }).length : 0;
      return <div className="activity-row" key={key}>
        <div className="activity-actions">
          <button type="button" className="activity-toggle" title={(active ? 'Hide details' : 'Show details') + (children ? ' and subthreads' : '')}
            aria-label={(active ? 'Hide details for ' : 'Show details for ') + (session.title || tool) + (count ? ' · ' + count : '')} aria-expanded={active} aria-controls={active ? detailId : undefined} onClick={() => toggle(key)}>
            <Icon name={active ? 'chevronDown' : 'chevronRight'} size={15}/>
          </button>
          <button type="button" className="activity-open" aria-label={['Open thread', tool, session.title || 'Untitled thread', status.label, request ? copy.question : '', parent?.title && 'Under '+parent.title].filter(Boolean).join(' · ')}
            onClick={() => open(session.id)}>
            <span className="activity-provider" title={tool}>
              <BrandMark name={session.tool} size={17}/><span>{tool}</span>
            </span>
            <span className="activity-heading">
              <strong className={status.kind === 'waiting' ? 'activity-prompt' : undefined}>{request?.kind === 'approval' ? status.detail + ' · ' + copy.title : active && request ? copy.question : copy.headline}
                {similar && <small className="agent-id"> · {session.branch && (!recent || active || showOrigin) && session.branch + ' · '}{session.id.slice(-8)}</small>}
                {parent?.title && !showOrigin && <small className="agent-id"> · Under {parent.title}</small>}
              </strong>
              <ThreadLine session={session} choice={request || first || clashes || landed || copy.report ? undefined : summaries.active}>
              {showOrigin
                ? <span className="activity-context">{copy.title}{parent?.title && ' · Under ' + parent.title}</span>
                : recent && !active && !request ? <span className="activity-context">
                {landed && <span>{landed.label} · </span>}
                {first && <span>Merge first · </span>}
                {!!clashes && <span className="warn-text">{clashes} {clashes === 1 ? 'conflict' : 'conflicts'} · </span>}
                {copy.report && status.kind === 'finished'
                  ? <span title={tool + ' · ' + copy.report}>“{copy.report}”</span>
                  : session.branch || entry.thread?.feature?.title || (copy.line !== copy.headline && copy.line)}
              </span> : copy.line && <span className="activity-context" title={copy.source + ' · ' + copy.line}>
                {copy.source === 'Your request' && 'You asked · '}{copy.line}
              </span>}
              </ThreadLine>
            </span>
            <span className="activity-state-stack">
              {showStatus && <span className="activity-status" data-state={status.kind} title={status.detail}>{status.label}</span>}
              {count && <small className="agent-id">{count}</small>}
            </span>
            <span className="activity-time" title={(childTime ? 'Latest subthread activity · ' : '') + new Date(time).toLocaleString()}>{ago(time)}</span>
            <Icon name="chevronRight" size={15}/>
          </button>
        </div>
        {active && <div id={detailId} className="activity-detail">
          {request && !!(first || clashes || landed) && <div className="activity-meta">
            {landed && <span>{landed.label}</span>}{first && <span>Merge first</span>}
            {!!clashes && <span className="warn-text">{clashes} {clashes === 1 ? 'conflict' : 'conflicts'}</span>}
          </div>}
          {request && copy.title !== copy.headline && copy.title !== copy.line && <div>{copy.title}</div>}
          {request?.kind === 'approval' && <div>{copy.question}</div>}
          {!!request?.options.length && <ul className="activity-options">{request.options.map((text, i) => <li key={i}>{text}</li>)}</ul>}
          <div className="activity-meta">
            <ClientLabel client={sessionClient(session)}/>
            {copy.source === 'Agent reply' && <span>From {tool}’s latest reply</span>}
            {!!priority?.tier && <span>{priority.reason}</span>}
            {['possible','unknown','stopped'].includes(status.kind) && <span>{status.detail}</span>}
          </div>
          {session.reportedBranch && session.reportedBranch !== session.branch && <div>Reported branch · <code>{session.reportedBranch}</code></div>}
          {children && <AgentGroup title="Subthreads" items={children} tree={tree} open={open} choice={summaries.active} initialOpen statuses={selected}/>}
          {detail?.(session)}
        </div>}
      </div>;
    })}
    {!!agents.length && <AgentGroup title="Other agent activity" items={agents} tree={tree} open={open} choice={summaries.active}/>}
    {!!reviews.length && <AgentGroup title="Reviews" items={reviews} tree={tree} open={open} choice={summaries.active}/>}
    {!selected.size && <div className="activity-empty" role="status">
      {scope === 'current' ? 'No active or recent threads.' : 'No matching threads.'}
      {scope !== 'all' ? <button className="activity-more" onClick={() => change('all')}>Show all activity</button> :
        resetFilters && <button className="activity-more" onClick={resetFilters}>Reset filters</button>}
    </div>}
    {total > pageSize && <button type="button" className="activity-more" onClick={() => {
      if (limit >= total) { expand(undefined); setLimit(pageSize); root.current?.scrollIntoView({ block: 'start' }); }
      else setLimit(limit + pageSize);
    }}>{limit >= total ? 'Show fewer' : 'Show more (' + (total - limit) + ')'}</button>}
  </section>;
}
