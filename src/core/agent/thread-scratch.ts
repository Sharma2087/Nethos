// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { lstatSync, mkdtempSync, type Stats } from 'node:fs';
import { lstat, opendir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Only directories this process created for an active, tool-free Thread Ask.
// Ownership is never inferred from a folder name, a branch or a working directory.
type Scratch = { cwd: string; root?: Stats };
const active = new Map<string, Set<Scratch>>();
export const hasThreadScratch = (thread: string) => active.has(thread);

export function createThreadScratch(thread: string) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'nethos-thread-ask-'));
  const entry: Scratch = { cwd };
  try { entry.root = lstatSync(cwd); } catch { /* Accounting must not interrupt an Ask. */ }
  const group = active.get(thread) ?? new Set<Scratch>();
  group.add(entry);
  active.set(thread, group);
  return { cwd, unregister() {
    if (group.delete(entry) && !group.size) active.delete(thread);
  } };
}

/** Logical file sizes, read-only. An unexpected tree or a changing directory
 * makes the size unknown. Never descend into directories or follow links. */
export async function threadScratchBytes(threadId: string): Promise<number | undefined> {
  const group = active.get(threadId);
  if (!group) return 0;
  if (group.size > 16) return;
  const runs = [...group];
  let bytes = 0, remaining = 256;
  try {
    for (const { cwd, root } of runs) {
      const before = await lstat(cwd);
      if (!root?.isDirectory() || !before.isDirectory() || before.ino !== root.ino || before.dev !== root.dev) return;
      for await (const item of await opendir(cwd)) {
        if (!remaining-- || !item.isFile()) return;
        const file = await lstat(path.join(cwd, item.name));
        if (!file.isFile() || file.nlink !== 1 || file.uid !== root.uid) return;
        bytes += file.size;
        if (!Number.isSafeInteger(bytes)) return;
      }
      const after = await lstat(cwd);
      if (!after.isDirectory() || after.ino !== root.ino || after.dev !== root.dev || before.ctimeMs !== after.ctimeMs) return;
    }
    if (runs.length === group.size && runs.every(entry => group.has(entry))) return bytes;
  } catch { /* The request ended during measurement or metadata was unavailable. */ }
}
