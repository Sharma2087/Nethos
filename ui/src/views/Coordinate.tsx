// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { comparePriority,reviewPriorities,type Priority } from '../../../src/core/coord/priority';
import { workingAt } from '../format';
import { useViewSection } from './ViewHelp';
import { Icon } from '../icons';
import { StatusChip } from '../StatusChip';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type CoordEvent, type CoordView, type Decision, type InboxItem, type Project, type RecordNote, type ThreadView, type WorkView } from '../api';
import { Spinner, ToolTag, toolLabel } from '../bits';
import { ago, shortPath } from '../format';
import { decisionCopy, type DecisionEntry, groupWorkingThreads } from '../coordinateThreads';
import { Markdown } from '../markdown';
import { ProjectThreadLinks } from './ProjectThreadLinks';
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
  sources: import('../api').SourceHealth[];
  startInLoop: boolean;
  openMergeOrder?:()=>void;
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

function ItemCard({ item, t, project, coord, rank,  setCoord, notify, askThread, openBranch, openThread }: { item: InboxItem; t?: ThreadView; coord:CoordView; rank?:Priority } & Pick<Props, 'project' | 'setCoord' | 'notify' | 'askThread' | 'openBranch' | 'openThread'>) {
  const { busy, act } = useAct(project, setCoord, notify);
  const tool = toolLabel(item.tool);
  const related=item.kind==='asked' && t?.feature ? coord.threads.filter(o=>o.id!==t.id && o.waitsOn.some(w=>!w.done && w.id===t.feature!.id && (!w.pendingItem || w.pendingItem===item.id))) : [];
  const handed = item.status === 'handed';
  return (
    <div className={`card item ${item.kind}${handed ? ' handed' : ''}`}>
      <div className="item-head">
        <ToolTag tool={item.tool} />
        <button className="item-title link-title" title={`${item.title} · open the thread`} onClick={() => openThread(item.threadId)}>
          {item.title}
        </button>
        <span className="spacer" />
        <StatusChip status={t?.status} />
      </div>
      <div className="item-where">
        {item.branch && (
          <button className="link-quiet mono item-branch" onClick={() => openBranch(item.branch!)}>
            <Icon name="branch" size={14} />{item.branch}
          </button>
        )}
        {t?.feature && <span className="muted">{t.feature.title}</span>}
      </div>

      <div className="item-q">
        {item.kind === 'approval' ? <>{tool} is waiting on {item.question}. Answer it in {tool}.</> : <Markdown text={item.question} />}
      </div>
      {rank && rank.tier>0 && <p className="small muted">{rank.reason}</p>}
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
        <button className="btn small primary" onClick={() => openThread(item.threadId)}>
          {item.kind === 'approval' ? 'Review approval' : handed ? 'Review reply' : 'Reply'}
        </button>
        <button className="btn small ghost" onClick={() => askThread(item.threadId)}>Ask about this thread</button>
        <span className="spacer" />
        {!handed && <button className="btn small ghost" disabled={!!busy} onClick={()=>act('pin','priority',{item:item.id,operation:item.reviewPin?'unpin':'pin'})}>{item.reviewPin?'Unpin':'Review next'}</button>}
        {handed && <span className="muted small">Previously copied. Check the conversation in {tool}.</span>}
        <button className="btn small ghost" disabled={!!busy} onClick={() => act('dismiss','resolve',{item:item.id,action:'dismissed'},'Set aside.')}>Set aside</button>
      </div>
    </div>
  );
}

