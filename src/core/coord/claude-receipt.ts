// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import type { Session } from '../types';
import { parseJsonLines, readHeadTail } from '../util';

const tailBytes = 512 * 1024;
const messageBytes = 32 * 1024;

export function claudeReceipt(text: string): string {
  return createHash('sha256').update(text.trim()).digest('hex');
}

// Recognize a single complete Claude envelope. Quoted snippets in prompts,
// tool results and messages containing several envelopes are not receipts.
const preamble = /^(?:Another (?:Claude )?session sent a message:|A message from another session\.|This came from another Claude session [—-] not typed by your user, but very likely working on their behalf\.)\s*/;
const envelope = /^<cross-session-message(?:[ \t]+[\w:.-]+=(?:"[^"<>\r\n]*"|'[^'<>\r\n]*'))*[ \t]*>([\s\S]*)<\/cross-session-message>$/;

function payload(row: Record<string, unknown>): string | undefined {
  const message = row.message as { role?: unknown; content?: unknown } | undefined;
  if (!message || (message.role !== undefined && message.role !== 'user')) return;
  const content = message.content;
  let text: string;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content) && content.every(b => b?.type === 'text' && typeof b.text === 'string'))
    text = content.map(b => b.text).join('\n');
  else return;
  if (text.includes('\0') || Buffer.byteLength(text) > messageBytes + 2048) return;
  if (/<\/?cross-session-message\b/.test(text)) {
    const body = envelope.exec(text.trim().replace(preamble, ''))?.[1];
    if (!body || /<\/?cross-session-message\b/.test(body)) return;
    text = body;
  }
  if (text.trim() && Buffer.byteLength(text) <= messageBytes) return text;
}

/** Transcript evidence of a specific message, independent of whether the
 * agent has started work. The normal prompt reader omits Claude's meta rows. */
export async function observedClaudeReceipt(s: Session, since: number, digest: string): Promise<boolean> {
  if (s.tool !== 'claude' || s.kind !== 'main' || !s.nativeId || s.id !== 'claude:' + s.nativeId ||
      !s.transcriptPath || !Number.isFinite(since) || since <= 0 || !/^[a-f0-9]{64}$/.test(digest)) return false;
  const read = await readHeadTail(s.transcriptPath, 0, tailBytes).catch(() => undefined);
  if (!read) return false;
  // A cut can begin inside a much larger line, even right before a JSON object.
  const first = read.size > tailBytes ? read.tail.indexOf('\n') : 0;
  if (first < 0) return false;
  return parseJsonLines(read.tail.slice(first)).some(row => {
    if (row.sessionId !== s.nativeId || row.type !== 'user' || row.isSidechain || row.agentId ||
        row.isCompactSummary || row.isHistory || row.isReplay || row.isReplayed || row.toolUseResult ||
        row.sourceToolAssistantUUID || typeof row.timestamp !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(row.timestamp)) return false;
    const at = Date.parse(row.timestamp);
    if (!Number.isFinite(at) || at < since || new Date(at).toISOString().slice(0,19) !== row.timestamp.slice(0,19)) return false;
    const text = payload(row);
    return !!text && claudeReceipt(text) === digest;
  });
}
