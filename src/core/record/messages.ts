// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RecordMessage } from './schema';

export type { RecordMessage } from './schema';

export const MESSAGE_MAX = 2000;
export const MESSAGE_LINES = 40;
export const MESSAGE_DAYS = 7;
const DAY = 86_400_000;

export type MessageEvent =
  | ({ event: 'queued' } & Omit<RecordMessage, 'status' | 'deliveredAt' | 'deliveredBy'>)
  | { event: 'delivered'; id: string; at: number; by: 'thread' | 'checkout' }
  | { event: 'cancelled'; id: string; at: number };

/** A message keeps its paragraphs, but cannot carry terminal controls or an unbounded briefing. */
export function cleanMessage(raw: unknown): { text: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'Write a message first.' };
  const text = raw.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').replace(/[\u2028\u2029]/g, '\n').trim().split('\n').slice(0, MESSAGE_LINES).join('\n').slice(0, MESSAGE_MAX).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return text ? { text } : { error: 'Write a message first.' };
}

/** Append-only events become a mailbox. Unknown or torn events never create a message. */
export function reduceMessages(lines: unknown[], now = Date.now()): RecordMessage[] {
  const messages = new Map<string, RecordMessage>();
  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    const row = line as Record<string, unknown>;
    if (typeof row.id !== 'string' || !row.id || typeof row.at !== 'number' || !Number.isFinite(row.at)) continue;
    if (row.event === 'queued') {
      if (messages.has(row.id) || typeof row.to !== 'string' || !/^(claude|codex|cursor):[\w.-]{6,100}$/.test(row.to)) continue;
      const cleaned = cleanMessage(row.text);
      if ('error' in cleaned) continue;
      messages.set(row.id, { id: row.id, at: row.at, to: row.to, text: cleaned.text, status: 'queued', ...(typeof row.worktree === 'string' && row.worktree ? { worktree: row.worktree } : {}), ...(typeof row.branch === 'string' && row.branch ? { branch: row.branch } : {}) });
      continue;
    }
    const message = messages.get(row.id);
    if (!message || message.status !== 'queued') continue;
    if (row.event === 'cancelled') message.status = 'cancelled';
    else if (row.event === 'delivered' && (row.by === 'thread' || row.by === 'checkout')) Object.assign(message, { status: 'delivered', deliveredAt: row.at, deliveredBy: row.by });
  }
  for (const message of messages.values()) if (message.status === 'queued' && now - message.at > MESSAGE_DAYS * DAY) message.status = 'expired';
  return [...messages.values()];
}

/** Inputs are already confined to one project. Only a nameless caller may use Cursor's checkout fallback. */
export function pending(messages: RecordMessage[], caller: { thread?: string; worktree?: string }): RecordMessage[] {
  return messages.filter((m) => m.status === 'queued' && (caller.thread ? m.to === caller.thread : !!caller.worktree && m.to.startsWith('cursor:') && m.worktree === caller.worktree));
}

/** Kept separate from every other part of the briefing, so the person's words retain their source. */
export function messageLabel(message: Pick<RecordMessage, 'at' | 'text'>): string {
  const d = new Date(message.at);
  const pad = (n: number) => String(n).padStart(2, '0');
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `Message from the person, left in Nethos on ${when} for this thread:\n${message.text}`;
}
