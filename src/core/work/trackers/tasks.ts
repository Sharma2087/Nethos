// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import path from 'node:path';
import { catFileBatch, changedFiles } from '../../git';
import { git, pool } from '../../util';
import { STATUS_RANK, parseLedger, type TicketStatus } from '../ledger';
import { lsTree, markdownOnBase } from './docs';
import type { Tracker, TrackerConfig, TrackerContext, TrackerFeature, TrackerTicket } from './types';

/**
 * Markdown task lists in the repo: PLAN.md, TODO.md, ROADMAP.md, or files under plans/ or specs/.
 * Each file is a feature and each checkbox a ticket (`- [ ]` to do, `- [x]` done, `- [/]` in
 * progress, `- [-]` dropped); headings become phases, or with "heading" each `##` section is a
 * feature. A ticket is done when its box was ticked, which git blame dates. Files that hold ticket
 * tables are left to the ledger tracker.
 */

const DEFAULT_PATTERN = '(^|/)(TODO|TASKS|PLAN|ROADMAP)[^/]*\\.md$|(^|/)(plans?|specs?|roadmap|tasks)/[^/]+\\.md$';
/** Fewer boxes than this in a file is a checklist in passing, not a plan. */
const MIN_TASKS = 3;

const TASK = /^\s*[-*+]\s+\[([ xX/~-])\]\s+(.+)$/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const POINTS = /\s*[([]\s*(\d+(?:\.\d+)?)\s*(?:sp|pts?|points?)\s*[)\]]/i;
const BOX: Record<string, TicketStatus> = { x: 'done', X: 'done', '/': 'active', '-': 'dropped', '~': 'dropped', ' ': 'todo' };

interface Task {
  line: number;
  text: string;
  status: TicketStatus;
  sp?: number;
  heading?: string;
}

interface Section {
  title?: string;
  tasks: Task[];
}

interface Parsed {
  title?: string;
  /** Tasks before the first `##`, then one section per `##`. */
  sections: Section[];
  count: number;
}

const plain = (s: string) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim();

/** Matches a task across copies of the file: its words, without the box or decoration. */
const norm = (s: string) => plain(s.replace(POINTS, '').replace(/~~/g, '')).toLowerCase().replace(/\s+/g, ' ');

export function parseTasks(text: string): Parsed {
  const out: Parsed = { sections: [{ tasks: [] }], count: 0 };
  let fence = false;
  let heading: string | undefined;
  const lines = text.split('\n');
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) return;
    const h = l.match(HEADING);
    if (h) {
      const title = plain(h[2]);
      if (h[1].length === 1 && !out.title) out.title = title;
      else if (h[1].length === 2) out.sections.push({ title, tasks: [] });
      if (h[1].length >= 2) heading = title;
      return;
    }
    const m = l.match(TASK);
    if (!m) return;
    let raw = m[2].trim();
    let status = BOX[m[1]];
    if (/^~~.*~~$/.test(raw)) status = 'dropped';
    else if (status === 'todo' && /\bblocked\b/i.test(raw)) status = 'blocked';
    const sp = raw.match(POINTS);
    raw = raw.replace(POINTS, '');
    out.sections[out.sections.length - 1].tasks.push({ line: i + 1, text: plain(raw.replace(/~~/g, '')), status, sp: sp ? Number(sp[1]) : undefined, heading });
    out.count++;
  });
  out.sections = out.sections.filter((s) => s.tasks.length);
  return out;
}

/** When each line was last changed (author time), by `git blame` at `rev`. Cached per file content. */
const blameCache = new Map<string, number[]>();

async function lineTimes(root: string, rev: string, file: string, blob: string): Promise<number[]> {
  const hit = blameCache.get(blob);
  if (hit) return hit;
  const res = await git(root, ['blame', '--porcelain', rev, '--', file], 30_000);
  const at = new Map<string, number>();
  const times: number[] = [];
  let sha = '';
  let line = 0;
  for (const l of res.stdout.split('\n')) {
    const head = l.match(/^([0-9a-f]{40}) \d+ (\d+)/);
    if (head) {
      sha = head[1];
      line = Number(head[2]);
    } else if (l.startsWith('author-time ')) at.set(sha, Number(l.slice(12)) * 1000);
    else if (l.startsWith('\t')) times[line] = at.get(sha) ?? 0;
  }
  if (res.code === 0) blameCache.set(blob, times);
  return times;
}

/** A short ticket-style key from a name: "docs/search/PLAN.md" gives SEARCH, "Offline mode" OFFLINE-MODE. */
export function keyOf(name: string): string {
  const k = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12)
    .replace(/-+$/, '');
  return /^[A-Z]/.test(k) ? k : `T${k}`;
}

const GENERIC = /^(todo|tasks?|plan|roadmap|readme|index|backlog)$/i;

function fileKey(p: string): string {
  const stem = path.basename(p, path.extname(p)).replace(/[_-]?(todo|tasks|plan)$/i, '') || path.basename(p, path.extname(p));
  const dir = path.basename(path.dirname(p));
  return keyOf(GENERIC.test(stem) && dir !== '.' && !/^(docs|plans?|specs?|tasks)$/i.test(dir) ? dir : stem);
}

