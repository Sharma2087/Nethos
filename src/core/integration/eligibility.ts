// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { localHeads } from '../landing/git';
import { BRANCH_CHECK, type LoopPolicy } from '../loops/preview';
import { linkedReviewThreads, verifyPair, type ConflictPair } from '../record/conflict-review';
import { gatherReview, type ReviewContext } from '../record/merge-review';
import { readRecord } from '../record/store';
import type { RecordReport } from '../record/schema';
import type { Project, Snapshot } from '../types';
import { git } from '../util';

export const sides = ['left', 'right'] as const;
export type Side = (typeof sides)[number];
export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export interface Owner {
  id: string;
  tool: string;
  title: string;
  updated: number;
  state: string;
  report?: { summary: string; checks: string[]; open: string[] };
}
export interface Eligibility {
  base: string;
  baseHead: string;
  owners: Record<Side, Owner[]>;
  blockers: string[];
  needsConfirmation: Side[];
  suggested: Record<Side, string>;
  check: string;
  guard: string;
}

export function eligibility(
  snapshot: Snapshot,
  project: Project,
  pair: ConflictPair,
  policy: LoopPolicy,
  reports: RecordReport[],
  now = Date.now(),
): Eligibility {
  const blockers = new Set<string>(),
    needsConfirmation: Side[] = [];
  const base = project.baseBranch,
    baseHead = project.branches.find((b) => b.name === base)?.head ?? '';
  if (!baseHead) blockers.add('Set a local integration base first.');
  if (!Number.isFinite(snapshot.generatedAt) || now - snapshot.generatedAt > 180_000)
    blockers.add('The project scan expired. Rescan the project.');
  const owners: Eligibility['owners'] = { left: [], right: [] };
  const suggested = { left: '', right: '' };
  for (const side of sides) {
    const tip = pair[side],
      branch = project.branches.find((b) => b.name === tip.branch);
    if (
      !branch ||
      branch.head !== tip.head ||
      branch.detached ||
      branch.isBase ||
      branch.state === 'closed' ||
      branch.state === 'merged'
    ) {
      blockers.add('Select two open feature branches at their current commits.');
      continue;
    }
    if (branch.dirty) blockers.add('Finish or set aside the uncommitted edits on ' + tip.branch + '.');
    const linked = linkedReviewThreads(project, snapshot.sessions, tip);
    if (!linked.length) blockers.add('No source thread is linked to ' + tip.branch + '. Review the commits manually or watch for changes.');
    if (linked.length > 4) blockers.add(tip.branch + ' exceeds the four-thread review limit.');
    const memberIds = new Set(branch.sessionIds);
    const members = snapshot.sessions.filter((s) => memberIds.has(s.id));
    if (
      memberIds.size !== branch.sessionIds.length ||
      members.length !== memberIds.size ||
      members.some((s) => s.kind === 'main' && !linked.includes(s))
    )
      blockers.add('Check ambiguous thread links on ' + tip.branch + '.');
    if (
      members.some(
        (s) =>
          s.live ||
          s.busy ||
          s.meta?.unfinishedRun ||
          ['working', 'needs-you', 'self-waiting'].includes(s.status?.status ?? ''),
      )
    )
      blockers.add('Wait for all work and questions on ' + tip.branch + ' to finish.');
    for (const s of linked) {
      const source = snapshot.sources.find((r) => r.tool === s.tool);
      const state = s.status;
      if (
        !source?.ok ||
        source.disabled ||
        source.degraded?.length ||
        state?.strength === 'stale' ||
        state?.disagreement ||
        !state ||
        !Number.isFinite(state.seenAt) ||
        now - state.seenAt > 180_000
      )
        blockers.add('Refresh the ' + s.tool + ' reader for ' + tip.branch + '.');
      if (state?.status !== 'handed-back')
        blockers.add(tip.branch + ' needs a completed turn from ' + s.title + '.');
      const latest = reports.findLast((r) => r.thread === s.id && r.branch === tip.branch);
      const record = latest?.verified && latest.head === tip.head ? latest : undefined;
      if (latest?.open.length || latest?.checks.some((c) => c.result === 'fail'))
        blockers.add('Resolve the open report or failed checks on ' + tip.branch + '.');
      if (
        !record ||
        record.at < s.updatedAt ||
        !record.checks.length ||
        record.checks.some((c) => c.result !== 'pass')
      ) {
        if (!needsConfirmation.includes(side)) needsConfirmation.push(side);
      }
      owners[side].push({
        id: s.id,
        tool: s.tool,
        title: s.title,
        updated: s.updatedAt,
        state: state?.status ?? 'unknown',
        report: record && {
          summary: record.summary,
          checks: record.checks.map((c) => c.command + ' · ' + c.result),
          open: record.open,
        },
      });
    }
    const enrollment = policy.threads.find((t) => t.branch === tip.branch && linked.some((s) => s.id === t.id));
    const scope = policy.scopes.find(
      (scope) =>
        scope.label.startsWith(tip.branch + ' · ') || (enrollment?.feature && scope.label === enrollment.feature),
    );
    suggested[side] = (scope?.goal || linked[0]?.firstPrompt || owners[side][0]?.report?.summary || '').slice(
      0,
      500,
    );
  }
  const enrolled = sides.every((s) =>
    owners[s].some((o) => policy.threads.some((t) => t.id === o.id && t.branch === pair[s].branch)),
  );
  const check = enrolled
    ? [policy.goal, policy.check !== BRANCH_CHECK && policy.check].filter(Boolean).join(' · ').slice(0, 500)
    : '';
  const data = { base, baseHead, owners, blockers: [...blockers], needsConfirmation, suggested, check };
  return { ...data, guard: digest([pair, data, policy.revision, project.commonDir]) };
}

