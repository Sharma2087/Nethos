// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Branch, Project, Session, Signal } from './types';
import { workingAt } from './status';
import { commitsIncluded, localTargetHead } from './commit-status';
import type { Settings } from './settings';
import type { RecordOverlap } from './record/schema';
import { conflictFileLabel } from './record/schema';
import { DAY, HOUR, tildify } from './util';

export interface RuleContext {
  project: Project;
  sessions: Map<string, Session>;
  settings: Settings;
  now: number;
  /** Branches changing the same files, as the record last worked them out. */
  overlaps?: RecordOverlap[];
}

/**
 * A drift rule inspects one project and returns signals.
 * Add a rule by writing a function and listing it in RULES.
 */
export interface DriftRule {
  id: string;
  label: string;
  run(ctx: RuleContext): Signal[];
}

const toolList = (ss: Session[]) => {
  const n = new Map<string, number>();
  for (const s of ss) n.set(s.tool, (n.get(s.tool) ?? 0) + 1);
  return [...n].map(([t, c]) => `${t} ×${c}`).join(', ');
};

const mainSessions = (b: Branch, ctx: RuleContext) =>
  b.sessionIds.map((id) => ctx.sessions.get(id)!).filter((s) => s && s.kind === 'main');

const sharedBranch: DriftRule = {
  id: 'shared-branch',
  label: 'Several sessions on one branch',
  run(ctx) {
    const out: Signal[] = [];
    for (const b of ctx.project.branches) {
      const hot = mainSessions(b, ctx).filter((s) => !s.closed && (s.live ||
        (ctx.now - s.updatedAt < 24 * HOUR && (!s.reportedBranch || s.reportedBranch === b.name || workingAt(s.status,ctx.now)))));
      if (hot.length < 2) continue;
      // Sessions in different worktrees on one branch can't both commit cleanly.
      const places = new Set(hot.map((s) => s.worktreePath ?? s.cwd));
      const tools = new Set(hot.map((s) => s.tool));
      const severity = tools.size > 1 || places.size > 1 || b.isBase ? 'risk' : 'warn';
      out.push({
        id: `shared-branch:${b.name}`,
        rule: this.id,
        severity,
        title: `${hot.length} sessions active on ${b.name}`,
        detail: `${toolList(hot)} in the last 24h${places.size > 1 ? ` across ${places.size} checkouts` : ' in one checkout'}${b.isBase ? '. This is the base branch, so their edits land directly on it.' : '.'}`,
        branch: b.name,
        sessionIds: hot.map((s) => s.id),
      });
    }
    return out;
  },
};

const behindBase: DriftRule = {
  id: 'behind-base',
  label: 'Active branch far behind base',
  run(ctx) {
    const limit = ctx.settings.drift.behindBaseWarn;
    const target = localTargetHead(ctx.project);
    if (!target) return [];
    return ctx.project.branches
      .filter((b) => !b.isBase && b.exists && b.head && b.state !== 'closed' &&
        (b.activity === 'live' || b.activity === 'active') && b.behind !== undefined && b.behind > 0 && b.behind >= limit &&
        (b.dirty > 0 || !commitsIncluded(b, target)))
      .map((b) => ({
        id: `behind-base:${b.name}`,
        rule: this.id,
        severity: (b.behind ?? 0) >= limit * 4 ? 'risk' : 'warn',
        title: `${b.name} is ${b.behind} ${b.behind === 1 ? 'commit' : 'commits'} behind ${ctx.project.baseBranch}`,
        detail: commitsIncluded(b, target)
          ? 'All commits are in the target. Review the uncommitted changes before updating this checkout.'
          : `${b.ahead === undefined ? 'Local commit count unavailable.' : b.ahead + (b.ahead === 1 ? ' commit outside the target.' : ' commits outside the target.')} Compare the changes before updating.`,
        branch: b.name,
      }));
  },
};

