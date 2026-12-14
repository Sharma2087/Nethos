// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ThreadMessage } from './types';
import type { Session, Turn } from '../types';
const MINUTE = 60_000;
import type { Phase } from './types';

/**
 * Whether an agent's message asks you for something. Read from its last two
 * paragraphs: a closing question, or a plain request for your decision.
 */
export function asksYou(text?: string): boolean {
  if (!text) return false;
  const tail = text.trim().split(/\n\s*\n/).slice(-2).join('\n').slice(-800);
  if (/\?[\s*_`)"”']*$/.test(tail)) return true;
  const question = /\?(\s|$)/.test(tail);
  if (question && /\b(should|shall|do you|would you|want me|can you|could you|which|confirm|ok(ay)? to|go ahead|proceed|prefer|decide|choose|approve)\b/i.test(tail)) return true;
  return /\b(your (call|decision|go-ahead|approval|input)|needs? your (decision|approval|input|go-ahead|answer)|(go|go-ahead|approval|decision|sign-off) from you|waiting (on|for) (you|your)|let me know (if|whether|which|how)|tell me (which|whether|if))\b/i.test(tail);
}

/**
 * Where a thread stands. What the tool reports (busy, holding for an approval)
 * wins over the transcript; the transcript decides the rest.
 */
export function phaseOf(s: Session, t: Turn | undefined, now: number, lookbackMs: number): Phase {
  if (t?.pending?.question) return 'asked';
  // A waiting flag only counts while the tool has the thread open; Cursor leaves stale ones behind.
  if ((s.waiting && s.live) || t?.pending?.plan) return 'approval';
  if (s.busy) return 'working';
  if (!t) return 'quiet';
  if (t.open) {
    // Claude reports busy and idle itself: idle with a turn still open means it was interrupted.
    if (s.tool === 'claude' && s.live) return now - s.updatedAt > lookbackMs ? 'quiet' : 'stopped';
    if (now - s.updatedAt < 15 * MINUTE || (s.live && t.pending)) return 'working';
    return now - s.updatedAt > lookbackMs ? 'quiet' : 'stopped';
  }
  if (now - (t.endedAt ?? s.updatedAt) > lookbackMs) return 'quiet';
  return t.question || asksYou(t.reply) ? 'asked' : 'finished';
}

/** The question to show and log: the structured one if there is one, else the end of the reply. */
export function questionText(t: Turn): string {
  const q = t.pending?.question ?? t.question;
  if (q) return q.text;
  const paras = (t.reply ?? '').trim().split(/\n\s*\n/);
  // The paragraph that does the asking, else the closing one.
  for (let i = paras.length - 1; i >= Math.max(0, paras.length - 3); i--) if (asksYou(paras[i])) return paras[i];
  return paras[paras.length - 1] ?? '';
}

/** A source's excerpt ("USER: …" / "CLAUDE: …" blocks, oldest first) as messages. */
export function parseExcerpt(excerpt: string): ThreadMessage[] {
  const out: ThreadMessage[] = [];
  for (const part of excerpt.split(/\n(?=(?:USER|CLAUDE|CODEX|CURSOR): )/)) {
    const m = /^(USER|CLAUDE|CODEX|CURSOR): ([\s\S]*)$/.exec(part.trim());
    if (m && m[2].trim()) out.push({ who: m[1] === 'USER' ? 'you' : 'thread', text: m[2].trim() });
  }
  return out;
}
