// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RecordMessage, ThreadDetail, ThreadMessage } from './api';
import { STATUS_LIMITS } from '../../src/core/status';
import { since } from './format';

export function replyRoute(d: Pick<ThreadDetail, 'session' | 'phase' | 'deliver' | 'checkoutBranch' | 'claudeNativePrompt'>) {
  if (d.phase === 'approval' || d.claudeNativePrompt || d.session.waiting || d.session.closed || d.session.tracking === 'stopped' ||
      d.session.kind !== 'main' || (d.checkoutBranch && d.session.reportedBranch && d.checkoutBranch !== d.session.reportedBranch)) return 'native';
  if (d.session.tool === 'codex' && d.deliver.codexQueue && d.deliver.queue.ok) return 'codex';
  if (d.session.tool === 'claude' && d.session.live && !d.session.busy && d.phase !== 'working' &&
      d.session.status?.status !== 'unknown' && !d.session.status?.disagreement && d.deliver.sendTarget) {
    if (d.deliver.claudeInbox) return 'claude';
    if (d.deliver.waitForClaude) return 'wait';
  }
  if (d.deliver.best === 'send' && d.deliver.send.ok) return 'send';
  if (!d.deliver.queue.ok) return 'native';
  if (d.deliver.canEnableSending) return 'enable';
  // The ability to store a message says nothing about who will pick it up.
  return d.deliver.best === 'queue' ? 'queue' : 'manual';
}

export interface OutgoingReply {
  text: string;
  started: number;
  previousAskAt?: number;
  item?: string;
  replyKey?: string;
  target?: string;
  revision: number;
  kind: 'send' | 'codex' | 'claude' | 'uncertain';
  attempt?: string;
  codexHash?: string;
}

const activities = {
  command: 'Running a command', editing: 'Applying changes', search: 'Searching the web',
  tool: 'Using a tool', reply: 'Writing a reply', reading: 'Reading files',
  delegating: 'Delegating a task', filesearch: 'Searching files',
};

/** A successful socket write, transcript receipt and agent work are three
 * distinct events. The list and reader use the same vocabulary for each. */
export function claudeStatus(event: NonNullable<ThreadDetail['claudeDelivery']>, now: number) {
  const {state, at} = event;
  const row = (kind:string, label:string, detail:string, inline?:string) => ({kind,label,detail,inline,at});
  if (state === 'unconfirmed' || (state === 'submitted' && now - at >= 90_000))
    return row('unknown','Delivery unconfirmed','Check the conversation before retrying.');
  if (state === 'submitted') return row('paused','Sent to inbox','Waiting for your message to appear in Claude.');
  if (state === 'active') return now - at > STATUS_LIMITS.recentWriteMs
    ? row('unknown','Delivery unconfirmed','Check the conversation before retrying.')
    : row('running','Thread active','Claude is active. Receipt of this message is still unconfirmed.');
  if (state === 'completed') return row('finished','Finished turn','Claude finished this turn.');
  if (state === 'interrupted') return row('stopped','Interrupted','Claude recorded an interruption.', 'Turn interrupted');
  if (state === 'failed') return row('stopped','Turn failed','Claude reported a failed turn.', 'Turn failed');
  if (now - at > STATUS_LIMITS.recentWriteMs)
    return row('unknown','Status unconfirmed','No recent activity in the conversation.', 'Last update ' + since(at,now));
  if (state === 'received') return row('paused','Received','Your message appears in Claude.', 'Waiting to start');
  return row('running','Working','Claude started this turn.', 'Working');
}

export function replacedClaudeReply(d: ThreadDetail, pending: OutgoingReply): boolean {
  return !!pending.attempt && (d.phase === 'approval' || !!d.session.waiting || !!d.claudeNativePrompt ||
    !!d.claudeSuperseded || (!!d.item && d.item.id !== pending.item) || (d.claudePromptAt ?? 0) > pending.started ||
    (!!d.deliver.claudeReceipt && pending.attempt !== d.deliver.claudeReceipt.attempt));
}

