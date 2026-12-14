// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import crypto from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './settings';
import { DAY } from './util';

/**
 * Keeping Nethos's own memory lean. Everything it remembers is plain files under DATA_DIR;
 * each kind has a rule for how long it stays, and what you wrote or edited yourself is never
 * removed. `tidy` applies the rules (once a day when automatic tidying is on, or from Settings).
 *
 * How it knows what you edited: when Nethos itself writes a status note or a journal entry
 * it records a fingerprint of the text (memory/.written.json). At tidy time, text that still
 * matches its fingerprint is Nethos's own and can age out; text that differs is yours now.
 */
export const RULES = {
  /** A decision keeps its full question and answer this long. */
  decisionFullDays: 60,
  /** After that it is one clipped line each, until this age. */
  decisionKeepDays: 365,
  /** A journal entry you never edited. */
  journalDays: 60,
  /** A status note the agent wrote and you never edited, since its last update. */
  noteDays: 45,
  /** A thread or branch the ledger last saw this long ago. */
  ledgerDays: 180,
  /** A sent reply's output log. */
  sendLogDays: 14,
  /** What agents told the record in passing: claims, reports, and the log of who called. Notes age like decisions. */
  recordDays: 30,
} as const;

const CLIP = 240;

export interface StoreUsage {
  key: string;
  label: string;
  bytes: number;
  files: number;
  /** What stays and what goes, in a sentence. */
  rule: string;
}

export interface TidyReport {
  at: number;
  /** Bytes freed. */
  freed: number;
  /** What was done, one line each; empty when everything was already lean. */
  actions: string[];
}

export interface MemoryUsage {
  dataDir: string;
  total: number;
  stores: StoreUsage[];
  last?: TidyReport;
}

const rel = (...p: string[]) => path.join(DATA_DIR, ...p);
const sha = (text: string) => crypto.createHash('sha1').update(text.trim()).digest('hex');

function atomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

function sizeOf(target: string, only?: (name: string) => boolean): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const walk = (p: string) => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const n of readdirSync(p)) walk(path.join(p, n));
    } else if (!only || only(path.basename(p))) {
      bytes += st.size;
      files++;
    }
  };
  walk(target);
  return { bytes, files };
}

// ---- What Nethos wrote itself ----

interface Written {
  /** Key (a note's file name, a journal entry's heading) → fingerprint and when it was written. */
  [key: string]: { hash: string; at: number };
}

const writtenFile = () => rel('memory', '.written.json');

function readWritten(): Written {
  try {
    return JSON.parse(readFileSync(writtenFile(), 'utf8')) as Written;
  } catch {
    return {};
  }
}

function saveWritten(w: Written): void {
  try {
    atomic(writtenFile(), JSON.stringify(w));
  } catch {
    /* without it nothing ages out, which is the safe side */
  }
}

/** Nethos wrote this text under `key` (a note or a journal entry); it may age out while it stays as written. */
export function markWritten(key: string, text: string, at = Date.now()): void {
  const w = readWritten();
  w[key] = { hash: sha(text), at };
  saveWritten(w);
}

/** You wrote or edited what is under `key`: it is yours and never ages out. */
export function markYours(key: string): void {
  const w = readWritten();
  if (!(key in w)) return;
  delete w[key];
  saveWritten(w);
}

export function matchesGeneratedText(key: string, text: string): boolean {
  return readWritten()[key]?.hash === sha(text);
}
export const noteKey = (slug: string) => `note:${slug}`;
export const journalKey = (heading: string) => `journal:${heading.trim()}`;

// ---- The rules ----

interface DecisionLine {
  at: number;
  question: string;
  answer: string;
  basis?: string[];
  compact?: boolean;
}

/** Old decisions shrink to a clipped line; very old ones go. Returns the lines to keep and how many changed. */
export function compactDecisions<T extends DecisionLine>(list: T[], now: number): { kept: T[]; clipped: number; dropped: number } {
  let clipped = 0;
  let dropped = 0;
  const clip = (t: string) => (t.length > CLIP ? `${t.slice(0, CLIP - 1).trimEnd()}…` : t);
  const kept: T[] = [];
  for (const d of list) {
    const age = now - d.at;
    if (age > RULES.decisionKeepDays * DAY) {
      dropped++;
      continue;
    }
    if (age > RULES.decisionFullDays * DAY && !d.compact) {
      const { basis: _basis, ...rest } = d;
      kept.push({ ...rest, question: clip(d.question), answer: clip(d.answer), compact: true } as T);
      clipped++;
    } else kept.push(d);
  }
  return { kept, clipped, dropped };
}

