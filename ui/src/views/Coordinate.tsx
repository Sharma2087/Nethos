// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { comparePriority,reviewPriorities,type Priority } from '../../../src/core/coord/priority';
import { canRestoreRequest } from '../../../src/core/coord/request-state';
import { workingAt, statusChip, ago, since } from '../format';
import { useViewSection } from './ViewHelp';
import { Icon } from '../icons';
import { useStatusClock } from '../StatusChip';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type CoordEvent, type CoordView, type Decision, type InboxItem, type Project, type ThreadView, type WorkView } from '../api';
import { Spinner, ToolTag, toolLabel } from '../bits';
import { threadsForReview } from '../coordinateThreads';
import { Markdown } from '../markdown';
import { plain } from '../overviewFocus';
import { questionFocus } from '../threadMessaging';
import { EvidenceDetails } from './ThreadEvidence';
import { DepGraph, featureNode } from './DepGraph';
import type { Track } from './Work';
import type { ReviewLoopReply } from './LoopReview';
import { SharedContext } from './SharedContext';
import { ProjectLoop } from './ProjectLoop';
import { WorkstreamsView } from './Workstreams';
import type { ThreadReviewView } from '../../../src/core/coord/types';
import { readReviewDays, saveReviewDays, threadReviewCache, threadReviewReminder } from '../threadReviewState';
import './coordinate-threads.css';
import './thread-review.css';

type Sub = 'loop' | 'threads' | 'workstreams' | 'review' | 'timeline' | 'decisions' | 'rules';

interface Props {
  scanNotice?: React.ReactNode;
  sources: import('../api').SourceHealth[];
  startInLoop: boolean;
  openMergeOrder?:()=>void;
  openFeatures?:()=>void;
  guidedSetup?:()=>void;
  exploreWorkflow: () => void;
  openProjectLoop: (id: string) => void;
  project: Project;
  coord: CoordView;
  setCoord: (c: CoordView) => void;
  work?: WorkView;
  notify: (m: string) => void;
  openBranch: (b: string) => void;
  openFeature: (id: string) => void;
  askAbout: (branch?: string) => void;
  askThread: (id: string) => void;
  reviewReply: ReviewLoopReply;
  prepareHandoff:(source:string,destination:string,revision:number,head:string)=>Promise<void>;
  reviewInAsk: (id:string,revision:number) => Promise<void>;
  track: Track;
  /** Open a thread's drawer: its last exchange and a reply box. */
  openThread: (id: string) => void;
}

