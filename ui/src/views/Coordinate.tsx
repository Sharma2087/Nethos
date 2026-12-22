// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { since } from '../format';
import { useViewSection } from './ViewHelp';
import { Icon } from '../icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type CoordEvent, type CoordView, type Decision, type Project, type WorkView } from '../api';
import { Spinner, ToolTag } from '../bits';
import { Markdown } from '../markdown';
import { questionFocus } from '../threadMessaging';
import { plain } from '../overviewFocus';
import { DepGraph, featureNode } from './DepGraph';
import type { ReviewLoopReply } from './LoopReview';
import { SharedContext } from './SharedContext';
import { ProjectLoop } from './ProjectLoop';
import { WorkstreamsView } from './Workstreams';
import type { ThreadReviewView } from '../../../src/core/coord/types';
import { readReviewDays, saveReviewDays, stopFromReview, threadReviewCache } from '../threadReviewState';
import './coordinate-threads.css';
import './thread-review.css';

type Sub = 'loop' | 'workstreams' | 'review' | 'timeline' | 'decisions' | 'rules';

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
  reviewReply: ReviewLoopReply;
  prepareHandoff:(source:string,destination:string,revision:number,head:string)=>Promise<void>;
  reviewInAsk: (id:string,revision:number) => Promise<void>;
  /** Open a thread's drawer: its last exchange and a reply box. */
  openThread: (id: string) => void;
}

/** Call the server, show the result, surface errors. */
function useAct(project: Project, setCoord: (c: CoordView) => void, notify: (m: string) => void) {
  const [busy, setBusy] = useState<string>();
  const act = async (key: string, action: Parameters<typeof api.coordDo>[1], body: Record<string, unknown>, done?: string) => {
    setBusy(key);
    try {
      setCoord(await api.coordDo(project.id, action, body));
      if (done) notify(done);
      return true;
    } catch (e) {
      notify((e as Error).message);
      return false;
    } finally {
      setBusy(undefined);
    }
  };
  return { busy, act };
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
  type ReviewRow = ThreadReviewView['threads'][number];
  const [undo, setUndo] = useState<{ ids: string[]; title: string; stop?: ReturnType<typeof stopFromReview> }>();
  const [confirm, setConfirm] = useState<string>();
  const [confirmStop, setConfirmStop] = useState<ReviewRow>();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const change = async (ids: string[], title: string, closed: boolean, selected?: ReviewRow) => {
    if (!ids.length || changing) return;
    setConfirm(undefined);
    setConfirmStop(undefined);
    setChanging(ids[0]);
    try {
      let stop = closed ? undefined : undo?.stop;
      if (closed) {
        const latest = await api.coordReview(p.project.id, days);
        if (!mounted.current) return;
        if (selected) stop = stopFromReview(p.project.id, selected, latest);
        else {
          const available = new Set(latest.threads.filter(thread => thread.canHide).map(thread => thread.id));
          if (!ids.every(id => available.has(id))) throw new Error('A thread changed. Refresh before hiding it.');
        }
      }
      if (stop) await api.trackThread(closed ? stop : { ...stop, expected: 'stopped', action: 'restore' });
      else await api.track(p.project.id, { sessions: ids, closed });
      threadReviewCache.invalidate(p.project.id);
      if (!mounted.current) return;
      setUndo(closed ? { ids, title, stop } : undefined);
      if (!closed) p.notify('Tracking again.');
      const [, current] = await Promise.all([load(true), api.coord(p.project.id)]);
      if (mounted.current) p.setCoord(current);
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
      <input className="field" type="search" aria-label="Find a thread" placeholder="Find a thread, branch or tool" value={query} onChange={e => { setConfirmStop(undefined); setQuery(e.target.value); }} />
      <label className="small">Inactive for <select className="field" value={days} disabled={!!changing} onChange={(e) => {
        setDays(Number(e.target.value));
      }}>{[1, 3, 7, 14, 30, 60, 90, 180, 365, 730, 3650].map((n) => <option key={n} value={n}>{n} day{n === 1 ? '' : 's'} or more</option>)}</select></label>
      <button className="btn small" disabled={loading || !!changing} onClick={() => { void load(true); }}>{loading ? <Spinner /> : 'Refresh'}</button>
    </div>
    <p className="muted small">Stop tracking hides a thread in Nethos until you restore it. The original chat stays intact.{review?.scanWindowDays ? ' Last ' + review.scanWindowDays + ' days scanned.' : ''}</p>
    {review?.scanWindowDays && days >= review.scanWindowDays ? <p className="muted small">Choose a shorter interval or increase the scan window in Settings to see older threads.</p> : null}
    {undo && <div className="thread-review-undo small" role="status"><span>{undo.stop ? 'Stopped tracking' : 'Hidden until active'} · {undo.title}</span><button className="btn small ghost" disabled={!!changing} onClick={() => { void change(undo.ids, undo.title, false); }}>Undo</button></div>}
    {error && <div className="wg-error">{error} <button className="btn small ghost" onClick={() => { void load(true); }}>Try again</button></div>}
    {loading && !review && <div className="muted small"><Spinner /> Checking threads…</div>}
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
            {confirm === batch ? 'Confirm hide' : 'Hide'} {eligible.length} until active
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
              <div className="item-actions">
                {thread.branch && p.project.branches.some(b => b.name === thread.branch) && <button className="link-quiet" onClick={() => p.openBranch(thread.branch!)}>Inspect branch</button>}
                {thread.canHide && <button className="link-quiet" disabled={!!changing || loading || !!error} onClick={() => { void change([thread.id], thread.title, true); }}>Hide until active</button>}
              </div>
            </div>
          </details>
          <div className="review-controls">
            <button className="btn small ghost" onClick={() => p.openThread(thread.id)}>Open thread</button>
            {thread.trackingIdentity && <button className="btn small" disabled={!!changing || loading || !!error} aria-expanded={confirmStop === thread}
              onClick={() => setConfirmStop(confirmStop === thread ? undefined : thread)}>{changing === thread.id ? <Spinner /> : 'Stop tracking'}</button>}
          </div>
          {confirmStop === thread && <div className="thread-stop-confirm small">
            <span>{thread.phase === 'unknown' ? 'Last turn unchecked. ' : ''}New activity won’t bring this thread back. Restore it in Threads → Stopped tracking.</span>
            <button className="btn small ghost" onClick={() => setConfirmStop(undefined)}>Cancel</button>
            <button className="btn small primary" disabled={!!changing || loading || !!error} onClick={() => { void change([thread.id], thread.title, true, thread); }}>Confirm stop</button>
          </div>}
        </article>)}
      </section>;
    })}
  </section>;
}

