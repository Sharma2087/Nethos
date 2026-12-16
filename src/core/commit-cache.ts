// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SAVE_MS = 30_000;
const PAIR = /^(?:[a-f0-9]{40}|[a-f0-9]{64}):(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/** Immutable commit-pair results only. No settings import: merely importing git in a test cannot
 * write the real data folder. The server explicitly supplies a cache file before scans start. */
export class CommitPathCache {
  private entries = new Map<string, string[]>();
  private file?: string;
  private loaded = false;
  private dirty = false;
  private lastSave = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private limit: number, private maxPaths = Infinity, private version = 1) {}

  /** Changing the folder resets the in-memory cache too, so scratch runs cannot share state. */
  configure(file?: string): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.file = file;
    this.entries.clear();
    this.loaded = false;
    this.dirty = false;
    this.lastSave = Date.now();
  }

  private valid(key: unknown, files: unknown): files is string[] {
    return typeof key === 'string' && PAIR.test(key) && Array.isArray(files) && files.length <= this.maxPaths && files.every((f) => typeof f === 'string');
  }

  private trim(): void {
    while (this.entries.size > this.limit) {
      let drop = Math.ceil(this.entries.size / 2);
      for (const key of this.entries.keys()) {
        if (drop-- <= 0) break;
        this.entries.delete(key);
      }
    }
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.file) return;
    try {
      const saved: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!saved || typeof saved !== 'object') return;
      const rows = saved as { v?: unknown; entries?: unknown };
      if (rows.v !== this.version || !Array.isArray(rows.entries) || !rows.entries.every((r) => Array.isArray(r) && r.length === 2 && this.valid(r[0], r[1]))) return;
      this.entries = new Map(rows.entries as [string, string[]][]);
      this.trim();
    } catch {
      /* Missing, unreadable or malformed caches start empty; git remains the source of truth. */
    }
  }

  get size(): number {
    this.load();
    return this.entries.size;
  }

  get(key: string): string[] | undefined {
    this.load();
    return this.entries.get(key)?.slice();
  }

  set(key: string, files: string[]): void {
    this.load();
    if (!this.valid(key, files) || this.entries.has(key)) return;
    this.entries.set(key, files.slice());
    this.trim();
    if (!this.file) return;
    this.dirty = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer || !this.file || !this.dirty) return;
    this.timer = setTimeout(() => { this.timer = undefined; this.flush(); }, Math.max(1, SAVE_MS - (Date.now() - this.lastSave)));
    this.timer.unref();
  }

  /** Ordinary saves are at least 30 seconds apart. Shutdown (and tests) may force one final save. */
  flush(force = false): void {
    if (!this.file || !this.dirty) return;
    if (!force && Date.now() - this.lastSave < SAVE_MS) { this.schedule(); return; }
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.lastSave = Date.now();
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(tmp, JSON.stringify({ v: this.version, entries: [...this.entries] }) + '\n', { mode: 0o600 });
      renameSync(tmp, this.file);
      this.dirty = false;
    } catch {
      try { unlinkSync(tmp); } catch { /* nothing to clean up */ }
      // A cache is disposable. A failed save cannot break a scan or prevent the app from quitting.
    }
    this.schedule();
  }
}

export const changedCommitCache = new CommitPathCache(2000, 3000);
export const mergeCommitCache = new CommitPathCache(5000, Infinity, 2);

/** Called once by server startup, with its own data/cache folder. Loading remains lazy. */
export function configureCommitCaches(cacheDir: string): void {
  changedCommitCache.configure(path.join(cacheDir, 'changed.json'));
  mergeCommitCache.configure(path.join(cacheDir, 'merges.json'));
}

/** A synchronous best-effort final save; neither a cache read nor a cache write can throw. */
export function flushCommitCaches(): void {
  changedCommitCache.flush(true);
  mergeCommitCache.flush(true);
}
