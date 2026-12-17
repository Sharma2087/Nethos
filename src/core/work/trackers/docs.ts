// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import path from 'node:path';
import type { Branch } from '../../types';
import { catFileBatch, changedFiles } from '../../git';
import { git, pool } from '../../util';
import { STATUS_RANK, parseLedger, type FollowUp, type LedgerDoc } from '../ledger';
import type { Tracker, TrackerContext, TrackerFeature, TrackerTicket } from './types';

/**
 * Ticket ledgers kept as Markdown in the repo (docs/<Area>/<FEATURE>_JIRA_BREAKDOWN.md).
 * Read from base, overlaid with the further-along copies on open branches, so
 * a ticket marked done on a branch shows as done before the branch lands.
 */

const docCache = new Map<string, LedgerDoc | null>();
const treeCache = new Map<string, { path: string; sha: string }[]>();

export async function lsTree(root: string, rev: string, paths?: string[]): Promise<{ path: string; sha: string }[]> {
  const res = await git(root, ['ls-tree', '-rz', '--full-tree', rev, ...(paths ? ['--', ...paths] : [])], 30_000);
  const out: { path: string; sha: string }[] = [];
  for (const l of res.stdout.split('\0')) {
    const m = l.match(/^\d+ blob ([0-9a-f]{40}(?:[0-9a-f]{24})?)\t(.+)$/);
    if (m) out.push({ sha: m[1], path: m[2] });
  }
  return out;
}

async function parseBlobs(root: string, entries: { path: string; sha: string }[]): Promise<void> {
  const fresh = [...new Set(entries.filter((e) => !docCache.has(e.sha)).map((e) => e.sha))];
  if (!fresh.length) return;
  const blobs = await catFileBatch(root, fresh);
  const pathOf = new Map(entries.map((e) => [e.sha, e.path]));
  for (const sha of fresh) {
    const b = blobs.get(sha);
    docCache.set(sha, b ? parseLedger(b.text, pathOf.get(sha)!) ?? null : null);
  }
}

/** Every Markdown file on base; ledgers and the docs around them come from this. */
export async function markdownOnBase(root: string, baseSha: string): Promise<{ path: string; sha: string }[]> {
  let tree = treeCache.get(baseSha);
  if (!tree) {
    tree = (await lsTree(root, baseSha)).filter((e) => /\.md$/i.test(e.path));
    if (treeCache.size > 8) treeCache.clear();
    treeCache.set(baseSha, tree);
  }
  return tree;
}

/** Base's ledgers, overlaid with the further-along copies on open branches. */
type Merged = { doc: LedgerDoc; tickets: TrackerTicket[]; followUps: Map<string, FollowUp> };

async function collectLedgers(root: string, baseSha: string, pattern: Pick<RegExp, 'test'>, open: Branch[]): Promise<Map<string, Merged>> {
  const base = (await markdownOnBase(root, baseSha)).filter((e) => pattern.test(e.path));
  await parseBlobs(root, base);
  const out = new Map<string, Merged>();
  for (const e of base) {
    const doc = docCache.get(e.sha);
    if (doc) out.set(e.path, { doc: { ...doc, path: e.path }, tickets: doc.tickets.map((t) => ({ ...t })), followUps: new Map(doc.followUps.map((f) => [f.id, f])) });
  }

  await pool(
    open.filter((b) => b.head && (b.ahead ?? 0) > 0),
    8,
    async (b) => {
      const touched = (await changedFiles(root, baseSha, b.head!)).filter((f) => pattern.test(f));
      if (!touched.length) return;
      const entries = await lsTree(root, b.head!, touched);
      await parseBlobs(root, entries);
      for (const e of entries) {
        const doc = docCache.get(e.sha);
        if (!doc) continue;
        const cur = out.get(e.path) ?? (out.set(e.path, { doc: { ...doc, path: e.path, branchHint: doc.branchHint ?? b.name }, tickets: [], followUps: new Map() }), out.get(e.path)!);
        cur.doc.hasStatus ||= doc.hasStatus;
        let advanced = false;
        for (const t of doc.tickets) {
          const have = cur.tickets.find((x) => x.id === t.id);
          if (!have) cur.tickets.push({ ...t, aheadOn: b.name });
          else if (STATUS_RANK[t.status] > STATUS_RANK[have.status]) Object.assign(have, { status: t.status, rawStatus: t.rawStatus, commit: t.commit ?? have.commit, aheadOn: b.name });
          else continue;
          advanced = true;
        }
        for (const f of doc.followUps) {
          const have = cur.followUps.get(f.id);
          if (!have || STATUS_RANK[f.status] > STATUS_RANK[have.status]) cur.followUps.set(f.id, f);
        }
        // The branch is further along, so its resume pointer is the current one.
        if (advanced && doc.resume) cur.doc.resume = doc.resume;
        if (advanced && doc.recommended) cur.doc.recommended = doc.recommended;
      }
    },
  );
  return out;
}