const KIND: Record<CoordEvent['kind'], { label: string; tone: string }> = {
  'approval-handled': { label: 'Prompt closed', tone: '' },
  asked: { label: 'asked', tone: 'warn' },
  possible: { label: 'Possible question', tone: '' },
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
  const { busy, act } = useAct(project, setCoord, notify);
  const { guidance } = coord;
  const saved = guidance.saved ? guidance.text.trimEnd() : '';
  const [mode, setMode] = useState<'add' | 'edit'>();
  const [when, setWhen] = useState('');
  const [then, setThen] = useState('');
  const [draft, setDraft] = useState({ original: '', text: '' });
  const start = (value: 'add' | 'edit') => {
    setWhen(''); setThen('');
    setDraft({ original: saved, text: guidance.text });
    setMode(value);
  };
  // Never include the unsaved starter template in a one-rule save.
  const bullet = when.trim() && then.trim() ? '- When ' + when.trim() + ', ' + then.trim() : '';
  const duplicate = !!bullet && saved.split('\n').some(line => line.trim() === bullet);
  const text = mode === 'add' ? (saved ? saved + '\n\n' : '') + bullet : draft.text;
  const stale = draft.original !== saved;
  const disabled = !!busy || stale || (mode === 'add' ? !bullet || duplicate : guidance.saved && text.trimEnd() === saved);
  const save = async () => {
    if (!disabled && await act('guidance', 'guidance', { text }, mode === 'add' ? 'Rule saved.' : 'Rules saved.')) setMode(undefined);
  };
  const s = coord.settings;
  const set = (patch: Partial<typeof s>) => act('settings', 'settings', patch);
  return (
    <div className="rules">
      <section>
        <header className="coord-intro">
          <div>
            <h2>Saved rules</h2>
            <p>{saved ? 'These rules guide reply drafts for this project.' : 'No saved rules yet. Add one to guide reply drafts for this project.'}</p>
          </div>
          {!mode && <div className="rule-actions">
            <button className="btn small ghost" onClick={() => start('edit')}>{guidance.saved ? 'Edit rules' : 'Use template'}</button>
            <button className="btn small primary" onClick={() => start('add')}>Add new rule</button>
          </div>}
        </header>
        {mode && <form className="rule-editor" onSubmit={e => { e.preventDefault(); void save(); }}>
          {mode === 'add' ? <div className="rule-builder">
            <label>When<input autoFocus className="field" disabled={!!busy} value={when} onChange={e => setWhen(e.target.value)} placeholder="a change removes an API route"/></label>
            <label>Then<input className="field" disabled={!!busy} value={then} onChange={e => setThen(e.target.value)} placeholder="ask for mobile sign-off first"/></label>
          </div> : <label className="rule-guidance">
            {guidance.saved ? 'Project guidance' : 'Review the template before saving'}
            <textarea autoFocus className="field rules-text" spellCheck={false} value={draft.text} disabled={!!busy} onChange={e => setDraft({ ...draft, text: e.target.value })} />
          </label>}
          {stale ? <p className="small" role="alert">Saved rules changed. Copy your edits, then cancel and reopen.</p>
            : duplicate && <p className="small" role="status">This rule is already saved.</p>}
          <div className="rule-actions">
            {mode === 'edit' && guidance.saved && <button type="button" className="link-quiet mono" onClick={() => api.open(coord.files.guidance, 'reveal')}>guidance.md</button>}
            <button type="button" className="btn small ghost" disabled={!!busy} onClick={() => setMode(undefined)}>Cancel</button>
            <button type="submit" className="btn small primary" disabled={disabled}>
              {busy === 'guidance' ? <Spinner /> : mode === 'add' ? 'Save rule' : 'Save rules'}
            </button>
          </div>
        </form>}
        {mode !== 'edit' && saved && <div className="saved-rules"><Markdown text={saved} /></div>}
      </section>
      <details className="coord-aside rule-settings">
        <summary>Reply settings · All projects</summary>
        <p className="small muted">Changes apply immediately across projects. To automate replies, choose Project loops → New loop → Auto-answer.</p>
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
              Applies to all projects. Send can resume idle threads, message a verified open Claude chat or queue a follow-up in Codex. Handle approvals in the original app.
            </span>
          </span>
        </label>
        <label className="rule-row">
          <span />
          <span>
            <b>Recent activity window</b>{' '}
            <select className="field small" value={s.lookbackDays} disabled={!!busy} onChange={(e) => set({ lookbackDays: Number(e.target.value) })}>
              {[1, 2, 3, 5, 7, 14].map((n) => (
                <option key={n} value={n}>
                  {n} day{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
            <span className="muted small">Applies to Home, Overview, Threads and Workstreams across projects. New activity brings quiet threads back.</span>
          </span>
        </label>
      </details>
    </div>
  );
}

export function CoordinateView(p: Props) {
  return <CoordinateBoard key={p.project.id} {...p} />;
}

const lastBoard = new Map<string,Sub>();
function InspectThreads(p: Props) {
  const reviewState = useThreadReview(p.project.id, p.coord.generatedAt);
  return <ThreadReview {...p} reviewState={reviewState} />;
}

function CoordinateBoard(props: Props) {
  const activeProject = useRef(true);
  useEffect(() => { activeProject.current = true; return () => { activeProject.current = false; }; }, []);
  // A late request must not swap the next project's board for this one.
  const p: Props = { ...props, setCoord: next => { if (activeProject.current) props.setCoord(next); } };
  const [sub, setSub] = useState<Sub>(()=>p.startInLoop ? 'loop' : lastBoard.get(p.project.id)??'loop');
  useEffect(()=>{ if (p.startInLoop) setSub('loop'); }, [p.startInLoop]);
  useEffect(()=>{lastBoard.set(p.project.id,sub);},[p.project.id,sub]);
  useViewSection(sub);
  const [selection,select] = useState<Decision>();
  return (
    <div className="coord-workspace">
      <div className="coord-bar">
        <select className="field" aria-label="Coordinate view" value={sub === 'decisions' ? 'timeline' : sub}
          onChange={event => setSub(event.target.value as Sub)}>
          <option value="loop">Project loops</option>
          <option value="workstreams">Workstreams</option>
          <option value="timeline">History</option>
          <option value="rules">Rules</option>
          <option value="review">Inspect threads</option>
        </select>
        <SharedContext project={p.project} threads={p.coord.threads} selected={selection} clearSelection={()=>select(undefined)}
          openThread={p.openThread} decisions={()=>setSub('decisions')}/>
      </div>
      {p.scanNotice}
      {sub === 'loop' && <ProjectLoop key={p.project.id} guidedSetup={p.guidedSetup} sources={p.sources} openBranch={p.openBranch} notify={p.notify} exploreWorkflow={p.exploreWorkflow} project={p.project} threads={p.coord.threads} work={p.work} openThread={p.openThread} openProject={p.openProjectLoop} prepareHandoff={p.prepareHandoff} reviewReply={p.reviewReply} reviewInAsk={p.reviewInAsk} />}
      {sub === 'workstreams' && <>
        <WorkstreamsView {...p} />
        {p.work && <WaitGraph projectName={p.project.name} coord={p.coord} work={p.work} openFeature={p.openFeature} />}
      </>}
      {sub === 'review' && <InspectThreads {...p} />}
      {(sub === 'timeline' || sub === 'decisions') && <Timeline key={sub} {...p} replies={sub === 'decisions'} share={select} />}
      {sub === 'rules' && <Rules {...p} />}
    </div>
  );
}
