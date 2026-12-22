// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RecordMessage } from '../record/schema';
import type { BranchEvidence } from '../session-branches';
import type { Session, ToolId, TurnQuestion } from '../types';

/**
 * Where a thread stands, from your side of it:
 *
 *   working   mid-turn
 *   approval  the tool is holding for you (a permission prompt, a plan to accept); answer it there
 *   asked     it handed back with a question
 *   finished  it handed back with a report; the next step is yours
 *   stopped   it stopped mid-turn (interrupted, or its process is gone)
 *   quiet     nothing for longer than the lookback
 */
export type Phase = 'working' | 'approval' | 'asked' | 'finished' | 'stopped' | 'quiet';

export interface WaitOn {
  /** Active prerequisite confirmed for this exact waiting event, when available. */
  pendingItem?: string;
  id: string;
  title: string;
  done: boolean;
  remaining: number;
}

export interface ThreadView extends BranchEvidence {
  status?: Session['status'];
  id: string;
  tool: ToolId;
  title: string;
  cwd: string;
  live: boolean;
  phase: Phase;
  /** When it entered this phase, as far as Nethos has seen. */
  since: number;
  updatedAt: number;
  firstRequest?: string;
  lastAsk?: string;
  lastAskAt?: number;
  reply?: string;
  exchangeTruncated?: boolean;
  /** The transcript's last completed turn timestamp, only when it includes a reply. */
  replyAt?: number;
  question?: TurnQuestion;
  /** What the tool says it is holding for. */
  waiting?: string;
  /** The tool call it is in the middle of. */
  running?: { tool: string; since?: number };
  feature?: { id: string; title: string; remaining: number; matchReason?: string; observedAt?: number };
  /** The features this thread's feature depends on, done or not. */
  waitsOn: WaitOn[];
  /** The open inbox item, when the thread waits on you. */
  item?: string;
  pinnedForReview?: boolean;
  /** A copied or dispatched reply is still missing from the transcript. */
  awaitingReceipt?: boolean;
  /** Evidence for this exact conversation, scoped to the question at dispatch. */
  claudeDelivery?: { at: number; state: ClaudeProgress['state'] | 'submitted' | 'unconfirmed' | 'active' };
  /** The prompt was set aside or closed. Keep it out of automated replies. */
  requestClosed?: boolean;
  send: { ok: boolean; why: string };
  /** Messages still waiting at the next check-in. */
  queued?: number;
  deliver?: ThreadDetail['deliver'];
}

/** One message of a thread's recent exchange, clipped. */
export interface ThreadMessage {
  /** Timestamp supplied by the transcript for this exact prompt. */
  at?: number;
  /** Match the original input even when the reader shortens a long message. */
  codexHash?: string;
  who: 'you' | 'thread';
  text: string;
}

/** Public evidence from the selected Codex conversation, independent of the last project scan. */
export interface CodexProgress {
  state: 'received' | 'working' | 'completed' | 'interrupted' | 'failed';
  at: number;
  activity?: 'command' | 'editing' | 'search' | 'tool' | 'reply';
}

export type ClaudeProgress = Omit<CodexProgress, 'activity'> & {
  activity?: CodexProgress['activity'] | 'reading' | 'delegating' | 'filesearch';
};

/** Everything about one thread, for its drawer. */
export interface ThreadDetail {
  claudeProgress?: ClaudeProgress;
  /** Activity observed after a write, without a matching receipt. */
  claudeThreadActivity?: ClaudeProgress;
  claudeDelivery?: ThreadView['claudeDelivery'];
  claudeReceiptAt?: number;
  claudePromptAt?: number;
  claudeNativePrompt?: boolean;
  claudeSuperseded?: boolean;
  claudeUnavailable?: boolean;
  codexProgress?: CodexProgress;
  codexUnavailable?: boolean;
  destinations: import('./destinations').ThreadDestination[];
  scannedAt: number;
  threadLinkIdentity?: string;
  suggestionProvider?: { id: string; label: string; shortLabel?: string };
  replyEdit?: import('./reply-edits').ReplyEditView;
  session: Session;
  project?: { id: string; name: string };
  /** A branch in this project's repository with recorded membership for this exact thread. */
  verifiedBranch?: string;
  /** Current named HEAD in this session's observed checkout, when available. */
  checkoutBranch?: string;
  phase: Phase;
  since?: number;
  lastAsk?: string;
  lastAskAt?: number;
  /** Its latest message to you, in full. */
  reply?: string;
  /** The transcript's last completed turn timestamp; activity alone never fills this. */
  replyAt?: number;
  question?: TurnQuestion;
  waiting?: string;
  running?: { tool: string; since?: number };
  feature?: { id: string; title: string; remaining: number; matchReason?: string; observedAt?: number };
  waitsOn: WaitOn[];
  /** The open item when it waits on you (drafts and the decision log hang off it). */
  item?: InboxItem;
  send: { ok: boolean; why: string };
  deliver: {
    /** Opaque version of the recipient and checkout shown when the draft was written. */
    sendTarget?: string;
    /** The open chat's opaque destination. No paths or process IDs leave the server. */
    claudeInbox?: string;
    waitForClaude?: boolean;
    claudeReceipt?: { attempt: string; recorded: boolean };
    /** Only the thread drawer can offer the CLI queue, separate from Nethos check-ins. */
    codexQueue?: string;
    canEnableSending?: boolean;
    best: 'send' | 'queue' | 'native';
    send: { ok: boolean; why: string };
    queue: { ok: boolean; why: string; seen?: number };
    queued: RecordMessage[];
  };
  /** The last few messages, oldest first. */
  messages: ThreadMessage[];
  /** Direct children declared by the source, including separately runnable forks. */
  side: { id: string; title: string; updatedAt: number; kind?: Session["kind"]; branch?: string }[];
  parent?: { id: string; title: string; branch?: string };
  /** Recorded branch changes in this conversation. Links require a unique project match. */
  branchHistory?: { name: string; from?: string; available: boolean }[];
}

