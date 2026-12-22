// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark } from '../BrandMark';
import { UsageBadge } from '../AccountUsage';
import { GuideBot } from '../GuideBot';
import { workingAt } from '../format';
import { Icon } from '../icons';
import { useStatusClock } from '../StatusChip';
import { readerStatus } from '../overviewFocus';
import { pendingThreadQuestion } from '../../../src/core/coord/types';
import { PeerReviewDialog } from './PeerReviewDialog';
import { JiraProgress, useJiraProgress } from './JiraProgress';
import { ThreadLinkPicker } from './ProjectThreadLinks';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, replyEditor, subscribe, type Session, type ThreadDetail, type Project } from '../api';
import { ThreadLoop } from './ThreadLoop';
import { branchLabels, decisionGroups, homeRequestReturn, requestCopy, waitingBranches } from './HomeRequest';
import { CompareQuestions } from './CompareQuestions';
import { EvidenceDetails } from './ThreadEvidence';
import { ThreadBranches } from './ThreadBranches';
import { ModelPicker } from '../ModelPicker';
import { useModelCatalog } from '../useModelCatalog';
import { BranchName, Spinner, SessionTag, toolLabel } from '../bits';
import { Markdown } from '../markdown';
import { ago, since, tildify } from '../format';
import { threadDrafts } from '../threadDrafts';
import { armReply, waitingAction, watchReply } from '../threadAvailability';
import { codexDisplay, codexFeedback, promptDisplay, type ReaderActivity } from '../codexDisplay';
import { claudeFeedback, codexInputHash, deliveryNote, recordedReply, replacedClaudeReply, replyRoute, questionFocus, currentThreadExchange, mailboxReceipt, previousThreadMessages, replyEvidence, replyObservations } from '../threadMessaging';
import './thread-messaging.css';
import { ContextDetails, ThreadTools, useThreadContext } from './ThreadContextPanel';
import { ThreadStorage } from './ThreadStorage';
import { contextLine, meterTone } from '../threadContext';

const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
export type ThreadAskTarget = Pick<Session, 'id' | 'title' | 'tool'> & { pendingQuestion?: string };

/** Use the same evidence for the byline and the actions, even when the transcript still says "asked". */
export function readerPrompt(d: ThreadDetail | undefined, status: ReturnType<typeof readerStatus> | undefined) {
  const quiet = status?.kind === 'possible' || status?.kind === 'dismissed';
  const approval = d?.phase === 'approval' && (quiet || status?.kind === 'waiting') ? requestCopy({
    where:d.session.tool, title:d.session.title, approval:true, snippet:d.waiting ?? d.item?.question ?? 'your approval',
  }) : undefined;
  if (quiet) return { quiet, label:status.label, preview:approval && (approval.preview ?? approval.label ?? 'Approval') };
  if (d?.phase === 'approval') return { quiet, label:approval?.label ?? 'Approval', preview:approval?.preview };
  if (d?.phase === 'asked') return { quiet, label:status?.kind === 'waiting' ? 'Question' : 'Last question' };
  return { quiet };
}

