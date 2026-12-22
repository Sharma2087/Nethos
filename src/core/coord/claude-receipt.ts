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

export function claudeInterrupted(row: Record<string, unknown>) {
  if (row.type !== 'user' || row.toolUseResult || row.sourceToolAssistantUUID) return false;
  const content = (row.message as {content?: unknown} | undefined)?.content;
  const text = Array.isArray(content) && content.length === 1 && content[0]?.type === 'text'
    ? content[0].text : content;
  return typeof text === 'string' && /^\[Request interrupted by user(?: for tool use)?\]$/.test(text.trim());
}

function payload(row: Record<string, unknown>, requireEnvelope = false): string | undefined {
  const message = row.message as { role?: unknown; content?: unknown } | undefined;
  if (!message || (message.role !== undefined && message.role !== 'user')) return;
  const content = message.content;
  let text: string;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content) && content.every(b => b?.type === 'text' && typeof b.text === 'string'))
    text = content.map(b => b.text).join('\n');
  else return;
  if (text.includes('\0') || Buffer.byteLength(text) > messageBytes + 2048) return;
  if (requireEnvelope || /<\/?cross-session-message\b/.test(text)) {
    const body = envelope.exec(text.trim().replace(preamble, ''))?.[1];
    if (!body || /<\/?cross-session-message\b/.test(body)) return;
    text = body;
  }
  if (text.trim() && Buffer.byteLength(text) <= messageBytes) return text;
}

/** A peer turn boundary is not a user prompt or proof of a particular send. */
export function claudePeerMessage(row: Record<string, unknown>): boolean {
  return row.type === 'user' && !row.toolUseResult && !row.sourceToolAssistantUUID && !!payload(row, true);
}

/** Only the main transcript's own, original, dated events are live evidence. */
export function claudeRecordTime(s: Session, row: Record<string, unknown>, now: number): number | undefined {
  if (s.tool !== 'claude' || s.kind !== 'main' || !s.nativeId || s.id !== 'claude:' + s.nativeId ||
      row.sessionId !== s.nativeId || row.isSidechain || row.agentId || row.isCompactSummary ||
      row.isHistory || row.isReplay || row.isReplayed || typeof row.timestamp !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(row.timestamp)) return;
  const at = Date.parse(row.timestamp);
  if (at > 0 && at <= now && new Date(at).toISOString().slice(0,19) === row.timestamp.slice(0,19)) return at;
}

/** Given a verified event time, return only the exact send this reader is looking for. */
export function matchClaudeReceipt(row: Record<string, unknown>, at: number | undefined, since: number, digest: string) {
  if (!at || !Number.isFinite(since) || since <= 0 || at < since || row.type !== 'user' ||
      row.toolUseResult || row.sourceToolAssistantUUID || claudeInterrupted(row)) return;
  const text = payload(row);
  if (text && claudeReceipt(text) === digest) return text.trim();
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
  const now = Date.now();
  return parseJsonLines(read.tail.slice(first)).some(row =>
    !!matchClaudeReceipt(row, claudeRecordTime(s, row, now), since, digest));
}
