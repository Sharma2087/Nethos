// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { sessionHierarchy } from '../../src/core/session-hierarchy';
import { claudeStatus, questionFocus } from './threadMessaging';
import { promptDisplay } from './codexDisplay';
import { comparePriority, reviewPriorities, type Priority } from '../../src/core/coord/priority';
import { requestState, waitingStatus, type RequestTurn } from '../../src/core/coord/request-state';
import { freshStatus, STATUS_LIMITS } from '../../src/core/status';
import type { CoordView, InboxItem, Session, ThreadDetail, ThreadView } from './api';

export interface Activity {
  session: Session;
  thread?: ThreadView;
  request?: InboxItem;
  pending?: 'asked' | 'approval';
  possible?: boolean;
  disposition?: 'dismissed' | 'copied' | 'requested';
  queued?: boolean;
  priority?: Priority;
}

// Use the same evidence for the compact row and the full reader. A saved
// question may still be present after the answer was sent or the turn resumed.
function currentRequest(session: Session, turn: RequestTurn,
    item: InboxItem | undefined, scannedAt: number, now: number): Pick<Activity, 'request' | 'possible' | 'disposition' | 'pending'> {
  if (session.closed || !(now - scannedAt < STATUS_LIMITS.unseenMs)) return {};
  if (session.status && !waitingStatus(session.status, now)) return {};
  // A confirmed prompt can precede inbox persistence. Never invent an item or
  // treat a missing, previously linked item as an unanswered prompt.
  if (!item) {
    if (!('item' in turn && turn.item) && waitingStatus(turn.status ?? session.status, now) &&
        (turn.phase === 'approval' || turn.phase === 'asked') &&
        requestState({ ...turn, live: turn.live ?? session.live }, now) === 'confirmed') return { pending: turn.phase };
    return {};
  }
  if (item.threadId !== session.id || item.tool !== session.tool || item.kind !== turn.phase) return {};
  if (item.status === 'dismissed') return { disposition: 'dismissed' };
  if (item.status === 'handed') return { disposition: item.requestedAt ? 'requested' : 'copied' };
  const state = requestState({ ...turn, live: turn.live ?? session.live }, now, item);
  return state ? { request: item, possible: state === 'possible' } : {};
}

export function readerStatus(d: ThreadDetail, now: number) {
  return activityStatus({ session: d.session, queued: d.deliver?.queued?.some(m => m.status === 'queued'),
    ...currentRequest(d.session, d, d.item, d.scannedAt, now) }, now);
}

/** Bind the coordinator to the same exchange shown in the project scan. A saved
 * item by itself is insufficient: the thread may have moved on or been closed. */
export function sessionActivity(sessions: Session[], coord: CoordView | undefined, now: number) {
  const threads = new Map(coord?.threads.map(t => [t.id, t]));
  const items = new Map(coord?.items.map(i => [i.id, i]));
  const priorities = reviewPriorities(coord?.threads ?? []);
  const byId = new Map<string, Activity>();
  for (const session of sessions) {
    if (session.closed || (byId.get(session.id)?.session.updatedAt ?? -Infinity) >= session.updatedAt) continue;
    const entry: Activity = { session };
    byId.set(session.id, entry);
    const t = threads.get(session.id);
    if (!t || t.tool !== session.tool || t.updatedAt !== session.updatedAt || t.branch !== session.branch) continue;
    entry.thread = t;
    if (!coord) continue;
    Object.assign(entry, currentRequest(session, t, t.item ? items.get(t.item) : undefined, coord.generatedAt, now));
    if (!entry.request) continue;
    const priority = priorities.get(session.id);
    if (priority && !entry.possible) entry.priority = { ...priority, since: entry.request.at };
  }
  return byId;
}

function confirmedRecipient(entry: Activity, kind: string) {
  return entry.session.kind === 'main' && kind === 'waiting' ? entry.thread : undefined;
}

/** Count recipients from the full project scan, before grouping or applying
 * Overview filters. A parent shown only for context is not another request. */
export function projectRequests(sessions: Session[], coord: CoordView | undefined, now: number): ThreadView[] {
  if (!coord) return [];
  const requests: ThreadView[] = [];
  for (const entry of sessionActivity(sessions, coord, now).values()) {
    const thread = confirmedRecipient(entry, activityStatus(entry, now).kind);
    if (thread) requests.push(thread);
  }
  return requests;
}

