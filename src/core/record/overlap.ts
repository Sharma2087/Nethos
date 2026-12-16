// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project, Session } from '../types';
import { changedFiles, uncommittedNames } from '../git';
import { localHeads } from '../landing/git';
import { isOpen } from '../lifecycle';
import { workingAt } from '../status';
import { conflicts, mergeTreeWorks, sandbox } from '../work/integration';
import { DAY, HOUR, pool } from '../util';
import type { FileState, OverlapSeverity, RecordClaim, RecordOverlap } from './schema';

/**
 * The collision map: which open pieces of work touch the same files, and whether they would
 * conflict if merged. It compares three things per branch: what it has committed since it left
 * base, what is uncommitted in its checkouts, and what an agent said it is about to change.
 *
 * It is advisory. Nothing is locked and nothing is blocked; each row carries its evidence (which
 * files, in which state, and the result of a real merge done in memory) so a person or an agent
 * can decide. It reads the repository and writes nothing to it.
 */

/** A claim holds this long unless its thread hands back or the files show up in its work first. */
export const CLAIM_HOURS = 4;
export const MAX_PAIRS = 300;
const MAX_FILES_SHOWN = 60;
const RANK: Record<OverlapSeverity, number> = { conflict: 0, 'both-editing': 1, 'same-files': 2, intent: 3 };

/** What one branch is changing, by how far along each change is. */
export interface BranchWork {
  branch: string;
  head?: string;
  /** It has commits base lacks, so its tip can be merged in memory. */
  hasCommits: boolean;
  threads: string[];
  tools: string[];
  lastActivityAt: number;
  committed: string[];
  uncommitted: string[];
  claimed: string[];
}

export const pairKey = (a: string, b: string) => [a, b].sort().join(' <> ');

/** Claims still standing: not expired, and not from a thread that has since handed back. */
export function activeClaims(claims: RecordClaim[], now: number, handedBackAt: (thread: string) => number | undefined = () => undefined): RecordClaim[] {
  return claims.filter((c) => {
    if (c.expiresAt <= now) return false;
    const back = c.thread ? handedBackAt(c.thread) : undefined;
    return !(back !== undefined && back > c.at);
  });
}

type Sets = Pick<BranchWork, 'committed' | 'uncommitted' | 'claimed'>;

/** A branch's paths as sets, built once per comparison: a branch can change thousands of files. */
function lookup(w: Sets) {
  const committed = new Set(w.committed);
  const uncommitted = new Set(w.uncommitted);
  const claimed = new Set(w.claimed);
  // An untracked folder is one entry ("new/"): everything under it is uncommitted.
  const folders = w.uncommitted.filter((u) => u.endsWith('/'));
  const state = (p: string): FileState | undefined =>
    uncommitted.has(p) || folders.some((u) => p.startsWith(u)) ? 'uncommitted' : committed.has(p) ? 'committed' : claimed.has(p) ? 'claimed' : undefined;
  return { state, folders, all: [...new Set([...w.committed, ...w.uncommitted, ...w.claimed])] };
}

const stateIn = (w: Sets, p: string): FileState | undefined => lookup(w).state(p);

/** The paths two branches both touch, each with how far along it is on either side. */
export function sharedFiles(a: Sets, b: Sets): RecordOverlap['files'] {
  const la = lookup(a);
  const lb = lookup(b);
  const out: RecordOverlap['files'] = [];
  const seen = new Set<string>();
  // Every path of either side that the other side also holds: directly, or inside one of its untracked folders.
  for (const p of [...lb.all, ...la.all]) {
    if (seen.has(p)) continue;
    seen.add(p);
    const sa = la.state(p);
    const sb = sa && lb.state(p);
    if (sa && sb) out.push({ path: p, a: sa, b: sb });
  }
  return out.sort((x, y) => x.path.localeCompare(y.path));
}

export function severityOf(files: RecordOverlap['files'], merge: RecordOverlap['merge']): OverlapSeverity {
  if (merge === 'conflict') return 'conflict';
  if (files.some((f) => f.a === 'uncommitted' && f.b === 'uncommitted')) return 'both-editing';
  if (files.some((f) => f.a !== 'claimed' && f.b !== 'claimed')) return 'same-files';
  return 'intent';
}

/** Somebody is on it: a thread that is live or was active in the last day, or an agent with a standing claim. */
export const inFlight = (w: Pick<BranchWork, 'threads'>) => w.threads.length > 0;

/**
 * Every pair of branches sharing a path where somebody is on at least one side, capped. Pairs
 * with work in flight on both sides come first, then the most recently active. Two idle
 * branches are never paired: that is the merge order's business.
 */
