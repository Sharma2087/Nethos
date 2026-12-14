// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './settings';
import { readDecisions } from './coord/store';
import type { Project, Session, Snapshot } from './types';
import type { LoopReference } from './loops/preview';

interface Source {
  thread: string;
  branch?: string;
  head?: string;
  at: number;
  kind: 'answer' | 'reply';
  edited: boolean;
}
interface Pin {
  id: string;
  text: string;
  source: Source;
  at: number;
}
interface Question {
  id: string;
  thread: string;
  branch?: string;
  head?: string;
  text: string;
  at: number;
  offered?: number;
  // Compare the version returned at first pickup without retaining prior wording.
  offeredFor?: string;
  reply?: { text: string; at: number };
}
interface Shared {
  revision: string;
  goal: string;
  description: string;
  pins: Pin[];
  changed?: number;
  questions: Question[];
  // Only receipts for the current brief. Returning context is not proof of reading it.
  receipts: { thread: string; at: number }[];
}
export type SharedView = Omit<Shared, 'questions'> & {
  questions: (Question & { unavailable?: string; earlierBrief?: boolean })[];
};
export type SharedAction =
  | { action: 'save'; goal: string; description: string }
  | { action: 'ask'; thread: string; branch?: string; head?: string; text: string; replaces?: string }
  | { action: 'pin'; id: string; text: string }
  | { action: 'accept'; id: string; text: string; reviewedEarlier?: boolean }
  | { action: 'remove' | 'dismiss'; id: string };

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const folder = () => path.join(DATA_DIR, 'memory', 'shared');
const file = (p: Project) => path.join(folder(), hash(p.id) + '.json');
const lifetime = 7 * 86400000;

function load(p: Project): Shared {
  if (!existsSync(file(p))) return { revision: '0', goal: '', description: '', pins: [], questions: [], receipts: [] };
  try {
    const state = JSON.parse(readFileSync(file(p), 'utf8')) as Shared;
    const dated = (v: number) => Number.isSafeInteger(v) && v > 0 && Number.isFinite(new Date(v).getTime());
    const named = (s: { thread: string; at: number; branch?: string; head?: string }) =>
      typeof s.thread === 'string' &&
      !!s.thread &&
      dated(s.at) &&
      (s.branch === undefined || typeof s.branch === 'string') &&
      (s.head === undefined || typeof s.head === 'string');
    const unique = (items: { id: string }[], max: number) =>
      Array.isArray(items) &&
      items.length <= max &&
      items.every((item) => typeof item.id === 'string' && item.id.length > 0) &&
      new Set(items.map((i) => i.id)).size === items.length;
    if (
      typeof state.revision === 'string' &&
      state.revision &&
      line(state.goal, 160, false) === state.goal &&
      line(state.description, 220, false) === state.description &&
      (state.changed === undefined || dated(state.changed)) &&
      unique(state.pins, 3) &&
      state.pins.every(
        (pin) =>
          dated(pin.at) &&
          named(pin.source) &&
          ['reply', 'answer'].includes(pin.source.kind) &&
          line(pin.text, 240) === pin.text
      ) &&
      unique(state.questions, 4) &&
      state.questions.every(
        (q) =>
          named(q) &&
          line(q.text, 240) === q.text &&
          (q.offered === undefined || dated(q.offered)) &&
          (q.reply === undefined || (!!q.offered && dated(q.reply.at) && line(q.reply.text, 240) === q.reply.text))
      ) &&
      Array.isArray(state.receipts) &&
      state.receipts.length <= 32 &&
      state.receipts.every(named)
    )
      return state;
  } catch {
    /* Keep unreadable local data intact. Never echo fragments in a desktop error. */
  }
  throw Error('Unable to read saved shared context. The local file has been left unchanged.');
}

// Read, compare and replace synchronously in the one desktop server. Receipt-only
// changes never invalidate a user's edit or restore content that was just removed.
function save(p: Project, state: Shared, edit = true) {
  if (edit) state.revision = randomUUID();
  mkdirSync(folder(), { recursive: true });
  const tmp = file(p) + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file(p));
}

export class SharedInputError extends Error {}

function line(text: string, limit: number, required = true) {
  if (
    typeof text !== 'string' ||
    text.length > limit ||
    (required && !text.trim()) ||
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text)
  )
    throw new SharedInputError('Use one line of up to ' + limit + ' characters.');
  return text.trim();
}