export function overviewActivity(sessions: Session[], coord: CoordView | undefined, now: number, all?: Map<string, Session>) {
  const byId = sessionActivity(sessions, coord, now);
  const rows = activityRows(byId.values(), now);
  const names = new Map<string, number>();
  const candidates = all ?? new Map(rows.map(({ entry }) => [entry.session.id, entry.session]));
  for (const { entry: {session: s} } of rows) {
    const key = s.tool + ':' + s.title;
    names.set(key, (names.get(key) ?? 0) + 1);
  }
  return { byId, rows, ...sessionHierarchy(candidates, byId), names, now, coordinated: !!coord };
}

/** Only skip the queue when its sole request matches a verified, visible exchange. */
export function singleReviewTarget(focus: ReturnType<typeof overviewActivity>, requests?: readonly ThreadView[]) {
  if (requests?.length !== 1) return;
  const entry = focus.byId.get(requests[0].id);
  if (entry?.request && entry.request.id === requests[0].item && activityStatus(entry, focus.now).kind === 'waiting') {
    return entry.request;
  }
}

/** Never let a recent subagent log bury an actual question. */
function compareActivity(a: Activity, b: Activity) {
  if (a.priority && b.priority) return comparePriority(a.priority, b.priority);
  if (a.priority || b.priority) return a.priority ? -1 : 1;
  return Number(b.session.kind === 'main') - Number(a.session.kind === 'main') ||
    b.session.updatedAt - a.session.updatedAt || a.session.id.localeCompare(b.session.id);
}

export function plain(text = '') {
  return text.replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1').replace(/^(?:#+\s+|[-*•>]\s+|\d+\.\s+)/, '')
    .replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
}

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
function parts(text: string) {
  return Array.from(sentences.segment(text), part => part.segment.trim());
}

/** Extract one attributable line locally. Keep the original words, including
 * qualifications and negations. Full text is available in the thread. */