export function pairUp(works: BranchWork[], cap = MAX_PAIRS, uncheckedPeers?: Map<string, number>): { a: BranchWork; b: BranchWork; files: RecordOverlap['files'] }[] {
  const out: { a: BranchWork; b: BranchWork; files: RecordOverlap['files'] }[] = [];
  const sorted = [...works].sort((x, y) => y.lastActivityAt - x.lastActivityAt);
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (!inFlight(sorted[i]) && !inFlight(sorted[j])) continue;
      const files = sharedFiles(sorted[i], sorted[j]);
      if (files.length) out.push({ a: sorted[i], b: sorted[j], files });
    }
  }
  const both = (p: { a: BranchWork; b: BranchWork }) => Number(inFlight(p.a) && inFlight(p.b));
  out.sort((x, y) => both(y) - both(x) || Math.max(y.a.lastActivityAt, y.b.lastActivityAt) - Math.max(x.a.lastActivityAt, x.b.lastActivityAt));
  if (uncheckedPeers) {
    for (let i = cap; i < out.length; i++) {
      const { a, b } = out[i];
      if (b.threads.length) uncheckedPeers.set(a.branch, (uncheckedPeers.get(a.branch) ?? 0) + 1);
      if (a.threads.length) uncheckedPeers.set(b.branch, (uncheckedPeers.get(b.branch) ?? 0) + 1);
    }
  }
  return out.slice(0, cap);
}

/**
 * What each branch worth comparing is changing: open branches (and base) with a main thread that
 * is live or was active in the last day, any branch an agent has a standing claim on, and the
 * branches named in `extra`.
 */
export async function gather(project: Project, sessions: Map<string, Session>, claims: RecordClaim[], now: number, extra: Set<string> = new Set()): Promise<BranchWork[]> {
  if (!project.commonDir) return [];
  const baseSha = project.branches.find((b) => b.isBase)?.head ?? '';
  const claimsBy = new Map<string, RecordClaim[]>();
  for (const c of claims) if (c.branch) claimsBy.set(c.branch, [...(claimsBy.get(c.branch) ?? []), c]);
  const trees = new Map(project.worktrees.map((w) => [w.path, w]));
  const works: BranchWork[] = [];
  // A shared checkout can move between turns. Compare the work recorded by an idle
  // thread on its original branch, while leaving live sessions and dirty files on
  // their real checkout. Never move a claim or infer an owner from a thread title.
  const activeByBranch = new Map<string,Session[]>();
  const existing = new Set(project.branches.filter(b => b.exists && (b.isBase || isOpen(b))).map(b => b.name));
  for (const b of project.branches) {
    for (const id of b.sessionIds) {
      const s = sessions.get(id);
      if (!s || s.closed || s.kind !== 'main' || (!s.live && now - s.updatedAt >= DAY)) continue;
      const reported = s.reportedBranch;
      const moved = !s.live && !workingAt(s.status, now) && reported && reported !== b.name;
      if (moved && !existing.has(reported)) continue;
      const name = moved ? reported : b.name;
      let active = activeByBranch.get(name);
      if (!active) activeByBranch.set(name, active = []);
      active.push(s);
    }
  }
  const cands = project.branches.filter((b) => {
    // A claim counts wherever it was made. A branch an agent has just started has no commit yet and
    // reads as "merged, or never started": that is exactly when it says what it is about to change.
    if (claimsBy.has(b.name)) return true;
    if (!b.isBase && !isOpen(b)) return false;
    const hot = activeByBranch.has(b.name);
    // `extra` names branches to compare whoever is on them: the ones whose readiness is being judged.
    return hot || claimsBy.has(b.name) || (extra.has(b.name) && !b.isBase);
  });
  await pool(cands, 4, async (b) => {
    const mains = activeByBranch.get(b.name) ?? [];
    const hasCommits = !b.isBase && !!b.head && (b.ahead ?? 0) > 0;
    const committed = hasCommits && baseSha ? await changedFiles(project.root, baseSha, b.head!) : [];
    const uncommitted: string[] = [];
    for (const p of b.worktrees) {
      const w = trees.get(p);
      const st = w?.status;
      // Only checkouts the scan found dirty are asked; a clean one has nothing to add.
      if (w?.exists && st && st.staged + st.unstaged + st.untracked > 0) for (const f of await uncommittedNames(p)) if (!uncommitted.includes(f)) uncommitted.push(f);
    }
    const settled = new Set([...committed, ...uncommitted]);
    const claimed = [...new Set((claimsBy.get(b.name) ?? []).flatMap((c) => c.files))].filter((f) => !settled.has(f));
    works.push({ branch: b.name, head: b.head, hasCommits, threads: mains.map((s) => s.id), tools: [...new Set(mains.map((s) => s.tool as string))], lastActivityAt: mains.reduce((latest,s) => Math.max(latest,s.updatedAt), b.lastActivityAt), committed, uncommitted, claimed });
  });
  // A claim on a branch the scan has not seen yet (made a moment ago) still counts.
  for (const [branch, list] of claimsBy) {
    if (works.some((w) => w.branch === branch) || project.branches.some((b) => b.name === branch)) continue;
    works.push({ branch, hasCommits: false, threads: [], tools: [], lastActivityAt: Math.max(...list.map((c) => c.at)), committed: [], uncommitted: [], claimed: [...new Set(list.flatMap((c) => c.files))] });
  }
  // A claimant is on the branch even before the scan sees its thread there.
  for (const w of works) {
    for (const c of claimsBy.get(w.branch) ?? []) {
      if (c.thread && !w.threads.includes(c.thread)) w.threads.push(c.thread);
      if (c.tool && !w.tools.includes(c.tool)) w.tools.push(c.tool);
    }
  }
  return works;
}