/** An id maps a session to a project. It is a routing hint, never proof of authorship. */
function member(snap: Snapshot, p: Project, id: string) {
  if (
    !/^(claude|codex|cursor):[\w.-]{6,100}$/.test(id) ||
    !p.sessionIds.includes(id) ||
    snap.projects.some((other) => other.id !== p.id && other.sessionIds.includes(id))
  )
    return;
  const matches = snap.sessions.filter((s) => s.id === id);
  const s = matches[0];
  if (matches.length === 1 && s.kind === 'main' && s.projectId === p.id && id.startsWith(s.tool + ':') && !s.closed)
    return s;
}

function tip(p: Project, s: Session) {
  return s.branch ? p.branches.find((b) => b.name === s.branch && b.exists)?.head : undefined;
}

function unavailable(p: Project, s: Session | undefined, q: Question, now: number) {
  if (now < q.at || now - q.at >= lifetime) return 'Expired';
  if (!s) return 'Thread no longer mapped';
  if (s.branch !== q.branch || tip(p, s) !== q.head) return 'Branch changed';
}

function earlierBrief(state: Shared, q: Question) {
  return q.offered !== undefined && q.offeredFor !== briefVersion(state);
}

function briefVersion(state: Shared) {
  return hash(JSON.stringify([state.changed, state.goal, state.description, state.pins]));
}

function view(snap: Snapshot, p: Project, state: Shared): SharedView {
  const now = Date.now();
  return {
    ...state,
    questions: state.questions.map((q) => ({
      ...q,
      earlierBrief: earlierBrief(state, q),
      unavailable: unavailable(p, member(snap, p, q.thread), q, now),
    })),
  };
}

export function sharedView(snap: Snapshot, p: Project) {
  return view(snap, p, load(p));
}

export function updateShared(snap: Snapshot, p: Project, input: SharedAction & { revision: string }): SharedView {
  const state = load(p);
  if (!input || input.revision !== state.revision)
    throw Error('Shared context changed. Refresh and check the latest wording.');
  const now = Date.now();
  let changed = false;
  switch (input.action) {
    case 'save': {
      const goal = line(input.goal, 160, false);
      const description = line(input.description, 220, false);
      if (goal === state.goal && description === state.description) return view(snap, p, state);
      state.goal = goal;
      state.description = description;
      changed = true;
      break;
    }
    case 'ask': {
      const s = member(snap, p, input.thread);
      if (!s || s.tool === 'cursor') throw Error('Choose an open Claude or Codex thread in this project.');
      const current = state.questions.find((q) => q.thread === s.id);
      if (current && input.replaces !== current.id) throw Error('Review the existing request for this thread first.');
      if (s.branch !== input.branch || tip(p, s) !== input.head)
        throw Error('The branch changed. Refresh the project and select the thread again.');
      if (input.replaces !== undefined) {
        if (!current || (!unavailable(p, s, current, now) && !earlierBrief(state, current)))
          throw Error('Review the current request before asking again.');
        state.questions = state.questions.filter((q) => q !== current);
      }
      if (state.questions.length >= 4) throw Error('Finish or dismiss one of the four requests first.');
      state.questions.unshift({
        id: randomUUID(),
        thread: s.id,
        branch: s.branch,
        head: tip(p, s),
        text: line(input.text, 240),
        at: now,
      });
      break;
    }
    case 'pin':
    case 'accept': {
      if (state.pins.length >= 3) throw Error('Remove a shared decision before adding another.');
      const text = line(input.text, 240);
      if (state.pins.some((entry) => entry.text === text)) throw Error('This decision is already shared.');
      let source: Source;
      if (input.action === 'pin') {
        const d = readDecisions(p).find((d) => d.id === input.id);
        if (
          !d ||
          !p.sessionIds.includes(d.threadId) ||
          snap.projects.some(
            (other) => other.id !== p.id && (other.slug === p.slug || other.sessionIds.includes(d.threadId))
          )
        )
          throw Error('That decision is no longer linked to this project.');
        source = {
          thread: d.threadId,
          branch: d.branch,
          head: d.head,
          at: d.at,
          kind: 'answer',
          edited: text !== d.answer,
        };
      } else {
        const q = state.questions.find((q) => q.id === input.id);
        if (!q?.reply || unavailable(p, member(snap, p, q.thread), q, now))
          throw Error('Check the thread again before sharing.');
        if (earlierBrief(state, q) && input.reviewedEarlier !== true)
          throw Error('The brief changed after pickup. Review the reply against the current brief before sharing.');
        source = {
          thread: q.thread,
          branch: q.branch,
          head: q.head,
          at: q.reply.at,
          kind: 'reply',
          edited: text !== q.reply.text,
        };
        state.questions = state.questions.filter((item) => item !== q);
      }
      state.pins.unshift({ id: randomUUID(), text, source, at: now });
      changed = true;
      break;
    }
    case 'remove':
      if (!state.pins.some((pin) => pin.id === input.id)) throw Error('Decision no longer shared.');
      state.pins = state.pins.filter((pin) => pin.id !== input.id);
      changed = true;
      break;
    case 'dismiss':
      state.questions = state.questions.filter((q) => q.id !== input.id);
      break;
    default:
      throw Error('Choose a shared context action.');
  }
  if (changed) {
    state.changed = now;
    state.receipts = [];
  }
  save(p, state);
  return view(snap, p, state);
}