function ThreadRow({ t, openThread, grouped = false }: { t: ThreadView; openThread: Props['openThread']; grouped?: boolean }) {
  const blocked = t.waitsOn.filter((detail) => !detail.done);
  const context = grouped ? '' : t.feature?.title ?? t.branch ?? '';
  const line = workingAt(t.status, Date.now())
    ? t.running ? `Running ${t.running.tool}${forHow(t.running.since)}` : ''
    : headline(t.reply) || '';
  const updated = t.phase === 'working' ? t.updatedAt : t.since;
  return (
    <button type="button" className="coord-thread-row" onClick={() => openThread(t.id)}>
      <span className="coord-thread-name">
        <strong title={t.title}>{t.title}</strong>
        <span className="coord-thread-line muted">{context && `${context} · `}{line.length > 150 ? `${line.slice(0, 149)}…` : line}</span>
      </span>
      <span className="coord-thread-meta">
        <StatusChip status={t.status} />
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

function Threads(p: Props) {
  const { coord, track } = p;
  const byThread = new Map(coord.threads.map((t) => [t.id, t]));
  const waits = coord.threads.filter(t => t.status?.status === 'needs-you');
  const waitIds = new Set(waits.map(t => t.id));
  const ranks=reviewPriorities(coord.threads);
  const waiting = coord.items.filter(i => waitIds.has(i.threadId) && (i.status === 'open' || i.status === 'handed')).sort((a,b)=>comparePriority(ranks.get(a.threadId)!,ranks.get(b.threadId)!));
  const itemIds = new Set(waiting.map(i => i.threadId));
  const working = coord.threads.filter(t => workingAt(t.status, Date.now()));
  const workingGroups = groupWorkingThreads(working, p.project.branches);
  const finished = coord.threads.filter(t => t.status?.status === 'handed-back' || t.status?.status === 'stopped').sort((a,b) => b.since-a.since);
  const shownIds = new Set([...working,...finished,...waits].map(t => t.id));
  const quiet = coord.threads.filter(t => !shownIds.has(t.id));
  const [all, setAll] = useState(false);
  const [confirmHide, setConfirmHide] = useState<Set<string>>();
  const shown = all ? finished : finished.slice(0, 8);
  const matchingConfirmation = confirmHide?.size === finished.length && finished.every((thread) => confirmHide.has(thread.id));

  return (
    <>
      {waits.length > 0 && <section className="coord-sec">
        <h3 className="sec-h">
          Needs you <span className="n">{waits.length}</span>
        </h3>
        {waiting.map((i) => <ItemCard key={`${i.id}:${i.draft?.at ?? 0}:${i.status}`} item={i} rank={ranks.get(i.threadId)} t={byThread.get(i.threadId)} {...p} />)}
        {waits.filter(t => !itemIds.has(t.id)).map(t => <ThreadRow key={t.id} t={t} openThread={p.openThread} />)}
      </section>}

      {working.length > 0 && <section className="coord-sec">
        <h3 className="sec-h">
          Working <span className="n">{working.length}</span>
        </h3>
        <div className="coord-thread-list">
          {workingGroups.map((group) => group.threads.length === 1 ? (
            <ThreadRow key={group.threads[0].id} t={group.threads[0]} openThread={p.openThread} />
          ) : (
            <section key={group.key} className="coord-thread-group">
              <h4 title={group.checkout || group.label}>{group.label}{group.checkout && <span className="muted"> · {shortPath(group.checkout)}</span>} <span className="muted num">{group.threads.length}</span></h4>
              {group.threads.map((t) => <ThreadRow key={t.id} t={t} openThread={p.openThread} grouped />)}
            </section>
          ))}
        </div>
      </section>}

      {!coord.threads.length && <div className="empty small">No threads are waiting or working.</div>}
      {finished.length > 0 && <details className="coord-sec coord-thread-disclosure" onToggle={(event) => { if (!event.currentTarget.open) setConfirmHide(undefined); }}>
        <summary className="coord-thread-summary"><span className="coord-thread-chevron" aria-hidden="true" /> Handed back <span className="muted num">{finished.length}</span></summary>
        <div className="coord-thread-list">
          {shown.map((t) => <ThreadRow key={t.id} t={t} openThread={p.openThread} />)}
        </div>
        <div className="coord-history-actions">
          {finished.length > shown.length ? <button className="btn small ghost" onClick={() => setAll(true)}>Show {finished.length - shown.length} more</button> : null}
          {all && finished.length > 8 ? <button className="btn small ghost" onClick={() => setAll(false)}>Show fewer</button> : null}
          {finished.length > 1 && (
            <button
              className={`btn small ${matchingConfirmation ? '' : 'ghost'}`}
              title="Stop tracking these here. Each stays in its tool, and a new message brings it back."
              onBlur={() => setConfirmHide(undefined)}
              onClick={() => {
                const sessions = finished.map((thread) => thread.id);
                if (!matchingConfirmation) return setConfirmHide(new Set(sessions));
                setConfirmHide(undefined);
                track({ sessions, closed: true });
              }}
            >
              {matchingConfirmation ? `Confirm hide ${finished.length} threads` : `Hide all ${finished.length} from tracking`}
            </button>
          )}
        </div>
      </details>}
      {p.work && <WaitGraph projectName={p.project.name} coord={coord} work={p.work} openFeature={p.openFeature} />}
      {quiet.length > 0 && <details className="coord-sec"><summary>Other threads · {quiet.length}</summary>
        {quiet.map(t => <ThreadRow key={t.id} t={t} openThread={p.openThread} />)}</details>}
    </>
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
  const [undo, setUndo] = useState<{ id: string; title: string }>();
  const change = async (id: string, title: string, closed: boolean) => {
    setChanging(id);
    try {
      if (closed) {
        const latest = await api.coordReview(p.project.id, days);
        if (!latest.threads.some((thread) => thread.id === id && thread.canHide)) throw new Error('This thread needs another look before hiding. Refresh its review.');
      }
      await api.track(p.project.id, { sessions: [id], closed });
      setUndo(closed ? { id, title } : undefined);
      p.notify(closed ? 'Hidden from tracking in Nethos. New activity brings it back.' : 'Tracking this thread again.');
      p.setCoord(await api.coord(p.project.id));
      await load(true);
    } catch (e) { p.notify(String((e as Error).message ?? e)); }
    finally { setChanging(undefined); }
  };
  const groups = [
    { title: 'Recorded branches landed', kinds: ['merged'], help: 'Known inactive threads with positive git landing evidence. Review the thread before hiding it.' },
    { title: 'Old work to review', kinds: ['unmerged', 'unknown'], help: 'Age does not establish completion. Inspect unknown or unmerged work; these threads are not offered for hiding.' },
    { title: 'Keep visible', kinds: ['protected'], help: 'Open, active, waiting or queued work is protected from this review’s Hide action.' },
  ];
  return <section className="coord-sec thread-review">
    <div className="thread-review-controls">
      <label className="small">Review inactivity of <select className="field" value={days} disabled={!!changing} onChange={(e) => {
        setDays(Number(e.target.value));
      }}>{[1, 3, 7, 14, 30, 60, 90, 180, 365, 730, 3650].map((n) => <option key={n} value={n}>{n} day{n === 1 ? '' : 's'} or more</option>)}</select></label>
      <button className="btn small" disabled={loading || !!changing} onClick={() => { void load(true); }}>{loading ? <Spinner /> : 'Refresh review'}</button>
      {review && <span className="muted small">{review.threads.length} to review · {review.recent} more recent · {review.hidden} hidden here</span>}
    </div>
    <p className="muted small">Only threads in this project’s current scan are included{review?.scanWindowDays ? ` · current scan window: ${review.scanWindowDays} days` : ''}. Earlier history outside that window is not included; legacy records are not attached by a possibly ambiguous project name. Opening this review does not read agent transcripts or run git. Hide changes Nethos’s tracking only; it never stops an agent or deletes a chat, branch or file.</p>
    {review?.scanWindowDays && days >= review.scanWindowDays ? <p className="muted small">This age filter reaches the scan window’s limit, so the list can be empty even when older threads exist. Choose a shorter age here or increase the scan window in Settings.</p> : null}
    {undo && <div className="thread-review-undo small">Hidden: {undo.title}<button className="btn small ghost" disabled={!!changing} onClick={() => { void change(undo.id, undo.title, false); }}>Undo last hide</button></div>}
    {error && <div className="wg-error">{error} <button className="btn small ghost" onClick={() => { void load(true); }}>Try again</button></div>}
    {loading && !review && <div className="muted small"><Spinner /> Reading observed thread evidence…</div>}
    {review?.truncated ? <div className="muted small">Showing the oldest 500; {review.truncated} additional old threads are outside this review’s limit.</div> : null}
    {review && !review.threads.length && <div className="empty small">No observed, tracked thread matches this age filter.</div>}
    {review && groups.map((group) => {
      const rows = review.threads.filter((thread) => group.kinds.includes(thread.kind));
      if (!rows.length) return null;
      return <section className="thread-review-group" key={group.title}>
        <h3 className="sec-h">{group.title}<span className="n">{rows.length}</span></h3>
        <p className="muted small">{group.help}</p>
        {rows.map((thread) => <article className="card flat thread-review-row" key={thread.id}>
          <div className="thread-review-title"><ToolTag tool={thread.tool} /><strong>{thread.title}</strong><span className="tag">{thread.phase === 'unknown' ? 'Status unknown' : thread.phase}</span></div>
          <div className="muted small">Last activity: {thread.updatedAt ? <time dateTime={new Date(thread.updatedAt).toISOString()} title={new Date(thread.updatedAt).toLocaleString()}>{new Date(thread.updatedAt).toLocaleString()} · {ago(thread.updatedAt)} ago</time> : 'unknown'}{thread.branch && <> · <span className="mono">{thread.branch}</span></>}</div>
          {thread.reasons.map((reason) => <div className="small thread-review-reason" key={reason}>{reason}</div>)}
          <div className="item-actions"><button className="btn small" onClick={() => p.openThread(thread.id)}>Inspect thread</button>{thread.branch && <button className="btn small ghost" onClick={() => p.openBranch(thread.branch!)}>Inspect branch</button>}<span className="spacer" />{thread.canHide && <button className="btn small ghost" disabled={!!changing || loading} title="Only stops tracking in Nethos. New activity brings it back; Undo restores it now." onClick={() => { void change(thread.id, thread.title, true); }}>{changing === thread.id ? <Spinner /> : 'Hide from tracking'}</button>}</div>
        </article>)}
      </section>;
    })}
  </section>;
}

const KIND: Record<CoordEvent['kind'], { label: string; tone: string }> = {
  'approval-handled': { label: 'Approval handled', tone: '' },
  asked: { label: 'asked', tone: 'warn' },
  approval: { label: 'approval', tone: 'warn' },
  answered: { label: 'answered', tone: 'info' },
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

function Timeline({ coord }: { coord: CoordView }) {
  if (!coord.events.length)
    return <div className="empty">Nothing yet. Questions, answers, finished turns, features unblocked and merges show up here as they happen.</div>;
  let day = '';
  return (
    <div className="timeline">
      {coord.events.map((e, i) => {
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
            </div>
          </div>
        );
      })}
    </div>
  );
}

const VIA: Record<Decision['via'], string> = { tool: 'typed in the thread', draft: 'drafted here, pasted', nethos: 'sent from Nethos' };

function Decisions({ coord, askAbout, project, notify, share }: { share: (decision:Decision) => void; coord: CoordView; askAbout: (b?: string) => void; project: Project; notify: (m: string) => void }) {
  const [q, setQ] = useState('');
  const [notes, setNotes] = useState<RecordNote[]>([]);
  const [picked, setPicked] = useState<Map<string, DecisionEntry>>(new Map());
  const [copying, setCopying] = useState(false);
  const [notesFailed, setNotesFailed] = useState(false);
  useEffect(() => {
    let current = true;
    api.agentNotes(project.id).then(
      (r) => { if (current) { setNotes(r.notes); setNotesFailed(false); } },
      () => { if (current) { setNotes([]); setNotesFailed(true); } },
    );
    return () => { current = false; };
  }, [project.id, coord.generatedAt]);
  const needle = q.toLowerCase();
  const list = coord.decisions.filter((d) => !needle || [d.question, d.answer, d.thread, d.branch, d.feature?.title].some((t) => t?.toLowerCase().includes(needle)));
  const shownNotes = notes.filter((x) => !needle || [x.text, x.title, x.branch].some((t) => t?.toLowerCase().includes(needle)));
  const visibleNotes = shownNotes.slice(0, 20);
  const pick = (entry: DecisionEntry) => setPicked((prev) => {
    const next = new Map(prev);
    if (prev.has(entry.id)) next.delete(entry.id);
    else next.set(entry.id, entry);
    return next;
  });
  const { ids, hidden, issue } = decisionCopy(picked, [...coord.decisions, ...notes], list, visibleNotes);
  // Copies a Markdown section to the clipboard. Nethos does not write into the repository.
  const copyForAgents = async () => {
    if (!ids.length || copying) return;
    setCopying(true);
    try {
      const r = await api.agentsMd(project.id, ids);
      if (r.count !== ids.length) {
        notify('The selection changed. Nothing was copied. Check the items and try again.');
        return;
      }
      await navigator.clipboard.writeText(r.text);
      notify(`${r.count} item${r.count === 1 ? '' : 's'} copied. Paste the section into AGENTS.md when ready.`);
    } catch (e) {
      notify((e as Error).message || 'Couldn’t reach the clipboard');
    } finally {
      setCopying(false);
    }
  };
  return (
    <>
      <div className="decision-actions">
        <input className="search" aria-label="Search decisions and notes" placeholder="Search decisions and notes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn small" onClick={copyForAgents} disabled={!ids.length || copying}
          aria-describedby="decision-scope" aria-busy={copying} title="Copy a Markdown section to paste into AGENTS.md">
          Copy {picked.size || ids.length} for AGENTS.md
        </button>
        <button className="btn small" onClick={() => askAbout()}>
          Ask about decisions
        </button>
        <button className="btn small ghost" onClick={() => api.open(coord.files.decisions, 'reveal')} disabled={!coord.decisions.length}>
          decisions.md
        </button>
      </div>
      <div className="sc-row decision-scope small" id="decision-scope">
        <span role="status" className={issue ? 'decision-warning' : 'muted'}>
          {issue || (picked.size
            ? `${picked.size} selected${hidden ? ' · ' + hidden + ' hidden by filters or the display limit' : ''}`
            : 'Connected agents can look up your answers. Select items to copy, or copy up to 25 matching answers.')}
        </span>
        {picked.size > 0 && <button className="link-quiet" onClick={() => setPicked(new Map())}>Clear selection</button>}
      </div>
      {notesFailed && <div className="muted small" role="status">Agent notes couldn’t load. Nethos will retry on the next scan.</div>}
      {shownNotes.length > 0 && (
        <>
          <div className="section-title decision-section">
            Agent notes <span className="hint">Unverified{shownNotes.length > 20 ? ' · 20 most recent matches' : ''}</span>
          </div>
          {visibleNotes.map((x) => (
            <div key={x.id} className="card decision">
              <div className="decision-head">
                <input type="checkbox" checked={picked.has(x.id)} onChange={() => pick(x)} aria-label="Include in the copy for AGENTS.md" />
                <span className="muted num">{new Date(x.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                {x.tool && <ToolTag tool={x.tool} />}
                <span className="tag">{x.kind} note</span>
                <span className="decision-thread" title={x.title}>
                  {x.title ?? 'a thread Nethos had not scanned yet'}
                </span>
                <span className="spacer" />
                {x.branch && <span className="muted mono small">{x.branch}</span>}
              </div>
              <div className="decision-q">{x.text}</div>
            </div>
          ))}
        </>
      )}
      <div className="section-title decision-section">Your answers <span className="hint">{list.length}</span></div>
      {!list.length && <div className="empty">{coord.decisions.length ? 'No decision matches.' : 'No decisions yet. They are logged as you answer agents.'}</div>}
      {list.map((d) => (
        <div key={d.id} className="card decision">
          <div className="decision-head">
            <input type="checkbox" checked={picked.has(d.id)} onChange={() => pick(d)} aria-label="Include in the copy for AGENTS.md" />
            <span className="muted num">{new Date(d.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            <ToolTag tool={d.tool} />
            <span className="decision-thread" title={d.thread}>
              {d.thread}
            </span>
            <span className="spacer" />
            {d.feature && <span className="tag">{d.feature.title}</span>}
            {d.branch && (
              <span className="muted mono small" title={d.head ? `at ${d.head}` : undefined}>
                {d.branch}
                {d.head && !d.branch?.startsWith('(') ? ` @ ${d.head.slice(0, 8)}` : ''}
              </span>
            )}
          </div>
          <div className="decision-q">
            <Markdown text={d.question} />
          </div>
          <div className="decision-a">
            <div className="sc-row"><span className="lbl">Answer · {VIA[d.via]}</span>
              {project.sessionIds.includes(d.threadId) && <button type="button" className="link-quiet small" onClick={()=>share(d)}>Share with project…</button>}
            </div>
            <Markdown text={d.answer} />
          </div>
          {d.basis?.length ? <div className="muted small">Based on: {d.basis.join('; ')}</div> : null}
        </div>
      ))}
    </>
  );
}

function Rules({ project, coord, setCoord, notify }: Props) {
  const [text, setText] = useState(coord.guidance.text);
  const { busy, act } = useAct(project, setCoord, notify);
  const dirty = text !== coord.guidance.text || !coord.guidance.saved;
  const s = coord.settings;
  const set = (patch: Partial<typeof s>) => act('settings', 'settings', patch);
  return (
    <div className="rules">
      <div className="card">
        <div className="card-title">How to answer for you</div>
        <div className="muted small" style={{ marginBottom: 8 }}>
          {coord.guidance.saved ? (
            <>
              Saved in <button className="link-quiet mono" onClick={() => api.open(coord.files.guidance, 'reveal')}>guidance.md</button>.
            </>
          ) : (
            'A starting point; nothing is saved until you save it.'
          )}{' '}
          Drafts follow these rules, then the feature’s design docs and earlier decisions. Anything they don’t settle is marked “Your call”.
        </div>
        <textarea className="field rules-text" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="item-actions">
          <button className="btn small primary" disabled={!dirty || !!busy} onClick={() => act('guidance', 'guidance', { text }, 'Rules saved.')}>
            {busy === 'guidance' ? <Spinner /> : 'Save rules'}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Coordinator</div>
        <label className="rule-row">
          <span className="switch">
            <input type="checkbox" checked={s.autoDraft} disabled={!!busy} onChange={(e) => set({ autoDraft: e.target.checked })} />
            <span className="track" />
          </span>
          <span>
            <b>Draft replies automatically</b>
            <span className="muted small">
              As soon as a thread asks you something, draft a reply with the agent chosen in Settings, using your sign-in. At most {s.draftsPerHour} an hour. Drafts read the repo; they never change it.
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
              Only to Claude and Codex threads that no app has open: it resumes them with their CLI, and the thread carries on unattended. Codex runs with your Codex sandbox and approval settings;
              Claude refuses any tool your settings don’t already allow. For a live thread or Cursor chat, reply in its native conversation or leave a message for check-in.
            </span>
          </span>
        </label>
        <label className="rule-row">
          <span />
          <span>
            <b>Keep handed-back threads for</b>{' '}
            <select className="field small" value={s.lookbackDays} disabled={!!busy} onChange={(e) => set({ lookbackDays: Number(e.target.value) })}>
              {[1, 2, 3, 5, 7, 14].map((n) => (
                <option key={n} value={n}>
                  {n} day{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
            <span className="muted small">After that a thread counts as quiet and leaves the board until it does something.</span>
          </span>
        </label>
      </div>
    </div>
  );
}

export function CoordinateView(p: Props) {
  return <CoordinateBoard key={p.project.id} {...p} />;
}

const lastBoard = new Map<string,Sub>();
// Direct links to a waiting question should land on Threads, even after visiting Workstreams.
export function showWaitingThreads(projectId:string) { lastBoard.set(projectId,'threads'); }
function CoordinateBoard(p: Props) {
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
  const waiting = p.coord.threads.filter(t => t.status?.status === 'needs-you').length;
  const subs: { id: Sub; label: string; n?: number }[] = [
    { id: 'threads', label: 'Threads', n: waiting || undefined },
    { id: 'loop', label: 'Project loop' },
    { id: 'workstreams', label: 'Workstreams' },
    { id: 'review', label: 'Review old threads' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'decisions', label: 'Decisions', n: p.coord.decisions.length || undefined },
    { id: 'rules', label: 'Rules' },
  ];
  return (
    <>
      <div className="subbar">
        <div className="seg coord-view-tabs">
          {subs.map((s) => (
            <button key={s.id} className={sub === s.id ? 'sel' : ''} aria-pressed={sub === s.id} onClick={() => setSub(s.id)}>
              {s.label}
              {s.n ? <span className="n">{s.n}</span> : null}
            </button>
          ))}
        </div>
        <SharedContext project={p.project} threads={p.coord.threads} selected={selection} clearSelection={()=>select(undefined)}
          openThread={p.openThread} decisions={()=>setSub('decisions')}/>
      </div>
      {sub === 'threads' && reminder && <div className="thread-review-reminder muted small"><span>{reminder.label}.</span><button className="link-quiet" onClick={() => setSub('review')} title="Review observed evidence. Age alone does not imply completion; nothing is hidden automatically.">Review old threads</button><button type="button" className="btn small ghost" onClick={dismiss}>Dismiss</button></div>}
      {sub === 'threads' && <><Threads {...p} /><ProjectThreadLinks key={p.project.id} project={p.project.id} openThread={p.openThread} /></>}
      {sub === 'loop' && <ProjectLoop key={p.project.id} guidedSetup={p.guidedSetup} sources={p.sources} openBranch={p.openBranch} notify={p.notify} exploreWorkflow={p.exploreWorkflow} project={p.project} threads={p.coord.threads} work={p.work} openThread={p.openThread} openProject={p.openProjectLoop} prepareHandoff={p.prepareHandoff} reviewReply={p.reviewReply} reviewInAsk={p.reviewInAsk} />}
      {sub === 'workstreams' && <WorkstreamsView {...p} />}
      {sub === 'review' && <ThreadReview key={p.project.id} {...p} reviewState={reviewState} />}
      {sub === 'timeline' && <Timeline coord={p.coord} />}
      {sub === 'decisions' && <Decisions share={select} coord={p.coord} askAbout={p.askAbout} project={p.project} notify={p.notify} />}
      {sub === 'rules' && <Rules {...p} />}
    </>
  );
}