const READING = /DESIGN|SPEC|RFC|ARCHITECTURE|CONTRACT|PLAN/i;

const docTitle = (p: string) => {
  const s = path.basename(p, path.extname(p)).replace(/[_-]+/g, ' ').trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** The folder under docs/ a ledger sits in, as a readable name. */
const areaOf = (p: string) => {
  const dir = path.dirname(p);
  return dir === '.' ? undefined : path.basename(dir).replace(/_+/g, ' ');
};

/**
 * Design docs that sit next to a ledger. With one ledger in the folder, all of
 * them; with several, only those that share the ledger's leading name word.
 */
function relatedDocs(ledger: string, all: { path: string }[], pattern: Pick<RegExp, 'test'>, reading: string[] = []): TrackerFeature['related'] {
  const dir = path.dirname(ledger);
  const siblings = all.filter((e) => path.dirname(e.path) === dir && e.path !== ledger);
  const ledgers = siblings.filter((e) => pattern.test(e.path)).length + 1;
  const stem = path.basename(ledger).split(/[_-]/)[0].toUpperCase();
  const docs = siblings.filter((e) => !pattern.test(e.path) && READING.test(path.basename(e.path)) && (ledgers === 1 || path.basename(e.path).toUpperCase().startsWith(stem)));
  const explicit: string[] = [];
  for (const ref of reading) {
    if (/^(?:[a-z]+:|[\\/])/i.test(ref)) continue;
    let file: string;
    try { file = path.posix.join(dir, decodeURIComponent(ref)); } catch { continue; }
    if (file !== ledger && !pattern.test(file) && all.some(entry => entry.path === file)) explicit.push(file);
  }
  return [...new Set([...explicit, ...docs.map(e => e.path)])].slice(0, 8).map(file => ({ title: docTitle(file), path: file }));
}

export function selectedLedgers(raw: unknown): string[] {
  if (!raw) return [];
  let items: unknown;
  try { items = JSON.parse(String(raw)); } catch { throw new Error('Choose Markdown files from the repository.'); }
  if (!Array.isArray(items) || items.length > 100 || items.some(file => typeof file !== 'string' ||
      !/\.md$/i.test(file) || file.length > 1024 || /[\0\r\n]/.test(file) || file.startsWith('/') || file.split('/').includes('..'))) {
    throw new Error('Choose up to 100 Markdown files in this repository.');
  }
  return [...new Set<string>(items)];
}

export const docsTracker: Tracker = {
  id: 'docs',
  label: 'Docs in the repo',
  description: 'Ticket ledgers kept as Markdown in the repo, one feature per file, grouped by the folder they sit in.',
  defaultEnabled: true,
  ttlMs: 0,
  fields: [
    { key: 'ledgerFiles', label: 'Selected Markdown files', advanced: true },
    { key: 'pattern', advanced: true, label: 'Ledger files (regex)', placeholder: '(JIRA_BREAKDOWN|BACKLOG|TICKETS)[^/]*\\.md$', help: 'Matched against each file path on the base branch.' },
    { key: 'mirror', label: 'Mirror ledger tickets', options: [{ value: 'auto', label: 'Detect exact linked copies' }, { value: 'jira', label: 'These ledger tickets mirror Jira' }, { value: 'linear', label: 'These ledger tickets mirror Linear' }, { value: 'github', label: 'These ledger tickets mirror GitHub' }, { value: 'gitlab', label: 'These ledger tickets mirror GitLab' }, { value: 'separate', label: 'Keep ledger work independent' }], help: 'A matching ID is used only in the source you choose. Confirmed copies count once; unrelated tickets stay separate.', advanced: true },
  ],
  validate(config) {
    const pattern = String(config.pattern ?? '').trim();
    if (pattern) {
      try {
        new RegExp(pattern, 'i');
      } catch {
        throw new Error('That pattern is not a valid regular expression.');
      }
    }
    const mirror = String(config.mirror || 'auto');
    if (!['auto', 'separate', 'jira', 'linear', 'github', 'gitlab'].includes(mirror)) throw new Error('Choose how ledger copies should be handled.');
    const files = selectedLedgers(config.ledgerFiles);
    return { ...config, pattern, mirror, ledgerFiles: files.length ? JSON.stringify(files) : '' };
  },
  async setupOptions(ctx) {
    if (!ctx.baseSha) throw new Error('Choose a base branch with committed Markdown files first.');
    const all = await markdownOnBase(ctx.project.root, ctx.baseSha);
    const ranked = [...all].sort((a, b) => Number(/jira|ticket|backlog/i.test(b.path)) - Number(/jira|ticket|backlog/i.test(a.path)) || a.path.localeCompare(b.path));
    const files = ranked.slice(0, 3000).map(({ path }) => ({ id: path, label: path }));
    return { projects: [], teams: [], versionsByProject: {}, complete: files.length === ranked.length, focus: { files },
      diagnostics: ranked.length === files.length ? [] : [{ code: 'FILES_LIMIT', message: 'Showing the first 3,000 Markdown files. Use Advanced mapping for other paths.' }] };
  },
  async collect(ctx: TrackerContext): Promise<TrackerFeature[]> {
    const files = selectedLedgers(ctx.config.ledgerFiles);
    if (!ctx.baseSha && files.length) throw new Error('Cannot read the selected files without a base branch.');
    if (!ctx.baseSha) return [];
    let pattern: Pick<RegExp, 'test'>;
    if (files.length) {
      const selected = new Set(files);
      pattern = { test: (file: string) => selected.has(file) };
    } else try {
      pattern = new RegExp(String(ctx.config.pattern || ctx.settings.work.ledgerPattern), 'i');
    } catch {
      pattern = /JIRA_BREAKDOWN[^/]*\.md$/i;
    }
    const root = ctx.project.root;
    const [ledgers, all] = await Promise.all([collectLedgers(root, ctx.baseSha, pattern, ctx.open), markdownOnBase(root, ctx.baseSha)]);
    const missing = files.filter(file => !ledgers.has(file));
    if (missing.length) ctx.scopeIncomplete?.(`No readable ticket rows in ${missing.join(', ')}. Check the commit, file name, IDs and points or status fields.`);
    return [...ledgers].map(([p, { doc, tickets, followUps }]) => ({
      id: p,
      key: doc.key,
      title: doc.title,
      area: areaOf(p),
      doc: p,
      related: relatedDocs(p, all, pattern, doc.reading),
      // A numbered local plan may restart from Jira 1 in every document.
      tickets: tickets.map(t => t.localNumber ? { ...t, canonicalId: `docs:${p}#${t.id}` } : t),
      followUps: [...followUps.values()],
      hasStatus: doc.hasStatus,
      branchHint: doc.branchHint,
      recommended: doc.recommended,
      resume: doc.resume,
    }));
  },
};