const titleOf = (p: string) => {
  const s = path.basename(p, path.extname(p)).replace(/[_-]+/g, ' ').trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

interface Copy {
  path: string;
  sha: string;
  parsed: Parsed;
  /** The branch this copy is from; undefined for base. */
  branch?: string;
  rev: string;
}

const parsedCache = new Map<string, Parsed | null>();

async function readCopies(root: string, entries: { path: string; sha: string }[]): Promise<Map<string, Parsed | null>> {
  const fresh = [...new Set(entries.map((e) => e.sha).filter((s) => !parsedCache.has(s)))];
  if (fresh.length) {
    const blobs = await catFileBatch(root, fresh);
    const pathOf = new Map(entries.map((e) => [e.sha, e.path]));
    for (const sha of fresh) {
      const b = blobs.get(sha);
      // Ticket tables belong to the ledger tracker, and a few stray boxes aren't a plan.
      const parsed = b && !parseLedger(b.text, pathOf.get(sha)!)?.tickets.length ? parseTasks(b.text) : undefined;
      parsedCache.set(sha, parsed && parsed.count >= MIN_TASKS ? parsed : null);
    }
  }
  return parsedCache;
}

function patternOf(config: TrackerConfig): RegExp {
  try {
    return new RegExp(String(config.pattern || DEFAULT_PATTERN), 'i');
  } catch {
    return new RegExp(DEFAULT_PATTERN, 'i');
  }
}

export const tasksTracker: Tracker = {
  id: 'tasks',
  label: 'Task lists in the repo',
  description: 'Markdown checklists in files like PLAN.md, TODO.md or ROADMAP.md: each file is a feature and each checkbox a ticket. No setup and no ticket numbers needed.',
  defaultEnabled: false,
  ttlMs: 0,
  fields: [
    { key: 'pattern', label: 'Files (regex)', placeholder: DEFAULT_PATTERN, help: 'Matched against each file path on the base branch. Files with fewer than 3 checkboxes are skipped.' },
    { key: 'split', label: 'One feature per', placeholder: 'file', help: '"file": headings become phases. "heading": each ## section is its own feature (for a ROADMAP.md that lists many).' },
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
    const split = String(config.split ?? '').trim().toLowerCase();
    if (split && split !== 'file' && split !== 'heading') throw new Error('One feature per: write "file" or "heading".');
    return { ...config, pattern, split };
  },
  async collect(ctx: TrackerContext): Promise<TrackerFeature[]> {
    if (!ctx.baseSha) return [];
    const root = ctx.project.root;
    const pattern = patternOf(ctx.config);
    const byHeading = ctx.config.split === 'heading';

    // Base's copy of each file, then the copies on open branches that changed one.
    const base = (await markdownOnBase(root, ctx.baseSha)).filter((e) => pattern.test(e.path));
    const parsed = await readCopies(root, base);
    const copies = new Map<string, Copy[]>();
    for (const e of base) {
      const p = parsed.get(e.sha);
      if (p) copies.set(e.path, [{ path: e.path, sha: e.sha, parsed: p, rev: ctx.baseSha }]);
    }
    await pool(
      ctx.open.filter((b) => b.head && (b.ahead ?? 0) > 0),
      8,
      async (b) => {
        const touched = (await changedFiles(root, ctx.baseSha, b.head!)).filter((f) => pattern.test(f));
        if (!touched.length) return;
        const entries = await lsTree(root, b.head!, touched);
        const got = await readCopies(root, entries);
        for (const e of entries) {
          const p = got.get(e.sha);
          if (p) copies.set(e.path, [...(copies.get(e.path) ?? []), { path: e.path, sha: e.sha, parsed: p, branch: b.name, rev: b.head! }]);
        }
      },
    );

    const features: TrackerFeature[] = [];
    const keys = new Set<string>();
    const unique = (k: string) => {
      let key = k;
      for (let n = 2; keys.has(key); n++) key = `${k}-${n}`;
      keys.add(key);
      return key;
    };
    for (const [file, list] of copies) {
      // Base's copy when it has the file, else the first branch that added it.
      const [first] = list;
      const times = new Map<Copy, number[]>();
      await Promise.all(list.map(async (c) => times.set(c, await lineTimes(root, c.rev, c.path, c.sha))));
      // Feature groups: the whole file, or each `##` section across every copy (undefined is the part before the first).
      const sections = byHeading ? [...new Set(list.flatMap((c) => c.parsed.sections.map((x) => x.title)))] : [null];
      for (const section of sections) {
        const title = section ?? first.parsed.title ?? titleOf(file);
        const id = section ? `${file}#${section}` : file;
        const key = unique(section ? keyOf(section) : fileKey(file));
        const tickets: TrackerTicket[] = [];
        const seen = new Map<string, TrackerTicket>();
        for (const c of list) {
          for (const s of c.parsed.sections) {
            if (section !== null && s.title !== section) continue;
            for (const t of s.tasks) {
              const n = norm(t.text);
              const doneAt = t.status === 'done' ? times.get(c)?.[t.line] || undefined : undefined;
              const have = seen.get(n);
              if (!have) {
                const ticket: TrackerTicket = { id: `${key}-${tickets.length + 1}`, title: t.text, sp: t.sp, depends: [], status: t.status, rawStatus: t.status, phase: section === null ? t.heading : undefined, doneAt, aheadOn: c.branch };
                seen.set(n, ticket);
                tickets.push(ticket);
              } else if (STATUS_RANK[t.status] > STATUS_RANK[have.status]) {
                Object.assign(have, { status: t.status, rawStatus: t.status, doneAt, aheadOn: c.branch });
              }
            }
          }
        }
        if (!tickets.length) continue;
        features.push({
          id: `tasks:${id}`,
          key,
          title,
          area: areaOf(file),
          doc: file,
          tickets,
          hasStatus: true,
          // A plan that exists only on a branch is worked on there.
          branchHint: first.branch,
        });
      }
    }
    return features;
  },
};

const areaOf = (p: string) => {
  const dir = path.dirname(p);
  return dir === '.' ? undefined : path.basename(dir).replace(/_+/g, ' ');
};
