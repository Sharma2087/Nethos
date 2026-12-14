// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { UsageBadge } from '../AccountUsage';
import { GuideBot } from '../GuideBot';
import { workingAt } from '../format';
import { StatusChip } from '../StatusChip';
import { pendingThreadQuestion } from '../../../src/core/coord/types';
import { PeerReviewDialog } from './PeerReviewDialog';
import { ThreadLinkPicker } from './ProjectThreadLinks';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { api, replyEditor, subscribe, type Session, type ThreadDetail } from '../api';
import { ModelPicker } from '../ModelPicker';
import { useModelCatalog } from '../useModelCatalog';
import { BranchName, Spinner, ToolTag, toolLabel } from '../bits';
import { Markdown } from '../markdown';
import { ago, since, tildify } from '../format';
import { threadDrafts } from '../threadDrafts';
import { currentThreadExchange, mailboxReceipt, previousThreadMessages, replyEvidence, replyObservations } from '../threadMessaging';
import './thread-messaging.css';
import { ContextDetails, ContextStrip, useThreadContext } from './ThreadContextPanel';
import { contextLine } from '../threadContext';

const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
export type ThreadAskTarget = Pick<Session, 'id' | 'title' | 'tool'> & { pendingQuestion?: string };

/**
 * One thread in full, from anywhere a thread shows: where it stands, what it last said, your
 * last message, and one reply box. Offer a composer when a turn or a check-in can carry the reply.
 */
export function ThreadDrawer(props: Parameters<typeof ThreadContents>[0]) {
  return <ThreadContents key={props.id} {...props} />;
}

