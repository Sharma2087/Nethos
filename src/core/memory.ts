// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, readFileSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Snapshot } from './types';
import { DATA_DIR, ensureDataDir } from './settings';
import { slugify } from './util';
import { journalKey, markWritten, markYours, noteKey } from './hygiene';

/**
 * Nethos's own memory, all plain files under DATA_DIR so they can be read,
 * edited, or versioned by hand:
 *
 *   memory/projects/<slug>.md   notes about one project (written by you or the agent)
 *   memory/journal.md           answers you chose to keep, newest last
 *   ledger/ledger.json          every session and branch ever seen, kept after the
 *                               tools themselves clean up their history
 */

export function projectSlug(name: string, id: string): string {
  // The id disambiguates two repos with the same folder name.
  return `${slugify(name)}-${Buffer.from(id).toString('base64url').slice(-6)}`;
}

export const notesPath = (slug: string) => path.join(DATA_DIR, 'memory', 'projects', `${slug}.md`);

export const noteRevision = (text: string) => createHash('sha256').update(text).digest('hex');

export function readProjectNotes(slug: string): string {
  const p = notesPath(slug);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

/**
 * Save a project's note. One the agent wrote can age out while it stays exactly as written
 * (see hygiene.ts); one you wrote or edited is yours and stays.
 */
export function writeProjectNotes(slug: string, text: string, by: 'agent' | 'you' = 'you', expectedRevision?: string): string {
  ensureDataDir();
  const p = notesPath(slug);
  const body = text.endsWith('\n') ? text : text + '\n';
  if (expectedRevision !== undefined && noteRevision(readProjectNotes(slug)) !== expectedRevision) throw Error('Project notes changed. Read the latest version before saving.');
  const tmp = p + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, body, {mode:0o600});
  renameSync(tmp,p);
  if (by === 'agent') markWritten(noteKey(slug), body);
  else markYours(noteKey(slug));
  return p;
}

export function appendJournal(entry: { project: string; question: string; answer: string; provider: string }): string {
  ensureDataDir();
  const p = path.join(DATA_DIR, 'memory', 'journal.md');
  const when = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const heading = `${when} · ${entry.project} · ${entry.provider}`;
  const block = `## ${heading}\n\n**Q:** ${entry.question}\n\n${entry.answer.trim()}\n`;
  appendFileSync(p, `\n${block}`);
  // Saved as the agent wrote it: it ages out unless you edit it.
  markWritten(journalKey(heading), block);
  return p;
}

export function readJournalTail(maxChars = 4000): string {
  const p = path.join(DATA_DIR, 'memory', 'journal.md');
  if (!existsSync(p)) return '';
  const t = readFileSync(p, 'utf8');
  return t.length > maxChars ? t.slice(-maxChars) : t;
}

// ---- Ledger ----

export interface LedgerSession {
  tool: string;
  project?: string;
  branch?: string;
  title: string;
  cwd: string;
  firstSeen: number;
  lastActive: number;
}

export interface LedgerBranch {
  project: string;
  branch: string;
  tools: string[];
  titles: string[];
  firstSeen: number;
  lastActive: number;
}

interface Ledger {
  version: 1;
  sessions: Record<string, LedgerSession>;
  branches: Record<string, LedgerBranch>;
}

const ledgerPath = () => path.join(DATA_DIR, 'ledger', 'ledger.json');

export function readLedger(): Ledger {
  try {
    return JSON.parse(readFileSync(ledgerPath(), 'utf8')) as Ledger;
  } catch {
    return { version: 1, sessions: {}, branches: {} };
  }
}

/** Merge the snapshot into the ledger. Only main sessions are recorded. */
export function recordLedger(snap: Snapshot): void {
  try {
    ensureDataDir();
    const l = readLedger();
    const names = new Map(snap.projects.map((p) => [p.id, p.name]));
    let changed = false;
    for (const s of snap.sessions) {
      if (s.kind !== 'main') continue;
      const project = s.projectId ? names.get(s.projectId) : undefined;
      const prev = l.sessions[s.id];
      if (prev && prev.lastActive >= s.updatedAt && prev.branch === s.branch && prev.title === s.title) continue;
      l.sessions[s.id] = {
        tool: s.tool,
        project,
        branch: s.branch,
        title: s.title,
        cwd: s.cwd,
        firstSeen: prev?.firstSeen ?? s.createdAt ?? s.updatedAt,
        lastActive: Math.max(prev?.lastActive ?? 0, s.updatedAt),
      };
      changed = true;
      if (project && s.branch) {
        const key = `${project}::${s.branch}`;
        const b = l.branches[key] ?? { project, branch: s.branch, tools: [], titles: [], firstSeen: s.createdAt ?? s.updatedAt, lastActive: 0 };
        if (!b.tools.includes(s.tool)) b.tools.push(s.tool);
        if (!b.titles.includes(s.title)) b.titles = [s.title, ...b.titles].slice(0, 12);
        b.firstSeen = Math.min(b.firstSeen, s.createdAt ?? s.updatedAt);
        b.lastActive = Math.max(b.lastActive, s.updatedAt);
        l.branches[key] = b;
      }
    }
    if (changed) writeFileSync(ledgerPath(), JSON.stringify(l));
  } catch (e) {
    console.error('[nethos] ledger write failed', e);
  }
}

/** Branches the ledger remembers for a project that are no longer in the live snapshot. */
export function forgottenBranches(projectName: string, liveBranches: Set<string>, limit = 20): LedgerBranch[] {
  return Object.values(readLedger().branches)
    .filter((b) => b.project === projectName && !liveBranches.has(b.branch))
    .sort((a, b) => b.lastActive - a.lastActive)
    .slice(0, limit);
}
