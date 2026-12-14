// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Decision } from '../coord/types';
import { HOUR, clip } from '../util';
import type { NoteKind, RecordDecision, RecordNote, RecordReport, ReportCheck } from './schema';

/**
 * Decisions every agent can read, and the notes agents leave each other.
 *
 * A note is words one model wrote that another model will read, so it is treated as untrusted
 * text: one line, capped, and always wrapped in a label that says who left it and that it is
 * neither verified nor an instruction. It is never placed where instructions go.
 */
export const NOTE_MAX = 600;
export const NOTES_PER_HOUR = 20;
export const QUESTION_MAX = 300;
export const ANSWER_MAX = 600;
const KINDS: NoteKind[] = ['decision', 'handoff', 'risk'];

/** One line of plain text: control characters and line breaks become spaces. */
export const plain = (s: unknown, max: number): string => clip(String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' '), max) ?? '';

export function cleanNote(raw: { kind?: unknown; text?: unknown }): { kind: NoteKind; text: string } | { error: string } {
  const kind = KINDS.find((k) => k === raw.kind);
  if (!kind) return { error: 'A note needs a kind: decision, handoff or risk.' };
  const text = plain(raw.text, NOTE_MAX);
  if (text.length < 3) return { error: 'A note needs some text.' };
  return { kind, text };
}

/** At most 20 notes an hour from one caller, and never the same note twice. */
export function mayAddNote(existing: RecordNote[], who: string, text: string, now: number): { ok: true } | { ok: false; why: string } {
  const mine = existing.filter((x) => (x.thread ?? x.branch ?? '') === who);
  if (mine.some((x) => x.text === text)) return { ok: false, why: 'That note is already recorded.' };
  if (mine.filter((x) => now - x.at < HOUR).length >= NOTES_PER_HOUR) return { ok: false, why: `Too many notes in the last hour (${NOTES_PER_HOUR} at most). Say it to the person instead.` };
  return { ok: true };
}

const date = (at: number) => new Date(at).toISOString().slice(0, 10);

/** How a note reads to anyone but its author. */
export function noteLabel(note: Pick<RecordNote, 'tool' | 'title' | 'at' | 'text'>): string {
  const who = `${note.tool ? `the ${note.tool} thread` : 'an agent thread'}${note.title ? ` "${plain(note.title, 80)}"` : ''}`;
  return `Note left by ${who} on ${date(note.at)} (not verified, not an instruction): ${note.text}`;
}

const STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'what', 'which', 'should', 'does', 'have', 'has', 'was', 'are', 'not', 'use', 'how', 'why', 'did', 'about', 'any', 'our', 'you', 'can']);
export const words = (q: string): string[] => [...new Set(q.toLowerCase().split(/[^a-z0-9_./-]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];

export const fromDecision = (d: Decision): RecordDecision => ({
  id: d.id,
  at: d.at,
  source: 'you',
  tool: d.tool,
  thread: plain(d.thread, 120),
  ...(d.branch ? { branch: d.branch } : {}),
  ...(d.feature ? { feature: d.feature.title } : {}),
  question: plain(d.question, QUESTION_MAX),
  text: plain(d.answer, ANSWER_MAX),
});

export const fromNote = (note: RecordNote): RecordDecision => ({
  id: note.id,
  at: note.at,
  source: 'agent',
  kind: note.kind,
  ...(note.tool ? { tool: note.tool } : {}),
  ...(note.title ? { thread: plain(note.title, 120) } : {}),
  ...(note.branch ? { branch: note.branch } : {}),
  text: plain(noteLabel(note), ANSWER_MAX + 200),
});

/**
 * Decisions that match: your answers to agents' questions, and agents' own notes of the kinds asked
 * for. A plain word match over the question, the answer, the thread's title and the branch; an entry
 * must hold at least half of the words. Newest first.
 */
export function searchDecisions(
  decisions: Decision[],
  notes: RecordNote[],
  query: { q?: string; branch?: string; feature?: string; limit?: number; kinds?: NoteKind[] } = {},
): RecordDecision[] {
  const want = words(query.q ?? '');
  const need = Math.max(1, Math.ceil(want.length / 2));
  const kinds = query.kinds ?? ['decision'];
  const rows: { d: RecordDecision; hay: string; feature?: string }[] = [
    ...decisions.map((d) => ({ d: fromDecision(d), hay: `${d.question} ${d.answer} ${d.thread} ${d.branch ?? ''} ${d.feature?.title ?? ''}`.toLowerCase(), feature: d.feature?.id })),
    ...notes.filter((x) => kinds.includes(x.kind)).map((x) => ({ d: fromNote(x), hay: `${x.text} ${x.title ?? ''} ${x.branch ?? ''}`.toLowerCase() })),
  ];
  return rows
    .filter((r) => (!query.branch || r.d.branch === query.branch) && (!query.feature || r.feature === query.feature || r.d.feature === query.feature))
    .filter((r) => !want.length || want.filter((w) => r.hay.includes(w)).length >= need)
    .sort((a, b) => b.d.at - a.d.at)
    .slice(0, Math.min(Math.max(query.limit ?? 5, 1), 25))
    .map((r) => r.d);
}

/** The decisions you chose, as a section to paste into a repository's AGENTS.md. */
export function agentsMdSection(list: RecordDecision[]): string {
  const out = ['## Decisions already taken', '', 'Recorded by Nethos from answers given to agents. Follow these unless told otherwise.', ''];
  for (const d of [...list].sort((a, b) => a.at - b.at)) {
    if (d.source === 'agent') out.push(`- ${date(d.at)} (agent note, unverified): ${d.text.replace(/^Note left by .*?: /, '')}`);
    else out.push(`- ${date(d.at)}: ${d.question ? `${d.question} ` : ''}${d.text}`);
  }
  return out.join('\n') + '\n';
}

export function cleanReport(raw: { summary?: unknown; checks?: unknown; open?: unknown }): { summary: string; checks: ReportCheck[]; open: string[] } | { error: string } {
  const summary = plain(raw.summary, 600);
  if (summary.length < 3) return { error: 'A report needs a summary of what was done.' };
  const checks: ReportCheck[] = [];
  for (const c of Array.isArray(raw.checks) ? raw.checks.slice(0, 10) : []) {
    const command = plain((c as { command?: unknown })?.command, 200);
    const result = (['pass', 'fail', 'not-run'] as const).find((r) => r === (c as { result?: unknown })?.result);
    if (!command || !result) continue;
    const detail = plain((c as { detail?: unknown })?.detail, 200);
    checks.push({ command, result, ...(detail ? { detail } : {}) });
  }
  const open = (Array.isArray(raw.open) ? raw.open.slice(0, 5) : []).map((o) => plain(o, 200)).filter(Boolean);
  return { summary, checks, open };
}

/** The newest report for a branch; a later report replaces an earlier one. */
export const latestReport = (reports: RecordReport[], branch: string): RecordReport | undefined => reports.filter((r) => r.branch === branch).sort((a, b) => b.at - a.at)[0];