/** A report's headline: its first paragraph, without Markdown markers. */
const headline = (t?: string) => ((t ?? '').trim().split(/\n\s*\n/)[0] ?? '').replace(/^#+\s*|\*\*/g, '');
/** "for 12m", or nothing when it only just started. */
const forHow = (since?: number) => (since && Date.now() - since > 60_000 ? ` for ${ago(since)}` : '');

/** Call the server, show the result, surface errors. */
function useAct(project: Project, setCoord: (c: CoordView) => void, notify: (m: string) => void) {
  const [busy, setBusy] = useState<string>();
  const act = async (key: string, action: Parameters<typeof api.coordDo>[1], body: Record<string, unknown>, done?: string) => {
    setBusy(key);
    try {
      setCoord(await api.coordDo(project.id, action, body));
      if (done) notify(done);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return { busy, act };
}

function RequestRow({ item, t, project, coord, rank, expanded, toggle, setCoord, notify, askThread, openBranch, openThread }: {
  item: InboxItem; t?: ThreadView; coord:CoordView; rank?:Priority; expanded:boolean; toggle:()=>void;
} & Pick<Props, 'project' | 'setCoord' | 'notify' | 'askThread' | 'openBranch' | 'openThread'>) {
  const { busy, act } = useAct(project, setCoord, notify);
  const tool = toolLabel(item.tool);
  const related=item.kind==='asked' && t?.feature ? coord.threads.filter(o=>o.id!==t.id && o.waitsOn.some(w=>!w.done && w.id===t.feature!.id && (!w.pendingItem || w.pendingItem===item.id))) : [];
  const handed = item.status === 'handed';
  const focus = item.kind === 'asked' && questionFocus(item.question);
  const heading = focus ? focus.headline : item.kind === 'approval' ? item.title : plain(item.question);
  const detail = (rank && rank.tier > 0 ? rank.reason : '') || (focus && focus.line) || (item.title !== heading ? item.title : item.branch);
  const inferred = item.kind === 'asked' && !t?.question?.text;
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="coord-request" onKeyDown={e => {
      if (e.key === 'Escape' && expanded && !e.defaultPrevented && e.target instanceof Element &&
          !e.target.closest('dialog,details[open],select,input,textarea')) {
        e.stopPropagation();
        trigger.current?.focus();
        toggle();
      }
    }}>
      <div className="request-header">
        <button type="button" className="activity-toggle" ref={trigger} onClick={toggle} aria-expanded={expanded}
          aria-label={(expanded ? 'Hide details for ' : 'Show details for ') + item.title}>
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={15}/>
        </button>
        <button type="button" className="request-open" onClick={() => openThread(item.threadId)}
          aria-label={['Open thread', tool, item.title, heading !== item.title && heading].filter(Boolean).join(' · ')}>

          <ToolTag tool={item.tool} />
          <span className="request-copy">
            <strong title={heading}>{heading}</strong>
            {detail && <span title={detail}>{detail}</span>}
          </span>
          <span className="request-state">{handed ? 'Check reply' : inferred ? 'Possible question' : item.kind === 'approval' ? 'Approval' : 'Question'}</span>
          <span className="request-go">Open thread <Icon name="chevronRight" size={14}/></span>
        </button>
      </div>
      {expanded && <div className="request-body">
          <div className="item-where">
            {item.branch && (
              <button className="link-quiet mono item-branch" onClick={() => openBranch(item.branch!)}>
                <Icon name="branch" size={14} />{item.branch}
              </button>
            )}
            {t?.feature && <span className="muted">{t.feature.title}</span>}
          </div>

          <div className="item-q">
            {item.kind === 'approval' ? <>{tool} is waiting on {item.question}. Answer it in {tool}.</> :
              focus ? focus.paragraphs.map((sentence, index) => <p key={index}>{sentence}</p>) : <Markdown text={item.question} />}
          </div>
          {related.length>0 && !handed && <details className="wm-options"><summary>Confirm a dependency</summary>
            <p className="small muted">Only link a thread that needs this exact answer. A new observation on either side clears the link.</p>
            <select aria-label="Thread that needs this answer" className="field" disabled={!!busy} value={item.prerequisite?.thread??''}
              onChange={e=>act('link','priority',{operation:'dependency',item:item.id,thread:e.target.value})}>
              <option value="">Feature link only</option>
              {related.map(v=><option key={v.id} value={v.id}>{v.tool} · {v.title} · {v.branch||v.cwd} · {v.id.slice(-8)}</option>)}
            </select>
          </details>}
          <EvidenceDetails key={item.threadId} project={project.id} thread={item.threadId} dependenciesOnly openThread={openThread} />
          <div className="item-actions">
            <button className="btn small ghost" onClick={() => askThread(item.threadId)}>Ask about this thread</button>
            <span className="spacer" />
            {!handed && <button className="btn small ghost" disabled={!!busy} onClick={()=>act('pin','priority',{item:item.id,operation:item.reviewPin?'unpin':'pin'})}>{item.reviewPin?'Unpin':'Review next'}</button>}
            {handed && <span className="muted small">{item.requestedAt ? 'Turn requested. Waiting for the reply to appear.' : 'Previously copied. Check the conversation in ' + tool + '.'}</span>}
            {!handed && <button className="btn small ghost" disabled={!!busy} onClick={() => act('dismiss','resolve',{item:item.id,action:'dismissed'},'Set aside.')}>Set aside</button>}
          </div>
      </div>}
    </div>
  );
}

function ThreadRow({ t, openThread }: { t: ThreadView; openThread: Props['openThread'] }) {
  const blocked = t.waitsOn.filter((detail) => !detail.done);
  const context = t.feature?.title ?? t.branch ?? '';
  const line = workingAt(t.status, Date.now())
    ? t.running ? `Running ${t.running.tool}${forHow(t.running.since)}` : ''
    : headline(t.reply) || '';
  const status = statusChip(t.status, useStatusClock());
  const updated = t.phase === 'working' ? t.updatedAt : t.since;
  return (
    <button type="button" className="coord-thread-row" onClick={() => openThread(t.id)}>
      <span className="coord-thread-name">
        <strong title={t.title}>{t.title}</strong>
        {(context || line) && <span className="coord-thread-line muted">{context}{context && line && ' · '}{line.length > 150 ? `${line.slice(0, 149)}…` : line}</span>}
      </span>
      <span className="coord-thread-meta">
        <span className="request-state" title={status.title}>{status.word}</span>
        <ToolTag tool={t.tool} />
        {!!blocked.length && <span className="tag warn" title={blocked.map((item) => item.title).join(', ')}>{blocked.length} blocker{blocked.length === 1 ? '' : 's'}</span>}
        {!!t.queued && <span className="tag" title="Messages waiting for the next check-in">{t.queued} queued</span>}
        <span className="muted num coord-thread-when" title={new Date(updated).toLocaleString()}>{ago(updated)}</span>
        <span className="coord-thread-chevron" aria-hidden="true" />
      </span>
    </button>
  );
}

/** Features with threads on them, and what they wait on: who is blocked by whom right now. */
function WaitGraph({ coord, work, openFeature, projectName }: { projectName: string; coord: CoordView; work: WorkView; openFeature: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const { nodes, ids, hasLinks } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const thread of coord.threads) if (thread.feature && thread.phase !== 'quiet') counts.set(thread.feature.id, (counts.get(thread.feature.id) ?? 0) + 1);
    const nodes = work.features.map(f => featureNode(f, counts.get(f.id)));
    const ids = new Set(counts.keys());
    let hasLinks = false;
    for (const n of nodes) for (const d of n.depends) {
      if (counts.has(n.id) || counts.has(d)) { ids.add(n.id); ids.add(d); hasLinks = true; }
    }
    return { nodes, ids: [...ids], hasLinks: hasLinks || nodes.some(n => counts.has(n.id) && (n.unresolved?.length || n.partial)) };
  }, [coord, work]);
  if (!hasLinks) return null;
  return (
    <details className="coord-sec coord-thread-disclosure" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="coord-thread-summary"><span className="coord-thread-chevron" aria-hidden="true" /> Feature dependencies</summary>
      {open && <div className="coord-dependency-map">
        <DepGraph scope={projectName} nodes={nodes} overviewIds={ids} onClick={openFeature} />
      </div>}
    </details>
  );
}

