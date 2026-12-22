// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync, unlinkSync, type Stats } from 'node:fs';
import { lstat, open, opendir, realpath, statfs } from 'node:fs/promises';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import path from 'node:path';
import type { Session, Snapshot } from './types';
import { DAY, pool } from './util';
import { threadReferenceIdentity } from './project-links';
import { freshStatus } from './status';
import { summaryKey } from './thread-summaries';
import { hasThreadScratch, threadScratchBytes } from './agent/thread-scratch';
import { reviewFolder } from './coord/peer-reviews';

export interface SpaceRow {
  id: string;
  title: string;
  tool: string;
  updatedAt: number;
  closed: boolean;
  conversation?: number;
  saved: number;
  scratch?: number;
  summary: number;
  temporary: number;
  memory: number;
  files: number;
  partial: boolean;
  hold?: 'active' | 'unverified' | 'writing';
}
export interface SpaceView {
  project: string;
  name: string;
  days: number;
  checkedAt: number;
  free?: number;
  rows: SpaceRow[];
  review: string;
}
export interface SpaceSelection {
  project: string;
  review: string;
  threads: string[];
  scope: 'memory' | 'all';
  confirmed: true;
}
export interface SpaceReceipt {
  bytes: number;
  files: number;
  entries: number;
  skipped: string[];
  free?: number;
}

type Candidate = { file: string; bytes: number; stamp: string };
type Review = { at: number; project: string; fingerprints: Map<string, string> };
type Access = {
  snapshot: () => Snapshot | undefined;
  memory: (s: Session, release: boolean, owners: ReturnType<typeof threadOwners>) => number;
  writing: (project: string, thread: string) => boolean;
  scanning: () => boolean;
};

const signature = (st: Stats) => [st.dev, st.ino, st.size, st.ctimeMs, st.mtimeMs].join('/');
const regular = (st: Stats) => st.isFile() && st.nlink === 1;
const owned = (st: Stats) => !process.getuid || st.uid === process.getuid();
const tempName = /^([a-f0-9]{64})\.json\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.tmp$/;
const ttl = 5 * 60_000;
const maxFiles = 16; // One summary and a bounded number of interrupted writes.
const maxBytes = 4096;
const stale = 'The thread or its files changed. Review storage again.';

// Only allocate keys for this request. Check them against every source, including
// other projects. The engine can use the same ownership check for its lookups.
export function threadOwners(sessions: Session[], targets: Session[]) {
  const ids = new Map<string, Session | null>(), paths = new Map<string, Session | null>();
  const logs = new Map<string, Session | null>();
  for (const s of targets) {
    ids.set(s.id, null);
    if (s.transcriptPath) paths.set(path.resolve(s.transcriptPath), null);
    logs.set(s.nativeId, null);
  }
  const record = (map: Map<string, Session | null>, key: string, s: Session) => {
    const current = map.get(key);
    if (current === null) map.set(key, s);
    else if (current) map.delete(key); // Duplicate.
  };
  for (const s of sessions) {
    record(ids, s.id, s);
    if (s.projectId === targets[0]?.projectId) record(logs, s.nativeId, s);
    const file = s.transcriptPath;
    if (file) record(paths, path.resolve(file), s);
  }
  return { sessions, ids, paths, logs };
}