function ThreadContents({
  id,
  stamp,
  embedded = false,
  close,
  notify,
  openBranch,
  openThread,
  askAbout,
  projects,
}: {
  id: string;
  /** Changes when the server has news, so the drawer reads again. */
  stamp: unknown;
  embedded?: boolean;
  close: () => void;
  notify: (m: string) => void;
  openBranch: (projectId: string, branch: string) => void;
  openThread: (id: string) => void;
  projects: { id: string; name: string }[];
  askAbout: (projectId: string, thread: ThreadAskTarget) => void;
}) {
  const [d, setD] = useState<ThreadDetail>();
  const [err, setErr] = useState<string>();
  const draft = useSyncExternalStore(useCallback((listener: () => void) => threadDrafts.subscribe(id, listener), [id]), useCallback(() => threadDrafts.get(id), [id]), useCallback(() => threadDrafts.get(id), [id]));
  const text = draft.text;
  const setText = (next: string) => threadDrafts.text(id, next, d?.replyEdit?.key);
  const editKey = d?.replyEdit?.key;
  const staleDraft = !!d && draft.replyKey !== undefined && draft.replyKey !== (editKey ?? null);
  const anotherEditor = d?.replyEdit?.owner === 'other';
  const [editError,setEditError] = useState('');
  const editing = !!text && !!draft.replyKey && !staleDraft;
  const editorFor = (saved:typeof draft) => {
    const key = saved.replyKey ?? editKey;
    if (saved.replyKey !== undefined && saved.replyKey !== (editKey ?? null)) throw new Error('Review the current exchange before using this draft.');
    return key ? replyEditor(key) : undefined;
  };
  const [busy, setBusy] = useState<string>();
  const [reviewDetail, setReviewDetail] = useState<ThreadDetail>();
  const [fullReply, setFullReply] = useState(embedded);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  // The model and effort for a reply sent from here; '' keeps the thread's own.
  const pick = draft;
  const [leaveMessage, setLeaveMessage] = useState(draft.loop?.kind==='conflict');
  const [failedDestination, setFailedDestination] = useState<string>();
  const [launchNotice, setLaunchNotice] = useState<{text: string; error?: boolean}>();
  const [replyUpdated, setReplyUpdated] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const replyId = useId();
  const replyRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const latestId = useRef(id);
  const request = useRef(0);
  latestId.current = id;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++; }; }, []);

  const sendAvailable = d?.deliver.send.ok && (d.session.tool === 'claude' || d.session.tool === 'codex');
  const { catalog, error: modelsError, retry: retryModels } = useModelCatalog(!!sendAvailable);

  const load = useCallback(() => {
    const serial = ++request.current;
    return api.thread(id).then(
      (detail) => { if (mounted.current && latestId.current === id && serial === request.current) {
        if (detail.session.id !== id) return setErr('The returned thread does not match this recipient. Refresh before replying.');
        if (replyObservations.observe(id, replyEvidence(detail))) setReplyUpdated(true);
        setD(detail); setErr(undefined);
      } },
      (e) => { if (mounted.current && latestId.current === id && serial === request.current) setErr(String(e.message)); },
    );
  }, [id]);

  useEffect(() => {
    load();
  }, [load, stamp]);
  // How full its context is, what it runs in and its MCP servers: read again whenever the thread moves on.
  const context = useThreadContext(id, d?.session.updatedAt);

  useEffect(() => subscribe(event => {
    if (event.type === 'reply-edit' && event.thread === id) void load();
  },load),[id,load]);

  useEffect(() => {
    setEditError('');
    if (!editing || !editKey) return;
    let active = true;
    const release = () => { void api.editReply(id,'release',editKey).catch(()=>{}); };
    const sync = () => {
      if (document.visibilityState === 'hidden') { release(); return; }
      void api.editReply(id,'claim',editKey).then(
        () => { if (active) setEditError(''); },
        error => { if (active) { setEditError(error.message); void load(); } },
      );
    };
    sync();
    const timer = setInterval(sync,15_000);
    document.addEventListener('visibilitychange',sync);
    return () => { active=false; clearInterval(timer); document.removeEventListener('visibilitychange',sync); release(); };
  },[editing,editKey,id,load]);
  // An abandoned window may expire without emitting an event.
  useEffect(() => {
    if (!anotherEditor) return;
    const timer = setInterval(load,15_000);
    return () => clearInterval(timer);
  },[anotherEditor,load]);

  // A draft written for this thread starts the reply, once.
  useEffect(() => {
    const answer = d?.item?.status === 'handed' ? d.item.answer : d?.item?.draft?.answer;
    if (answer) threadDrafts.seed(id,answer);
  }, [d, id]);

  useEffect(() => {
    if (embedded) { heading.current?.focus({ preventScroll: true }); return; }
    const node = dialog.current;
    const previousFocus = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [embedded]);

  const s = d?.session;
  const tool = s ? toolLabel(s.tool) : '';
  const projectId = d?.project?.id;
  const verifiedBranch = d?.verifiedBranch;
  const renderBranch = (name: string) => name === verifiedBranch && projectId
    ? <button className="link-quiet mono" onClick={() => openBranch(projectId, name)}><BranchName name={name} /></button>
    : <BranchName name={name} />;
  const showFeedback = (text: string, error?: boolean) => {
    if (mounted.current) setFeedback({ text, error });
    else notify(text);
  };

  const run = async (name: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(name);
    setFeedback(undefined);
    try {
      await fn();
      if (done) showFeedback(done);
      if (mounted.current) await load();
    } catch (e) {
      showFeedback(String((e as Error).message), true);
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  };

  const destination = d?.destinations[0];
  const open = (target: ThreadDetail['destinations'][number]) => run('open', async () => {
    setLaunchNotice(undefined);
    try {
      const result = await api.threadOpen(id, target.key);
      setFailedDestination(undefined);
      setLaunchNotice({ text: result.message });
    } catch (e) {
      setFailedDestination(destination?.key);
      setLaunchNotice({ text: (e as Error).message, error: true });
    }
  });

  const send = () =>
    run(
      'send',
      async () => {
        const submitted = threadDrafts.get(id);
        await api.threadMessage(id, submitted.text, { model: submitted.model || undefined, effort: submitted.effort || undefined, reviewGuard: submitted.loop, editor:editorFor(submitted) });
        threadDrafts.submitted(id, submitted.revision);
      },
      `Next turn requested for “${s?.title ?? id}” in ${tool}. Check its transcript for a response.`,
    );

  const queueTooLong = text.length > 2000 || text.split(/\r\n?|\n|\u2028|\u2029/).length > 40;
  const queue = () => {
    if (queueTooLong) return showFeedback('Queued messages hold up to 2,000 characters and 40 lines. Shorten it before queueing.', true);
    return run(
      'queue',
      async () => {
        const submitted = threadDrafts.get(id);
        await api.threadQueue(id, submitted.text, submitted.loop,editorFor(submitted));
        threadDrafts.submitted(id, submitted.revision);
      },
      'Queued for the next Nethos check-in. This does not start or wake the agent.',
    );
  };

  const nativeFirst = d?.deliver.best === 'native' || d?.phase === 'approval';
  const best = d?.deliver.best === 'send' ? 'send' : 'queue';
  const primary = best === 'send' ? send : queue;
  const showComposer = !!d && d.phase !== 'approval' && (!nativeFirst || (leaveMessage && d.deliver.queue.ok));
  const differentBranches = s?.reportedBranch && d?.checkoutBranch && s.reportedBranch !== d.checkoutBranch;
  const deliveryButtons = [
    ...(d?.deliver.send.ok ? [{ key: 'send', label: 'Start next turn', action: send, why: d.deliver.send.why, disabled: false }] : []),
    ...(d?.deliver.queue.ok ? [{ key: 'queue', label: 'Queue for check-in', action: queue, why: d.deliver.queue.why, disabled: queueTooLong }] : []),
  ].sort((a, b) => Number(b.key === best) - Number(a.key === best));
  const canReply = !!s && !err;
  const canDeliver = canReply && !staleDraft && !anotherEditor;
  const previous = d ? previousThreadMessages(d) : [];
  const reply = d ? replyEvidence(d) : undefined;
  const queued = d?.deliver.queued.filter((message) => message.status === 'queued').length ?? 0;
  const questionOptions = d?.question?.options ?? d?.item?.options ?? [];
  const question = d?.phase === 'asked' ? d.question?.text ?? d.item?.question : undefined;
  const exchange = currentThreadExchange(reply?.text, question, fullReply);

  const imageScope = projectId ? { project: projectId, thread: id } : undefined;
  const secondaryActions = d && s && <>
    <button className="btn small" disabled={!!err || !d.threadLinkIdentity} onClick={() => setReviewDetail(d)}>Get a second opinion</button>
    {projectId && <button className="btn small ghost" disabled={!!busy || !!err}
      title={s.closed ? 'Track this thread again' : 'Hide this thread from Nethos tracking until new activity'}
      onClick={() => run('track', () => api.track(projectId, { sessions: [s.id], closed: !s.closed }), s.closed ? 'Tracking again.' : 'Hidden from tracking until new activity.')}>
      {busy === 'track' ? <Spinner /> : s.closed ? 'Restore tracking' : 'Hide from tracking'}
    </button>}
  </>;

  const contents = <>
      <header className="drawer-head thread-head">
        <div className="thread-heading">
          <h2 className="thread-title" ref={heading} tabIndex={-1} id={titleId}>{s?.title || 'Thread'}</h2>
          <button className="btn small ghost thread-close" onClick={close} aria-label={embedded ? "Back to chat list" : "Close thread drawer"} title={embedded ? "Back to chat list" : "Close thread drawer"}>
            {embedded ? <><span className="chat-close-wide" aria-hidden="true">×</span><span className="chat-back-compact" aria-hidden="true">‹ Chats</span></> : '×'}
          </button>
        </div>
        {d && s && (
          <>
            <div className="thread-meta">
              <ToolTag tool={s.tool} />
              <UsageBadge tool={s.tool} />
              <StatusChip status={d.session.status} />
              {s.updatedAt > 0 && <span className="muted" title={new Date(s.updatedAt).toLocaleString()}>Active {since(s.updatedAt)}</span>}
              {!!queued && <span className="tag" title="Waiting for the thread’s next Nethos check-in">{queued} queued</span>}
            </div>
            {launchNotice && <div className={launchNotice.error ? 'thread-feedback bad' : 'thread-feedback muted'} role={launchNotice.error ? 'alert' : 'status'}>{launchNotice.text}</div>}
            {differentBranches && <div className="thread-scope-notice">Thread last reported <code>{s.reportedBranch}</code> · checkout at last scan <code>{d.checkoutBranch}</code></div>}
            {context && (!embedded || contextLine(context) || context.session.length > 0) && <ContextStrip c={context} />}
            <div className="thread-head-actions">
              {destination && <button className={nativeFirst ? 'btn small primary' : 'btn small'} disabled={!!busy || !!err} onClick={() => void open(destination)}>
                {busy === 'open' ? <><Spinner /> Opening…</> : destination.label}
              </button>}
              {projectId && <button className={nativeFirst ? "btn small" : "btn small primary"} disabled={!!err} onClick={() => askAbout(projectId, { ...s, pendingQuestion: pendingThreadQuestion(d) })}>Ask about this thread</button>}
              {failedDestination && failedDestination === destination?.key && d.destinations.slice(1).map(other =>
                <button className="btn small" key={other.key} disabled={!!busy || !!err} onClick={() => void open(other)}>{other.label}</button>)}
              <details className="chat-actions" onBlur={e => {
                if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
              }} onKeyDown={e => {
                if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); }
              }}><summary className="btn small">More actions</summary><div>{secondaryActions}</div></details>
            </div>
          </>
        )}
      </header>

      <div className="drawer-body thread-content">
        {err && <div className="thread-alert" role="alert">{err} <button className="link-quiet" onClick={() => void load()}>Refresh thread</button></div>}
        {!d && !err && <p className="muted" role="status"><GuideBot working /> Reading thread…</p>}
        {d && s && (
          <>
            {replyUpdated && <div className="thread-response-update" role="status">
              <span>A new reply is available.</span>
              <button className="link-quiet" onClick={() => {
                const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                replyRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
                replyRef.current?.focus({ preventScroll: true });
                setReplyUpdated(false);
              }}>Jump to reply</button>
            </div>}

            <section className="thread-current" tabIndex={-1} ref={replyRef} aria-label="Current exchange">
              <div className="thread-section-head">
                <div>
                  <h3>{d.phase === 'asked' ? 'Waiting for your reply' : d.phase === 'approval' ? 'Approval requested' : 'Latest reply'}</h3>
                  {reply?.at && <time className="muted small" dateTime={new Date(reply.at).toISOString()} title={new Date(reply.at).toLocaleString()}>{since(reply.at)}</time>}
                </div>
                <button className="link-quiet small" disabled={!!busy} onClick={() => void run('refresh', async () => {})}>
                  {busy === 'refresh' ? 'Checking…' : 'Check for response'}
                </button>
              </div>
              {workingAt(d.session.status, Date.now()) && d.session.status?.strength === 'confirmed' && d.running && <p className="thread-now" role="status"><GuideBot working /> Running {d.running.tool}{d.running.since ? ` for ${ago(d.running.since)}` : ''}</p>}
              {d.phase === 'approval' && <p className="thread-now">{tool} is waiting on {d.waiting ?? d.item?.question ?? 'your approval'}. Open {tool} to respond.</p>}
              <div id={replyId}>
                {exchange.question && <div className="thread-question"><Markdown scope={imageScope} text={exchange.question} /></div>}
                {exchange.text && <div className="thread-reply"><Markdown scope={imageScope} text={exchange.text} /></div>}
                {!reply && !exchange.question && d.phase !== 'working' && d.phase !== 'approval' && <p className="muted small">No readable reply yet.</p>}
              </div>
              {exchange.clipped && <button className="link-quiet small thread-read-more" aria-expanded={fullReply} aria-controls={replyId} onClick={() => setFullReply(!fullReply)}>
                {fullReply ? 'Show less' : 'Read full reply'}
              </button>}
              {showComposer && d.phase === 'asked' && !!questionOptions.length && <div className="item-options">
                {questionOptions.map((option) => <button key={option} className={`btn small${text === option ? ' sel' : ''}`} aria-pressed={text === option} disabled={!canReply} onClick={() => setText(option)}>{option}</button>)}
              </div>}
            </section>

            <div className="thread-disclosures">
              {previous.length > 0 && <details className="thread-disclosure" onToggle={event => setHistoryOpen(event.currentTarget.open)}>
                <summary><span>Previous messages</span><span className="muted">{previous.length}</span></summary>
                <div className="thread-disclosure-body thread-msgs">
                  {historyOpen && previous.map((message, index) => <div className={`thread-msg ${message.who}`} key={index}>
                    <div className="who">{message.who === 'you' ? 'You' : tool}{message.at ? ` · ${since(message.at)}` : ''}</div>
                    <div className="body">{message.who === 'thread' ? <Markdown scope={imageScope} text={message.text} /> : message.text}</div>
                  </div>)}
                </div>
              </details>}

              {d.deliver.queued.length > 0 && <details className="thread-disclosure">
                <summary><span>Delivery history</span><span className="muted">{queued ? `${queued} waiting` : d.deliver.queued.length}</span></summary>
                <div className="thread-disclosure-body thread-mailbox">
                  {d.deliver.queued.map((message) => {
                    const receipt = mailboxReceipt(message);
                    return <div className="thread-mail" key={message.id}>
                      <div className="thread-mail-body">
                        <strong>{receipt.label}{message.status === 'delivered' && message.deliveredAt ? ` · ${since(message.deliveredAt)}` : ''}</strong>
                        <div>{message.text}</div>
                        <div className="muted small">{receipt.detail}</div>
                      </div>
                      {message.status === 'queued' && <button className="btn small ghost" disabled={!!busy || !!err} onClick={() => run(`cancel:${message.id}`, () => api.threadQueueCancel(id, message.id), 'Queued message cancelled.')}>
                        {busy === `cancel:${message.id}` ? <Spinner /> : 'Cancel'}
                      </button>}
                    </div>;
                  })}
                </div>
              </details>}

              {(d.side.length > 0 || d.parent) && <details className="thread-disclosure">
                <summary><span>Related chats</span><span className="muted">{d.side.length + Number(!!d.parent)}</span></summary>
                <div className="thread-disclosure-body">
                  {d.parent && <button className="thread-side" onClick={() => openThread(d.parent!.id)}><span className="t">{d.parent.title}</span><span className="muted small">Parent</span></button>}
                  {d.side.map((chat) => <button className="thread-side" key={chat.id} onClick={() => openThread(chat.id)}><span className="t">{chat.title}</span><span className="muted num">{ago(chat.updatedAt)}</span></button>)}
                </div>
              </details>}

              {context && <details className="thread-disclosure">
                <summary><span>Context and tools</span><span className="muted">{contextLine(context) ?? context.runner.name}</span></summary>
                <div className="thread-disclosure-body">
                  <ContextDetails c={context} />
                </div>
              </details>}

              <details className="thread-disclosure">
                <summary><span>Thread details</span>{differentBranches && <span className="muted">Why this branch?</span>}</summary>
                <div className="thread-disclosure-body">
                  <dl className="thread-meta-list">
                    {d.project && <><dt>Project</dt><dd>{d.project.name}</dd></>}
                    {s.reportedBranch && s.reportedBranch !== d.checkoutBranch && <><dt>Thread reported</dt><dd>{renderBranch(s.reportedBranch)}</dd></>}
                    {d.checkoutBranch && <><dt>Checkout branch</dt><dd>{renderBranch(d.checkoutBranch)}</dd></>}
                    {verifiedBranch && verifiedBranch !== d.checkoutBranch && verifiedBranch !== s.reportedBranch && <><dt>Linked branch</dt><dd>{renderBranch(verifiedBranch)}</dd></>}
                    {!verifiedBranch && !d.checkoutBranch && !s.reportedBranch && s.branch && <><dt>Last seen on</dt><dd>{renderBranch(s.branch)}</dd></>}
                    <dt>Checkout</dt><dd className="mono">{tildify(s.worktreePath ?? s.cwd)}{s.meta?.cwdMissing ? ' · folder missing' : ''}</dd>
                    <dt>Thread ID</dt><dd className="mono">{s.id}</dd>
                    {s.model && <><dt>Model</dt><dd>{s.model}{s.effort ? ` · ${s.effort}` : ''}</dd></>}
                    {s.kind !== 'main' && <><dt>Kind</dt><dd>{s.kind === 'side' ? 'Side chat' : s.kind}</dd></>}
                    <dt>Started</dt><dd>{since(s.createdAt)}</dd>
                    {!!(s.stats?.turns || s.stats?.tokens) && <><dt>Usage</dt><dd>{[s.stats?.turns ? `${s.stats.turns} turns` : '', s.stats?.tokens ? `${compact(s.stats.tokens)} tokens` : ''].filter(Boolean).join(' · ')}</dd></>}
                    {d.feature && <><dt>Feature</dt><dd>{d.feature.title}<small className="thread-provenance">{d.feature.matchReason || 'Associated in Plan'}{d.feature.observedAt ? ' · Plan read ' + since(d.feature.observedAt) : ''}</small></dd></>}
                    {!!d.waitsOn.length && <><dt>Dependencies</dt><dd>{d.waitsOn.map((dependency) => <div key={dependency.id}>{dependency.title} · {dependency.done ? 'Done' : `${dependency.remaining} tickets left`}</div>)}</dd></>}
                    <dt>Source</dt><dd>{tool} transcript and reported activity{d.scannedAt ? ` · Project scanned ${since(d.scannedAt)}` : ''}</dd>
                  </dl>
                  {s.kind === 'main' && d.threadLinkIdentity && <ThreadLinkPicker identity={d.threadLinkIdentity} thread={s.id} projects={projects.filter(p => p.id !== projectId)} notify={notify} />}
                </div>
              </details>

              <details className="thread-disclosure">
                <summary><span>Reply options</span></summary>
                <div className="thread-disclosure-body muted small">
                  {d.item?.draft?.basis?.length ? <details><summary>Sources for the draft</summary><ul>{d.item.draft.basis.map((source,i)=><li key={i}>{source}</li>)}</ul></details> : null}
                  {sendAvailable && <ModelPicker
                    catalog={s.tool === 'claude' ? catalog?.claude : catalog?.codex}
                    error={modelsError} retry={retryModels}
                    model={pick.model}
                    effort={pick.effort}
                    onChange={(model, effort) => threadDrafts.pick(id, model, effort)}
                    keep={{ model: `Thread model${s.model ? ` · ${s.model}` : ''}`, modelId: s.model, effort: s.effort ? `Thread effort (${s.effort})` : 'Thread effort', effortId: s.effort }}
                    disabled={!!busy}
                  />}
                  {d.deliver.send.ok && <p>Start next turn resumes the eligible idle chat in the background with the selected model and effort.</p>}
                  {d.deliver.queue.ok && <p>Queue holds up to 2,000 characters and 40 lines. A check-in returns the message to the caller for this thread. {s.tool === 'cursor' ? 'Checkout-based pickup does not verify the exact Cursor chat.' : 'The receipt records delivery to that caller.'}</p>}
                  <p>Drafts stay in this Nethos window until it closes.</p>
                </div>
              </details>
            </div>
          </>
        )}
      </div>

      {d && s && <footer className="thread-composer">
        {feedback && <div className={`thread-feedback ${feedback.error ? 'bad' : 'muted'}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</div>}
        {showComposer ? <>
        {d.item?.drafting ? <div className="item-draft muted" role="status"><GuideBot working /> Drafting a reply…</div>
          : d.item?.draft ? <div className="item-draft"><span className={`tag ${d.item.draft.needsYou ? 'warn' : 'ok'}`}>{d.item.draft.needsYou ? 'Your call' : `${d.item.draft.confidence} confidence`}</span><span className="thread-draft-why" title={d.item.draft.why}>{d.item.draft.why}</span></div>
            : d.item?.draftError ? <div className="item-draft bad">Draft failed · {d.item.draftError}</div> : null}
        {staleDraft ? <div className="thread-feedback" role="status">The question or its reply changed. Your draft is kept here. <button className="link-quiet" disabled={!!busy} onClick={()=>threadDrafts.bindQuestion(id,editKey ?? null)}>{editKey ? 'Use draft for this question' : 'Use draft as a new message'}</button></div>
          : anotherEditor ? <div className="thread-feedback muted" role="status">Another Nethos window is editing this reply. You can keep a draft here.</div>
          : editError && <div className="thread-feedback" role="status">{editError}</div>}
        {draft.loop && <div className="muted small">{draft.loop.kind === 'conflict' ? 'From branch review · recipient and both revisions checked on reply.' : draft.loop.kind === 'handoff' ? 'Handoff · source commit and recipient checked again on reply.' : 'From your workflow · question checked again on reply.'} <button className="link-quiet" onClick={() => threadDrafts.detach(id)} disabled={!!busy}>Use as a manual draft</button></div>}
        <textarea
          className="field item-answer"
          rows={2}
          value={text}
          aria-label={`Reply to ${s.title}`}
          placeholder={best === 'send' ? 'Write a reply…' : 'Leave a message for the next check-in…'}
          disabled={!canReply}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && text.trim() && !busy && canDeliver) {
              e.preventDefault();
              primary();
            }
          }}
        />
        <div className="item-actions thread-composer-actions">
          {deliveryButtons.map((button) => (
            <button key={button.key} className={`btn small${button.key === best ? ' primary' : ''}`} disabled={!canDeliver || !text.trim() || !!busy || button.disabled} onClick={button.action} title={button.disabled ? 'Queued messages hold up to 2,000 characters and 40 lines.' : button.why || undefined}>
              {busy === button.key ? <Spinner /> : button.label}
            </button>
          ))}
          {d.item?.kind === 'asked' && projectId && <button className="btn small ghost" disabled={!canReply || !!busy || d.item.drafting} onClick={() => {
            threadDrafts.redraft(id);
            void run('draft', () => api.coordDo(projectId, 'draft', { item: d.item!.id }));
          }}>{d.item.draft ? 'Redraft' : 'Draft a reply'}</button>}
        </div>
        {(best === 'queue' || !!text.trim()) && <div className="thread-composer-note muted small">
          {best === 'queue' ? queueTooLong ? 'Queue allows up to 2,000 characters and 40 lines.' : d.deliver.queue.why : 'Resumes this idle thread.'}
          {!!text.trim() && !(best === 'queue' && queueTooLong) && <kbd title={`⌘↵ ${best === 'send' ? 'starts next turn' : 'queues for check-in'}`}>⌘↵</kbd>}
        </div>}
        </> : <div className="thread-native-reply">
          <span>{d.phase === 'approval' ? 'Review the approval in the original conversation.' :
            destination?.kind === 'chat' ? `Reply directly in ${tool}.` :
            destination?.kind === 'terminal' ? 'Reply in the terminal running this conversation.' :
            `Select “${s.title}” in ${tool} to reply.`}</span>
          {d.phase !== 'approval' && d.deliver.queue.ok && <button className="btn small" disabled={!!err} onClick={() => setLeaveMessage(true)}>
            {text.trim() ? 'Review draft for check-in' : 'Leave a message for check-in'}</button>}
          {(!d.deliver.queue.ok || d.phase === 'approval') && text.trim() && <details><summary>Saved draft</summary><p>{text}</p></details>}
        </div>}
        {showComposer && d.deliver.queue.ok && s.tool === 'cursor' && <p className="thread-queue-note">Cursor can pick up by checkout. Nethos cannot confirm which chat received the message.</p>}
        {showComposer && nativeFirst && <button className="link-quiet" onClick={() => setLeaveMessage(false)}>Back to conversation</button>}
      </footer>}
      {reviewDetail && <PeerReviewDialog detail={reviewDetail} close={() => setReviewDetail(undefined)} />}
  </>;
  if (embedded) return <section className="thread-drawer chat-reader" aria-labelledby={titleId}>{contents}</section>;
  return (
    <dialog
      ref={dialog}
      className="drawer thread-drawer"
      aria-labelledby={titleId}
      onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }}
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
        if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) close();
      }}
    >
      {contents}
    </dialog>
  );
}
