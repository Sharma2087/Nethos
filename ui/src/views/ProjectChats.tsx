// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { canRestoreRequest } from '../../../src/core/coord/request-state';
import { BrandMark } from '../BrandMark';
import { useStatusClock } from '../StatusChip';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import type { ThreadTrackingChange } from '../../../src/core/types';
import { ProjectThreadLinks } from './ProjectThreadLinks';
import { ProjectStorage } from './ThreadStorage';
import { api, type Session, type CoordView } from '../api';
import { toolLabel } from '../bits';
import { since } from '../format';
import { Icon } from '../icons';
import { activityCopy } from '../overviewFocus';
import { branchByThread, commitStatus } from '../../../src/core/commit-status';
import { projectSessionTree, threadChildren, threadGroups, threadPreview, type ThreadNode } from '../projectSessions';
import { ThreadDrawer } from './ThreadDrawer';
import type { ReaderActivity } from '../codexDisplay';
import './project-chats.css';

type Props = Pick<ComponentProps<typeof ThreadDrawer>, 'projects' | 'askAbout' | 'stamp' | 'notify' | 'openBranch' | 'projectSnapshot' | 'requests'> & {
  scanNotice?: ReactNode;
  addThreads?: () => void;
  membershipRevision?: number;
  sessions: Session[];
  coord?: CoordView;
  selected?: string;
  select: (id?: string) => void;
  openOriginal: (id: string) => void;
  windowDays?: number;
  track?: import('./Work').Track;
  backToOverview?: () => void;
  /** Present when Overview has opened the confirmed requests only. */
  showAll?: () => void;
};