/** The provider may expose just its app or a checkout. Only a chat link selects this conversation. */
export function ThreadLaunch({detail, nativeRequest, failed, busy, error, open}: {
  detail: Pick<ThreadDetail, 'session' | 'destinations'>;
  nativeRequest: boolean;
  failed?: string;
  busy?: string;
  error?: string;
  open: (target: ThreadDetail['destinations'][number]) => void;
}) {
  const [first] = detail.destinations;
  if (!first) return nativeRequest ? <span>Return to the original conversation in {toolLabel(detail.session.tool)}.</span> : null;
  const targets = failed === first.key ? detail.destinations : [first];
  return <>
    {nativeRequest && targets.some(t => t.kind === 'terminal') &&
      <span>Respond in the original terminal. Opening the checkout starts a separate session.</span>}
    {nativeRequest && targets.some(t => t.kind === 'app' || t.kind === 'checkout') &&
      <span>Choose “{detail.session.title}” in the app.</span>}
    <div className="thread-head-actions">
      {targets.map(target => <button key={target.key} type="button"
        className={'btn small' + (nativeRequest && target === first && target.kind !== 'terminal' ? ' primary' : '')}
        disabled={!!busy || !!error} onClick={() => open(target)}>
        {busy === 'open:' + target.key ? <><Spinner /> Opening…</>
          : <>{target.label}{nativeRequest && <Icon name="arrowUpRight" size={14}/>}</>}
      </button>)}
    </div>
  </>;
}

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
  fullChat = false, returnLabel = 'Overview',
  toggleList, listCollapsed, backToOverview,
  projectSnapshot, coordinator, requests, onTracked, onReaderActivity,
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
  fullChat?: boolean;
  returnLabel?: string;
  toggleList?: () => void;
  listCollapsed?: boolean;
  backToOverview?: () => void;
  projectSnapshot?: Project;
  requests?: import('../api').HomeItem[];
  coordinator?: import('../api').CoordView;
  onReaderActivity?: (value?: ReaderActivity) => void;
  onTracked?: (change: import('../../../src/core/types').ThreadTrackingChange, title: string) => void;
  close: () => void;
  notify: (m: string) => void;
  openBranch: (projectId: string, branch: string) => void;
  openThread: (id: string) => void;
  projects: { id: string; name: string }[];
  askAbout: (projectId: string, thread: ThreadAskTarget) => void;
}) {
  // A focused chat starts compact. Leave the regular header and list
  // preferences alone, so Back can restore the exact workspace in place.
  const [folded, setFolded] = useState(() => {
    try { return localStorage.getItem('nethos-thread-header') !== 'details'; }
    catch { return true; }
  });
  const [focusMode, setFocusMode] = useState<'compact' | 'details'>();
  const focused = focusMode !== undefined;
  const slim = focused ? focusMode === 'compact' : folded;
  const toggleHeader = () => {
    if (focused) return setFocusMode(slim ? 'details' : 'compact');
    setFolded(!folded);
    try { localStorage.setItem('nethos-thread-header', folded ? 'details' : 'compact'); }
    catch { /* The current reader still works with storage disabled. */ }
  };
  const focusButton = useRef<HTMLButtonElement>(null);
  const exitFocus = () => {
    setFocusMode(undefined);
    focusButton.current?.focus({preventScroll:true});
  };
  const [d, setD] = useState<ThreadDetail>();
  const [err, setErr] = useState<string>();
  const draft = useSyncExternalStore(useCallback((listener: () => void) => threadDrafts.subscribe(id, listener), [id]), useCallback(() => threadDrafts.get(id), [id]), useCallback(() => threadDrafts.get(id), [id]));
  const text = draft.text;
  const route = d ? replyRoute(d) : 'native';
  const target = route === 'codex' ? d?.deliver.codexQueue : d?.deliver.sendTarget;
  const [armed,setArmed] = useState<ReturnType<typeof armReply>>();
  const intent = useRef<ReturnType<typeof armReply>>(undefined);
  const stopWaiting = () => { intent.current = undefined; setArmed(undefined); };
  const setText = (next: string) => threadDrafts.text(id, next, d?.replyEdit?.key, route, target);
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
  const [confirmStop, setConfirmStop] = useState(false);
  const [reviewDetail, setReviewDetail] = useState<ThreadDetail>();
  const [fullReply, setFullReply] = useState(embedded || fullChat);
  const [historyOpen, setHistoryOpen] = useState(false);
  const outgoing = draft.receipt;
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  // The model and effort for a reply sent from here; '' keeps the thread's own.
  const pick = draft;
  const [explain, setExplain] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const contextId = useId();
  const familyId = useId();
  const contextClose = useRef<HTMLButtonElement>(null);
  const familyButton = useRef<HTMLButtonElement>(null);
  const familySummary = useRef<HTMLElement>(null);
  const contextOrigin = useRef<HTMLButtonElement | null>(null);
  const deliveryButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (contextOpen && contextOrigin.current !== familyButton.current) contextClose.current?.focus({preventScroll:true});
  }, [contextOpen]);
  useEffect(() => {
    if (contextOpen && familyOpen) familySummary.current?.focus();
  }, [contextOpen, familyOpen]);
  const contextButton = useRef<HTMLButtonElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const follow = useRef(true);
  const [failedDestination, setFailedDestination] = useState<string>();
  const [launchNotice, setLaunchNotice] = useState<{text: string; error?: boolean}>();
  const [replyUpdated, setReplyUpdated] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const replyId = useId();
  const replyRef = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  const latestId = useRef(id);
  const request = useRef(0);
  latestId.current = id;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++; }; }, []);

  const sendAvailable = route === 'send';
  const { catalog, error: modelsError, retry: retryModels } = useModelCatalog(contextOpen && optionsOpen && sendAvailable);

  const load = useCallback(() => {
    const serial = ++request.current;
    return api.thread(id).then(
      (detail) => { if (mounted.current && latestId.current === id && serial === request.current) {
        if (detail.session.id !== id) return setErr('The returned thread does not match this recipient. Refresh before replying.');
        if (replyObservations.observe(id, replyEvidence(detail))) setReplyUpdated(!follow.current);
        setD(detail); setErr(undefined);
      } },
      (e) => { if (mounted.current && latestId.current === id && serial === request.current) setErr(String(e.message)); },
    );
  }, [id]);

  useEffect(() => {
    load();
  }, [load, stamp]);
  // How full its context is, what it runs in and its MCP servers: read again whenever the thread moves on.
  const context = useThreadContext(id, d?.session.updatedAt, contextOpen);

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
    if (d?.item?.requestedAt || d?.claudeDelivery) return;
    const answer = d?.item?.status === 'handed' ? d.item.answer : d?.item?.draft?.answer;
    if (answer) threadDrafts.seed(id,answer);
  }, [d, id]);

  useEffect(() => {
    if (embedded) { heading.current?.focus({ preventScroll: true }); return; }
    const node = dialog.current;
    const previousFocus = document.activeElement;
    const returnToQueue = homeRequestReturn(previousFocus);
    node?.showModal();
    return () => {
      node?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
      returnToQueue?.();
    };
  }, [embedded]);

  const s = d?.session;
  const clock = useStatusClock();
  const confirmed = !!outgoing && !!d && recordedReply(d, outgoing);
  const replaced = !!outgoing && !confirmed && !!d && replacedClaudeReply(d,outgoing);
  const restore = !text && !replaced && outgoing?.attempt && outgoing.item === d?.item?.id &&
    outgoing.replyKey === editKey && outgoing.target === target && outgoing.previousAskAt === d?.lastAskAt;
  const [disconnected,setDisconnected] = useState(false);
  const codex = d && codexFeedback(d,clock,confirmed ? undefined : outgoing,disconnected || !!err);
  const claude = d && claudeFeedback(d,clock,confirmed ? undefined : outgoing,disconnected || !!err,
    draft.submitting === 'claude' || draft.submitting === 'send');
  const agentActivity = codex ?? claude;
  const overviewStatus = agentActivity ?? (d ? readerStatus(d, clock) : undefined);
  const activityAt = agentActivity?.at ?? s?.updatedAt;
  const origin = useRef<{id:string; item?:string; previousAskAt?:number}>(undefined);
  const originItem = outgoing?.item ?? d?.item?.id;
  const previousAskAt = outgoing?.previousAskAt ?? d?.lastAskAt;
  useEffect(() => {
    if (!agentActivity || origin.current?.id !== id || replaced) origin.current = undefined;
    if (agentActivity && !replaced && (outgoing || draft.submitting)) origin.current = {id,item:originItem,previousAskAt};
    onReaderActivity?.(agentActivity ? {...origin.current, id, label:agentActivity.label,kind:agentActivity.kind,at:agentActivity.at} : undefined);
  }, [id,onReaderActivity,agentActivity?.label,agentActivity?.kind,agentActivity?.at,originItem,previousAskAt,outgoing,draft.submitting,replaced]);
  const backLabel = fullChat ? 'Back to ' + returnLabel : embedded ? 'Back to thread list' : 'Close thread drawer';
  const tool = s ? toolLabel(s.tool) : '';
  const projectId = d?.project?.id;
  const verifiedBranch = d?.verifiedBranch;
  const jira = useJiraProgress(s?.kind === 'main' && s.id === id && d?.threadLinkIdentity ? projectId : undefined, id, stamp);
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
  const open = (target: ThreadDetail['destinations'][number]) => run('open:' + target.key, async () => {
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

  const watchCodex = s?.tool === 'codex' && !s.closed && s.tracking !== 'stopped';
  const watchClaude = s?.tool === 'claude' && s.kind === 'main' && !s.closed && s.tracking !== 'stopped' && !!projectId;
  const watching = !draft.submitting && (watchCodex || watchClaude);
  const progress = d?.codexProgress ?? d?.claudeProgress ?? d?.claudeThreadActivity;
  const following = progress && (progress.state === 'working' || progress.state === 'received') && clock - progress.at < 120_000;
  const interval = outgoing && clock - outgoing.started < 90_000 ? 1200 : following ? 2000 :
    armed ? 3000 : watchCodex || outgoing ? 8000 : text.trim() ? 6000 : 15000;
  const unavailable = d?.codexUnavailable || d?.claudeUnavailable;
  useEffect(() => {
    if (!watching) return;
    let last: string | undefined;
    let active = true;
    const stop = watchReply(async () => {
      const result = await api.threadAvailability(id).catch(() => undefined);
      if (!active) return;
      setDisconnected(!result);
      if (!result || (last === result.version && !err && !unavailable)) return;
      const {version} = result;
      last = version;
      await load();
    },interval);
    return () => { active=false; stop(); };
  },[watching,load,id,interval,err,unavailable]);
  useEffect(() => {
    if (!outgoing) return;
    if (confirmed) {
      if (outgoing.kind === 'uncertain') threadDrafts.submitted(id, outgoing.revision);
      threadDrafts.clearReceipt(id, outgoing);
      return;
    }
    // The visible reader keeps checking for late receipts and subsequent work.
    if (watchCodex || watchClaude) return;
    // Observe this thread. Never replay a send on a clock, focus or reconnect.
    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    const check = async () => {
      if (!document.hidden) await load();
      if (!cancelled) schedule();
    };
    const schedule = () => {
      const elapsed = Date.now() - outgoing.started;
      if (elapsed < 90_000) timer = setTimeout(check, elapsed < 12_000 ? 2000 : 6000);
    };
    schedule();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [id, outgoing, confirmed, load, watchCodex, watchClaude]);

  const queueTooLong = text.length > 2000 || text.split(/\r\n?|\n|\u2028|\u2029/).length > 40;
  const submit = (method: 'queue' | 'codex' | 'claude' | 'send') => {
    if (!d || !canDeliver || busy || (method === 'queue' && queueTooLong)) return;
    const submitted = threadDrafts.begin(id, method);
    if (!submitted) return;
    const attempt = method === 'claude' ? crypto.randomUUID() : undefined;
    const request = { text: submitted.text, revision: submitted.revision, started: Date.now(), previousAskAt: d.lastAskAt,
      item:d.item?.id, replyKey:editKey, target, attempt, codexHash: undefined as string | undefined };
    return run(method, async () => {
      try {
        const editor = editorFor(submitted);
        if (d.session.tool === 'codex' && (method === 'codex' || method === 'send'))
          request.codexHash = await codexInputHash(submitted.text).catch(() => undefined);
        if (method === 'queue') {
          const result = await api.threadQueue(id, submitted.text, submitted.loop, editor);
          if (!result.message?.id) throw new Error('Couldn’t confirm the check-in queue.');
        } else if (method === 'codex' && d.deliver.codexQueue) {
          const result = await api.threadQueueCodex(id, d.deliver.codexQueue, submitted.text, submitted.loop, editor);
          if (!result.queued) throw new Error('Couldn’t confirm the Codex queue.');
        } else if (method === 'claude' && attempt && d.deliver.claudeInbox && d.deliver.sendTarget) {
          const result = await api.threadClaude(id,submitted.text,d.deliver.sendTarget,d.deliver.claudeInbox,attempt,submitted.loop,editor);
          if (!result.submitted) throw new Error('Couldn’t confirm the reply.');
        } else if (method === 'send') {
          const result = await api.threadMessage(id, submitted.text, { target: d.deliver.sendTarget,
            model: submitted.model || undefined, effort: submitted.effort || undefined, reviewGuard: submitted.loop, editor });
          if (!result.ok) throw new Error('Couldn’t confirm the reply.');
        } else throw new Error('Refresh the thread before replying.');
        threadDrafts.submitted(id, submitted.revision);
        threadDrafts.finish(id, method === 'queue' ? undefined : { ...request, kind: method });
        if (mounted.current) { follow.current = true; setExplain(false); }
        else notify(method === 'claude' ? 'Waiting for confirmation from Claude.' : method === 'codex' ? 'Waiting for Codex to pick up your message.' : method === 'queue' ? 'Waiting for check-in.' : 'Turn requested in ' + tool + '.');
      } catch (error) {
        // A transport failure may come after the provider took the message.
        const uncertain = error instanceof TypeError || /confirm the|already submitted|exited with code|timed out/i.test(String(error));
        threadDrafts.finish(id, uncertain ? { ...request, kind: 'uncertain' } : undefined);
        if (!uncertain) {
          if (mounted.current && d.session.tool === 'claude') void load();
          throw error;
        }
        if (!mounted.current) notify('Delivery unconfirmed. Check the thread before retrying.');
      }
    });
  };

  const showComposer = route !== 'native';
  const actionable = route === 'send' || route === 'codex' || route === 'queue' || route === 'claude' || route === 'wait';
  const awaitingClaude = !!(claude && outgoing?.attempt && !confirmed && !replaced);
  const label = awaitingClaude ? 'Send' : route === 'queue' ? 'Queue for check-in' : route === 'wait' ? 'Send when available' : 'Send';
  // Enabling delivery never sends the draft. The next explicit Send uses the displayed route.
  const enabling = draft.route === 'enable' && (route === 'send' || route === 'codex' || route === 'claude' || route === 'wait');
  const sameClaude = !!target && target === draft.target && s?.tool === 'claude' && !draft.model && !draft.effort &&
    ['manual','wait','claude','send'].includes(route) && ['manual','wait','claude','send'].includes(draft.route ?? '');
  const changedRoute = !!text.trim() && !!draft.route && !enabling && !sameClaude &&
    (draft.route !== route || (!!draft.target && draft.target !== target));
  useEffect(() => {
    if (d && text.trim() && (!draft.route || enabling)) threadDrafts.bindRoute(id, route, target);
  }, [route, target, text, draft.route, id, d, enabling]);
  const closeContext = () => {
    setContextOpen(false);
    setFamilyOpen(false);
    setOptionsOpen(false);
    const origin = contextOrigin.current;
    (origin?.isConnected ? origin : contextButton.current)?.focus({preventScroll:true});
  };
  const dismissReaderLayer = () => {
    if (contextOpen) closeContext();
    else if (explain) {
      setExplain(false);
      deliveryButton.current?.focus();
    } else if (confirmStop) setConfirmStop(false);
    else if (focused) exitFocus();
    else return false;
    return true;
  };
  useEffect(() => {
    if (!embedded || !focused) return;
    // Clicking on plain transcript text leaves focus on the page.
    const escapePage = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing &&
          event.target === document.body && !document.querySelector('dialog:modal') && dismissReaderLayer()) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', escapePage);
    return () => window.removeEventListener('keydown', escapePage);
  }, [embedded, focused, contextOpen, explain, confirmStop]);
  const escape = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    // Portalled review dialogs own their own Escape key.
    if (!e.currentTarget.contains(target) || (embedded && target.closest('dialog'))) return;
    const disclosure = target.closest<HTMLDetailsElement>('details[open]');
    if (disclosure && e.currentTarget.contains(disclosure)) {
      disclosure.open = false;
      disclosure.querySelector('summary')?.focus();
    } else if (!dismissReaderLayer()) return;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    if (!d || !transcript.current) return;
    const viewport = transcript.current;
    if (initialized.current && !follow.current) return;
    const frame = requestAnimationFrame(() => {
      const current = replyRef.current;
      if (!current) return;
      // A long answer opens at its beginning. Keep the last prompt visible
      // above shorter answers, without moving a reader browsing history.
      if (outgoing || (d.phase !== 'asked' && d.phase !== 'approval' && d.deliver.queued.some(m => m.status === "queued"))) viewport.scrollTop = viewport.scrollHeight;
      else viewport.scrollTop += Math.min(current.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 18,
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight);
      initialized.current = true;
      setReplyUpdated(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [d?.reply, d?.lastAsk, d?.session.id, d?.phase, d?.deliver.queued.length, outgoing]);
  useEffect(() => {
    const area = transcript.current;
    if (!area) return;
    const resize = new ResizeObserver(() => {
      const current = replyRef.current;
      if (!current || !follow.current || !area.clientHeight) return;
      const top = current.getBoundingClientRect().top - area.getBoundingClientRect().top;
      if (top > 18) area.scrollTop += top - 18;
    });
    resize.observe(area);
    return () => resize.disconnect();
  }, []);
  const differentBranches = s?.reportedBranch && d?.checkoutBranch && s.reportedBranch !== d.checkoutBranch;
  const branches = s ? waitingBranches({reportedBranch:s.reportedBranch, checkoutBranch:d?.checkoutBranch, branch:s.branch ?? verifiedBranch}) : [];
  const canReply = !!s && !err;
  const duplicate = !!text.trim() && outgoing?.text.trim() === text.trim();
  const canDeliver = canReply && !staleDraft && !anotherEditor && !changedRoute && !draft.submitting && !duplicate &&
    !(outgoing?.attempt && !confirmed && !replaced);
  const disabled = !actionable || !canDeliver || !text.trim() || !!busy || (route === 'queue' && queueTooLong);
  const availability = {id,target,question:editKey,revision:draft.revision,route,blocked:disabled || !!editError || !!outgoing};
  const primary = () => {
    if (disabled || intent.current) return;
    if (route === 'wait') {
      const next = armReply(availability,Date.now());
      intent.current = next;
      setArmed(next);
      setFeedback(undefined);
    } else if (actionable) return submit(route);
  };
  useEffect(() => {
    if (!armed || intent.current !== armed) return;
    const action = waitingAction(armed,availability,Date.now());
    if (action === 'wait') return;
    stopWaiting();
    if (action === 'send' && !document.hidden && (route === 'send' || route === 'claude')) void submit(route);
    else setFeedback({text:action === 'expired' ? 'Wait ended. Your draft was not sent.' : 'Wait cancelled. Your draft was not sent.'});
  });
  useEffect(() => {
    if (!armed) return;
    const cancel = () => {
      if (intent.current !== armed) return;
      stopWaiting();
      setFeedback({text:'Wait ended. Your draft was not sent.'});
    };
    const hide = () => { if (document.hidden) cancel(); };
    const timer = setTimeout(cancel,Math.max(0,armed.until-Date.now()));
    document.addEventListener('visibilitychange',hide);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange',hide); };
  },[armed]);
  const previous = d ? previousThreadMessages(d) : [];
  const historyStart = historyOpen ? 0 : Math.max(0, previous.length - 4);
  const originalReply = d ? replyEvidence(d) : undefined;
  const reply = s?.tool === 'codex' && originalReply ? {...originalReply, text:codexDisplay(originalReply.text)} : originalReply;
  const latestPrompt = previous.findLastIndex(m => m.who === 'you');
  const queued = d?.deliver.queued.filter((message) => message.status === 'queued').length ?? 0;
  const prompt = readerPrompt(d, overviewStatus);
  const { quiet } = prompt;
  const requestTurn = (d?.phase === 'asked' && (!agentActivity || agentActivity.kind === 'waiting')) || d?.phase === 'approval';
  const toolIssues = context?.session.filter(m => m.state === 'needs-sign-in' || m.state === 'failed').length ?? 0;
  const sideKey = (chat: ThreadDetail['side'][number]) => JSON.stringify([chat.title, chat.branch, chat.kind]);
  const sideNames = new Set<string>();
  const repeatedSideNames = new Set<string>();
  for (const chat of d?.side ?? []) {
    const key = sideKey(chat);
    if (sideNames.has(key)) repeatedSideNames.add(key);
    sideNames.add(key);
  }
  const questionOptions = d?.question?.options ?? d?.item?.options ?? [];
  const question = d?.phase === 'asked' ? d.question?.text ?? d.item?.question : undefined;
  const choices = requestTurn && !quiet && !!question && !!questionOptions.length && !d?.question?.multiSelect && !d?.question?.incomplete && showComposer;
  const prepare = (option?: string) => {
    threadDrafts.choose(id, option, editKey, route, target);
    composer.current?.focus({ preventScroll: true });
  };
  const focus = useMemo(() => questionFocus(question), [question]);
  const contained = focus && question && reply?.text.includes(question.trim());
  const exchange = currentThreadExchange(contained ? undefined : reply?.text, focus ? undefined : question, fullReply);
  const fullContext = contained && reply?.text.trim() !== question?.trim() ? reply?.text : undefined;
  const explanation = choices && !!exchange.question && !!exchange.text && !focus;

  const imageScope = projectId ? { project: projectId, thread: id } : undefined;
  const saveTracking = async (action: import('../../../src/core/types').ThreadTrackingChange['action'], receipt?: string) => {
    if (!s || !projectId || !d?.threadLinkIdentity) throw new Error('Refresh this thread before changing tracking.');
    const change = { project:projectId, id:s.id, identity:d.threadLinkIdentity, updatedAt:s.updatedAt, expected:s.tracking ?? 'auto' as const, action };
    setConfirmStop(false);
    await api.trackThread(change);
    onTracked?.(change, s.title);
    if (receipt) notify(receipt + (onTracked ? ' Undo restores tracking only.' : ' Stopped tracking in this project.'));
    else if (!onTracked) notify(action==='keep' ? 'Kept in this project' : action==='stop' ? 'Stopped tracking in this project' : 'Tracking updated');
  };
  const updateTracking = (action: import('../../../src/core/types').ThreadTrackingChange['action']) =>
    run('track', () => saveTracking(action));
  const item = d && d.item?.status === 'open' && d.item.threadId === id && overviewStatus?.kind === 'waiting' ? d.item : undefined;
  const entry = item?.kind==='asked' && !err && !differentBranches && !unavailable &&
    requests?.find(x=>x.comparisonKey && x.projectId===projectId && x.threadId===id && x.id===item.id);
  const peers = entry && requests && decisionGroups([entry,...requests.filter(x=>x!==entry && x.comparisonKey)])[0];
  const source = item && projectId && projectSnapshot?.id === projectId
    ? coordinator?.threads.find(t => t.id === id && t.item === item.id && t.updatedAt === s?.updatedAt) : undefined;
  const related = item?.kind === 'asked' && source?.feature ? coordinator?.threads.filter(other =>
    other.id !== id && other.waitsOn?.some(w => !w.done && w.id === source.feature!.id && (!w.pendingItem || w.pendingItem === item.id))) : undefined;
  const draftAction = showComposer && !armed && requestTurn && !text.trim() && d.item?.kind === 'asked' && projectId &&
    <button className="btn small ghost" disabled={!canReply || !!busy || d.item.drafting} onClick={() => {
      threadDrafts.redraft(id);
      void run('draft', () => api.coordDo(projectId, 'draft', { item: d.item!.id }));
    }}>{d.item.draft ? 'Redraft' : 'Draft a reply'}</button>;
  const secondaryActions = d && s && <>
    {quiet && draftAction}
    {peers && <CompareQuestions items={peers} choice={d.suggestionProvider} current={id} openThread={openThread}/>}
    {projectId && item && <>
      <button className="btn small ghost" disabled={!!busy || !!err} onClick={() => void run('priority',
        () => api.coordDo(projectId, 'priority', { item: item.id, operation: item.reviewPin ? 'unpin' : 'pin' }),
        item.reviewPin ? 'Unpinned.' : 'Pinned for review.')}>{item.reviewPin ? 'Unpin' : 'Review next'}</button>
      <button className="btn small ghost" disabled={!!busy || !!err} onClick={e => {
        if (e.detail === 0) e.currentTarget.closest('details')?.querySelector('summary')?.focus({preventScroll:true});
        void run('dismiss', () => api.coordDo(projectId, 'resolve', { item: item.id, action: 'dismissed' }),
          'Set aside. Restore in Threads.');
      }}>Set aside</button>
    </>}
    {text.trim() && <button className="btn small ghost" onClick={() => void run('copy', () => navigator.clipboard.writeText(text), 'Reply copied.')}>Copy reply</button>}
    {projectId && <button className="btn small ghost" disabled={!!err} onClick={() => askAbout(projectId, { ...s, pendingQuestion: pendingThreadQuestion(d) })}>Ask about this thread</button>}
    <button className="btn small ghost" disabled={!!err || !d.threadLinkIdentity} onClick={() => setReviewDetail(d)}>Get a second opinion</button>
    {projectId && s.kind === 'main' && d.threadLinkIdentity && <>
      {jira.view && (!s.closed || jira.view.auto) && <button className="btn small ghost" disabled={!!busy || !!err}
        onClick={() => jira.open('updates')}>Jira updates…</button>}
      {!s.closed && <button className="btn small ghost" disabled={!!busy || !!err}
        onClick={() => updateTracking(s.tracking === 'kept' ? 'auto' : 'keep')}>
        {s.tracking === 'kept' ? 'Use automatic tracking' : 'Keep in ' + d.project?.name}
      </button>}
      <button className="btn small ghost" disabled={!!busy || !!err} onClick={() => {
        if (s.closed) updateTracking(s.tracking === 'stopped' ? 'restore' : 'auto');
        else if (jira.view?.key) jira.open('stop');
        else if (queued || d.item || s.busy || s.waiting || draft.loop ||
          ['working','needs-you','self-waiting'].includes(s.status?.status ?? '') ||
          ['working','asked','approval'].includes(d.phase)) setConfirmStop(true);
        else updateTracking('stop');
      }}>{s.closed ? 'Restore tracking' : jira.view?.key ? 'Stop tracking…' : 'Stop tracking'}</button>
    </>}
  </>;

  const activity = overviewStatus && <span className="activity-status" data-state={overviewStatus.kind}
    title={overviewStatus.detail || overviewStatus.label}><span>{overviewStatus.label}</span></span>;
  const nativeRequest = route === 'native' && requestTurn && overviewStatus?.kind === 'waiting';
  const showNativeNote = !quiet || s?.kind !== 'main' || (differentBranches && d?.phase === 'asked' && !d.claudeNativePrompt && !s.waiting);
  const launch = d && <ThreadLaunch detail={d} nativeRequest={nativeRequest} failed={failedDestination} busy={busy} error={err} open={open}/>;
  const receipt = launchNotice && <div className={launchNotice.error ? 'thread-feedback bad' : 'thread-feedback muted'}
    role={launchNotice.error ? 'alert' : 'status'}>{launchNotice.text}</div>;
  const requestAction = nativeRequest && <div className="thread-open">{launch}{receipt}</div>;
  const headerAction = slim ? 'Show thread details' : 'Hide thread details';
  const focusAction = focused ? 'Back to previous view' : 'Focus thread';
  const contents = <>
      <header className={'drawer-head thread-head' + (slim ? ' is-compact' : '')}>
        <div className="thread-heading">
          {!focused && backToOverview && <button type="button" title="Back to Overview" aria-label="Back to Overview" className="btn small ghost chat-back" onClick={backToOverview}><Icon name="chevronLeft" size={16}/><span>Overview</span></button>}
          {!focused && toggleList && <button type="button" title={listCollapsed ? 'Show threads' : 'Hide threads'} aria-label={listCollapsed ? 'Show threads' : 'Hide threads'} aria-expanded={!listCollapsed}
            className="btn small ghost chat-list-toggle" onClick={toggleList}><Icon name="sidebar" size={16}/></button>}
          <div className="thread-identity">
            <h2 className="thread-title" ref={heading} tabIndex={-1} id={titleId} title={s?.title}>{s?.title || 'Thread'}</h2>
            {slim && activity}
            {!!branches.length && <div className="thread-scope home-request" data-mismatch={!!differentBranches}>
              {branchLabels(branches)}
            </div>}
          </div>
          {projectId && s?.kind === 'main' &&
            <ThreadLoop key={JSON.stringify([projectId,id])} project={projectId} thread={id}
              historyOnly={!!s.closed || s.tracking === 'stopped'}
              identity={d?.threadLinkIdentity} updatedAt={s.updatedAt}
              suggestionProvider={differentBranches || err || unavailable ? undefined : d?.suggestionProvider}
              branch={differentBranches || err ? undefined : verifiedBranch} openThread={openThread} />}
          {d && <button type="button" className="btn small ghost thread-fold" aria-expanded={!slim}
            aria-label={headerAction} title={headerAction} onClick={toggleHeader}>
            <Icon name={slim ? 'chevronDown' : 'chevronUp'} />
          </button>}
          {d && <button className="btn small ghost context-toggle" ref={contextButton} aria-expanded={contextOpen} aria-controls={contextOpen ? contextId : undefined}
            aria-label="Thread context" title="Thread context" onClick={e => {
              if (contextOpen) return closeContext();
              contextOrigin.current = e.currentTarget;
              setContextOpen(true);
            }}>
            <Icon name="sidebar" size={16}/><span>Context</span></button>}
          {d && <div className="thread-head-actions">
            <details className="chat-actions" onBlur={e => {
              if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
            }} onClick={e => {
              if ((e.target as Element).closest('button')) e.currentTarget.open = false;
            }} onKeyDown={e => {
              if (e.key === 'Escape' && e.currentTarget.open) { e.preventDefault(); e.stopPropagation(); e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); }
            }}><summary aria-label="More actions" title="More actions" className="btn small ghost"><Icon name="more"/></summary><div>{secondaryActions}</div></details>
          </div>}
          {!fullChat && <button type="button" ref={focusButton} className="btn small ghost thread-focus"
            title={focused ? 'Back to previous view (Esc)' : focusAction} aria-label={focusAction}
            onClick={focused ? exitFocus : () => setFocusMode('compact')}>
            <Icon name={focused ? 'chevronLeft' : 'expand'} />{focused && 'Back'}
          </button>}
          {!focused && <button type="button" className="btn small ghost thread-close" onClick={close} aria-label={backLabel} title={backLabel}>
            {fullChat ? <span>‹ Back<span className="thread-return-place"> to {returnLabel}</span></span> : embedded ? <><span className="chat-close-wide" aria-hidden="true">×</span><span className="chat-back-compact" aria-hidden="true">‹ Threads</span></> : '×'}
          </button>}
        </div>
        {d && s && (
          <>
            {!slim && <div className="thread-meta">
              <SessionTag session={s} />
              {activity}
              {d.parent && <button type="button" className="link-quiet thread-family-link" title={d.parent.title}
                aria-label={'Open parent thread ' + d.parent.title} onClick={() => openThread(d.parent!.id)}>
                <Icon name="chevronLeft" size={12}/> Parent thread</button>}
              {!!d.side.length && <button type="button" className="link-quiet thread-family-link" ref={familyButton}
                aria-expanded={contextOpen && familyOpen} aria-controls={contextOpen ? familyId : undefined}
                onClick={e => {
                  if (contextOpen && familyOpen) return closeContext();
                  contextOrigin.current = e.currentTarget;
                  setFamilyOpen(true);
                  setContextOpen(true);
                }}>
                {d.side.length} {d.side.length === 1 ? 'subthread' : 'subthreads'} <Icon name={contextOpen && familyOpen ? 'chevronDown' : 'chevronRight'} size={12}/>
              </button>}
              {!!activityAt && !reply?.at && !codex?.pickup && <span className="muted" title={new Date(activityAt).toLocaleString()}>{since(activityAt)}</span>}
              {!nativeRequest && launch}
            </div>}
            {!nativeRequest && receipt}
            {confirmStop && <div className="thread-follow-notice" role="group" aria-label="Confirm stop tracking">
              <span>Stop tracking this thread here? {queued ? 'Queued messages may still be delivered.' : 'Work and pending requests stay open in ' + tool + '.'}</span>
              <button className="btn small" disabled={!!busy} onClick={() => updateTracking('stop')}>Stop tracking</button>
              <button className="btn small ghost" onClick={() => setConfirmStop(false)}>Cancel</button>
            </div>}
            {projectId && verifiedBranch && !err && !s.closed && !differentBranches &&
              (!d.checkoutBranch || d.checkoutBranch === verifiedBranch) &&
              (projectSnapshot?.id !== projectId || projectSnapshot.baseBranch !== verifiedBranch) &&
              <ThreadBranches compact={slim} key={JSON.stringify([projectId,id,verifiedBranch])} project={projectId} thread={id} branch={verifiedBranch}
                openBranch={openBranch} openThread={openThread}/>}
          </>
        )}
      </header>

      <div className="thread-workspace">
      <div className="thread-conversation">
      <div className="drawer-body thread-content" ref={transcript} onScroll={e => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}>
        <div className="conversation-page">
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

            {previous.length > 4 && <button type="button" className="link-quiet chat-history" aria-expanded={historyOpen}
              onClick={() => setHistoryOpen(!historyOpen)}>{historyOpen ? 'Show recent messages' : 'Show ' + (previous.length - 4) + ' earlier messages'}</button>}
            {previous.slice(historyStart).map((message, index) => (
              <article key={historyStart + index} className={'conversation-turn ' + message.who}>
                <div className="conversation-byline">
                  {message.who === 'thread' && <BrandMark name={s.tool} size={16}/>}
                  {message.who === 'you' ? 'You' : tool}
                  {message.at && <time title={new Date(message.at).toLocaleString()}>{since(message.at)}</time>}
                  {(!outgoing || confirmed) && latestPrompt === historyStart + index &&
                    ((s.tool === 'codex' && message.codexHash) || (s.tool === 'claude' && message.at && message.at === d.claudeReceiptAt)) &&
                    <span className="codex-received" title={`This message appears in the ${tool} conversation.`}><Icon name="check" size={12}/>Received</span>}
                </div>
                <div className="turn-text">{message.who === 'thread'
                  ? <Markdown scope={imageScope} text={s.tool === 'codex' ? codexDisplay(message.text) : message.text}/>
                  : promptDisplay(s.tool, message.text)}</div>
              </article>
            ))}
            <section className={'thread-current' + (quiet ? ' is-quiet' : '')} tabIndex={-1} ref={replyRef} aria-label="Current exchange">
              <div className="thread-section-head">
                <div>
                  <BrandMark name={s.tool} size={16}/><h3>{tool}</h3>
                  <span className="muted small codex-activity" role="status" title={quiet ? overviewStatus?.detail : undefined}>
                    {agentActivity?.inline && !awaitingClaude ? <>{agentActivity.kind === 'running' && <Spinner/>}{agentActivity.inline}</>
                      : prompt.label ?? (reply ? 'Latest reply' : '')}
                  </span>
                  {reply?.at && <time className="muted small" dateTime={new Date(reply.at).toISOString()} title={new Date(reply.at).toLocaleString()}>{since(reply.at)}</time>}
                </div>
                <button className="link-quiet small" disabled={!!busy} onClick={() => void run('refresh', api.refresh)}>
                  {busy === 'refresh' ? 'Checking…' : 'Refresh'}
                </button>
              </div>
              {!agentActivity && overviewStatus?.kind === 'running' && !d.running && !reply && !question && <p className="thread-now" role="status"><GuideBot working /> Waiting for the next reply…</p>}
              {!agentActivity && workingAt(d.session.status, Date.now()) && d.session.status?.strength === 'confirmed' && d.running && <p className="thread-now" role="status"><Spinner/> Using a tool{d.running.since ? ` for ${ago(d.running.since)}` : ''}</p>}
              {d.phase === 'approval' && !nativeRequest && !quiet && <p className="thread-now">Check the approval in {tool}. {d.waiting ?? d.item?.question}</p>}
              {prompt.preview && <p className="thread-prompt">{prompt.preview}</p>}
              {d.phase === 'approval' && requestAction}
              <div id={replyId}>
                {focus && <div className="question-focus">
                  <p>{focus.headline}</p>
                  {focus.line && <p>{focus.line}</p>}
                  <details key={question}>
                    <summary>Full context</summary>
                    {choices && !contained && reply?.text && <Markdown scope={imageScope} text={reply.text}/>}
                    {fullContext ? <Markdown scope={imageScope} text={fullContext} /> :
                      focus.paragraphs.map((sentence, index) => <p key={index}>{sentence}</p>)}
                  </details>
                </div>}
                {exchange.question && <div className="thread-question"><Markdown scope={imageScope} text={exchange.question} /></div>}
                {explanation && reply && <details className="answer-context" key={question}>
                  <summary>Full context</summary><Markdown scope={imageScope} text={reply.text}/>
                </details>}
                {!(choices && (focus || explanation)) && exchange.text && <>
                  {(focus || exchange.question) && <div className="reply-caption">Latest reply</div>}
                  <div className="thread-reply"><Markdown scope={imageScope} text={exchange.text} /></div>
                </>}
                {!agentActivity && !reply && !focus && !exchange.question && overviewStatus?.kind !== 'running' && d.phase !== 'approval' && <p className="muted small">{previous.length ? 'No reply recorded yet.' : 'No transcript available. Open the original chat to view it.'}</p>}
              </div>
              {exchange.clipped && !(choices && (focus || explanation)) && !embedded && !fullChat && <button className="link-quiet small thread-read-more" aria-expanded={fullReply} aria-controls={replyId} onClick={() => setFullReply(!fullReply)}>
                {fullReply ? 'Show less' : 'Read full reply'}
              </button>}
              {!quiet && question && (d?.question?.multiSelect || d?.question?.incomplete) &&
                <p className="muted small">{d.question.multiSelect ? 'Choose multiple answers' : 'Review the full list of choices'} in the original chat.</p>}
              {d.phase !== 'approval' && requestAction}
              {choices && <div className="thread-answers" role="group" aria-label="Choose or write an answer">
                {questionOptions.map((option, index) => {
                  const description = d.question?.descriptions?.[index];
                  const label = option.replace(/\s*\(recommended\)\s*$/i, '') || option;
                  const selected = draft.alternate !== undefined && text === option;
                  return <button type="button" key={index} aria-pressed={selected}
                    disabled={!canDeliver || !!busy || !!draft.loop} onClick={() => prepare(option)}>
                    <span className="answer-index">{index < 26 ? String.fromCharCode(65 + index) : index + 1}</span>
                    <span><strong>{label}</strong>{(label !== option || d.question?.recommended === index) && <small>Recommended</small>}
                      {description && <span className="answer-description">{description}</span>}</span>
                    <Icon name={selected ? 'check' : 'chevronRight'} size={15}/>
                  </button>;
                })}
                <button type="button" disabled={!canReply || !!busy || staleDraft || !!draft.loop} onClick={() => prepare()}
                  aria-pressed={draft.alternate === undefined && !!text.trim()}>
                  <span className="answer-index"><Icon name="compose" size={14}/></span><span>Something else</span>
                </button>
              </div>}
            </section>

            {outgoing && !confirmed && !replaced && outgoing.kind !== 'uncertain' && <article className="conversation-turn you submitted-turn">
              <div className="conversation-byline" role="status">You <span className="muted" title={claude?.detail}>{codex?.pickup ||
                (outgoing.kind === 'claude' ? clock - outgoing.started >= 90_000 ? 'Delivery unconfirmed' : 'Sent to inbox' : 'Turn requested')}</span></div>
              <div className="turn-text">{promptDisplay(s.tool, outgoing.text)}</div>
              {claude?.kind === 'running' && <div role="status" className="muted small codex-activity">
                <Spinner/> {claude.inline ?? 'Claude is active'} · Receipt unconfirmed
              </div>}
            </article>}
            {!outgoing && d.item?.status === 'handed' && d.item.requestedAt &&
              !((d.lastAskAt ?? 0) >= d.item.requestedAt && d.lastAsk?.trim() === d.item.answer?.trim()) && <article className="conversation-turn you submitted-turn">
              <div className="conversation-byline" role="status">You · Turn requested · Awaiting confirmation</div>
              <div className="turn-text">{promptDisplay(s.tool, d.item.answer)}</div>
            </article>}
            {d.deliver.queued.length > 0 && <details key={queued} className="thread-disclosure delivery-ledger" open={queued > 0 && !requestTurn}>
                <summary><span>Delivery history</span><span className="muted">{queued ? `${queued} queued for check-in` : d.deliver.queued.length}</span></summary>
                <div className="thread-disclosure-body thread-mailbox">
                  {d.deliver.queued.map((message) => {
                    const receipt = mailboxReceipt(message);
                    return <div className="thread-mail" key={message.id}>
                      <div className="thread-mail-body">
                        <strong>{receipt.label}{message.status === 'delivered' && message.deliveredAt ? ` · ${since(message.deliveredAt)}` : ''}</strong>
                        <div>{promptDisplay(s.tool, message.text)}</div>
                        <div className="muted small">{receipt.detail}</div>
                      </div>
                      {message.status === 'queued' && <button className="btn small ghost" disabled={!!busy || !!err} onClick={() => run(`cancel:${message.id}`, async () => {
                        const result = await api.threadQueueCancel(id, message.id);
                        showFeedback(result.status === 'delivered' ? 'Already picked up at check-in.' :
                          result.status === 'expired' ? 'This message already expired.' : result.status === 'cancelled' ? 'Queued message cancelled.' : 'Still waiting for check-in.');
                      })}>
                        {busy === `cancel:${message.id}` ? <Spinner /> : 'Cancel'}
                      </button>}
                    </div>;
                  })}
                </div>
              </details>}

          </>
        )}
        </div>
      </div>

      {d && s && <footer className="thread-composer"><div className="conversation-page">
        {feedback && <div className={`thread-feedback ${feedback.error ? 'bad' : 'muted'}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</div>}
        {outgoing && !confirmed && (replaced || outgoing.kind === 'uncertain' || ((duplicate || outgoing.attempt) && clock - outgoing.started >= 90_000)) && <div className="thread-feedback delivery-warning" role="alert">
          {replaced ? 'The conversation moved on. Your earlier reply is still unconfirmed.' : 'Delivery unconfirmed. Check the conversation before retrying.'}
          <button className="link-quiet" onClick={() => {
            threadDrafts.clearReceipt(id, outgoing);
            if (restore) setText(outgoing.text);
          }}>{restore ? 'Restore draft' : 'I’ve checked'}</button>
        </div>}
        {showComposer ? <>
        {d.item?.drafting ? <div className="item-draft muted" role="status"><GuideBot working /> Drafting a reply…</div>
          : d.item?.draft ? <div className="item-draft"><span className={`tag ${d.item.draft.needsYou ? 'warn' : 'ok'}`}>{d.item.draft.needsYou ? 'Your call' : `${d.item.draft.confidence} confidence`}</span><span className="thread-draft-why" title={d.item.draft.why}>{d.item.draft.why}</span></div>
            : d.item?.draftError ? <div className="item-draft bad">Draft failed · {d.item.draftError}</div> : null}
        {staleDraft ? <div className="thread-feedback" role="status">The question or its reply changed. Your draft is kept here. <button className="link-quiet" disabled={!!busy} onClick={()=>threadDrafts.bindQuestion(id,editKey ?? null)}>{editKey ? 'Use draft for this question' : 'Use draft as a new message'}</button></div>
          : anotherEditor ? <div className="thread-feedback muted" role="status">Another Nethos window is editing this reply. You can keep a draft here.</div>
          : editError && <div className="thread-feedback" role="status">{editError}</div>}
        {draft.loop && <div className="muted small">{draft.loop.kind === 'conflict' ? 'From branch review · recipient and both revisions checked on reply.' : draft.loop.kind === 'handoff' ? 'Handoff · source commit and recipient checked again on reply.' : 'From your workflow · question checked again on reply.'} <button className="link-quiet" onClick={() => threadDrafts.detach(id)} disabled={!!busy}>Use as a manual draft</button></div>}
        {changedRoute && !staleDraft && <div role="status" className="thread-feedback">
          {draft.route === route ? 'The thread changed. Check the latest exchange.' : 'Delivery changed. Check the new option.'} <button className="link-quiet" disabled={!!busy} onClick={() => threadDrafts.bindRoute(id, route, target)}>
          Use this draft</button></div>}
        <div className="reply-box">
        <textarea ref={composer}
          className="field item-answer"
          rows={2}
          value={text}
          aria-label={`Reply to ${s.title}`}
          aria-describedby={replyId + '-delivery'}
          placeholder={route === 'manual' ? 'Draft a reply…' : choices ? 'Write your answer…' : route === 'queue' ? 'Message for the next check-in…' : 'Message ' + tool + '…'}
          disabled={!canReply}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!disabled && !e.repeat) void primary();
            }
          }}
        />
        <div className="item-actions thread-composer-actions">
          <button type="button" ref={deliveryButton} className="route-note" aria-label="How replies are delivered" aria-expanded={explain} onClick={() => setExplain(!explain)} title="How replies are delivered">
            {route === 'claude' ? 'Live in Claude' : route === 'send' ? 'Direct reply' : route === 'codex' ? 'Next turn in Codex' : route === 'enable' ? 'Sending is off' : route === 'queue' && d.deliver.queue.seen ? 'Last check-in ' + ago(d.deliver.queue.seen) + ' ago' : 'Delivery options'} <Icon name={explain ? 'chevronDown' : 'chevronRight'} size={12}/>
          </button>
          {!quiet && draftAction}
          {armed ? <button className="btn small" onClick={stopWaiting}>Cancel wait</button> : route === 'enable' && projectId ?
            <button className="btn small primary" disabled={!!busy || !!err} onClick={() => void run('enable', async () => {
              await api.coordDo(projectId, 'settings', { send: true });
              setExplain(false);
            }, 'Sending enabled for all projects. No message sent.')}>
              {busy === 'enable' ? 'Enabling…' : 'Enable sending'}
            </button> : route === 'manual' && s.tool !== 'claude' && !watchCodex ?
              <button className="btn small" disabled={!!busy} onClick={() => void run('refresh', api.refresh)}>
                {busy === 'refresh' ? 'Checking…' : 'Check again'}
              </button> :
              <button type="button" className="btn small primary" aria-keyshortcuts="Meta+Enter Control+Enter" disabled={disabled || (route === 'wait' && availability.blocked)} onClick={primary} title={label + ' (⌘↵)'}>
                {draft.submitting ? <><Spinner /> {draft.submitting === 'queue' ? 'Queueing…' : 'Sending…'}</> : label}
              </button>}
        </div>
        </div>
        <div className="thread-composer-note muted small" id={replyId + '-delivery'} role="status">
          {armed ? 'Waiting for Claude. Keep this chat visible. Edits cancel the send.' :
           draft.submitting ? (draft.submitting === 'queue' ? 'Saving for check-in…' : 'Checking the recipient and branch…') :
           route === 'queue' && queueTooLong ? 'Use up to 2,000 characters and 40 lines for check-in.' :
           outgoing && !confirmed && outgoing.kind !== 'uncertain' && clock - outgoing.started < 90_000 ? (outgoing.attempt || codex?.pickup ? '' : 'Waiting for this message to appear in ' + tool + '…') :
           codex?.pickup ? 'Open this chat in Codex to check the queue before sending again.' :
           claude && !text.trim() && (claude.kind === 'running' || claude.kind === 'paused' || awaitingClaude) ? '' :
           deliveryNote(d, route, tool)}
        </div>
        {explain && <div className="thread-feedback delivery-info muted small">
          {route === 'claude' ? 'Send uses the open chat’s local inbox. Claude can hold or refuse the message. Only a matching transcript entry confirms receipt.' :
            route === 'wait' ? 'Sends once if this chat accepts messages or becomes available to resume. Changing the question, editing your reply or leaving this view cancels the wait.' :
            route === 'codex' ? 'Received means your message appears in Codex. Working means the turn has started. The CLI receives your text as a command argument.' :
            route === 'enable' ? 'Send can start an idle thread with its existing permissions. Change this under Coordinate → Rules.' :
            route === 'send' ? d.deliver.send.why : null}
          {d.deliver.queue.ok && route === 'queue' && <div>{d.deliver.queue.why}</div>}
          {route !== 'queue' && !armed && d.deliver.queue.ok && <details><summary>Leave a message for check-in</summary>
            <div>{d.deliver.queue.why}</div>
            <span>{queueTooLong ? 'Use up to 2,000 characters and 40 lines for check-in.' : 'Check-in messages expire after seven days and won’t start a turn.'}</span>
            <button className="btn small" disabled={!canDeliver || !text.trim() || !!busy || queueTooLong} onClick={() => submit('queue')}>Queue for check-in</button>
          </details>}
        </div>}
        </> : ((showNativeNote && d.phase !== 'approval' && claude?.kind !== 'running') || !!text.trim()) && <div className="thread-native-reply">
          {showNativeNote && <span>{s.kind !== 'main' ? 'Read-only ' + (s.kind === 'side' ? 'side chat' : s.kind) + '.' :
            d.claudeNativePrompt && d.phase === 'asked' ? 'Answer the open question in Claude.' :
            d.phase === 'approval' || s.waiting ? 'Review the approval in the original conversation.' :
            differentBranches ? 'Verify the checkout in ' + tool + ' before replying.' :
            destination?.kind === 'chat' ? `Reply directly in ${tool}.` :
            destination?.kind === 'terminal' ? 'Reply in the terminal running this conversation.' :
            `Select “${s.title}” in ${tool} to reply.`}</span>}
          {text.trim() && <details><summary>Saved draft</summary><p>{text}</p></details>}
        </div>}
        {showComposer && d.deliver.queue.ok && s.tool === 'cursor' && <p className="thread-queue-note">Cursor can pick up by checkout. Nethos cannot confirm which chat received the message.</p>}
        </div>
      </footer>}
      </div>
      {contextOpen && d && s && <aside id={contextId} className="context-rail" aria-label="Thread context">
        <div className="rail-title"><strong>Context</strong><button type="button" className="btn small ghost" ref={contextClose} aria-label="Close context" onClick={closeContext}>×</button></div>
        <div className="rail-location">
          {d.project && <strong>{d.project.name}</strong>}
          {(verifiedBranch || d.checkoutBranch || s.branch) && <div>{renderBranch((verifiedBranch || d.checkoutBranch || s.branch)!)}</div>}
          {projectId && item && <EvidenceDetails project={projectId} thread={id} dependenciesOnly openThread={openThread}/>}
          {projectId && item && !!related?.length && <details className="thread-disclosure">
            <summary>Confirm a dependency</summary>
            <p className="small muted">Which thread needs this exact answer? New activity on either thread clears the link.</p>
            <select aria-label="Thread that needs this answer" className="field" disabled={!!busy || !!err} value={item.prerequisite?.thread ?? ''}
              onChange={e => {
                const thread = e.currentTarget.value;
                void run('link', () => api.coordDo(projectId,'priority',{operation:'dependency',item:item.id,thread}));
              }}>
              <option value="">Feature link only</option>
              {related.map(t => <option key={t.id} value={t.id}>{t.tool} · {t.title} · {t.branch || t.cwd} · {t.id.slice(-8)}</option>)}
            </select>
          </details>}
          {jira.view && (!s.closed || jira.view.auto) && <button type="button" className="link-quiet jira-thread-link" disabled={!!busy || !!err}
            onClick={() => jira.open('updates')}>
            <BrandMark name="jira" size={14}/>{jira.view.key ? (jira.view.auto ? '' : 'Check ') + jira.view.key : 'Jira updates'}
            {jira.view.auto && <span className="muted">{s.closed || jira.view.paused ? 'Comments paused' : 'Automatic comments'}</span>}
            <Icon name="chevronRight" size={13}/>
          </button>}
          {(s.model || context?.runner.model) && <div className="muted small">{[s.model || context?.runner.model, s.effort || context?.runner.effort].filter(Boolean).join(' · ')}</div>}
        </div>
        <div className="thread-disclosures">
              {d.parent && <button className="thread-side parent-thread" onClick={() => openThread(d.parent!.id)}>
                <span className="thread-relative"><span className="muted small">Parent thread</span><span className="t" title={d.parent.title}>{d.parent.title}</span>
                  {d.parent.branch && <span className="mono muted small">{d.parent.branch}</span>}</span>
                <Icon name="chevronRight" size={14}/></button>}
              {d.side.length > 0 && <details id={familyId} className="thread-disclosure" open={familyOpen} onToggle={e => setFamilyOpen(e.currentTarget.open)}>
                <summary ref={familySummary}><span>Subthreads</span><span className="muted">{d.side.length}</span></summary>
                <div className="thread-disclosure-body thread-relatives">
                  {d.side.map(chat => <button className="thread-side" key={chat.id} onClick={() => openThread(chat.id)}>
                    <span className="thread-relative">
                      <span className="t" title={chat.title}>{chat.title || 'Untitled thread'}</span>
                      <span className="muted small">{[chat.kind === 'side' ? 'Side chat' : chat.kind === 'subagent' ? 'Subagent' : chat.kind === 'review' ? 'Review' : undefined,
                        chat.branch, repeatedSideNames.has(sideKey(chat)) ? chat.id.split(':').at(-1)?.slice(-8) : undefined].filter(Boolean).join(' · ')}</span>
                    </span><span className="muted num small">{ago(chat.updatedAt)}</span>
                  </button>)}
                </div>
              </details>}

              {!!d.branchHistory?.length && <details className="thread-disclosure">
                <summary><span>Branch history</span><span className="muted">{d.branchHistory.length}</span></summary>
                <div className="thread-disclosure-body thread-branches">
                  {d.branchHistory.map(b => <div className="thread-relative" key={b.name}>
                    {b.available && projectId ? <button className="link-quiet mono" onClick={() => openBranch(projectId,b.name)}><BranchName name={b.name}/></button> : <BranchName name={b.name}/>}
                    {b.from && b.from !== b.name && <span className="muted small">From {b.from}</span>}
                  </div>)}
                </div>
              </details>}

              {context && <details className="thread-disclosure">
                <summary><span>Usage</span><span className={meterTone(context.percent) === 'ok' ? 'muted' : 'warn-text'}>{contextLine(context)}</span></summary>
                <div className="thread-disclosure-body">
                  <ContextDetails c={context} />
                </div>
              </details>}

              <ThreadStorage key={projectId + ':' + s.id} project={projectId ?? ''} thread={s.id}/>
              {context && <details className="thread-disclosure">
                <summary><span>Tools</span><span className={toolIssues ? 'warn-text' : 'muted'}>{toolIssues ? `${toolIssues} connection ${toolIssues===1 ? 'issue' : 'issues'}` :
                  context.session.length ? `${context.session.length} MCP ${context.session.length === 1 ? 'server' : 'servers'}` : ''}</span></summary>
                <div className="thread-disclosure-body"><ThreadTools c={context}/></div>
              </details>}

              {(d.feature || !!d.waitsOn.length) && <details className="thread-disclosure">
                <summary><span>Plan</span><span className="muted">{d.feature?.title ?? 'Dependencies'}</span></summary>
                <div className="thread-disclosure-body">
                  {d.feature && <small className="thread-provenance">{d.feature.matchReason || 'Associated in Plan'}{d.feature.observedAt ? ' · Plan read ' + since(d.feature.observedAt) : ''}</small>}
                  {!!d.waitsOn.length && <dl className="thread-meta-list"><dt>Dependencies</dt><dd>{d.waitsOn.map(dependency =>
                    <div key={dependency.id}>{dependency.title} · {dependency.done ? 'Done' : `${dependency.remaining} tickets left`}</div>)}</dd></dl>}
                </div>
              </details>}

              <details className="thread-disclosure">
                <summary><span>Thread details</span>{differentBranches && <span className="muted">Why this branch?</span>}</summary>
                <div className="thread-disclosure-body">
                  <UsageBadge tool={s.tool} />
                  <dl className="thread-meta-list">
                    {s.reportedBranch && s.reportedBranch !== d.checkoutBranch && <><dt>Thread reported</dt><dd>{renderBranch(s.reportedBranch)}</dd></>}
                    {d.checkoutBranch && <><dt>Checkout branch</dt><dd>{renderBranch(d.checkoutBranch)}</dd></>}
                    {verifiedBranch && verifiedBranch !== d.checkoutBranch && verifiedBranch !== s.reportedBranch && <><dt>Linked branch</dt><dd>{renderBranch(verifiedBranch)}</dd></>}
                    {!verifiedBranch && !d.checkoutBranch && !s.reportedBranch && s.branch && <><dt>Last seen on</dt><dd>{renderBranch(s.branch)}</dd></>}
                    <dt>Checkout</dt><dd className="mono">{tildify(s.worktreePath ?? s.cwd)}{s.meta?.cwdAccessDenied ? ' · folder access blocked' : s.meta?.cwdMissing ? ' · folder missing' : ''}</dd>
                    <dt>Thread ID</dt><dd className="mono">{s.id}</dd>
                    {s.kind !== 'main' && <><dt>Kind</dt><dd>{s.kind === 'side' ? 'Side chat' : s.kind}</dd></>}
                    <dt>Started</dt><dd>{since(s.createdAt)}</dd>
                    {!!(s.stats?.turns || s.stats?.tokens) && <><dt>Usage</dt><dd>{[s.stats?.turns ? `${s.stats.turns} turns` : '', s.stats?.tokens ? `${compact(s.stats.tokens)} tokens` : ''].filter(Boolean).join(' · ')}</dd></>}
                    <dt>Source</dt><dd>{tool} transcript and reported activity{d.scannedAt ? ` · Project scanned ${since(d.scannedAt)}` : ''}</dd>
                  </dl>
                  {s.kind === 'main' && d.threadLinkIdentity && <ThreadLinkPicker identity={d.threadLinkIdentity} thread={s.id} projects={projects.filter(p => p.id !== projectId)} notify={notify} />}
                </div>
              </details>

              <details className="thread-disclosure" open={optionsOpen} onToggle={e => setOptionsOpen(e.currentTarget.open)}>
                <summary><span>Reply options</span></summary>
                <div className="thread-disclosure-body muted small">
                  {d.item?.draft?.basis?.length ? <details><summary>Sources for the draft</summary><ul>{d.item.draft.basis.map((source,i)=><li key={i}>{source}</li>)}</ul></details> : null}
                  {sendAvailable && optionsOpen && <ModelPicker
                    catalog={s.tool === 'claude' ? catalog?.claude : catalog?.codex}
                    error={modelsError} retry={retryModels}
                    model={pick.model}
                    effort={pick.effort}
                    onChange={(model, effort) => threadDrafts.pick(id, model, effort)}
                    keep={{ model: `Thread model${s.model ? ` · ${s.model}` : ''}`, modelId: s.model, effort: s.effort ? `Thread effort (${s.effort})` : 'Thread effort', effortId: s.effort }}
                    disabled={!!busy}
                  />}
                  {route === 'codex' && <p>Codex uses the current thread and model.</p>}
                  {route === 'native' && <p>Reply in the original conversation.</p>}
                  {route === 'queue' && <p>{d.deliver.send.why}</p>}
                  {showComposer && d.deliver.queue.ok && <p>Check-in limit · 2,000 characters, 40 lines. {s.tool === 'cursor' ? 'Pickup identifies the checkout only.' : 'A receipt confirms pickup by the caller.'}</p>}
                  <p>Drafts stay here until you close this window.</p>
                </div>
              </details>
        </div>
      </aside>}
      </div>
      {reviewDetail && <PeerReviewDialog detail={reviewDetail} close={() => setReviewDetail(undefined)} />}
      {jira.dialog && projectId && d && s && <JiraProgress key={projectId} {...jira.dialog}
        detail={d} snapshot={projectSnapshot} close={jira.close}
        unavailable={!!err || !!busy}
        stopNotice={queued ? 'Queued messages may still be delivered.' : 'Work and pending requests stay open in ' + tool + '.'}
        stop={async receipt => {
          await saveTracking('stop', receipt);
          if (mounted.current) await load();
        }}/>}
  </>;
  if (embedded) return <section className={'thread-drawer chat-reader' + (focused ? ' is-focused full-chat' : '')} aria-labelledby={titleId} onKeyDown={escape}>{contents}</section>;
  return (
    <dialog
      ref={dialog}
      className={'drawer thread-drawer' + (fullChat || focused ? ' full-chat' : '') + (focused ? ' is-focused' : '')}
      aria-labelledby={titleId}
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing ||
            !(e.target instanceof Element) || e.target.closest('dialog') !== e.currentTarget) return;
        escape(e);
        if (e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); focused ? exitFocus() : close(); } }}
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