function SetAside({ project, coord, setCoord, openThread, notify }: Props) {
  const { act, busy } = useAct(project, setCoord, notify);
  const now = useStatusClock();
  const threads = new Map(coord.threads.map(t => [t.id, t]));
  const items = coord.items.filter(item => {
    const turn = threads.get(item.threadId);
    return turn && canRestoreRequest(turn, now, item);
  });
  if (!items.length) return null;
  return <details className="coord-sec coord-aside">
    <summary>Set aside ({items.length})</summary>
    {items.map(item => <div key={item.id} className="coord-request">
      <div className="request-header">
        <button type="button" className="request-open" onClick={() => openThread(item.threadId)}>
          <ToolTag tool={item.tool}/>
          <span className="request-copy">
            <strong>{item.title}</strong>
            <span title={item.question}>{plain(item.question)}</span>
          </span>
        </button>
        <button type="button" className="btn small" aria-label={'Restore to review · ' + item.title} disabled={!!busy}
          onClick={() => act(item.id, 'resolve', { item: item.id, action: 'reopen' }, 'Restored to the review queue.')}>
          Restore to review
        </button>
      </div>
    </div>)}
  </details>;
}

function ReviewQueue(p: Props & { waits: ThreadView[] }) {
  const { coord, waits } = p;
  const byThread = new Map(coord.threads.map((t) => [t.id, t]));
  const [expanded, expand] = useState<string>();
  const waitIds = new Set(waits.map(t => t.id));
  const ranks=reviewPriorities(coord.threads);
  const inferred = (item: InboxItem) => item.kind === 'asked' && !byThread.get(item.threadId)?.question?.text;
  const waiting = coord.items.filter(i => waitIds.has(i.threadId) && byThread.get(i.threadId)?.item === i.id &&
    (i.status === 'open' || i.status === 'handed'))
    .sort((a, b) => {
      const first = ranks.get(a.threadId)!, second = ranks.get(b.threadId)!;
      return second.tier - first.tier || Number(inferred(a)) - Number(inferred(b)) || comparePriority(first, second);
    });
  const itemIds = new Set(waiting.map(i => i.threadId));
  return (
    <section aria-label="Threads waiting for input" className="coord-sec coord-queue">
      {waiting.map((i) => <RequestRow key={`${i.id}:${i.draft?.at ?? 0}:${i.status}`} item={i} rank={ranks.get(i.threadId)} t={byThread.get(i.threadId)}
        expanded={expanded===i.id} toggle={()=>expand(id=>id===i.id ? undefined : i.id)} {...p} />)}
      {waits.filter(t => !itemIds.has(t.id)).map(t => <ThreadRow key={t.id} t={t} openThread={p.openThread} />)}
    </section>
  );
}

