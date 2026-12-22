// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { statSync } from 'node:fs';
import path from 'node:path';
import type { FolderAccessIssue } from './types';

// Filesystem probes are synchronous; one refresh owns these observations until
// its next retry. Keep this independent of Git and source readers.
const issues = new Map<string, FolderAccessIssue>();
const blockedFolders = new Set<string>();

export function recordFolderAccess(error: unknown, file: string, operation: FolderAccessIssue['operation']): boolean {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code !== 'EPERM' && code !== 'EACCES') return false;
  const issue: FolderAccessIssue = { path: path.resolve(file), code, operation };
  issues.set(JSON.stringify([issue.path, operation]), issue);
  return true;
}

export function markFolderBlocked(folder: string): void { blockedFolders.add(path.resolve(folder)); }
export function clearFolderAccessIssues(): void { issues.clear(); blockedFolders.clear(); }
export function folderAccessIssues(): FolderAccessIssue[] { return [...issues.values()]; }

/** An unreadable child also prevents an honest complete view of its parent. */
export function folderAccessDenied(folder: string): boolean {
  const root = path.resolve(folder);
  const within = (a: string, b: string) => a === b || a.startsWith(b + path.sep);
  return [...issues.values()].some(issue => within(issue.path, root) || within(root, issue.path))
    || [...blockedFolders].some(folder => within(folder, root) || within(root, folder));
}

/** Unlike existsSync, a denied probe must never establish that a checkout was deleted. */
export function folderPresence(folder: string): 'present' | 'missing' | 'blocked' | 'unavailable' {
  try { statSync(folder); return 'present'; }
  catch (error) {
    if (recordFolderAccess(error, folder, 'stat')) return 'blocked';
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unavailable';
  }
}