/** The coordinator can recognize a question in a completed reply before it has an inbox item. */
export function pendingThreadQuestion(detail: ThreadDetail): string | undefined {
  if (detail.phase !== 'asked' && detail.phase !== 'approval') return undefined;
  const item = detail.item?.status === 'open' ? detail.item.question : undefined;
  const text = item || detail.question?.text || detail.waiting || (detail.phase === 'asked' ? detail.reply : undefined);
  const question = text?.trim();
  const reply = detail.reply?.trim();
  if (reply && question && question.length < 100 && reply.length <= 420 && reply.endsWith(question)) return reply;
  return question?.slice(-1800) || undefined;
}

export interface Draft {
  answer: string;
  confidence: 'high' | 'medium' | 'low';
  /** What the answer rests on: guidance rules, design docs, earlier decisions. */
  basis: string[];
  /** The sources don't settle it; you decide. */
  needsYou: boolean;
  why: string;
  provider: string;
  at: number;
}

/**
 * Something a thread is waiting on you for.
 *   open      waiting
 *   handed    copied or dispatched, waiting for the answer to appear in the thread
 *   answered  the thread got your answer (typed in the tool, or pasted)
 *   sent      Nethos sent the answer
 *   moved-on  the thread carried on without an answer here (approved in the tool, or it went on alone)
 *   dismissed you set it aside
 */
export type ItemStatus = 'open' | 'handed' | 'answered' | 'sent' | 'moved-on' | 'dismissed';

export interface InboxItem {
  reviewPin?:boolean;
  prerequisite?:{thread:string;stamp:string};
  id: string;
  threadId: string;
  tool: ToolId;
  title: string;
  branch?: string;
  kind: 'asked' | 'approval';
  question: string;
  options: string[];
  /** When it started waiting. */
  at: number;
  status: ItemStatus;
  draft?: Draft;
  drafting?: boolean;
  draftError?: string;
  answer?: string;
  /** A launch request is not a confirmed answer. */
  requestedAt?: number;
  closedAt?: number;
}

export type EventKind = 'approval-handled' | 'asked' | 'possible' | 'approval' | 'answered' | 'resumed' | 'finished' | 'stopped' | 'unblocked' | 'feature-done' | 'merged' | 'sent' | 'queued' | 'delivered';

export interface CoordEvent extends BranchEvidence {
  at: number;
  kind: EventKind;
  /** Older 'asked' events also included guesses from reply text. */
  explicitQuestion?: true;
  text: string;
  threadId?: string;
  tool?: ToolId;
  feature?: string;
}

/** A question an agent asked and the answer it got: the project's decision log. */
export interface Decision {
  /** Format of the line; lines written before 2026-11-15 have none. */
  v?: 1;
  /** Only an explicit Nethos send establishes authorship. */
  source?: 'you';
  id: string;
  at: number;
  threadId: string;
  tool: ToolId;
  thread: string;
  branch?: string;
  /** Branch head when the answer was given. */
  head?: string;
  feature?: { id: string; title: string };
  question: string;
  answer: string;
  /** Typed in the tool, drafted here and pasted, or sent from here. */
  via: 'tool' | 'draft' | 'nethos';
  basis?: string[];
}

export interface CoordSettings {
  /** Days a thread that handed back stays on the board. */
  lookbackDays: number;
  /** Draft a reply as soon as a thread asks you something. */
  autoDraft: boolean;
  draftsPerHour: number;
  /** Allow explicit CLI replies and native Codex follow-ups. */
  send: boolean;
}

export interface ReviewPoint {scope:string;marks:string[];at:number}
export interface CoordView {
  points?:ReviewPoint[];
  generatedAt: number;
  threads: ThreadView[];
  items: InboxItem[];
  events: CoordEvent[];
  decisions: Decision[];
  guidance: { text: string; saved: boolean };
  files: { guidance: string; decisions: string };
  settings: CoordSettings;
}

/** Age is a review filter, never evidence that work is complete. */
export interface ThreadReview {
  id: string;
  /** Available for a deliberate stop only when the thread and mailbox are identifiable. */
  trackingIdentity?: string;
  tool: ToolId;
  title: string;
  branch?: string;
  updatedAt?: number;
  phase: Phase | 'unknown';
  kind: 'merged' | 'unmerged' | 'unknown' | 'protected';
  reasons: string[];
  canHide: boolean;
}

export interface ThreadReviewView {
  projectId: string;
  generatedAt: number;
  days: number;
  scope: 'observed';
  /** The scanner's actual history window; no legacy entries are joined by display name. */
  scanWindowDays?: number;
  threads: ThreadReview[];
  checked: number;
  hidden: number;
  recent: number;
  truncated: number;
}

export type Reviewer = 'claude' | 'codex';
export interface PeerReview {
  id: string; reviewer: Reviewer; brief: string; preparedAt: number;
  findings?: string; attachedAt?: number;
}
export const MAX_BRIEF = 16000;
export const MAX_FINDINGS = 32000;