/** Journal entries are `## heading` blocks; one Nethos wrote, unchanged and old enough, goes. */
export function pruneJournal(text: string, written: Written, now: number): { text: string; removed: string[] } {
  const parts = text.split(/\n(?=## )/);
  const removed: string[] = [];
  const kept = parts.filter((block) => {
    const heading = /^## (.+)$/m.exec(block)?.[1];
    if (!heading) return true;
    const rec = written[journalKey(heading)];
    if (!rec || rec.hash !== sha(block) || now - rec.at <= RULES.journalDays * DAY) return true;
    removed.push(journalKey(heading));
    return false;
  });
  return { text: kept.join('\n'), removed };
}

export function tidy(projects: { slug: string; name: string }[] = [], now = Date.now(), renderDecisions?: (p: { slug: string; name: string }, list: unknown[]) => string): TidyReport {
  const actions: string[] = [];
  const before = sizeOf(DATA_DIR).bytes;
  const written = readWritten();
  let touchedWritten = false;
  const safely = (what: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      actions.push(`Skipped ${what}: ${String((e as Error).message ?? e).slice(0, 120)}`);
    }
  };

  // Decisions, per project.
  safely('the decision logs', () => {
    const root = rel('coord');
    if (!existsSync(root)) return;
    for (const slug of readdirSync(root)) {
      const log = path.join(root, slug, 'decisions.jsonl');
      if (!existsSync(log)) continue;
      const list = readFileSync(log, 'utf8')
        .split('\n')
        .filter((l) => l.trim())
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as DecisionLine];
          } catch {
            return [];
          }
        });
      const { kept, clipped, dropped } = compactDecisions(list, now);
      if (clipped || dropped) {
        atomic(log, kept.map((d) => JSON.stringify(d)).join('\n') + (kept.length ? '\n' : ''));
        const p = projects.find((x) => x.slug === slug) ?? { slug, name: slug };
        if (renderDecisions) atomic(path.join(root, slug, 'decisions.md'), renderDecisions(p, kept));
        actions.push(`${p.name}: ${clipped ? `${clipped} decision${clipped === 1 ? '' : 's'} over ${RULES.decisionFullDays} days old shortened to a line` : ''}${clipped && dropped ? ', ' : ''}${dropped ? `${dropped} over a year old removed` : ''}`);
      }
      // Output of replies sent long ago.
      for (const n of readdirSync(path.join(root, slug))) {
        const f = path.join(root, slug, n);
        if (/^send-.*\.log$/.test(n) && now - statSync(f).mtimeMs > RULES.sendLogDays * DAY) {
          unlinkSync(f);
          actions.push(`${p_name(projects, slug)}: removed the log of a reply sent over ${RULES.sendLogDays} days ago`);
        }
      }
    }
  });

  // The record agents write into: notes age like decisions; claims, reports and the call log are short-lived.
  safely('the record', () => {
    const root = rel('record');
    if (!existsSync(root)) return;
    const lines = (f: string) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .filter((l) => l.trim())
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as { at?: number; text?: string; compact?: boolean }];
          } catch {
            return [];
          }
        });
    const rewrite = (f: string, kept: unknown[]) => atomic(f, kept.map((d) => JSON.stringify(d)).join('\n') + (kept.length ? '\n' : ''));
    const cut = now - RULES.recordDays * DAY;
    const prune = (f: string, keepMs: number): number => {
      if (!existsSync(f)) return 0;
      const all = lines(f);
      const kept = all.filter((r) => (r.at ?? 0) >= keepMs);
      if (kept.length !== all.length) rewrite(f, kept);
      return all.length - kept.length;
    };
    const calls = prune(path.join(root, 'calls.jsonl'), cut);
    if (calls) actions.push(`Record: ${calls} line${calls === 1 ? '' : 's'} of who called, over ${RULES.recordDays} days old, removed`);
    for (const slug of readdirSync(root)) {
      const dir = path.join(root, slug);
      if (!statSync(dir).isDirectory()) continue;
      const gone = prune(path.join(dir, 'claims.jsonl'), cut) + prune(path.join(dir, 'reports.jsonl'), cut);
      const messages = prune(path.join(dir, 'messages.jsonl'), cut);
      // The measurement of how collisions turned out is kept as long as decisions are.
      prune(path.join(dir, 'overlaps.jsonl'), now - RULES.decisionKeepDays * DAY);
      let clipped = 0;
      let dropped = 0;
      const notes = path.join(dir, 'notes.jsonl');
      if (existsSync(notes)) {
        const all = lines(notes);
        const kept = all.filter((x) => now - (x.at ?? 0) <= RULES.decisionKeepDays * DAY);
        dropped = all.length - kept.length;
        for (const x of kept) {
          if (now - (x.at ?? 0) > RULES.decisionFullDays * DAY && !x.compact && typeof x.text === 'string') {
            x.text = x.text.length > CLIP ? `${x.text.slice(0, CLIP - 1).trimEnd()}…` : x.text;
            x.compact = true;
            clipped++;
          }
        }
        if (clipped || dropped) rewrite(notes, kept);
      }
      const said = [
        gone ? `${gone} claim${gone === 1 ? '' : 's'} and reports over ${RULES.recordDays} days old removed` : '',
        messages ? `${messages} message event${messages === 1 ? '' : 's'} over ${RULES.recordDays} days old removed` : '',
        clipped ? `${clipped} agent note${clipped === 1 ? '' : 's'} over ${RULES.decisionFullDays} days old shortened` : '',
        dropped ? `${dropped} agent note${dropped === 1 ? '' : 's'} over a year old removed` : '',
      ].filter(Boolean);
      if (said.length) actions.push(`${p_name(projects, slug)}: ${said.join(', ')}`);
    }
  });

  // The journal: entries Nethos wrote that you never edited.
  safely('the journal', () => {
    const f = rel('memory', 'journal.md');
    if (!existsSync(f)) return;
    const { text, removed } = pruneJournal(readFileSync(f, 'utf8'), written, now);
    if (!removed.length) return;
    atomic(f, text);
    for (const k of removed) delete written[k];
    touchedWritten = true;
    actions.push(`Journal: ${removed.length} saved answer${removed.length === 1 ? '' : 's'} over ${RULES.journalDays} days old, never edited, removed`);
  });

  // Status notes the agent wrote and nobody touched since.
  safely('the project notes', () => {
    const dir = rel('memory', 'projects');
    if (!existsSync(dir)) return;
    for (const n of readdirSync(dir)) {
      if (!n.endsWith('.md')) continue;
      const key = noteKey(n.slice(0, -3));
      const rec = written[key];
      if (!rec) continue;
      const f = path.join(dir, n);
      if (rec.hash !== sha(readFileSync(f, 'utf8'))) {
        // Changed since Nethos wrote it: yours now.
        delete written[key];
        touchedWritten = true;
      } else if (now - rec.at > RULES.noteDays * DAY) {
        unlinkSync(f);
        delete written[key];
        touchedWritten = true;
        actions.push(`${p_name(projects, n.slice(0, -3))}: a status note the agent wrote ${Math.round((now - rec.at) / DAY)} days ago, never edited, removed`);
      }
    }
  });

  // The ledger: threads and branches not seen for a long time.
  safely('the ledger', () => {
    const f = rel('ledger', 'ledger.json');
    if (!existsSync(f)) return;
    const l = JSON.parse(readFileSync(f, 'utf8')) as { sessions?: Record<string, { lastActive: number }>; branches?: Record<string, { lastActive: number }> };
    const cut = now - RULES.ledgerDays * DAY;
    let gone = 0;
    for (const group of [l.sessions ?? {}, l.branches ?? {}]) {
      for (const [k, v] of Object.entries(group)) {
        if ((v.lastActive ?? 0) < cut) {
          delete group[k];
          gone++;
        }
      }
    }
    if (!gone) return;
    atomic(f, JSON.stringify(l));
    actions.push(`Ledger: ${gone} thread${gone === 1 ? '' : 's'} and branches not seen for ${RULES.ledgerDays} days dropped`);
  });

  // Fingerprints of things that no longer exist.
  for (const k of Object.keys(written)) {
    if (k.startsWith('note:') && !existsSync(rel('memory', 'projects', `${k.slice(5)}.md`))) {
      delete written[k];
      touchedWritten = true;
    }
  }
  if (touchedWritten) saveWritten(written);

  const report: TidyReport = { at: now, freed: Math.max(0, before - sizeOf(DATA_DIR).bytes), actions };
  try {
    atomic(rel('memory', 'tidy.json'), JSON.stringify(report));
  } catch {
    /* the report is a convenience */
  }
  return report;
}