type Activity = { file: string; stamp?: string; modified?: number };
// User material is measured separately and never enters the removal list.
async function savedFiles(root: string, row: SpaceRow, slug: string, native?: string) {
  const dir = reviewFolder(path.join(root, 'peer-reviews'), row.id);
  const measure = async (file: string, log?: Activity) => {
    try {
      const st = await lstat(file);
      if (!regular(st) || await realpath(file) !== file) { row.partial = true; return; }
      row.saved += st.size;
      if (log) { log.stamp = signature(st); log.modified = st.mtimeMs; }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') row.partial = true;
    }
  };
  try {
    if (await realpath(dir) !== dir) row.partial = true;
    else for await (const { name } of await opendir(dir)) {
      if (/^[a-f0-9-]{36}\.(brief|reply)$/i.test(name)) await measure(path.join(dir, name));
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') row.partial = true;
  }
  if (native && /^[a-z0-9_-]+$/i.test(native) && /^[a-z0-9_-]+$/i.test(slug)) {
    const log: Activity = { file: path.join(root, 'coord', slug, 'send-' + native + '.log') };
    await measure(log.file, log);
    return log;
  }
}

async function freeSpace(root: string) {
  try {
    const info = await statfs(root);
    if (info.bavail >= 0 && info.bsize > 0) return info.bavail * info.bsize;
  } catch { /* Do not present an unavailable volume as full. */ }
}

// Only Nethos's own replaceable, one-line cache is writable from this view.
// No request contains a filename. No recursion, shell or shared database writes.
async function inventory(root: string, project: string, sessions: Session[], signal?: AbortSignal) {
  const dir = path.join(root, 'cache', 'thread-summaries');
  const names = new Map<Session, string[]>();
  try {
    if (await realpath(dir) !== dir || !owned(await lstat(dir))) return;
    const wanted = new Map<string, Session>();
    for (const s of sessions) wanted.set(summaryKey(project, s.id), s);
    for await (const { name } of await opendir(dir)) {
      signal?.throwIfAborted();
      const s = wanted.get(name.slice(0,64));
      if (!s || (name.slice(64) !== '.json' && !tempName.test(name))) continue;
      const list = names.get(s) ?? [];
      if (list.length <= maxFiles) list.push(name);
      names.set(s, list);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return;
  }
  return { dir, names };
}

async function candidate(file: string): Promise<Candidate | undefined> {
  const st = await lstat(file);
  if (!regular(st) || !owned(st) || st.size > maxBytes) return;
  const tmp = file.endsWith('.tmp');
  if (tmp && Date.now() - st.mtimeMs < 2 * DAY) return;
  if (!tmp || st.size) {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (signature(await handle.stat()) !== signature(st)) return;
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(st.size + 1), 0, st.size + 1, 0);
      if (bytesRead !== st.size || signature(await handle.stat()) !== signature(st)) return;
      const raw = buffer.toString('utf8', 0, bytesRead);
      const data = JSON.parse(raw);
      if (!/^[0-9a-f]{64}$/.test(data?.version) || typeof data.line !== 'string' || data.line.length > 220 ||
          JSON.stringify({ version: data.version, line: data.line }) !== raw) return;
    } finally { await handle.close(); }
  }
  return { file, bytes: st.size, stamp: signature(st) };
}

function unchanged(c: Candidate) {
  const st = lstatSync(c.file);
  return regular(st) && owned(st) && signature(st) === c.stamp;
}

function logUnchanged(log?: Activity) {
  if (!log) return true;
  const st = lstatSync(log.file, { throwIfNoEntry: false });
  return st ? regular(st) && signature(st) === log.stamp : !log.stamp;
}

function held(s: Session, now: number): SpaceRow['hold'] {
  if (s.live || s.busy || s.waiting || s.meta?.unfinishedRun || hasThreadScratch(s.id) ||
      ['working', 'needs-you', 'open-idle', 'self-waiting'].includes(s.status?.status ?? '')) return 'active';
  if (!s.status || s.status.seenAt > now || !freshStatus(s.status, now) ||
      !['handed-back', 'stopped', 'quiet'].includes(s.status.status)) return 'unverified';
}

export class ThreadSpace {
  private reviews = new Map<string, Review>();
  constructor(private root: string, private access: Access) {}

  private async inspect(snap: Snapshot, project: string, selected?: Set<string>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const owner = snap.projects.find(p => p.id === project);
    // Unassigned conversations can show an individual breakdown and drop RAM
    // lookups. They never inherit a former project's on-disk cache.
    if (!owner && (project !== '' || selected?.size !== 1)) throw new Error('This project is no longer available.');
    const members = owner?.sessionIds ?? snap.unassigned;
    const ids = selected ? new Set(members.filter(id => selected.has(id))) : new Set(members);
    const targets = snap.sessions.filter(s => s.projectId === owner?.id && ids.has(s.id));
    const owners = threadOwners(snap.sessions, targets);
    const sessions = targets.filter(s => owners.ids.get(s.id) === s);
    const data = owner && sessions.length ? await inventory(this.root, project, sessions, signal) : undefined;
    const results = await pool(sessions, 6, async s => {
      signal?.throwIfAborted();
      const files: Candidate[] = [];
      const row: SpaceRow = { id: s.id, title: s.title, tool: s.tool, updatedAt: s.updatedAt, closed: !!s.closed,
        memory: this.access.memory(s, false, owners), summary: 0, saved: 0, temporary: 0, files: 0, partial: !!owner && !data };
      const uniqueLog = owners.logs.get(s.nativeId) === s;
      const log = await savedFiles(this.root, row, owner?.slug ?? '', uniqueLog ? s.nativeId : undefined);
      let transcript: string | undefined;
      let lastWrite = log?.modified ?? 0;
      const file = s.transcriptPath;
      if (file && path.isAbsolute(file) && file.endsWith('.jsonl') && owners.paths.get(file) === s) {
        try {
          const st = await lstat(file);
          if (regular(st) && await realpath(file) === file) {
            row.conversation = st.size;
            transcript = signature(st);
            lastWrite = Math.max(lastWrite, st.mtimeMs);
          }
        } catch { /* Missing transcript, shared index or unavailable provider. */ }
      }
      row.scratch = await threadScratchBytes(s.id);
      const names = data?.names.get(s) ?? [];
      if (names.length > maxFiles) row.partial = true;
      for (const name of names.length > maxFiles ? [] : names.sort()) {
        signal?.throwIfAborted();
        try {
          const item = await candidate(path.join(data!.dir, name));
          if (!item) { row.partial = true; continue; }
          files.push(item);
          if (name.endsWith('.tmp')) row.temporary += item.bytes;
          else row.summary += item.bytes;
        } catch { row.partial = true; }
      }
      row.files = files.length;
      row.hold = this.access.writing(project, s.id) ? 'writing' : held(s, Date.now());
      const source = snap.sources.find(item => item.tool === s.tool);
      if (!row.hold && (!source?.ok || source.disabled || source.degraded?.some(item => item === 'live state' || item === 'turn') ||
          !transcript || !uniqueLog || lastWrite > (s.status?.seenAt ?? 0) || row.scratch === undefined || row.partial)) row.hold = 'unverified';
      if (row.scratch) row.hold = 'active';
      const fingerprint = !row.hold && (row.files || row.memory) ? createHash('sha256').update(JSON.stringify([
        threadReferenceIdentity(s, owner), s.updatedAt, s.closed, s.title, file, transcript, log, files, row.memory,
      ])).digest('base64url') : undefined;
      return { s, row, files, fingerprint, transcript, log };
    });
    return { results, owner, owners };
  }

