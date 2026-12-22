// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { BranchCi } from '../health/branches';
import type { Phase } from '../coord/types';
import type { CheckId, ReadyCheck, RecordOverlap, RecordReadiness, Verdict } from './schema';
import { conflictFileLabel } from './overlap-format';

/**
 * Ready to merge, judged on evidence. The lifecycle's "ready" means only that a branch has
 * commits, is clean and has been idle for a while. These five checks ask what an idle branch
 * cannot tell you: did its agent actually finish, does CI agree, does it merge, does it collide.
 *
 * Every function here is pure: it turns facts gathered elsewhere into a check. A check is
 * `unknown` whenever the fact could not be had, and an unknown never counts as a pass.
 */

const check = (id: CheckId, state: ReadyCheck['state'], reason: string): ReadyCheck => ({ id, state, reason });
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** The branch's latest main thread handed back with a report. A branch nobody's agent is on passes. */
export function threadCheck(phase: Phase | undefined, hasThread: boolean, open = false): ReadyCheck {
  if (open) return check('thread', 'fail', 'a main thread is still open in its tool');
  if (!hasThread) return check('thread', 'pass', 'no agent thread on it');
  switch (phase) {
    case 'finished':
      return check('thread', 'pass', 'its thread finished');
    case 'working':
      return check('thread', 'fail', 'its thread is still working');
    case 'approval':
      return check('thread', 'fail', 'its thread is waiting on your approval');
    case 'asked':
      return check('thread', 'fail', 'its thread asked a question that has no answer yet');
    case 'stopped':
      return check('thread', 'fail', 'its thread stopped mid-turn');
    default:
      return check('thread', 'unknown', 'how its thread ended could not be read');
  }
}

export function committedCheck(dirty: number): ReadyCheck {
  return dirty > 0 ? check('committed', 'fail', `${n(dirty, 'uncommitted file')}`) : check('committed', 'pass', 'nothing uncommitted');
}

/**
 * CI on the tip commit. Failures base has too are not this branch's doing, so they pass.
 * `skipped` says why CI was not asked at all ("not pushed", "no CI token").
 */
export function ciCheck(rows: BranchCi[] | undefined, skipped?: string): ReadyCheck {
  if (skipped) return check('ci', 'unknown', `CI unknown (${skipped})`);
  if (!rows?.length) return check('ci', 'unknown', 'CI unknown (no run found)');
  const fresh = rows.filter((r) => r.pushed && !r.stale && !r.error);
  const fails = fresh.filter((r) => r.verdict === 'failing' && r.newHere.length);
  if (fails.length) return check('ci', 'fail', `CI: ${n(fails.reduce((s, r) => s + r.newHere.length, 0), `new failing ${fails[0].unit === 'tests' ? 'test' : 'job'}`)}`);
  if (fresh.some((r) => r.verdict === 'failing' && (r.comparisonIssue || !r.failing.length || r.sameAsBase.length !== r.failing.length)))
    return check('ci', 'unknown', 'CI failed (comparison with base unavailable)');
  if (fresh.some((r) => r.verdict === 'running')) return check('ci', 'unknown', 'CI unknown (still running)');
  const good = fresh.filter((r) => r.verdict === 'passing' || (r.verdict === 'failing' && !r.newHere.length));
  if (good.length === rows.length) return check('ci', 'pass', good.some((r) => r.verdict === 'failing') ? 'CI fails only where base fails too' : 'CI passes');
  if (rows.some((r) => !r.pushed)) return check('ci', 'unknown', 'CI unknown (not pushed)');
  const err = rows.find((r) => r.error)?.error;
  if (err) return check('ci', 'unknown', `CI unknown (${/^needs a token\b/i.test(err) ? 'no CI token' : err.replace(/\.$/, '').toLowerCase()})`);
  if (fresh.some(r => r.verdict === 'unknown')) return check('ci', 'unknown', 'CI result inconclusive');
  return check('ci', 'unknown', rows.some((r) => r.stale) ? 'CI unknown (no run for the tip commit)' : 'CI unknown (no run found)');
}

/** The in-memory merge into base. `files` undefined means git could not say; `why` says why. */
export function mergeCheck(files: string[] | undefined, why = 'git could not merge it in memory', includePaths = false): ReadyCheck {
  if (!files) return check('merges', 'unknown', `merge not checked (${why})`);
  if (!files.length) return check('merges', 'pass', 'merges into base cleanly');
  const result = check('merges', 'fail', `conflicts with base in ${n(files.length, 'file')}`);
  if (includePaths) result.conflictingPaths = { total: files.length, paths: files.slice(0, 60) };
  return result;
}

/** A conflict or two-sided edit with work somebody is on right now. `overlaps` undefined means not computed yet. */
export function collisionCheck(overlaps: RecordOverlap[] | undefined, branch: string, uncheckedLivePeers = 0): ReadyCheck {
  if (!overlaps) return check('collisions', 'unknown', 'collisions not checked yet');
  const peer = (o: RecordOverlap) => o.a.branch === branch ? o.b : o.a;
  const active = overlaps.filter(o => (o.a.branch === branch || o.b.branch === branch) && peer(o).threads.length);
  const hits = active.filter(o => o.severity === 'conflict' || o.severity === 'both-editing');
  if (hits.length) {
    const o = hits[0], other = peer(o).branch, files = conflictFileLabel(o);
    const reason = o.severity === 'conflict' ? `conflicts with ${other} ${files ? 'in ' + files : 'on merge'}` : `${other} is editing the same ${o.fileCount === 1 ? 'file' : 'files'}`;
    return check('collisions', 'fail', hits.length > 1 ? `${reason}, and ${n(hits.length - 1, 'more collision')}` : reason);
  }
  const unchecked = active.find(o => o.severity === 'same-files' && o.merge === 'unknown');
  if (unchecked) return check('collisions', 'unknown', `merge result unavailable for shared files with ${peer(unchecked).branch}`);
  if (uncheckedLivePeers) return check('collisions', 'unknown', `${n(uncheckedLivePeers, 'active branch', 'active branches')} still to compare`);
  return check('collisions', 'pass', 'no collision found with work in progress');
}

export function verdictOf(checks: ReadyCheck[]): Verdict {
  if (checks.some((c) => c.state === 'fail')) return 'not-ready';
  return checks.some((c) => c.state === 'unknown') ? 'unverified' : 'ready';
}

export function summarise(verdict: Verdict, checks: ReadyCheck[]): string {
  if (verdict === 'ready') return 'Ready to merge';
  const list = (state: ReadyCheck['state']) => checks.filter((c) => c.state === state).map((c) => c.reason).join('; ');
  return verdict === 'not-ready' ? `Not ready: ${list('fail')}` : `Not verified: ${list('unknown')}`;
}

export function judgeReady(branch: string, head: string | undefined, checks: ReadyCheck[]): RecordReadiness {
  const verdict = verdictOf(checks);
  return { branch, ...(head ? { head } : {}), verdict, checks, summary: summarise(verdict, checks) };
}

/** What a lifecycle-ready branch reads as in the window once the evidence is in. */
export function readyLabel(r: Pick<RecordReadiness, 'verdict' | 'summary'>): string {
  if (r.verdict === 'ready') return 'Ready to merge';
  return r.verdict === 'unverified' ? `Idle, not verified: ${r.summary.replace(/^Not verified: /, '')}` : `Idle, not ready: ${r.summary.replace(/^Not ready: /, '')}`;
}
