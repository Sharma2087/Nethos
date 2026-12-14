// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run, type RunResult } from '../util';
import { mergeCommitCache } from '../commit-cache';

/**
 * Real merge checks that leave the repository as it is. `git merge-tree` merges in memory; the few
 * objects it and `commit-tree` write go to a scratch object store that reads through to the repo's
 * own. No ref, index or checkout changes, so it is safe while agents work in the worktrees.
 * Needs git 2.38 or newer; older git reports nothing and the order falls back to file overlap.
 */

export interface Sandbox {
  git(args: string[], timeoutMs?: number): Promise<RunResult>;
  done(): Promise<void>;
}

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Nethos',
  GIT_AUTHOR_EMAIL: 'nethos@localhost',
  GIT_COMMITTER_NAME: 'Nethos',
  GIT_COMMITTER_EMAIL: 'nethos@localhost',
  GIT_AUTHOR_DATE: '1700000000 +0000',
  GIT_COMMITTER_DATE: '1700000000 +0000',
};

export async function sandbox(root: string, commonDir: string): Promise<Sandbox> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nethos-merge-'));
  const env = { ...process.env, ...IDENTITY, GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(commonDir, 'objects') };
  return {
    git: (args, timeoutMs = 30_000) => run('git', ['-C', root, '--no-optional-locks', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { env, timeoutMs }),
    done: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Merging b into a: the tree it gives when clean, else the files that conflict. */
type Merge = { tree?: string; files: string[] };

async function mergeTree(sb: Pick<Sandbox, 'git'>, a: string, b: string): Promise<Merge | null> {
  const res = await sb.git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b]);
  if (res.code !== 0 && res.code !== 1) return null;
  const [tree, ...files] = res.stdout.split('\0').filter(Boolean);
  if (!tree || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree)) return null;
  return res.code === 0 ? { tree, files: [] } : { files };
}

/** Files that conflict when b is merged into a; [] when clean, undefined when git can't tell. */
export async function conflicts(sb: Pick<Sandbox, 'git'>, a: string, b: string): Promise<string[] | undefined> {
  const key = `${a}:${b}`;
  const hit = mergeCommitCache.get(key);
  if (hit) return hit;
  const m = await mergeTree(sb, a, b);
  // git failed or timed out: unknown, and asked again next time rather than taken as clean.
  if (!m) return undefined;
  // The tree exists only in this sandbox. Only the conflict paths survive its deletion.
  mergeCommitCache.set(key, m.files);
  return m.files;
}

export interface Step {
  branch: string;
  head: string;
}

/** Each branch's result when merged one after another on top of base, as an integration branch would be built. */
export type Simulation = Map<string, { files: string[] } | undefined>;
const simCache = new Map<string, Simulation>();

/**
 * Builds base + each branch in order. A branch that conflicts is left out and the rest go on
 * without it, so one bad merge doesn't hide the others' results.
 */
export async function simulate(sb: Sandbox, baseSha: string, steps: Step[]): Promise<Simulation> {
  const key = JSON.stringify([baseSha,steps.map(s=>[s.branch,s.head])]);
  const hit = simCache.get(key);
  if (hit) return hit;
  const out: Simulation = new Map();
  let tip = baseSha;
  for (const s of steps) {
    const m = await mergeTree(sb, tip, s.head);
    if (!m) {
      out.set(s.branch, undefined);
      continue;
    }
    out.set(s.branch, { files: m.files });
    if (m.tree) {
      const c = await sb.git(['commit-tree', m.tree, '-p', tip, '-p', s.head, '-m', `Nethos: merge ${s.branch}`]);
      if (c.code === 0 && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(c.stdout.trim())) tip = c.stdout.trim();
      else out.set(s.branch, undefined);
    }
  }
  if (simCache.size > 50) simCache.clear();
  if ([...out.values()].every(Boolean)) simCache.set(key, out);
  return out;
}

export async function mergeTreeWorks(): Promise<boolean> {
  const res = await run('git', ['version']);
  const m = res.stdout.match(/(\d+)\.(\d+)/);
  return !!m && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 38));
}