  async view(project: string, thread?: string, signal?: AbortSignal): Promise<SpaceView> {
    const snap = this.access.snapshot();
    if (!snap) throw new Error(stale);
    const { results, owner } = await this.inspect(snap, project, thread ? new Set([thread]) : undefined, signal);
    signal?.throwIfAborted();
    if (thread && results.length !== 1) throw new Error(stale);
    const review = randomUUID(), checkedAt = Date.now();
    const fingerprints = new Map<string, string>();
    for (const { row, fingerprint } of results) {
      if (fingerprint) fingerprints.set(row.id, fingerprint);
    }
    for (const [id, old] of this.reviews) if (checkedAt - old.at > ttl) this.reviews.delete(id);
    if (fingerprints.size) {
      while (this.reviews.size >= 16) this.reviews.delete(this.reviews.keys().next().value!);
      this.reviews.set(review, { at: checkedAt, project, fingerprints });
      setTimeout(() => this.reviews.delete(review), ttl).unref();
    }
    return { project, name: owner?.name ?? 'Unassigned', days: snap.windowDays, checkedAt, review,
      free: await freeSpace(this.root), rows: results.map(x => x.row) };
  }

  async clear(input: SpaceSelection): Promise<SpaceReceipt> {
    const plan = this.reviews.get(input?.review);
    const ids = input?.threads;
    if (!plan || plan.project !== input.project || input.confirmed !== true || !Array.isArray(ids) ||
        (input.scope !== 'memory' && input.scope !== 'all') ||
        !ids.length || ids.length > 500 || new Set(ids).size !== ids.length ||
        ids.some(id => !plan.fingerprints.has(id))) throw new Error(stale);
    this.reviews.delete(input.review);
    const snap = this.access.snapshot();
    if (!snap || Date.now() - plan.at > ttl) throw new Error(stale);
    const { results, owners } = await this.inspect(snap, plan.project, new Set(ids));
    const skipped = new Set(ids);
    const receipt: SpaceReceipt = { files: 0, entries: 0, bytes: 0, skipped: [] };
    for (const [index, { s, row, files, fingerprint, transcript, log }] of results.entries()) {
      if (index && index % 12 === 0) await yieldTurn();
      if (row.hold || fingerprint !== plan.fingerprints.get(s.id) || (input.scope === 'memory' && !row.memory)) continue;
      try {
        // Recheck just before unlink. A scan, resumed turn or concurrent summary write wins.
        if (this.access.snapshot() !== snap || this.access.scanning() || held(s, Date.now()) || this.access.writing(plan.project, s.id) ||
            this.access.memory(s, false, owners) !== row.memory || !s.transcriptPath ||
            signature(lstatSync(s.transcriptPath)) !== transcript || !logUnchanged(log)) continue;
        if (files.length && input.scope !== 'memory') {
          const dir = path.dirname(files[0].file);
          if (realpathSync(dir) !== dir || !owned(lstatSync(dir)) || !files.every(unchanged)) continue;
          for (const c of files) {
            if (!unchanged(c)) throw new Error(stale);
            unlinkSync(c.file);
            receipt.files++;
            receipt.bytes += c.bytes;
          }
        }
        const count = row.memory ? this.access.memory(s, true, owners) : 0;
        receipt.entries += count;
        if (count === row.memory) skipped.delete(s.id);
      } catch { /* Report any partial progress, never retry or broaden the selection. */ }
    }
    receipt.skipped = [...skipped];
    receipt.free = await freeSpace(this.root);
    return receipt;
  }
}