const staleDirty: DriftRule = {
  id: 'stale-dirty',
  label: 'Uncommitted work with no recent session',
  run(ctx) {
    const out: Signal[] = [];
    const cutoff = ctx.now - ctx.settings.drift.staleDirtyDays * DAY;
    for (const w of ctx.project.worktrees) {
      const st = w.status;
      if (!st || w.owner === 'scratch') continue;
      const changes = st.staged + st.unstaged + st.untracked + st.conflicted;
      if (!changes) continue;
      const lastTouch = Math.max(
        0,
        ...ctx.project.sessionIds.map((id) => ctx.sessions.get(id)!).filter((s) => s?.worktreePath === w.path).map((s) => s.updatedAt),
      );
      if (lastTouch >= cutoff) continue;
      out.push({
        id: `stale-dirty:${w.path}`,
        rule: this.id,
        severity: w.detached ? 'risk' : 'warn',
        title: `${changes} uncommitted change${changes === 1 ? '' : 's'} sitting in ${w.branch ?? 'a detached checkout'}`,
        detail: `${tildify(w.path)} has had no session for over ${ctx.settings.drift.staleDirtyDays} days. Commit, stash, or discard it before it's forgotten.`,
        branch: w.branch,
        worktree: w.path,
      });
    }
    return out;
  },
};

const branchMoved: DriftRule = {
  id: 'branch-moved',
  label: 'Session started on a different branch',
  run(ctx) {
    const out: Signal[] = [];
    for (const id of ctx.project.sessionIds) {
      const s = ctx.sessions.get(id);
      if (!s || s.kind !== 'main' || !s.reportedBranch || !s.branch || s.reportedBranch === s.branch) continue;
      if (!(s.live || ctx.now - s.updatedAt < 24 * HOUR)) continue;
      out.push({
        id: `branch-moved:${s.id}`,
        rule: this.id,
        severity: 'warn',
        title: `“${s.title}” was on ${s.reportedBranch}, checkout is now on ${s.branch}`,
        detail: `The ${s.tool} session last recorded ${s.reportedBranch}, but ${tildify(s.worktreePath ?? s.cwd)} has since switched. Its next edits will land on ${s.branch}.`,
        branch: s.branch,
        sessionIds: [s.id],
      });
    }
    return out;
  },
};

const missingCheckout: DriftRule = {
  id: 'missing-checkout',
  label: 'Active session whose folder is gone',
  run(ctx) {
    return ctx.project.sessionIds
      .map((id) => ctx.sessions.get(id)!)
      .filter((s) => s && s.kind === 'main' && s.meta?.cwdMissing && ctx.now - s.updatedAt < 3 * DAY)
      .map((s) => ({
        id: `missing-checkout:${s.id}`,
        rule: 'missing-checkout',
        severity: 'warn' as const,
        title: `Folder for “${s.title}” no longer exists`,
        detail: `${tildify(s.cwd)} was removed. Anything not committed there is gone; check the ${s.reportedBranch ?? 'branch'} for what landed.`,
        branch: s.branch,
        sessionIds: [s.id],
      }));
  },
};

const mergedLeftover: DriftRule = {
  id: 'merged-leftover',
  label: 'Included branch still checked out',
  run(ctx) {
    const target = localTargetHead(ctx.project);
    return ctx.project.branches
      .filter(
        (b) =>
          commitsIncluded(b, target) &&
          !b.dirty && !b.needsYou && !b.openTools?.length && b.state !== 'closed' &&
          (b.behind ?? 0) > 0 &&
          b.activity !== 'live' &&
          b.activity !== 'active' &&
          b.worktrees.some((p) => {
            const w = ctx.project.worktrees.find((x) => x.path === p);
            return w?.exists && !w.isMain && w.owner !== 'scratch' && w.branch === b.name && w.head === b.head &&
              w.status && !(w.status.staged + w.status.unstaged + w.status.untracked + w.status.conflicted);
          }),
      )
      .map((b) => ({
        id: `merged-leftover:${b.name}`,
        rule: this.id,
        severity: 'info' as const,
        title: `${b.name} has nothing left to merge`,
        detail: `Every commit is in ${ctx.project.baseBranch}. Review this checkout in Branches → Clean up.`,
        branch: b.name,
      }));
  },
};