// This is the only projection sent to Project Ask or available as a workflow reference.
// No arbitrary transcript, private project notes, open questions or unapproved replies.
function brief(state: Shared) {
  const items = [
    state.goal && 'Goal · ' + state.goal,
    state.description && 'Context · ' + state.description,
    ...state.pins.map((pin) => {
      const origin = pin.source.kind === 'reply' ? 'reviewed reply' : 'recorded answer';
      return (
        'Decision · ' +
        pin.text +
        ' (' +
        origin +
        ' · ' +
        pin.source.thread.split(':')[0] +
        ' · ' +
        new Date(pin.source.at).toISOString().slice(0, 10) +
        ')'
      );
    }),
  ].filter(Boolean);
  return items.length
    ? [
        'Shared project context · background only. Check current evidence before acting. No approval is implied.',
        ...items,
      ].join('\n')
    : undefined;
}

export function sharedBrief(p: Project) {
  try {
    return brief(load(p));
  } catch {
    return undefined;
  }
}

export function sharedReference(p: Project): LoopReference[] {
  // An unavailable optional brief must not prevent pinning other reviewed evidence.
  let state: Shared;
  try {
    state = load(p);
  } catch {
    return [];
  }
  const detail = brief(state);
  if (!detail || !state.changed) return [];
  return [
    {
      id: 'memory:shared:' + hash(JSON.stringify([p.id, state.changed, detail])),
      label: 'Shared project context',
      source: 'Project brief',
      revision: new Date(state.changed).toISOString(),
      detail,
    },
  ];
}

export interface SharedCheckIn {
  brief?: string;
  question?: { id: string; text: string };
}

export function checkInShared(snap: Snapshot, p: Project, thread?: string): SharedCheckIn | undefined {
  if (!thread) return;
  const state = load(p);
  const text = brief(state);
  const q = state.questions.find((q) => q.thread === thread);
  if (!text && !q) return;
  const s = member(snap, p, thread);
  if (!s) return;
  const now = Date.now();
  const request = q && !q.reply && !earlierBrief(state, q) && !unavailable(p, s, q, now) ? q : undefined;
  const first = text && !state.receipts.some((r) => r.thread === thread);
  if (first) state.receipts = [{ thread, at: now }, ...state.receipts.slice(0, 31)];
  if (first || (request && !request.offered)) {
    if (request && request.offered === undefined) {
      request.offered = now;
      request.offeredFor = briefVersion(state);
    }
    save(p, state, false);
  }
  if (text || request) return { brief: text, question: request && { id: request.id, text: request.text } };
}

/** Only the addressed thread can submit a proposal. Approval is a separate desktop operation. */
export function answerShared(snap: Snapshot, p: Project, thread: string | undefined, id: unknown, text: unknown) {
  const state = load(p);
  const q = state.questions.find((q) => q.id === id && q.thread === thread);
  const now = Date.now();
  if (!q?.offered || unavailable(p, member(snap, p, q.thread), q, now)) return false;
  const reply = line(typeof text === 'string' ? text : '', 240);
  if (q.reply) return q.reply.text === reply;
  q.reply = { text: reply, at: now };
  save(p, state);
  return true;
}
