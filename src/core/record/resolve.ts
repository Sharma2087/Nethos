// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { Project, Worktree } from '../types';

const inside = (dir: string, folder: string) => dir === folder || dir.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/** The path as given and with links resolved: /tmp and /private/tmp are one folder on a Mac. */
function forms(p: string): string[] {
  const abs = path.resolve(p);
  try {
    const real = realpathSync(abs);
    return real === abs ? [abs] : [abs, real];
  } catch {
    return [abs];
  }
}

/**
 * The project a caller means: its id, its slug, its name, or any path inside it. For a path, the
 * project whose root, checkout or folder is the longest prefix wins, so a worktree kept outside
 * the repository still finds its repository, and a nested repository beats the folder around it.
 */
export function resolveProject(projects: Project[], value: string): Project | undefined {
  const v = value.trim();
  if (!v) return;
  const exact = projects.find((p) => p.id === v || p.slug === v);
  if (exact) return exact;
  if (!path.isAbsolute(v)) return projects.find((p) => p.name.toLowerCase() === v.toLowerCase());
  let best: { project: Project; len: number } | undefined;
  for (const dir of forms(v)) {
    for (const p of projects) {
      for (const root of [p.root, ...p.worktrees.filter((w) => w.exists).map((w) => w.path), ...(p.folders ?? [])]) {
        if (root && inside(dir, root) && (!best || root.length > best.len)) best = { project: p, len: root.length };
      }
    }
  }
  return best?.project;
}

/** The checkout a folder is in: the deepest worktree that contains it. */
export function worktreeOf(project: Project, cwd: string): Worktree | undefined {
  let best: Worktree | undefined;
  for (const dir of forms(cwd)) {
    for (const w of project.worktrees) if (w.exists && inside(dir, w.path) && (!best || w.path.length > best.path.length)) best = w;
  }
  return best;
}

/** A checkout's branch as the snapshot names it: a detached one reads "(detached 1a2b3c4d)". */
export const branchOfWorktree = (w: Worktree): string => w.branch ?? `(detached ${w.head.slice(0, 8)})`;

/**
 * Paths an agent named, made relative to the repository root. A path outside the checkout, or one
 * that climbs out of it, is refused: the record only speaks about the project the caller is in.
 */
export function relativeFiles(root: string, cwd: string, files: string[], max = 50, maxLen = 200): { ok: string[]; refused: string[] } {
  const ok: string[] = [];
  const refused: string[] = [];
  const roots = forms(root);
  for (const raw of files.slice(0, max * 2)) {
    const f = String(raw ?? '').trim();
    if (!f || f.length > 1000 || f.includes('\0')) continue;
    const abs = path.resolve(cwd, f);
    const base = [abs, ...forms(abs)].map((a) => roots.map((r) => (inside(a, r) ? path.relative(r, a) : undefined)).find((x) => x !== undefined)).find((x) => x !== undefined);
    if (base === undefined || !base || base.startsWith('..') || base.length > maxLen) refused.push(f.slice(0, maxLen));
    else if (!ok.includes(base) && ok.length < max) ok.push(base);
  }
  return { ok, refused };
}
