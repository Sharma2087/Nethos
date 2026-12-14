// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RecordMessage, ThreadDetail, ThreadMessage } from './api';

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
    if (at >= 0 && represents(messages[at].text, detail.lastAsk)) messages[at] = prompt;
    else messages.push(prompt);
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