export class ChangedInputs extends Error {}
export interface Inspection {
  facts: ReviewContext;
  gate: Eligibility;
  project: Project;
}
// Keep at most one review packet per active watch, in memory only. Always
// reread local refs, working copies, completion reports and ownership first.
export interface WatchCache { key?: string; facts?: ReviewContext }
export async function inspect(snap: Snapshot, pair: ConflictPair, policy: LoopPolicy, cache?: WatchCache): Promise<Inspection> {
  const project = snap.projects.find((p) => p.id === pair.project);
  if (!project || snap.projects.some((p) => p !== project && p.slug === project.slug))
    throw new ChangedInputs('Reopen this comparison in a unique project.');
  await verifyPair(project, pair);
  const gate = eligibility(snap, project, pair, policy, readRecord<RecordReport>(project.slug, 'reports'));
  const live = await localHeads(project);
  if (live.get(gate.base) !== gate.baseHead)
    throw new ChangedInputs('The integration base moved. Rescan the project.');
  const stamps = [];
  for (const side of sides) {
    const tip = pair[side],
      b = project.branches.find((b) => b.name === tip.branch)!;
    for (const cwd of b.worktrees) {
      const current = await git(cwd, ['symbolic-ref', '--short', 'HEAD']);
      const edits = await git(cwd, [
        '-c',
        'core.fsmonitor=false',
        'status',
        '--porcelain',
        '--untracked-files=normal',
      ]);
      if (current.code || current.stdout.trim() !== tip.branch || edits.code || edits.stdout)
        gate.blockers.push('Check the working copy of ' + tip.branch + '.');
    }
    if (
      (await git(project.root, ['--no-replace-objects', 'merge-base', '--is-ancestor', gate.baseHead, tip.head]))
        .code
    )
      gate.blockers.push('Update ' + tip.branch + ' to include the current base before automatic integration.');
    for (const owner of gate.owners[side]) {
      const file = snap.sessions.find((s) => s.id === owner.id)?.transcriptPath;
      const info = file ? await stat(file).catch(() => undefined) : undefined;
      if (file && (!info || info.mtimeMs > snap.generatedAt + 1000))
        gate.blockers.push('Rescan to confirm the most recent activity on ' + tip.branch + '.');
      stamps.push([owner.id, info?.mtimeMs, info?.size]);
    }
  }
  const key = cache && digest([gate.guard, gate.blockers, stamps, project.root,
    snap.sessions.filter(s => sides.some(side => gate.owners[side].some(o => o.id === s.id)))
      .map(s => [s.id, s.transcriptPath, s.firstPrompt, s.cwd, s.closed])]);
  const facts = cache?.key === key && cache?.facts ? cache.facts : await gatherReview(project, pair, snap.sessions);
  await verifyPair(project, pair);
  if ((await localHeads(project)).get(gate.base) !== gate.baseHead)
    throw new ChangedInputs('The integration base moved during review.');
  if (cache && facts.git !== 'unknown' && !facts.limits.length) Object.assign(cache, { key, facts });
  if (facts.git === 'unknown' || facts.limits.length || !facts.base || facts.dirty.length)
    gate.blockers.push('The review covers only part of the change. Inspect the remaining files in the comparison.');
  if (facts.files.some((f) => f.pinnedDigest))
    gate.blockers.push('Reconcile generated inputs and verify the digest manually.');
  if (facts.base && facts.base !== gate.baseHead)
    gate.blockers.push('The two branches share work beyond the selected base. Review that shared work first.');
  for (const side of sides)
    if (
      gate.owners[side].some(
        (owner) => !facts.sources.some((s) => s.kind === 'thread' && s.side === side && s.threadId === owner.id),
      )
    )
      gate.blockers.push('Rescan to find the original thread for ' + pair[side].branch + ' or review the commits manually.');
  for (const side of sides)
    if (
      gate.owners[side].some(
        (owner) =>
          !owner.report &&
          !facts.sources.some(
            (s) => s.kind === 'thread' && s.side === side && s.threadId === owner.id && s.hasReply,
          ),
      )
    )
      gate.blockers.push('A completion reply or report is missing for ' + pair[side].branch + '.');
  gate.guard = digest([gate.guard, facts.fingerprint, gate.blockers, stamps]);
  return { facts, gate, project };
}