function useThreadReview(projectId: string, stamp: number) {
  const [days, setDaysState] = useState(() => readReviewDays(projectId));
  const [review, setReview] = useState<ThreadReviewView | undefined>(() => threadReviewCache.peek(projectId, days));
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async (force = false) => {
    const request = ++sequence.current;
    setLoading(true); setError(undefined);
    try { const next = await threadReviewCache.read(projectId, days, api.coordReview, force); if (request === sequence.current) setReview(next); }
    catch (e) { if (request === sequence.current) setError(String((e as Error).message ?? e)); }
    finally { if (request === sequence.current) setLoading(false); }
  }, [projectId, days]);
  useEffect(() => { setReview(threadReviewCache.peek(projectId, days)); }, [projectId, days]);
  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 250);
    return () => { clearTimeout(timer); sequence.current++; };
  }, [load, stamp]);
  const setDays = (value: number) => setDaysState(saveReviewDays(projectId, value));
  const current = review?.projectId === projectId && review.days === days ? review : undefined;
  return { days, setDays, review: current, error, loading, load };
}

function ThreadReview(p: Props & { reviewState: ReturnType<typeof useThreadReview> }) {
  const { days, setDays, review, error, loading, load } = p.reviewState;
  const [changing, setChanging] = useState<string>();
  const [undo, setUndo] = useState<{ ids: string[]; title: string }>();
  const [confirm, setConfirm] = useState<string>();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const change = async (ids: string[], title: string, closed: boolean) => {
    if (!ids.length || changing) return;
    setConfirm(undefined);
    setChanging(ids[0]);
    try {
      if (closed) {
        const latest = await api.coordReview(p.project.id, days);
        if (!mounted.current) return;
        const available = new Set(latest.threads.filter(thread => thread.canHide).map(thread => thread.id));
        if (!ids.every(id => available.has(id))) throw new Error('A thread changed. Refresh the review before hiding it.');
      }
      await api.track(p.project.id, { sessions: ids, closed });
      // Refresh the shared cache even if the user returned to the queue.
      const refreshed = load(true);
      if (mounted.current) {
        setUndo(closed ? { ids, title } : undefined);
        p.notify(closed ? 'Hidden from tracking. New activity brings the work back.' : 'Tracking again.');
        const current = await api.coord(p.project.id);
        if (mounted.current) p.setCoord(current);
      }
      await refreshed;
    } catch (e) { p.notify(String((e as Error).message ?? e)); }
    finally { setChanging(undefined); }
  };
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const matches = review?.threads.filter(t => !needle || [t.title, t.tool, t.branch].some(v => v?.toLowerCase().includes(needle)));
  const groups = [
    { title: 'Landed', kinds: ['merged'], help: 'Git recorded a landing for each branch. Check the conversation before hiding it.' },
    { title: 'Needs inspection', kinds: ['unmerged', 'unknown'], help: 'Some work may still be open. Expand a row to see what needs checking.' },
    { title: 'Still in use', kinds: ['protected'], help: 'Active work, questions and queued messages stay visible.' },
  ];
  return <section className="coord-sec thread-review">
    <div className="thread-review-controls">
      <input className="field" type="search" aria-label="Find an old thread" placeholder="Find a thread, branch or tool" value={query} onChange={e => setQuery(e.target.value)} />
      <label className="small">Inactive for <select className="field" value={days} disabled={!!changing} onChange={(e) => {
        setDays(Number(e.target.value));
      }}>{[1, 3, 7, 14, 30, 60, 90, 180, 365, 730, 3650].map((n) => <option key={n} value={n}>{n} day{n === 1 ? '' : 's'} or more</option>)}</select></label>
      <button className="btn small" disabled={loading || !!changing} onClick={() => { void load(true); }}>{loading ? <Spinner /> : 'Refresh review'}</button>
    </div>
    <p className="muted small">Hide stops tracking in Nethos only. New activity brings a thread back. {review?.scanWindowDays ? 'Scanning the last ' + review.scanWindowDays + ' days.' : ''}</p>
    {review?.scanWindowDays && days >= review.scanWindowDays ? <p className="muted small">Choose a shorter interval or increase the scan window in Settings to see older threads.</p> : null}
    {undo && <div className="thread-review-undo small" role="status">Hidden: {undo.title}<button className="btn small ghost" disabled={!!changing} onClick={() => { void change(undo.ids, undo.title, false); }}>Undo last hide</button></div>}
    {error && <div className="wg-error">{error} <button className="btn small ghost" onClick={() => { void load(true); }}>Try again</button></div>}
    {loading && !review && <div className="muted small"><Spinner /> Reading observed thread evidence…</div>}
    {!!review?.truncated && <p className="muted small">Searching the oldest 500 threads. {review.truncated} more are outside this review.</p>}
    {matches && !matches.length && <p className="muted">{needle ? 'No matching threads. Try another search.' : 'No tracked threads match this age in the current scan.'}</p>}
    {matches && groups.map((group) => {
      const rows = matches.filter((thread) => group.kinds.includes(thread.kind));
      if (!rows.length) return null;
      const eligible = rows.filter(t => t.canHide).map(t => t.id);
      const batch = JSON.stringify(eligible);
      return <section className="thread-review-group" key={group.title}>
        <h3 className="sec-h">{group.title}<span className="n">{rows.length}</span>
          {eligible.length > 1 && <button className="btn small ghost" disabled={!!changing || loading || !!error} onBlur={() => setConfirm(undefined)}
            onClick={() => confirm === batch ? void change(eligible, eligible.length + ' threads', true) : setConfirm(batch)}>
            {confirm === batch ? 'Confirm hide' : 'Hide'} {eligible.length} landed threads
          </button>}
        </h3>
        <p className="muted small">{group.help}</p>
        {rows.map((thread) => <article className="thread-review-row" key={thread.id}>
          <details name="old-thread">
            <summary>
              <Icon name="chevronRight" size={14}/>
              <ToolTag tool={thread.tool} />
              <span className="request-copy">
                <strong title={thread.title}>{thread.title}</strong>
                {thread.branch && <span className="mono" title={thread.branch}>{thread.branch}</span>}
              </span>
              {thread.updatedAt ? <time className="muted small" dateTime={new Date(thread.updatedAt).toISOString()} title={new Date(thread.updatedAt).toLocaleString()}>{since(thread.updatedAt)}</time> : <span className="muted small">Undated</span>}
            </summary>
            <div className="review-evidence">
              {thread.reasons.map(reason => <p key={reason}>{reason}</p>)}
              {thread.branch && p.project.branches.some(b => b.name === thread.branch) && <button className="link-quiet" onClick={() => p.openBranch(thread.branch!)}>Inspect branch</button>}
            </div>
          </details>
          <div className="review-controls">
            <button className="btn small ghost" onClick={() => p.openThread(thread.id)}>Inspect thread</button>
            {thread.canHide && <button className="btn small" disabled={!!changing || loading || !!error} onClick={() => { void change([thread.id], thread.title, true); }}>{changing === thread.id ? <Spinner /> : 'Hide from tracking'}</button>}
          </div>
        </article>)}
      </section>;
    })}
  </section>;
}