const p_name = (projects: { slug: string; name: string }[], slug: string) => projects.find((x) => x.slug === slug)?.name ?? slug;

export function lastTidy(): TidyReport | undefined {
  try {
    return JSON.parse(readFileSync(rel('memory', 'tidy.json'), 'utf8')) as TidyReport;
  } catch {
    return undefined;
  }
}

/** How much each kind of memory holds, with its rule. */
export function memoryUsage(): MemoryUsage {
  const stores: StoreUsage[] = [
    {
      key: 'decisions',
      label: 'Decisions',
      ...sizeOf(rel('coord'), (n) => n.startsWith('decisions.')),
      rule: `In full for ${RULES.decisionFullDays} days, then one line each; removed after a year.`,
    },
    {
      key: 'record',
      label: 'Agent record',
      ...sizeOf(rel('record')),
      rule: `What agents told Nethos, and messages you left them. Notes age like decisions; claims, reports, messages and the log of who called go after ${RULES.recordDays} days.`,
    },
    { key: 'coord', label: 'Thread board', ...sizeOf(rel('coord'), (n) => !n.startsWith('decisions.') && n !== 'guidance.md'), rule: `What it last saw, and a capped timeline. Logs of sent replies go after ${RULES.sendLogDays} days.` },
    { key: 'branch-reviews', label: 'Branch review diagnostics', ...sizeOf(rel('diagnostics'), name => name.startsWith('branch-reviews.jsonl')), rule: 'Local timing, counts and outcome codes only. Two files of up to 256 KiB each.' },
    { key: 'journal', label: 'Journal', ...sizeOf(rel('memory', 'journal.md')), rule: `Answers you saved. One you never edited goes after ${RULES.journalDays} days.` },
    { key: 'notes', label: 'Project notes', ...sizeOf(rel('memory', 'projects')), rule: `A status note the agent wrote goes ${RULES.noteDays} days after its last update, unless you edited it. Yours stay.` },
    { key: 'memory-reviews', label: 'Memory reviews', ...sizeOf(rel('memory','reviews')), rule: 'Up to 64 accepted observations and 256 dismissed suggestions per project. Check-ins prioritize matching references and include up to three dated observations.' },
    { key: 'shared-context', label: 'Shared context', ...sizeOf(rel('memory','shared')), rule: 'A brief, three decisions, up to four requests and the last 32 distinct check-ins per project. Remove shared items in Coordinate → Shared context.' },
    { key: 'ledger', label: 'Ledger', ...sizeOf(rel('ledger')), rule: `Every thread and branch seen. One not seen for ${RULES.ledgerDays} days is dropped.` },
    { key: 'inbox', label: 'Inbox', ...sizeOf(rel('follow')), rule: 'The last items each source found. Done marks go after 30 days.' },
    { key: 'history', label: 'Progress history', ...sizeOf(rel('history')), rule: 'One point a day per feature, for the burn-up. Kept.' },
    { key: 'cache', label: 'Caches', ...sizeOf(rel('cache')), rule: 'Rebuilt when needed; only threads in the look-back window are kept.' },
    {
      key: 'yours',
      label: 'Yours',
      bytes: sizeOf(rel('plans')).bytes + sizeOf(rel('coord'), (n) => n === 'guidance.md').bytes + ['settings.json', 'home-layout.json', 'tracking.json', 'appearance.json', 'tools.json'].reduce((n, f) => n + sizeOf(rel(f)).bytes, 0),
      files: sizeOf(rel('plans')).files + sizeOf(rel('coord'), (n) => n === 'guidance.md').files,
      rule: 'Settings, plans, your rules for replies, what you closed. Never touched.',
    },
  ];
  return { dataDir: DATA_DIR, total: sizeOf(DATA_DIR).bytes, stores, last: lastTidy() };
}