/**
 * Pairs of branches that touch the same files, worst first. Where both sides have commits their
 * tips are merged in memory (a scratch object store; no ref, index or checkout changes).
 */
export async function computeOverlaps(project: Project, works: BranchWork[], firstSeen: (key: string) => number, cap = MAX_PAIRS, uncheckedPeers?: Map<string, number>): Promise<RecordOverlap[]> {
  const found = pairUp(works, cap, uncheckedPeers);
  if (!found.length) return [];
  const mergeable = found.find((p) => p.a.hasCommits && p.b.hasCommits)?.a.head;
  const sb = mergeable && project.commonDir && (await mergeTreeWorks()) ? await sandbox(project.commonDir, mergeable) : undefined;
  try {
    const out = await pool(found, 4, async ({ a, b, files: rough }): Promise<RecordOverlap | undefined> => {
      // `rough` compared each side with base. Where base is far behind, that is nearly every file on
      // both sides. What counts between two branches is what each changed since the commit they last
      // shared, which is also what a merge of the two looks at.
      const paired = a.hasCommits && b.hasCommits && a.head && b.head;
      const [ca, cb] = paired ? (a.head === b.head ? [[], []] : await Promise.all([changedFiles(project.root, b.head!, a.head!), changedFiles(project.root, a.head!, b.head!)])) : [a.committed, b.committed];
      const files = paired ? sharedFiles({ ...a, committed: ca }, { ...b, committed: cb }) : rough;
      if (!files.length) return undefined;
      let merge: RecordOverlap['merge'] = 'unknown';
      let conflictFiles: string[] = [];
      let conflictFileCount: number | undefined;
      if (sb && a.hasCommits && b.hasCommits) {
        const c = await conflicts(sb, a.head!, b.head!);
        if (c) {
          merge = c.length ? 'conflict' : 'clean';
          conflictFiles = c.slice(0, MAX_FILES_SHOWN);
          conflictFileCount = c.length;
        }
      }
      const side = (w: BranchWork) => ({ branch: w.branch, ...(w.head ? { head: w.head } : {}), threads: w.threads, tools: w.tools });
      return {
        a: side(a),
        b: side(b),
        files: files.slice(0, MAX_FILES_SHOWN),
        fileCount: files.length,
        merge,
        conflictFiles,
        ...(merge === 'conflict' ? { mergeFirst: a.branch } : {}),
        conflictFileCount,
        crossTool: a.tools.length > 0 && b.tools.length > 0 && !a.tools.some((t) => b.tools.includes(t)),
        severity: severityOf(files, merge),
        firstSeenAt: firstSeen(pairKey(a.branch, b.branch)),
      };
    });
    // A slow scan can outlive the commits it examined. Suppress stale
    // rows until the next scan rather than assigning old paths to a new tip.
    const heads = sb ? await localHeads(project).catch(() => undefined) : undefined;
    const current = (side: RecordOverlap['a']) => !side.head || heads?.get(side.branch) === side.head;
    const usable = (o: RecordOverlap | undefined): o is RecordOverlap => {
      if (!o) return false;
      if (!sb || (current(o.a) && current(o.b))) return true;
      // Suppressing a stale pair must never be interpreted as a clean check.
      if (uncheckedPeers) {
        for (const [side, peer] of [[o.a, o.b], [o.b, o.a]]) {
          if (peer.threads.length) uncheckedPeers.set(side.branch, (uncheckedPeers.get(side.branch) ?? 0) + 1);
        }
      }
      return false;
    };
    const hot = (o: RecordOverlap) => Number(o.a.threads.length > 0 && o.b.threads.length > 0);
    return out.filter(usable).sort((x, y) => hot(y) - hot(x) || RANK[x.severity] - RANK[y.severity] || y.fileCount - x.fileCount);
  } finally {
    await sb?.done();
  }
}

/** The overlaps a branch is part of, with that branch always on side `a`. Work in flight on the other side comes first. */
export function overlapsFor(list: RecordOverlap[], branch: string): RecordOverlap[] {
  return list
    .filter((o) => o.a.branch === branch || o.b.branch === branch)
    .map((o) => (o.a.branch === branch ? o : { ...o, a: o.b, b: o.a, files: o.files.map((f) => ({ path: f.path, a: f.b, b: f.a })) }));
}

/** Who else has these files in flight: the answer a claim gets back at once. */
export function touching(works: BranchWork[], files: string[], except?: string): { branch: string; threads: string[]; tools: string[]; files: { path: string; state: FileState }[] }[] {
  const out = [];
  for (const w of works) {
    if (w.branch === except) continue;
    const hit = files.map((p) => ({ path: p, state: stateIn(w, p) })).filter((f): f is { path: string; state: FileState } => !!f.state);
    if (hit.length) out.push({ branch: w.branch, threads: w.threads, tools: w.tools, files: hit });
  }
  return out;
}

export const claimExpiry = (at: number) => at + CLAIM_HOURS * HOUR;