const KIND: Record<CoordEvent['kind'], { label: string; tone: string }> = {
  'approval-handled': { label: 'Prompt closed', tone: '' },
  asked: { label: 'asked', tone: 'warn' },
  approval: { label: 'approval', tone: 'warn' },
  answered: { label: 'Reply seen', tone: 'info' },
  sent: { label: 'sent', tone: 'info' },
  queued: { label: 'queued', tone: 'info' },
  delivered: { label: 'delivered', tone: 'ok' },
  resumed: { label: 'working', tone: '' },
  finished: { label: 'finished', tone: '' },
  stopped: { label: 'stopped', tone: '' },
  unblocked: { label: 'unblocked', tone: 'ok' },
  'feature-done': { label: 'done', tone: 'ok' },
  merged: { label: 'merged', tone: 'ok' },
};

const dayOf = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const timeOf = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function Timeline({ coord, project, openThread, openBranch, replies, share }: Props & {
  replies: boolean; share: (d:Decision) => void;
}) {
  const [filter, setFilter] = useState(replies ? 'replies' : '');
  const [query, setQuery] = useState('');
  const sessions = new Set(project.sessionIds);
  const branches = new Set(project.branches.map(b => b.name));
  const titles = new Map(coord.threads.map(t => [t.id, t.title]));
  const needle = query.trim().toLowerCase();
  const matches = coord.events.filter(e => (!filter || e.kind === filter)
    && (!needle || [e.text, e.branch, e.tool, e.threadId && titles.get(e.threadId)].some(v => v?.toLowerCase().includes(needle))));

  const answers = coord.decisions.filter(d => d.via === 'nethos' &&
    (!needle || [d.question, d.answer, d.thread, d.branch].some(v => v?.toLowerCase().includes(needle))));
  if (!coord.events.length && !coord.decisions.some(d => d.via === 'nethos'))
    return <div className="empty">Nothing yet. Questions, answers, finished turns, features unblocked and merges show up here as they happen.</div>;
  let day = '';
  return (
    <div className="timeline">
      <div className="thread-review-controls">
        <input type="search" aria-label="Search timeline" className="field" placeholder={filter === 'replies' ? 'Find a question or reply' : 'Search events, threads or branches'} value={query} onChange={e => setQuery(e.target.value)}/>
        <select className="field" aria-label="Event type" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All events</option>
          <option value="replies">Replies to questions</option>
          {[...new Set(coord.events.map(e => e.kind))].map(k => <option key={k} value={k}>{KIND[k].label}</option>)}
        </select>
      </div>
      {filter === 'replies' && <>
        {!answers.length && <p className="muted">{needle ? 'No matching replies.' : 'No replies to questions sent through Nethos yet.'}</p>}
        {answers.map(d => <details key={d.id} className="thread-reply-history">
          <summary>
            <span className="muted">{dayOf(d.at)} · {timeOf(d.at)} · {d.thread}</span>
            <strong>{questionFocus(d.question)?.headline || plain(d.question)}</strong>
          </summary>
          <Markdown text={d.question}/>
          <div className="sc-row">
            <span className="muted small">Sent through Nethos{d.branch && ' · ' + d.branch}</span>
            {sessions.has(d.threadId) && <>
              <button className="link-quiet small" onClick={() => openThread(d.threadId)}>Open thread</button>
              <button className="link-quiet small" onClick={() => share(d)}>Share with project…</button>
            </>}
          </div>
          <Markdown text={d.answer}/>
        </details>)}
      </>}
      {filter !== 'replies' && !matches.length && <p className="muted">No matching events</p>}
      {filter !== 'replies' && matches.map((e, i) => {
        const d = dayOf(e.at);
        const head = d !== day;
        day = d;
        return (
          <div key={`${e.at}:${i}`}>
            {head && <div className="tl-day">{d}</div>}
            <div className="tl-row">
              <span className="muted num tl-time">{timeOf(e.at)}</span>
              <span className={`tag ${KIND[e.kind].tone}`}>{KIND[e.kind].label}</span>
              <span className="tl-text">{e.text}</span>
              {e.tool && <ToolTag tool={e.tool} />}
              {e.threadId && sessions.has(e.threadId)
                ? <button className="link-quiet" title={titles.get(e.threadId)} onClick={() => openThread(e.threadId!)}>Open thread</button>
                : e.branch && branches.has(e.branch) && <button className="link-quiet" title={e.branch} onClick={() => openBranch(e.branch!)}>Open branch</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Rules({ project, coord, setCoord, notify }: Props) {
  const [text, setText] = useState(coord.guidance.text);
  const { busy, act } = useAct(project, setCoord, notify);
  // The store appends a final newline on save.
  const dirty = text.trimEnd() !== coord.guidance.text.trimEnd() || !coord.guidance.saved;
  const [when, setWhen] = useState('');
  const [then, setThen] = useState('');
  const instruction = when.trim() && then.trim() ? 'When ' + when.trim() + ', ' + then.trim() : '';
  const incomplete = !!(when.trim() || then.trim());
  const editor = useRef<HTMLTextAreaElement>(null);
  const addRule = () => {
    if (!instruction) return;
    setText(previous => previous.trimEnd() + '\n\n- ' + instruction + '\n');
    setWhen(''); setThen('');
    requestAnimationFrame(() => {
      const field = editor.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length,field.value.length);
      field.scrollTop = field.scrollHeight;
    });
  };
  const s = coord.settings;
  const set = (patch: Partial<typeof s>) => act('settings', 'settings', patch);
  return (
    <div className="rules">
      <section>
        <header className="coord-intro">
          <div>
            <h2>Reply rules</h2>
            <p>Guide how Nethos drafts replies for this project. You review each answer before sending.</p>
          </div>
          {coord.guidance.saved && <button className="link-quiet mono" onClick={() => api.open(coord.files.guidance, 'reveal')}>guidance.md</button>}
        </header>
        <div className="rule-builder">
          <label>When<input className="field" value={when} onChange={e => setWhen(e.target.value)} placeholder="a change removes an API route"/></label>
          <label>Then<input className="field" value={then} onChange={e => setThen(e.target.value)} placeholder="ask for mobile sign-off first"/></label>
          <button className="btn" disabled={!instruction || !!busy} onClick={addRule}>Add to draft</button>
        </div>
        <label className="rule-guidance">
          {coord.guidance.saved ? 'Project guidance' : 'Starting guidance · review before saving'}
          <textarea ref={editor} className="field rules-text" spellCheck={false} value={text} disabled={!!busy} onChange={e => setText(e.target.value)} />
        </label>
        <div className="item-actions">
          <button className="btn small primary" disabled={!dirty || !!busy || incomplete} onClick={() => act('guidance', 'guidance', { text }, 'Rules saved.')}>
            {busy === 'guidance' ? <Spinner /> : 'Save rules'}
          </button>
          {incomplete ? <><span className="small muted">Add the rule to your draft before saving.</span>
            <button className="link-quiet" onClick={() => { setWhen(''); setThen(''); }}>Clear fields</button></>
            : text !== coord.guidance.text && dirty && <button className="btn small ghost" onClick={() => setText(coord.guidance.text)} disabled={!!busy || text === coord.guidance.text}>Reset draft</button>}
        </div>
      </section>
      <section>
        <h3>Reply settings</h3>
        <p className="small muted">These settings apply across projects immediately. For exact question and answer pairs, use Answer rules in Project loop.</p>
        <label className="rule-row">
          <span className="switch">
            <input type="checkbox" checked={s.autoDraft} disabled={!!busy} onChange={(e) => set({ autoDraft: e.target.checked })} />
            <span className="track" />
          </span>
          <span>
            <b>Draft replies automatically</b>
            <span className="muted small">
              The agent chosen in Settings reads the repository and prepares up to {s.draftsPerHour} drafts per hour using your account.
            </span>
          </span>
        </label>
        <label className="rule-row">
          <span className="switch">
            <input type="checkbox" checked={s.send} disabled={!!busy} onChange={(e) => set({ send: e.target.checked })} />
            <span className="track" />
          </span>
          <span>
            <b>Send replies from Nethos</b>
            <span className="muted small">
              Applies to all projects. Send starts an idle Claude or Codex turn with your tool permissions, or queues a follow-up in open Codex chats when supported. Handle approvals in the original app.
            </span>
          </span>
        </label>
        <label className="rule-row">
          <span />
          <span>
            <b>Show finished threads in workstreams for</b>{' '}
            <select className="field small" value={s.lookbackDays} disabled={!!busy} onChange={(e) => set({ lookbackDays: Number(e.target.value) })}>
              {[1, 2, 3, 5, 7, 14].map((n) => (
                <option key={n} value={n}>
                  {n} day{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
            <span className="muted small">New activity brings quiet threads back.</span>
          </span>
        </label>
      </section>
    </div>
  );
}

export function CoordinateView(p: Props) {
  return <CoordinateBoard key={p.project.id} {...p} />;
}

const lastBoard = new Map<string,Sub>();
// Direct links to a waiting question should land on the queue, even after visiting Workstreams.
export function showWaitingThreads(projectId:string) { lastBoard.set(projectId,'threads'); }
function CoordinateBoard(props: Props) {
  const activeProject = useRef(true);
  useEffect(() => { activeProject.current = true; return () => { activeProject.current = false; }; }, []);
  // A late request must not swap the next project's board for this one.
  const p: Props = { ...props, setCoord: next => { if (activeProject.current) props.setCoord(next); } };
  const [sub, setSub] = useState<Sub>(()=>p.startInLoop ? 'loop' : lastBoard.get(p.project.id)??'threads');
  useEffect(()=>{lastBoard.set(p.project.id,sub);},[p.project.id,sub]);
  useViewSection(sub);
  const [selection,select] = useState<Decision>();
  const reviewState = useThreadReview(p.project.id, p.coord.generatedAt);
  const reminderKey = 'nethos-old-threads-dismissed:' + p.project.id;
  const [dismissed,setDismissed] = useState('');
  let hidden = dismissed === reminderKey;
  try { hidden ||= localStorage.getItem(reminderKey) === '1'; } catch { /* Per-window fallback. */ }
  const dismiss = () => { setDismissed(reminderKey); try { localStorage.setItem(reminderKey,'1'); } catch { /* Per-window fallback. */ } };
  const reminder = !hidden && reviewState.review && threadReviewReminder(reviewState.review);
  const waits = threadsForReview(p.coord.threads, useStatusClock(), p.coord.items);
  const waiting = waits.length === 1 ? '1 thread needs input' : waits.length + ' threads need input';
  return (
    <div className="coord-workspace">
      <div className="coord-bar">
        <select className="field" aria-label="Coordinate view" value={sub === 'decisions' ? 'timeline' : sub}
          onChange={event => setSub(event.target.value as Sub)}>
          <option value="threads">Review queue</option>
          <option value="loop">Project loop</option>
          <option value="workstreams">Workstreams</option>
          <option value="timeline">History</option>
          <option value="rules">Rules</option>
          <option value="review">Review old threads</option>
        </select>
        {sub === 'threads'
          ? (waits.length || !p.scanNotice) && <h2>{waits.length ? waiting : 'No requests to review'}</h2>
          : (waits.length > 0 || sub === 'review') && <button className="link-quiet" onClick={() => setSub('threads')}>
            <Icon name="chevronLeft" size={14}/> {waits.length ? waiting : 'Review queue'}
          </button>}
        <SharedContext project={p.project} threads={p.coord.threads} selected={selection} clearSelection={()=>select(undefined)}
          openThread={p.openThread} decisions={()=>setSub('decisions')}/>
      </div>
      {sub === 'threads' && <>
        {p.scanNotice}
        {waits.length > 0
          ? <ReviewQueue {...p} waits={waits} />
          : !p.scanNotice && <button className="btn small coord-sec" onClick={() => setSub('loop')}>Set up a thread loop <Icon name="chevronRight" size={14}/></button>}
        <SetAside {...p}/>
        {p.work && <WaitGraph projectName={p.project.name} coord={p.coord} work={p.work} openFeature={p.openFeature} />}
        {reminder && reviewState.review && <div className="thread-review-reminder muted small">
          <button className="link-quiet" title={reminder.label} onClick={() => setSub('review')}>
            Review old threads · {reminder.count}{reviewState.review.truncated ? '+' : ''} last seen {reviewState.review.days}+ days ago
            <Icon name="chevronRight" size={14}/>
          </button>
          <button type="button" className="btn small ghost" aria-label="Dismiss old thread reminder" onClick={dismiss}>Dismiss</button>
        </div>}
      </>}
      {sub === 'loop' && <ProjectLoop key={p.project.id} guidedSetup={p.guidedSetup} sources={p.sources} openBranch={p.openBranch} notify={p.notify} exploreWorkflow={p.exploreWorkflow} project={p.project} threads={p.coord.threads} work={p.work} openThread={p.openThread} openProject={p.openProjectLoop} prepareHandoff={p.prepareHandoff} reviewReply={p.reviewReply} reviewInAsk={p.reviewInAsk} />}
      {sub === 'workstreams' && <WorkstreamsView {...p} />}
      {sub === 'review' && <ThreadReview key={p.project.id} {...p} reviewState={reviewState} />}
      {(sub === 'timeline' || sub === 'decisions') && <Timeline key={sub} {...p} replies={sub === 'decisions'} share={select} />}
      {sub === 'rules' && <Rules {...p} />}
    </div>
  );
}