export function activityCopy({ session, thread, request }: Activity) {
  const title = plain(session.title) || 'Untitled thread';
  const question = plain(thread?.question?.text && request?.kind === 'asked' ? thread.question.text : request?.question);
  const focusQuestion = request?.kind === 'asked' ? questionFocus(thread?.question?.text || request.question) : undefined;
  const headline = request?.kind !== 'asked' ? title : focusQuestion ? focusQuestion.headline :
    thread?.question || !question.includes('?') ? question :
      parts(question).findLast(line => /[?？]/.test(line)) || question;
  const seen = new Set([headline, title, question].map(s => s.toLowerCase()));
  const usable = (s: string) => s && !seen.has(s.toLowerCase()) && !/[?？]/.test(s);
  const replyText = thread?.replyAt && thread.lastAskAt && thread.replyAt < thread.lastAskAt ? '' : thread?.reply;
  const lines = (replyText ?? '').slice(0, 8000).replace(/```[\s\S]*?(?:```|$)/g, '')
    .split('\n').map(s => plain(s.trim())).filter(s => s && !/^([|#]|https?:\/\/)/.test(s))
    .flatMap(parts).filter(s => usable(s) && !/^(?:ok(?:ay)?|sure|done|thanks|great|here you go)[!.:, ]*$/i.test(s));
  const reason = lines.find(s => /\b(?:because|requires?|still|blocked?|fails?|failed|depends|cannot|would|risk)\b/i.test(s));
  // A completed turn may have reported a dependency. Quote it without inferring a
  // live request or changing the turn's status. Retain negations and time qualifiers.
  const report = !request && thread?.phase === 'finished' && !thread.awaitingReceipt && !thread.queued
    ? lines.findLast(s => /\b(?:blocked|(?:awaiting|pending|needs?|requires?) (?:your )?approval)\b/i.test(s)) : undefined;
  const focus = request ? reason || lines.at(-1) : lines[0];
  // Keep a short explanation and its consequence together when they fit.
  const pair = lines.join(' ');
  const reply = report || (lines.length === 2 && pair.length <= 120 ? pair : focus);
  const ask = plain(promptDisplay(session.tool, thread?.lastAsk || session.lastPrompt));
  const note = plain(session.note || thread?.feature?.title);
  const line = focusQuestion?.line || reply || (usable(note) ? note : '') || (ask && !seen.has(ask.toLowerCase()) ? ask : '') ||
    (request && title !== headline ? title : '');
  const source = focusQuestion?.line ? 'Question context' : reply ? 'Agent reply' : line && line === ask ? 'Your request' : 'Thread';
  return { title, headline, line, source, question, report };
}

/** Status is evidence about the latest turn, independent of the wording of its reply. */
export function activityStatus(entry: Activity, now: number) {
  const { request, pending, possible, session, thread } = entry;
  if (thread?.claudeDelivery && !session.waiting && !thread.waiting && thread.phase !== 'approval' && !request && !pending)
    return claudeStatus(thread.claudeDelivery,now);
  const state = session.status ?? thread?.status;
  const unknown = { kind: 'unknown', label: 'Unconfirmed', detail: 'No current, consistent status for this turn.' };
  if ([session.status, thread?.status].some(s => s && (s.disagreement || !freshStatus(s, now)))) return unknown;
  if (session.status && thread?.status && session.status.status !== thread.status.status) return unknown;
  if (thread && (thread.phase === 'asked' || thread.phase === 'approval') && state && state.status !== 'needs-you') return unknown;
  if ((request || pending) && !possible) return { kind: 'waiting', label: 'Waiting for you',
    detail: (request?.kind ?? pending) === 'asked' ? 'Question' : state?.reason === 'sign-in' ? 'Sign-in needed' : 'Approval requested' };
  if (entry.disposition === 'requested') return { kind: 'paused', label: 'Turn requested',
    detail: 'The tool accepted the request. The reply has yet to appear in the conversation.' };
  if ((thread?.queued || entry.queued) && state?.status !== 'working') return { kind: 'paused', label: 'Queued for check-in',
    detail: 'A message is waiting for the next check-in. It won’t start a turn.' };
  if (entry.disposition === 'copied') return { kind: 'paused', label: 'Reply copied',
    detail: 'Check the original conversation to see whether the reply was pasted.' };
  if (entry.disposition === 'dismissed') return { kind: 'dismissed', label: 'Set aside',
    detail: 'Restore this request in Threads → Set aside.' };
  if (possible) return { kind: 'possible', label: 'Possible question', detail: 'Inferred from the reply. Check the chat before answering.' };
  switch (state?.status) {
    case 'working': return { kind: 'running', label: 'Running', detail: state.reason };
    case 'handed-back': return { kind: 'finished', label: 'Finished turn', detail: 'The agent finished its turn. Project completion is unverified.' };
    case 'stopped': return { kind: 'stopped', label: 'Stopped', detail: state.reason };
    case 'self-waiting': return { kind: 'paused', label: 'Waiting on tool', detail: state.reason };
    case 'open-idle':
    case 'quiet': return { kind: 'idle', label: 'Idle', detail: state.reason };
    default: return unknown;
  }
}

/** Keep ambiguous questions in history. Pending delivery does not prove a request. */
export function activityGroup(entry: Activity, kind: string, now: number, days: number, allowLocalWait = true) {
  const { session, thread } = entry;
  const localOnly = !thread && !session.status;
  const recent = session.updatedAt > 0 && now - session.updatedAt < days * 86_400_000;
  if (confirmedRecipient(entry, kind) || (allowLocalWait && localOnly && session.live && session.waiting)) return 'Needs you';
  if (kind === 'running' || (localOnly && session.busy)) return 'Working';
  if (kind === 'finished') return session.tracking === 'kept' ? 'Kept' : 'Recent';
  if (thread?.awaitingReceipt || thread?.queued || kind === 'paused' || (recent && kind === 'stopped')) return 'Paused';
  return session.tracking === 'kept' ? 'Kept' : 'Recent';
}

export function activityRows(entries: Iterable<Activity>, now: number) {
  return Array.from(entries, entry => {
    const status = activityStatus(entry, now);
    // A subagent's recent output should never displace a main thread.
    const rank = status.kind === 'waiting' ? 0 : entry.session.kind !== 'main' ? 3 : status.kind === 'running' ? 1 : 2;
    return { entry, status, rank };
  }).sort((a, b) => a.rank - b.rank || compareActivity(a.entry, b.entry));
}