const unpushed: DriftRule = {
  id: 'unpushed',
  label: 'Idle branch with unpushed commits',
  run(ctx) {
    const out: Signal[] = [];
    for (const b of ctx.project.branches) {
      if (b.isBase || b.activity === 'live' || b.activity === 'active' || !b.exists) continue;
      if (ctx.now - b.lastActivityAt > ctx.settings.windowDays * DAY) continue;
      const w = b.worktrees.map((p) => ctx.project.worktrees.find((x) => x.path === p)).find((x) => x?.status);
      const ahead = w?.status?.aheadUpstream;
      if (!b.upstream && (b.ahead ?? 0) > 0) {
        out.push({
          id: `unpushed:${b.name}`,
          rule: this.id,
          severity: 'info',
          title: `${b.name} has ${b.ahead} commit${b.ahead === 1 ? '' : 's'} beyond the target and no upstream`,
          detail: 'Check the remote for a matching branch before publishing. No upstream is configured for comparison.',
          branch: b.name,
        });
      } else if (ahead && ahead > 0) {
        out.push({
          id: `unpushed:${b.name}`,
          rule: this.id,
          severity: 'info',
          title: `${b.name} is ${ahead} commit${ahead === 1 ? '' : 's'} ahead of ${b.upstream}`,
          detail: 'These commits are absent from the last fetched upstream. Fetch again before deciding whether to push.',
          branch: b.name,
        });
      }
    }
    return out;
  },
};

const files_ = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const who = (side: RecordOverlap['a']) => (side.tools.length ? `${side.branch} (${side.tools.join(', ')})` : side.branch);

/** Two pieces of open work touching the same files. A real conflict, or both editing a file at once, is a risk; the rest is worth knowing. */
const overlap: DriftRule = {
  id: 'overlap',
  label: 'Branches changing the same files',
  run(ctx) {
    const out: Signal[] = [];
    let quiet = 0;
    for (const o of ctx.overlaps ?? []) {
      const loud = o.severity === 'conflict' || o.severity === 'both-editing';
      // The loud ones are all shown; of the rest, the ten that share the most.
      if (!loud && ++quiet > 10) continue;
      const names = o.files.slice(0, 3).map((f) => f.path).join(', ') + (o.fileCount > 3 ? ', …' : '');
      const conflicting = conflictFileLabel(o);
      const title =
        o.severity === 'conflict'
          ? `${o.a.branch} and ${o.b.branch} conflict ${conflicting ? 'in ' + conflicting : 'on merge'}`
          : o.severity === 'both-editing'
            ? `${o.a.branch} and ${o.b.branch} are both editing ${o.fileCount === 1 ? o.files[0].path : files_(o.fileCount)}`
            : o.severity === 'same-files'
              ? `${o.a.branch} and ${o.b.branch} change the same ${files_(o.fileCount)}`
              : `An agent plans to change ${files_(o.fileCount)} that ${o.a.branch} and ${o.b.branch} share`;
      const paths = o.conflictFiles.slice(0, 3).join(', ') + (o.conflictFiles.length > 3 ? ', …' : '');
      const merge = o.merge === 'conflict' ? (paths ? `Merging them conflicts in ${paths}.` : 'The committed tips conflict on merge.') : o.merge === 'clean' ? 'They merge cleanly today.' : 'Merge result unavailable.';
      out.push({
        id: `overlap:${[o.a.branch, o.b.branch].sort().join('|')}`,
        rule: this.id,
        severity: loud ? 'risk' : 'info',
        title,
        detail: `${who(o.a)} and ${who(o.b)}${o.crossTool ? ', different tools' : ''}: ${names}. ${merge}`,
        overlap: o,
        branch: o.a.branch,
        sessionIds: [...o.a.threads, ...o.b.threads],
      });
    }
    return out;
  },
};

export const RULES: DriftRule[] = [sharedBranch, behindBase, branchMoved, staleDirty, missingCheckout, unpushed, mergedLeftover, overlap];

const RANK = { risk: 0, warn: 1, info: 2 } as const;

export function runRules(ctx: RuleContext): Signal[] {
  const out: Signal[] = [];
  for (const r of RULES) {
    try {
      out.push(...r.run(ctx));
    } catch (e) {
      out.push({ id: `rule-error:${r.id}`, rule: r.id, severity: 'info', title: `Rule ${r.id} failed`, detail: String(e) });
    }
  }
  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}