export function claudeFeedback(d: ThreadDetail, now: number, pending?: OutgoingReply, disconnected = false, sending = false) {
  if (d.session.tool !== 'claude') return;
  // A structured request may arrive while the project still says "working".
  // A previously dismissed or already answered item stays with the coordinator.
  if (!d.item && d.claudePromptAt && d.claudePromptAt > d.session.updatedAt && (d.phase === 'approval' || d.phase === 'asked')) {
    return {kind:'waiting',label:'Waiting for you',detail:d.phase === 'approval' ? 'Approval requested' : 'Question',
      at:d.claudePromptAt,inline:undefined};
  }
  if (d.phase === 'approval' || d.session.waiting || d.claudeNativePrompt) return;
  if (sending) return {kind:'paused', label:'Sending', detail:'Checking the recipient.', at:now, inline:undefined};
  if (pending && replacedClaudeReply(d,pending)) pending = undefined;
  const progress = d.claudeProgress;
  if (disconnected || d.claudeUnavailable) {
    return {kind:'unknown',label:'Reconnecting',detail:'Checking the conversation again.',
      inline:'Waiting for a fresh update',at:pending?.started ?? progress?.at};
  }
  if (pending) {
    if (d.claudeDelivery?.state === 'active' && d.deliver.claudeReceipt?.attempt === pending.attempt) {
      const status = claudeStatus(d.claudeDelivery,now);
      if (status.kind === 'running' && d.claudeThreadActivity?.activity) status.inline = activities[d.claudeThreadActivity.activity];
      return status;
    }
    if (pending.kind === 'send') return {kind:'paused', label:'Turn requested', detail:'Waiting for Claude to record the prompt.', at:pending.started, inline:undefined};
    return claudeStatus({state:pending.kind === 'uncertain' ? 'unconfirmed' : 'submitted', at:pending.started},now);
  }
  if (progress?.state === 'completed' && d.phase === 'asked') return;
  const event = progress ?? d.claudeDelivery;
  if (!event) return;
  const status = claudeStatus(event,now);
  if (status.kind === 'running' && progress?.activity) status.inline = activities[progress.activity];
  return status;
}

export async function codexInputHash(text: string) {
  // This is extra evidence for inputs longer than the transcript preview.
  // A browser without Web Crypto can still compare unshortened messages.
  if (!globalThis.crypto?.subtle) return;
  const data = new TextEncoder().encode(text.trim());
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** A busy flag, a new tool call or an older identical "yes" cannot confirm delivery. */
export function recordedReply(d: Pick<ThreadDetail, 'lastAsk' | 'lastAskAt'> & Partial<Pick<ThreadDetail,'deliver'|'messages'>>, outgoing: OutgoingReply) {
  if (outgoing.attempt) {
    const receipt = d.deliver?.claudeReceipt;
    return receipt?.attempt === outgoing.attempt && receipt.recorded;
  }
  if (outgoing.codexHash && d.messages) {
    return d.messages.some(m => m.who === 'you' && m.at !== undefined && m.at >= outgoing.started &&
      m.at > (outgoing.previousAskAt ?? 0) && m.codexHash === outgoing.codexHash);
  }
  return !!d.lastAskAt && d.lastAskAt >= outgoing.started && d.lastAskAt > (outgoing.previousAskAt ?? 0)
    && d.lastAsk?.trim() === outgoing.text.trim();
}

export function deliveryNote(d: Pick<ThreadDetail, 'session' | 'deliver'>, route: ReturnType<typeof replyRoute>, tool: string) {
  if (route === 'send' || route === 'codex' || route === 'claude') return '';
  if (route === 'wait') return 'Claude has this chat open without a verified inbox. Nethos can wait up to 5 minutes while you stay here.';
  if (route === 'queue') return 'Waits for the next check-in. This won’t wake the agent.';
  if (route === 'enable') return 'Applies to all projects. You choose when to send each reply.';
  if (d.session.status?.status === 'unknown' || d.session.status?.disagreement)
    return d.session.tool === 'claude' ? 'Checking Claude’s session status. Your draft stays here.' : `Can’t verify this thread. Reply in ${tool}.`;
  if (d.session.tool === 'claude' && (d.session.live || d.session.busy))
    return d.session.busy ? 'Claude is working. Send will appear when this chat is ready.'
      : d.deliver.send.why || 'Waiting for Claude to make this chat available. Your draft stays here.';
  if (d.session.tool === 'cursor') return 'Reply in Cursor. Check-in delivery is optional.';
  return d.deliver.send.why || `Open the conversation in ${tool} to reply.`;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });

/** A verbatim reading aid for a single question buried in prose. Never choose
 * between multiple asks or reflow code, links, tables or structured Markdown. */