export function ProjectChats({ scanNotice, addThreads, membershipRevision, sessions, coord, selected, select, openOriginal, backToOverview, showAll, track, windowDays, ...reader }: Props) {
  const needsOnly = !!showAll;
  const [collapsed, collapse] = useState(false);
  const [readerActivity, setReaderActivity] = useState<ReaderActivity>();
  const [query, setQuery] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const list = useRef<HTMLElement>(null);
  const clock = useStatusClock();
  // Keep the same path and page visible when returning to the list on a narrow screen.
  const [returnedTo, remember] = useState<string>();
  const path = selected ?? (needsOnly ? undefined : returnedTo);
  const latestSelection = useRef(selected);
  latestSelection.current = selected;
  const [recentOpen, setRecentOpen] = useState<boolean>();
  const [undo, setUndo] = useState<{change:ThreadTrackingChange; title:string}>();
  const [restoring, setRestoring] = useState(false);
  const searching = !!query.trim();
  const project = reader.projectSnapshot;
  const linked = useMemo(()=>branchByThread(project),[project]);
  const missing = project?.missingThreads?.filter(t => !searching ||
    [t.title,t.tool,t.id,t.mode].some(v => v.toLowerCase().includes(query.trim().toLowerCase()))) ?? [];
  const unavailable = missing.filter(t => t.mode === 'kept');
  const stopped = missing.filter(t => t.mode === 'stopped');
  const updateMissing = async (ref: typeof missing[number]) => {
    if (!project) return;
    setRestoring(true);
    try {
      await api.trackThread({ project:project.id, id:ref.id, identity:ref.identity, updatedAt:0,
        expected:ref.mode, action:ref.mode === 'stopped' ? 'recover' : 'forget' });
      if (ref.mode === 'stopped') setQuery('');
      setUndo(undefined);
    } catch (error) { reader.notify((error as Error).message); }
    finally { setRestoring(false); }
  };
  const restore = async (change: ThreadTrackingChange) => {
    const start = latestSelection.current;
    setRestoring(true);
    try {
      await api.trackThread({...change, expected:'stopped', action:'restore'});
      setUndo(undefined);
      if (latestSelection.current === start) {
        setQuery('');
        select(change.id);
      }
    } catch (error) { reader.notify((error as Error).message); }
    finally { setRestoring(false); }
  };
  const activity = selected ? readerActivity : undefined;
  // Page the scan by recency. A short coordinator lookback must never empty the browser.
  const { roots: rows, waiting, next, parent } = useMemo(() => projectSessionTree(sessions, coord, query, clock, path, undefined, needsOnly, activity),
    [sessions, coord, query, clock, path, needsOnly, activity]);
  const setAside = useMemo(() => {
    if (!coord || !project || searching) return [];
    const byId = new Map(coord.threads.map(t => [t.id, t]));
    return coord.items.filter(item => {
      const turn = byId.get(item.threadId);
      return turn && canRestoreRequest(turn, clock, item);
    });
  }, [coord, project, searching, clock]);
  const reopen = async (item: string) => {
    if (!project || restoring) return;
    setRestoring(true);
    try {
      await api.coordDo(project.id, 'resolve', { item, action:'reopen' });
      reader.notify('Restored to Needs you.');
    } catch (error) { reader.notify((error as Error).message); }
    finally { setRestoring(false); }
  };
  const preview = next && threadPreview(next);
  const [toggles, toggle] = useState<Map<string, boolean>>(() => new Map());
  useLayoutEffect(() => {
    if (!membershipRevision) return;
    setQuery('');
    setRecentOpen(true);
    list.current?.querySelector('.chat-rows')?.scrollTo(0, 0);
  }, [membershipRevision]);
  // Reveal a new destination even when its ancestor was manually collapsed.
  // Leave the user's other expansions and the current search alone.
  const previous = useRef<string>();
  useLayoutEffect(() => {
    if (selected === previous.current) return;
    previous.current = selected;
    if (!selected) return;
    if (showAll && !rows.some(row => row.selectedPath)) { showAll(); toggle(new Map()); return; }
    if (searching && !rows.some(row => row.selectedPath)) { setQuery(''); toggle(new Map()); return; }
    if (!toggles.size) return;
    const visible = new Map(toggles);
    let node = rows.find(row => row.selectedPath);
    while (node && node.session.id !== selected) {
      const key = node.session.id;
      if (visible.get(key) === false) visible.delete(key);
      if (visible.get('agents/' + key) === false) visible.delete('agents/' + key);
      node = [...node.children, ...node.history].find(child => child.selectedPath);
    }
    if (visible.size !== toggles.size) toggle(visible);
  }, [selected, rows, searching, toggles, showAll]);
  const selectedSection = rows.find(row => row.selectedPath)?.section;
  useLayoutEffect(() => {
    if (!selected || collapsed) return;
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, selectedSection, collapsed, query, sessions.length, toggles, needsOnly]);
  const hidden = useMemo(() => sessions.filter(s => s.closed).sort((a, b) => b.updatedAt - a.updatedAt), [sessions]);
  const hiddenMatches = hidden.filter(s => [s.title,s.branch,s.tool,s.reportedBranch,s.id,'stopped'].some(v=>v?.toLowerCase().includes(query.trim().toLowerCase())));
  const current = sessions.find(s => s.id === selected && !s.closed);
  const renderNode = (node: ThreadNode, depth: number): ReactNode => {
    const { session, client, status, location, children, disambiguation, live } = node;
    const { id, title } = session;
    const updatedAt = live?.at ?? session.updatedAt;
    const name = title || 'Untitled thread';
    const branch = session.branch || session.reportedBranch;
    const ref = linked(session);
    const landed = project && ref?.ahead === 0 ? commitStatus(project,ref) : undefined;
    // A desktop lane is its own conversation. Keep background review logs one
    // disclosure deeper so a large run cannot push its sibling lanes off screen.
    const { expanded, shown, remaining } = threadChildren(node, searching, toggles.get(id));
    const lanes = shown.filter(child => child.session.kind === 'main' && !child.earlier);
    const logs = lanes.length ? shown.filter(child => child.session.kind !== 'main' || child.earlier) : [];
    const descendants = lanes.length ? lanes : shown;
    const logKey = 'agents/' + id;
    const showLogs = toggles.get(logKey) ?? (!!query.trim() || logs.some(log => log.selectedPath || log.section === 'Needs you'));
    const renderPage = (items: ThreadNode[], key: string) => {
      const limit = limits[key] ?? 8;
      const shown = items.filter((child, index) => index < limit || child.selectedPath || child.section === 'Needs you' ||
        (node.section !== node.group && child.section === node.section));
      return <>
        {shown.map(child => renderNode(child, depth + 1))}
        {shown.length < items.length && <button className="link-quiet chat-more"
          onClick={() => setLimits(prev => ({ ...prev, [key]: limit + 12 }))}>Show more ({items.length - shown.length})</button>}
      </>;
    };
    const pending = node.pendingChildren > 0 && !expanded;
    const report = !live && node.entry.thread?.phase === 'finished' && !pending && !landed && !disambiguation
      ? activityCopy(node.entry).report : undefined;
    const prompt = !live && node.group === 'Needs you' && (node.entry.request?.kind ?? node.entry.pending) === 'asked' && !pending && !disambiguation
      ? threadPreview(node).title : undefined;
    const hint = pending ? node.pendingChildren + (node.pendingChildren === 1 ? ' request inside' : ' requests inside') : disambiguation ||
      (node.group === 'Needs you' && node.entry.priority?.tier ? node.entry.priority.reason : '') ||
      (node.group === 'Working' || node.group === 'Kept' ? location : status || location);
    const activity = !live && node.group === 'Working' ? 'Working' : status;
    const signal = node.group;
    return <div key={id} className="thread-tree-node">
      <div className="thread-tree-line">
        {!!descendants.length && <button type="button" className="thread-tree-toggle" aria-expanded={expanded}
          aria-label={(expanded ? 'Collapse ' : 'Expand ') + name} onClick={() => toggle(prev => new Map(prev).set(id, !expanded))}>
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14}/>
        </button>}
        <button type="button" className="chat-row" data-session={id} title={[name, toolLabel(session.tool), client, activity, branch, session.id].filter(Boolean).join(' · ')}
          aria-current={id === current?.id ? 'true' : undefined} onClick={() => {
            if (descendants.length && !node.pendingChildren && children.some(child => child.session.kind === 'main'))
              toggle(prev => new Map(prev).set(id, true));
            select(id);
          }}>
          <span className="chat-row-title">
            {!depth && <BrandMark name={session.tool} size={15}/>}
            <strong>{node.earlier ? 'Earlier transcript' : name}</strong>
            {(signal === 'Needs you' || signal === 'Working') && <i className="thread-tree-state" data-group={signal} aria-label={activity} role="img" title={activity}/>}
            {updatedAt > 0 && <span>{since(updatedAt)}</span>}
          </span>
          {!node.earlier && (!needsOnly || node.group === 'Needs you' || pending || id === selected) && <span className="chat-row-context">
            {!depth && !pending && !report && <span>{toolLabel(session.tool)}</span>}
            {pending ? <span className="chat-row-location warn-text">{hint}</span>
              : live ? <span className="chat-row-location">{status}</span>
              : report ? <span className="chat-row-excerpt" title={toolLabel(session.tool) + ' · ' + report}>“{report}”</span>
              : prompt ? <><span className="chat-row-location">{hint}</span>
                <span className="chat-row-excerpt chat-row-prompt" title={prompt}>{prompt}</span></>
              : landed && node.group !== 'Needs you' ? <span className="chat-row-location" title={[branch,landed.label].join(' · ')}>{landed.label}</span>
              : depth && branch && node.group !== 'Paused' && node.group !== 'Needs you' ? <><Icon name="branch" size={12}/><code title={branch}>{branch}</code></>
              : <span className="chat-row-location" title={location || session.cwd}>{hint}</span>}
            {!!children.length && !searching && !expanded && !report && !prompt && <span className="thread-lane-count">{children.length} {children.length === 1 ? 'subthread' : 'subthreads'}</span>}
          </span>}
        </button>
      </div>
      {expanded && <div className="thread-tree-children" role="group" aria-label={'Threads under ' + name}>
        {renderPage(descendants, id)}
        {!!logs.length && <>
          <button className="thread-log-toggle" type="button" aria-expanded={showLogs}
            onClick={() => toggle(prev => new Map(prev).set(logKey, !showLogs))}>
            <Icon name={showLogs ? 'chevronDown' : 'chevronRight'} size={14}/>
            Background and history ({logs.length})
          </button>
          {showLogs && renderPage(logs, logKey)}
        </>}
        {!!remaining && <button type="button" className="thread-log-toggle" onClick={() => toggle(prev => new Map(prev).set(id,true))}>
          <Icon name="chevronDown" size={14}/> Show {remaining} more {remaining === 1 ? 'thread' : 'threads'}
        </button>}
      </div>}
    </div>;
  };
  const close = () => {
    collapse(false);
    remember(selected);
    select(undefined);
    requestAnimationFrame(() => {
      const button = list.current?.querySelector<HTMLButtonElement>('[data-session="' + CSS.escape(selected ?? '') + '"]');
      (button ?? list.current?.querySelector<HTMLElement>('input, .chat-needs button'))?.focus();
    });
  };
  return <div className={'project-chats' + (current ? ' has-chat' : '') + (current && collapsed ? ' list-collapsed' : '')}>
    <nav className="chat-list" aria-label="Project threads" ref={list}>
      {!current && backToOverview && <button type="button" className="btn ghost small" onClick={backToOverview}>‹ Back to Overview</button>}
      {scanNotice}
      {showAll ? <div className="chat-needs">
        <h3>Needs you{coord && <span>{waiting.length}</span>}</h3>
        <button type="button" className="link-quiet" onClick={showAll}>All threads</button>
      </div> : <>
      <div className="chat-search-row thread-list-actions">
        {addThreads && <button type="button" className="btn small ghost" aria-haspopup="dialog" onClick={addThreads}><Icon name="plus" size={15}/> Add threads</button>}
        {project && <ProjectStorage key={project.id} project={project.id}/>}
      </div>
      {(!scanNotice || !!sessions.length || searching) && <label className="chat-search"><Icon name="search" size={16} /><input type="search" placeholder="Find a thread…" aria-label="Search by thread, tool, branch or client" value={query} onChange={e => { setQuery(e.target.value); setLimits({}); toggle(new Map()); }} /></label>}
      </>}
      {undo && <div className="thread-undo" role="status"><span title={undo.title}>Stopped tracking {undo.title}</span>
        <button className="link-quiet" disabled={restoring} onClick={() => void restore(undo.change)}>Undo</button>
        <button className="link-quiet" aria-label="Dismiss" onClick={() => setUndo(undefined)}><Icon name="close" size={14}/></button>
      </div>}
      <div className="chat-rows">{threadGroups.map(group => {
        const matches = rows.filter(row => row.section === group);
        if (!matches.length) return null;
        const limit = limits[group] ?? (group === 'Recent' && !searching && waiting.length ? 3 : 12);
        const shown = group === 'Needs you' ? matches : matches.filter((row, index) => index < limit || row.selectedPath);
        const count = group === 'Needs you'
          ? matches.reduce((total, row) => total + row.pendingChildren + Number(row.group === 'Needs you'), 0)
          : matches.length;
        const recent = group === 'Recent' && !searching && !needsOnly;
        const expanded = !recent || matches.some(row=>row.selectedPath) || (recentOpen ?? true);
        return <section key={group}>{recent
          ? <button className="thread-recent" aria-expanded={expanded} onClick={() => {
              if (expanded && matches.some(row=>row.selectedPath)) { remember(undefined); select(undefined); }
              setRecentOpen(!expanded);
            }}><Icon name={expanded?'chevronDown':'chevronRight'} size={14}/> Recent <span>{matches.length}</span></button>
          : needsOnly ? group !== 'Needs you' && <h3>Selected thread</h3>
          : <h3>{group === 'Recent' ? 'Other matches' : group === 'Paused' && matches.some(row => row.live) ? 'Pending' : group}<span>{count}</span></h3>}
          {expanded && <>
          {shown.map(row => renderNode(row, 0))}
          {matches.length > shown.length && <button className="link-quiet chat-more" onClick={() => setLimits(prev => ({ ...prev, [group]: limit + 24 }))}>Show more {group === 'Recent' ? 'recent threads' : 'threads'}</button>}
          </>}
        </section>;
      })}
      {needsOnly ? !rows.length && coord && !scanNotice && <p className="chat-list-empty" role="status">No confirmed requests.</p> : <>
      {!!setAside.length && <details className="hidden-threads">
        <summary>Set aside ({setAside.length})</summary>
        {setAside.map(item => <div key={item.id}>
          <button className="link-quiet" title={item.question} onClick={() => select(item.threadId)}>
            <BrandMark name={item.tool} size={14}/><span>{item.title}</span>
          </button>
          <button className="btn ghost small" aria-label={'Restore question · ' + item.title}
            disabled={restoring} onClick={() => void reopen(item.id)}>Restore</button>
        </div>)}
      </details>}
      {!!unavailable.length && <section className="hidden-threads"><h3>Kept · source unavailable</h3>
        {unavailable.map(t => <div key={t.identity}>
          <span title={t.title}>{t.title} · {toolLabel(t.tool)}</span>
          <button className="btn small ghost" disabled={restoring} onClick={() => void updateMissing(t)}>Remove</button>
        </div>)}
      </section>}
      {(hiddenMatches.length + stopped.length > 0) && track && <details className="hidden-threads" key={String(searching)} open={searching}>
        <summary>Stopped tracking ({hiddenMatches.length + stopped.length})</summary>
        {hiddenMatches.slice(0, limits.hidden ?? 12).map(s => <div key={s.id}>
          <button className="link-quiet" title={s.title} onClick={() => openOriginal(s.id)}>
            <BrandMark name={s.tool} size={14}/><span>{s.title || 'Untitled thread'}</span>
          </button>
          <button className="btn ghost small" aria-label={'Restore ' + (s.title || 'thread')} disabled={restoring} onClick={() => {
            if (s.tracking === 'stopped' && s.trackingIdentity && s.projectId) {
              void restore({id:s.id,identity:s.trackingIdentity,project:s.projectId,updatedAt:s.updatedAt,action:'restore',expected:'stopped'});
            } else track({sessions:[s.id],closed:false});
          }}>Restore</button>
        </div>)}
        {stopped.map(t => <div key={t.identity}>
          <span title={t.title}>{t.title} · {toolLabel(t.tool)}</span>
          <button className="btn small ghost" disabled={restoring} onClick={() => void updateMissing(t)}>Restore and keep</button>
        </div>)}
        {hiddenMatches.length > (limits.hidden ?? 12) && <button className="link-quiet chat-more" onClick={()=>setLimits(prev=>({...prev,hidden:(prev.hidden ?? 12)+24}))}>Show more hidden threads</button>}
      </details>}
      {!rows.length && !hiddenMatches.length && !missing.length && (searching || !scanNotice) && <p className="chat-list-empty">{searching ? 'No matches in this project.' : 'No threads here yet.'}</p>}
      {searching && windowDays && <p className="chat-list-empty muted">Searching the last {windowDays} days and kept threads</p>}
      {project && <ProjectThreadLinks project={project.id} openThread={openOriginal} addThreads={addThreads}/>}
      </>}
      </div>
    </nav>
    {current ? <ThreadDrawer {...reader} coordinator={coord} embedded id={current.id} onReaderActivity={setReaderActivity} close={close} onTracked={(change,title) => {
      if(change.action === 'stop') {
        setUndo({change,title});
        if (latestSelection.current !== change.id) return;
        remember(undefined);
        collapse(false);
        select(undefined);
      } else {
        if (change.action === 'keep' && latestSelection.current === change.id) setQuery('');
        reader.notify(change.action === 'keep' ? 'Kept in this project' : 'Using automatic tracking');
      }
    }}
      backToOverview={backToOverview} listCollapsed={collapsed} toggleList={() => collapse(prev => !prev)}
      openThread={id => sessions.some(s => s.id === id && !s.closed) ? select(id) : openOriginal(id)} />
      : <div className="chat-placeholder">
          {next && preview ? <section className="thread-preview" aria-label="Thread preview">
            <div className="thread-preview-meta">
              <BrandMark name={next.session.tool} size={16}/>{toolLabel(next.session.tool)}
              <span>{preview.label}</span>
              {next.session.updatedAt > 0 && <time>{since(next.session.updatedAt)}</time>}
            </div>
            <h3>{preview.title}</h3>
            {preview.source && <p>{preview.source}</p>}
            {preview.line && <p title={preview.line}>{preview.line}</p>}
            {parent && <button className="thread-preview-parent" title={parent.title} onClick={() => select(parent.id)}>
              <Icon name="chevronLeft" size={14}/> Parent <span>{parent.title}</span>
            </button>}
            <button className="btn primary" onClick={() => select(next.session.id)}>
              Open thread <Icon name="chevronRight" size={14}/>
            </button>
          </section> : !needsOnly && <p>{searching ? 'Try a different title, branch or tool.' : scanNotice ? 'Choose a source in Settings to see conversations from this project.' : 'Use Add threads to bring conversations into this project.'}</p>}
        </div>}
  </div>;
}
