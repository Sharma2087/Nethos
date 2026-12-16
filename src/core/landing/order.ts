// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { LandingRow } from './plan';
import type { ForgeObservation } from './gitlab';
import type { Reader } from './migrations';
import { mergeResult, rehearse } from './git';
import { pool } from '../util';

export interface PairConflict {
  first: string;
  second: string;
  files: number;
}
export interface Ordering {
  conflicts: PairConflict[];
  unchecked: number;
  issue?: string;
  proposal?: { order: string[]; reason: string; clean: boolean };
}

type Comparison = { count: number; ancestor?: string };
// Store only Git facts for immutable inputs, never MR states, orders or model answers.
const checked = new Map<string, Comparison>();
async function compare(read: Reader, repo: string, a: string, b: string): Promise<Comparison | undefined> {
  if (a === b) return { count: 0 };
  const key = JSON.stringify([repo, a, b]);
  const hit = checked.get(key);
  if (hit) return hit;
  const common = await read(['merge-base', a, b]);
  if (common.code !== 0) return;
  const ancestor = common.stdout.trim();
  const stacked = ancestor === a || ancestor === b;
  const merge = stacked
    ? undefined
    : mergeResult(await read(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b]));
  if (!stacked && !merge) return;
  const result = { count: merge?.paths.length ?? 0, ancestor: stacked ? ancestor : undefined };
  if (checked.size >= 512) checked.delete(checked.keys().next().value!);
  checked.set(key, result);
  return result;
}

// Pair checks are independent of a sequential rehearsal, which stops at its first failure.
export async function inspectOrder(
  read: Reader,
  repo: string,
  baseHead: string,
  rows: LandingRow[],
  forge?: ForgeObservation,
): Promise<Ordering> {
  const result: Ordering = { conflicts: [], unchecked: 0 };
  const open = rows.filter((r) => !r.landed);
  const pairs = open.flatMap((b, i) => open.slice(0, i).map((a) => ({ a, b })));
  const comparisons = await pool(pairs, 3, ({ a, b }) =>
    a.head && b.head ? compare(read, repo, a.head, b.head) : Promise.resolve(undefined),
  );
  const edges: { before: string; after: string; reason: string }[] = [];
  const requireFirst = (before: string, after: string, reason: string) => {
    if (before !== after && open.some((r) => r.branch === before)) edges.push({ before, after, reason });
  };
  for (const [i, { a, b }] of pairs.entries()) {
    const c = comparisons[i];
    if (!c) {
      result.unchecked++;
      continue;
    }
    if (c.count) result.conflicts.push({ first: a.branch, second: b.branch, files: c.count });
    if (c.ancestor) {
      const [parent, child] = c.ancestor === a.head ? [a, b] : [b, a];
      requireFirst(
        parent.branch,
        child.branch,
        child.branch + ' includes the commits from ' + parent.branch + '.',
      );
    }
  }
  for (const row of open) {
    for (const dep of row.after ?? []) requireFirst(dep, row.branch, row.branch + ' depends on ' + dep + '.');
    for (const file of row.migrations.files) {
      for (const parent of file.parents ?? []) {
        const sources = open.filter((r) =>
          r.migrations.files.some((m) => m.root === file.root && m.version === parent),
        );
        if (sources.length === 1)
          requireFirst(
            sources[0].branch,
            row.branch,
            sources[0].branch + ' supplies migration ' + parent + '.',
          );
      }
    }
  }
  if (forge) {
    if (
      forge.issue ||
      forge.targetHead !== baseHead ||
      open.some((r) => {
        const g = forge.gates.find((g) => g.branch === r.branch);
        return !g?.request || g.issue || g.head !== r.head || g.state !== 'opened';
      })
    )
      return result;
    const queue = forge.queue ?? [];
    for (const [i, id] of queue.entries()) {
      const gate = forge.gates.find((g) => g.request === id);
      if (!gate || !open.some((r) => r.branch === gate.branch)) {
        result.issue = 'Check !' + id + ' in the GitLab merge train before changing this order.';
        return result;
      }
      for (const r of open) {
        const n = queue.indexOf(forge.gates.find((g) => g.branch === r.branch)!.request!);
        if (n < 0 || n > i)
          requireFirst(gate.branch, r.branch, 'GitLab has !' + id + ' earlier in its merge train.');
      }
    }
  }
  if (open.some((r) => !r.head) || result.unchecked) return result;
  const remaining = open.slice(),
    sorted: LandingRow[] = [];
  while (remaining.length) {
    const i = remaining.findIndex(
      (r) => !edges.some((e) => e.after === r.branch && remaining.some((p) => p.branch === e.before)),
    );
    if (i < 0) {
      result.issue =
        'Conflicting prerequisites. Review the order of ' + remaining.map((r) => r.branch).join(', ') + '.';
      return result;
    }
    sorted.push(...remaining.splice(i, 1));
  }
  const position = (name: string) => open.findIndex((r) => r.branch === name);
  const change = edges.find((e) => position(e.before) > position(e.after));
  if (!change) return result;
  const attempt = await rehearse(read, baseHead, sorted);
  const clean = attempt.every((r) => r.state === 'clean' || r.state === 'included');
  // Keep completed positions. This is a draft, never a substitute for the post-save gate check.
  let i = 0;
  const order = rows.map((r) => (r.landed ? r.branch : sorted[i++].branch));
  result.proposal = { order, reason: change.reason, clean };
  return result;
}
