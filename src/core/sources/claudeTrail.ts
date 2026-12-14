// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { promises as fsp, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../settings';

/**
 * The branches one Claude thread has been on or made, read from its transcript.
 *
 * A thread starts on its own worktree branch (claude/…-hash) and often goes on to make more:
 * `git switch -c feature/…`, `git worktree add -b fix/…`, an integrate/… branch to land it,
 * subagents' worktree-agent-… branches. Each record carries the branch it was written on
 * (`gitBranch`), and git's own output names every branch it creates, so the transcript holds
 * the whole family and which branch each one came from: the one the thread was on when it
 * first touched or made it.
 *
 * Transcripts run to hundreds of megabytes, so each is read once, from where the last read
 * stopped, and the result is kept in data/cache/claude-trails.json.
 */
export interface Trail {
  /** Bytes read so far; always just past a line end. */
  size: number;
  /** The branch the thread's own records were last written on. */
  current?: string;
  /** The branch its subagents' records were last written on. */
  side?: string;
  /** Branches in the order the thread first touched or made them. */
  seq: string[];
  /** Branch → the branch the thread was on when it first touched or made it. */
  from: Record<string, string>;
  /** A Claude desktop side chat: its own records open with the "Side chat" title. */
  sideChat?: boolean;
  /** Messages you sent: each starts a new prompt id on the thread's own records. */
  turns?: number;
  lastPrompt?: string;
  /** Format of what was read; an older one is read again. */
  v?: number;
}

const VERSION = 3;

const MAX_BRANCHES = 64;
const CHUNK = 8 << 20;
/** Lines this long are pasted images or file dumps; their middle is skipped. */
const MAX_LINE = 64 << 20;
const NAME = /^[\w.\/-]{1,200}$/;
const EVENTS = /"gitBranch":"([^"\\]{1,200})"|Switched to (?:a new|and reset) branch '([^'\\]{1,200})'|Preparing worktree \(new branch '([^'\\]{1,200})'\)|"customTitle":"Side chat","sessionId":"([0-9a-f-]{36})"|"isSidechain":false,"promptId":"([0-9a-f-]{36})"/g;
const SIDECHAIN = '"isSidechain":true';

function touch(t: Trail, name: string, from: string | undefined): void {
  if (t.seq.includes(name) || t.seq.length >= MAX_BRANCHES) return;
  t.seq.push(name);
  if (from && from !== name) t.from[name] = from;
}

/** Apply every branch event in `text` (whole lines) to the trail, in order. `own` is the transcript's own session id. */
export function scanText(t: Trail, text: string, own?: string): void {
  EVENTS.lastIndex = 0;
  for (let m; (m = EVENTS.exec(text)); ) {
    if (m[4]) {
      if (m[4] === own) t.sideChat = true;
      continue;
    }
    if (m[5]) {
      if (m[5] !== t.lastPrompt) (t.turns = (t.turns ?? 0) + 1), (t.lastPrompt = m[5]);
      continue;
    }
    const name = m[1] ?? m[2] ?? m[3];
    if (!name || name === 'HEAD' || !NAME.test(name)) continue;
    // A subagent's records say so near the start of their line.
    const start = text.lastIndexOf('\n', m.index) + 1;
    const side = text.slice(start, Math.min(m.index, start + 200)).includes(SIDECHAIN);
    if (m[1]) {
      // Where a record was written. A subagent's branch hangs off the thread's own.
      if (side) {
        if (name !== t.side) touch(t, name, t.current), (t.side = name);
      } else if (name !== t.current) {
        touch(t, name, t.current);
        t.current = name;
      }
    } else {
      // git made a branch, possibly in another checkout: it came from where the caller stood.
      touch(t, name, side ? (t.side ?? t.current) : t.current);
    }
  }
}

/** Read what was added to the transcript since `prev` (all of it if it shrank or is new). */
export async function advance(file: string, size: number, prev?: Trail): Promise<Trail> {
  const t: Trail = prev && prev.size <= size && prev.v === VERSION ? { ...prev, seq: [...prev.seq], from: { ...prev.from } } : { size: 0, seq: [], from: {}, v: VERSION };
  const own = path.basename(file, '.jsonl');
  if (t.size >= size) return t;
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    let pos = t.size;
    let carry = '';
    while (pos < size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - pos), pos);
      if (!bytesRead) break;
      pos += bytesRead;
      // latin1 keeps one character per byte, so offsets stay byte offsets.
      const text = carry + buf.toString('latin1', 0, bytesRead);
      const end = text.lastIndexOf('\n');
      if (end < 0) {
        carry = text.length > MAX_LINE ? text.slice(0, 4096) : text;
        continue;
      }
      scanText(t, text.slice(0, end), own);
      carry = text.slice(end + 1);
      t.size = pos - carry.length;
    }
  } finally {
    await fh.close();
  }
  return t;
}

// ---- Kept between launches ----

const FILE = () => path.join(DATA_DIR, 'cache', 'claude-trails.json');
let trails: Map<string, Trail> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

export function allTrails(): Map<string, Trail> {
  if (trails) return trails;
  trails = new Map();
  try {
    const raw = JSON.parse(readFileSync(FILE(), 'utf8')) as Record<string, Trail>;
    for (const [k, v] of Object.entries(raw)) if (v && typeof v.size === 'number' && Array.isArray(v.seq)) trails.set(k, { ...v, from: v.from ?? {} });
  } catch {
    /* first run */
  }
  return trails;
}

function saveSoon(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      mkdirSync(path.dirname(FILE()), { recursive: true });
      const tmp = `${FILE()}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(allTrails())));
      renameSync(tmp, FILE());
    } catch {
      /* the next save tries again */
    }
  }, 2000);
}

/** Small catch-ups are read now; first reads of big transcripts go one at a time in the background. */
const NOW_LIMIT = 16 << 20;
const queued = new Set<string>();
let queue: Promise<void> = Promise.resolve();

export async function updateTrails(files: { file: string; size: number }[]): Promise<void> {
  const all = allTrails();
  // Forget transcripts that left the window (or were deleted), so the file stays small.
  const keep = new Set(files.map((f) => f.file));
  let pruned = false;
  for (const k of all.keys()) if (!keep.has(k) && !queued.has(k)) all.delete(k), (pruned = true);
  const now: { file: string; size: number }[] = [];
  for (const f of files) {
    const t = all.get(f.file);
    const delta = f.size - (t && t.size <= f.size && t.v === VERSION ? t.size : 0);
    if (delta <= 0) continue;
    if (delta <= NOW_LIMIT) now.push(f);
    else if (!queued.has(f.file)) {
      queued.add(f.file);
      queue = queue.then(async () => {
        try {
          all.set(f.file, await advance(f.file, f.size, all.get(f.file)));
          saveSoon();
        } catch {
          /* vanished or unreadable: tried again next scan */
        } finally {
          queued.delete(f.file);
        }
      });
    }
  }
  for (let i = 0; i < now.length; i += 6) {
    await Promise.all(
      now.slice(i, i + 6).map(async (f) => {
        try {
          all.set(f.file, await advance(f.file, f.size, all.get(f.file)));
        } catch {
          /* tried again next scan */
        }
      }),
    );
  }
  if (now.length || pruned) saveSoon();
}

/** For tests: forget what was loaded. */
export function resetTrails(): void {
  trails = undefined;
}