export function questionFocus(text?: string) {
  const original = text?.trim();
  if (!original || original.length < 240 || original.length > 16000 ||
      /[`*|<>\[\]]|https?:\/\/|^\s*(?:#|[-+] |\d+[.)] )/m.test(original) ||
      original.match(/[?？]/g)?.length !== 1) return;
  const sentences = Array.from(segmenter.segment(original), s => s.segment.trim()).filter(Boolean);
  const index = sentences.findIndex(s => /[?？]$/.test(s));
  if (index < 0 || sentences.length < 2 || sentences[index].length > 240) return;
  const headline = sentences[index];
  const supporting = sentences.filter((_, i) => i !== index);
  const reason = supporting.find(s => /\b(?:because|requires?|still|blocked?|fails?|failed|depends|cannot|would|risk)\b/i.test(s));
  const line = reason || sentences[index - 1] || supporting[0];
  return { headline, line: line.length <= 200 ? line : '', paragraphs: sentences };
}

function represents(excerpt: string, full: string | undefined): boolean {
  if (!full) return false;
  const text = excerpt.trim();
  const source = full.trim();
  if (text === source) return true;
  const prefix = text.replace(/(?:…|\.\.\.)$/, '').trimEnd();
  return prefix !== text && prefix.length >= 60 && source.startsWith(prefix);
}

export function previousThreadMessages(detail: Pick<ThreadDetail, 'messages' | 'reply' | 'lastAsk' | 'lastAskAt'>): (ThreadMessage & { at?: number })[] {
  const messages: (ThreadMessage & { at?: number })[] = [...detail.messages];
  const latest = messages.at(-1);
  if (latest?.who === 'thread' && represents(latest.text, detail.reply)) messages.pop();
  if (detail.lastAsk?.trim()) {
    const at = messages.map((message) => message.who).lastIndexOf('you');
    const prompt = { who: 'you' as const, text: detail.lastAsk, at: detail.lastAskAt };
    if (at >= 0 && represents(messages[at].text, detail.lastAsk)) messages[at] = { ...messages[at], ...prompt };
    else if (at >= 0 && (represents(detail.lastAsk, messages[at].text) ||
      (detail.lastAsk.length >= 2999 && messages[at].text.startsWith(detail.lastAsk.slice(0, 2900))))) {
      messages[at] = { ...messages[at], at: detail.lastAskAt };
    } else messages.push(prompt);
  }
  return messages;
}

export function threadReplyPreview(reply?: string): { text: string; clipped: boolean } {
  const text = reply?.trim() ?? '';
  const firstLines = text.split('\n').slice(0, 4).join('\n');
  const limit = 420;
  if (firstLines === text && text.length <= limit) return { text, clipped: false };
  const clipped = firstLines.slice(0, limit);
  const boundary = Math.max(clipped.lastIndexOf(' '), clipped.lastIndexOf('\n'));
  const snippet = firstLines.length > limit && boundary > 350 ? clipped.slice(0, boundary) : clipped;
  return { text: snippet.trimEnd() + '…', clipped: true };
}

/** Show a pending question once, including when the reply preview cuts through it. */
export function currentThreadExchange(reply: string | undefined, pending: string | undefined, expanded: boolean) {
  const original = reply?.trim() ?? '';
  const question = pending?.trim() ?? '';
  const preview = threadReplyPreview(original);
  const text = expanded ? original : preview.text;
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
  const prompt = normalize(question);
  if (!prompt || normalize(original) === prompt || normalize(text).includes(prompt)) {
    return { text, question: '', clipped: preview.clipped };
  }
  const position = original.lastIndexOf(question);
  // If only the beginning of the question fits, keep the preceding context beside the complete question.
  const partial = !expanded && preview.clipped && position >= 0 && position < text.length - 1;
  return { text: partial ? original.slice(0, position).trimEnd() : text, question, clipped: preview.clipped };
}

export function mailboxReceipt(message: Pick<RecordMessage, 'status' | 'deliveredBy'>): { label: string; detail: string } {
  if (message.status === 'queued') return { label: 'Waiting for check-in', detail: 'This does not start or wake the agent.' };
  if (message.status === 'delivered') return { label: 'Returned at check-in', detail: `${message.deliveredBy === 'checkout' ? 'A caller checked in from its checkout; the exact chat is not verified.' : 'A caller checked in using this thread identity.'} Nethos has no confirmation that the agent read or acted on it.` };
  if (message.status === 'expired') return { label: 'Expired after seven days', detail: 'No longer waiting for a check-in.' };
  return { label: 'Cancelled', detail: 'No longer waiting for a check-in.' };
}

/** Only a transcript-provided reply timestamp is a reply timestamp; activity is not a substitute. */
export function replyEvidence(detail: Pick<ThreadDetail, 'reply' | 'replyAt'>): { text: string; at?: number } | undefined {
  if (!detail.reply?.trim()) return;
  const at = detail.replyAt;
  return { text: detail.reply, ...(at !== undefined && Number.isFinite(at) && at > 0 && at <= 8.64e15 ? { at } : {}) };
}

export function createReplyObservations() {
  const observed = new Map<string, { text: string; at?: number }>();
  return {
    observe(id: string, next: ReturnType<typeof replyEvidence>): boolean {
      if (!next) return false;
      const previous = observed.get(id); observed.set(id, next);
      return !!previous && (previous.text !== next.text || previous.at !== next.at);
    },
  };
}

export const replyObservations = createReplyObservations();
