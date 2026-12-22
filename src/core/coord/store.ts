// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project } from '../types';
import { DATA_DIR } from '../settings';
import type { CoordEvent, Decision, InboxItem, Phase } from './types';

/**
 * The coordinator's files for one project, under data/coord/<slug>/:
 *
 *   guidance.md      your rules for answering agents (you write it)
 *   decisions.jsonl  every question an agent asked and the answer it got, one per line
 *   decisions.md     the same, readable, newest first (rewritten from the .jsonl)
 *   state.json       what it last saw: thread phases, open items, the timeline
 */

export interface CoordState {
  points?:import('./types').ReviewPoint[];
  version: 1;
  /** First time this project was watched; earlier activity raises no events. */
  since: number;
  threads: Record<string, {
    phase: Phase;
    since: number;
    explicitQuestion?: boolean;
    /** lastAskAt already logged as an answer. */
    logged?: number;
  }>;
  features: Record<string, { done: boolean; blockers: string[] }>;
  branches: Record<string, string>;
  items: InboxItem[];
  events: CoordEvent[];
  /** When automatic drafts ran, for the hourly cap. */
  drafts: number[];
}

const dir = (p: Project) => path.join(DATA_DIR, 'coord', p.slug);

export const coordFiles = (p: Project) => ({
  guidance: path.join(dir(p), 'guidance.md'),
  decisions: path.join(dir(p), 'decisions.md'),
  log: path.join(dir(p), 'decisions.jsonl'),
  state: path.join(dir(p), 'state.json'),
});

function ensure(p: Project): void {
  mkdirSync(dir(p), { recursive: true });
}

export function readState(p: Project): CoordState | undefined {
  try {
    return JSON.parse(readFileSync(coordFiles(p).state, 'utf8')) as CoordState;
  } catch {
    return undefined;
  }
}

export function writeState(p: Project, s: CoordState): void {
  ensure(p);
  writeFileSync(coordFiles(p).state, JSON.stringify(s));
}

export function guidanceTemplate(p: Project): string {
  return `# How to answer agents on ${p.name}

When a Claude, Codex or Cursor thread stops to ask you something, Nethos drafts the reply from these rules, the feature's design docs and earlier decisions. Anything they don't settle comes back to you.

## Always
- Keep work on its feature branch; never commit to ${p.baseBranch} directly.

## Never
- Delete data, force-push, or change production without asking me.

## Defaults
- When asked whether to continue with the next ticket in the same feature: yes.
`;
}

export function readGuidance(p: Project): { text: string; saved: boolean } {
  const f = coordFiles(p).guidance;
  return existsSync(f) ? { text: readFileSync(f, 'utf8'), saved: true } : { text: guidanceTemplate(p), saved: false };
}

export function writeGuidance(p: Project, text: string): void {
  ensure(p);
  writeFileSync(coordFiles(p).guidance, text.endsWith('\n') ? text : text + '\n');
}

export function readDecisions(p: Project): Decision[] {
  const f = coordFiles(p).log;
  if (!existsSync(f)) return [];
  const out: Decision[] = [];
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const decision = JSON.parse(line);
      if (decision?.via === 'crossover') decision.via = 'nethos';
      // Older scans labelled every reply-shaped event as authored by the user.
      if (decision.via !== 'nethos') delete decision.source;
      out.push(decision as Decision);
    } catch {
      /* torn line */
    }
  }
  return out;
}

/** A matching transcript line alone cannot establish who answered. */
export function sentDecisions(p: Project): Decision[] {
  return readDecisions(p).filter(d => d.via === 'nethos');
}

const stamp = (at: number) => new Date(at).toLocaleString('en-CA', { hour12: false }).replace(',', '').slice(0, 16);
const quote = (t: string) => t.trim().split('\n').map((l) => `> ${l}`).join('\n');
const VIA: Record<Decision['via'], string> = { tool: 'seen in transcript, author unverified', draft: 'matches a Nethos draft', nethos: 'sent from Nethos' };

/** The readable copy holds the newest of these; the .jsonl beside it has them all. */
const READABLE = 200;

export function renderDecisions(p: Pick<Project, 'name'>, list: Decision[]): string {
  const out = [`# Decisions · ${p.name}`, '', 'Replies sent through Nethos, newest first.', ''];
  if (list.length > READABLE) out.push(`The newest ${READABLE} of ${list.length}; the rest are in decisions.jsonl beside this file.`, '');
  for (const d of [...list].reverse().slice(0, READABLE)) {
    const where = [d.tool, d.branch && `\`${d.branch}\``, d.head && `at ${d.head.slice(0, 9)}`, d.feature && `feature: ${d.feature.title}`].filter(Boolean).join(' · ');
    out.push(`## ${stamp(d.at)} · ${d.thread}`, '', where, '', '**Asked**', '', quote(d.question), '', `**Answer** (${VIA[d.via]})`, '', quote(d.answer), '');
    if (d.basis?.length) out.push(`Based on: ${d.basis.join('; ')}`, '');
  }
  return out.join('\n');
}

export function appendDecision(p: Project, d: Decision): void {
  ensure(p);
  const f = coordFiles(p);
  appendFileSync(f.log, JSON.stringify(d) + '\n');
  writeFileSync(f.decisions, renderDecisions(p, sentDecisions(p)));
}
