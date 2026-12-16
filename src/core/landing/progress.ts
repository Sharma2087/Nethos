// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ForgeGate, ForgeObservation } from './gitlab';
import type { LandingRow, Observation, LandingPolicy } from './plan';
import { matchesCheck, pendingCheck, type CombinedCheck } from './combined';
import type { Project } from '../types';
import type { Attempt } from '../integration/desk';

// The saved sequence guides the operator. GitLab alone enforces merge policy.
export function completed(row: LandingRow, forge: ForgeObservation | undefined, waitForCI: boolean) {
  if (!row.landed) return false;
  if (!forge) return true;
  const gate = forge.gates.find((g) => g.branch === row.branch);
  if (forge.issue || !gate || gate.issue) return false;
  // Legacy observations are local evidence only and need a fresh check.
  if (gate.state !== 'merged' || !row.landedRevision) return false;
  return (
    !waitForCI ||
    (!!row.landedRevision &&
      gate.basePipeline?.sha === row.landedRevision &&
      gate.basePipeline.state === 'success')
  );
}

export function requestStatus(g?: ForgeGate) {
  if (!g?.request) return 'Unverified';
  if (g.state === 'merged') return 'Merged';
  if (g.state === 'closed') return 'Closed';
  if (g.state === 'locked') return 'Locked';
  if (g.draft || g.mergeStatus === 'draft_status') return 'Draft';
  switch (g.mergeStatus) {
    case 'conflict':
      return 'Conflict';
    case 'not_approved':
      return 'Needs approval';
    case 'discussions_not_resolved':
      return 'Open discussions';
    case 'merge_request_blocked':
      return 'Dependency blocked';
    case 'need_rebase':
      return 'Rebase needed';
    case 'ci_still_running':
      return 'CI running';
    case 'ci_must_pass':
      return 'CI required';
    case 'checking':
    case 'preparing':
    case 'unchecked':
      return 'Checking';
    case 'mergeable':
      return 'Open';
    default:
      return g.mergeStatus?.replaceAll('_', ' ') || 'Status unknown';
  }
}

export function nextForRequest(row: LandingRow, forge: ForgeObservation, g?: ForgeGate) {
  const name = row.branch;
  if (g?.issue || !g?.request) return name + ' · ' + (g?.issue || 'Check the matching MR in GitLab.');
  const id = '!' + g.request;
  if (g.state === 'merged') {
    if (!row.landedRevision)
      return 'Verify the resulting commit of ' + id + ' on the current base. It is missing from its history.';
    const status = g.basePipeline?.state;
    if (status === 'failed') return 'Inspect the failed base pipeline for ' + id + ' before continuing.';
    if (status === 'running' || status === 'pending' || status === 'created')
      return 'Wait for the base pipeline for ' + id + ' before continuing.';
    return (
      'Verify the base push pipeline for ' +
      id +
      ' (' +
      (status || 'unavailable') +
      '). Review the CI requirement in Edit plan if this project uses a different workflow.'
    );
  }
  if (g.state === 'closed') return id + ' was closed without merging. Reopen it or revise the plan.';
  if (g.state === 'locked') return 'Wait for GitLab to unlock ' + id + ' and recheck its revision.';
  if (g.draft || g.mergeStatus === 'draft_status')
    return 'Finish the work on draft ' + id + ' before requesting review.';
  if (g.mergeStatus === 'conflict') return 'Open the conflict reported by GitLab for ' + name + '.';
  if (g.mergeStatus === 'not_approved') return 'Request the outstanding approvals on ' + id + '.';
  if (g.mergeStatus === 'merge_request_blocked')
    return 'Review the blocking merge requests on ' + id + ' in GitLab.';
  if (g.mergeStatus === 'discussions_not_resolved') return 'Resolve the open discussions on ' + id + '.';
  if (g.mergeStatus === 'need_rebase') return 'Review the requested rebase for ' + id + ' with its owner.';
  if (g.source === 'failed') return 'Inspect the failing source pipeline on ' + name + '.';
  if (forge.queue?.length && g.request !== forge.queue[0])
    return 'GitLab has !' + forge.queue[0] + ' first. Reconcile the train with the planned order.';
  if (g.train?.state === 'failed') return 'Inspect the failed merge-train pipeline for ' + name + '.';
  if (g.train?.state === 'running' || g.train?.state === 'pending')
    return 'Wait for the merge-train pipeline on ' + name + '.';
  if (g.train?.state === 'manual' || g.train?.state === 'blocked')
    return 'Open the manual gate in GitLab for ' + name + '.';
  if (g.mergeStatus === 'ci_still_running' || g.source === 'running' || g.source === 'pending')
    return 'Wait for CI on ' + id + ' and check again.';
  if (g.source === 'manual' || g.source === 'blocked') return 'Review the manual pipeline step for ' + id + ' in GitLab.';
  if (g.source && g.source !== 'success') return 'Check the ' + g.source + ' source pipeline for ' + id + ' before merging.';
  if (g.train && g.train.state !== 'success') return 'Check the ' + g.train.state + ' merge-train pipeline for ' + id + '.';
  if (g.mergeStatus !== 'mergeable') return 'Check ' + id + ' in GitLab · ' + requestStatus(g) + '.';
  if (g.train?.state === 'success')
    return 'Review ' + id + ' and its required approvals in GitLab. Wait for the merge to complete.';
  return 'Review ' + id + ' in GitLab. Verify the combined changes and required approvals before merging.';
}

// A previous trial remains useful evidence, but only for its exact target and both input commits.
export function sameIntegrationInputs(
  project: { id:string; baseBranch:string; branches: Pick<Project['branches'][number], 'name'|'exists'|'head'>[] } | undefined,
  attempt: Pick<Attempt, 'base'|'baseHead'|'pair'>,
) {
  if (!project || project.id !== attempt.pair.project || project.baseBranch !== attempt.base) return false;
  const matches = ({branch, head}: {branch:string; head:string}) =>
    !!head && project.branches.some(b => b.exists && b.name === branch && b.head === head);
  return matches({branch:attempt.base, head:attempt.baseHead}) && matches(attempt.pair.left) && matches(attempt.pair.right);
}

export function sameInputs(project: Project, o: Observation) {
  const refs = new Map(project.branches.filter((b) => b.exists).map((b) => [b.name, b.head]));
  return (
    project.baseBranch === o.base &&
    refs.get(o.base) === o.baseHead &&
    (!o.production || refs.get(o.production) === o.productionHead) &&
    o.rows.every((r) => r.head === refs.get(r.branch))
  );
}

export function currentObservation(o: Observation, policy: LandingPolicy, now: number) {
  if (o.at > now || now - o.at > 600000) return false;
  if (policy.forge !== o.facts?.['GitLab project'] && o.facts?.['GitLab project'] !== undefined) return false;
  if (policy.forge && (!o.forge?.projectId || o.forge.issue || o.forge.targetHead !== o.baseHead)) return false;
  return true;
}

export function savedBase(policy: LandingPolicy, o?: Observation) {
  return policy.base ?? o?.base;
}

export function needsBaseReview(policy: LandingPolicy, o: Observation | undefined, base: string) {
  return !!policy.order.length && (savedBase(policy, o) !== base || policy.order.includes(base));
}

export function threadAdviceExpired(o: Observation, now: number) {
  return o.nextUntil !== undefined && now >= o.nextUntil;
}

// Manual outcomes change the review even when every Git object is unchanged.
// Only a date, step and result belong in the visible comparison.
export function reviewFacts(o: Observation, checks: CombinedCheck[]) {
  const last = checks.find((c) => matchesCheck(o, c));
  return last
    ? {
        ...o.facts,
        'Combined checks': 'Step ' + last.through + ' · ' + last.result + ' · ' + new Date(last.at).toISOString(),
      }
    : o.facts;
}

export function reviewApplies(
  o: Observation,
  checks: CombinedCheck[],
  review?: { key: string; facts: Record<string, string> },
) {
  return (
    review?.key === o.key &&
    !pendingCheck(o, checks) &&
    review.facts['Combined checks'] === reviewFacts(o, checks)['Combined checks']
  );
}

export function withManualFinding(o: Observation, checks: CombinedCheck[]): Observation {
  const pending = pendingCheck(o, checks);
  return pending
    ? {
        ...o,
        focusBranch: undefined,
        nextUntil: undefined,
        next:
          'Review Combined checks through step ' +
          pending.through +
          ' and rerun the disputed example before landing.',
      }
    : o;
}

export function handoff(o: Observation, branch: string) {
  const index = o.rows.findIndex((r) => r.branch === branch);
  if (index < 0) return;
  const row = o.rows[index],
    gate = o.forge?.gates.find((g) => g.branch === branch);
  const current = o.rows.findIndex((r) => r.branch === o.focusBranch);
  const state = gate?.request
    ? 'MR !' +
      gate.request +
      ' · ' +
      requestStatus(gate) +
      (gate.basePipeline ? ' · Base CI ' + gate.basePipeline.state : '')
    : gate?.issue || 'Local Git';
  const wait =
    current >= 0 && current < index && (o.forge ? gate?.state !== 'merged' : !row.landed)
      ? 'Wait for step ' + (current + 1) + ' (' + o.focusBranch + ') before landing this branch. '
      : '';
  return (
    'Step ' +
    (index + 1) +
    ' · ' +
    branch +
    ' → ' +
    o.base +
    ' · ' +
    state +
    '. ' +
    wait +
    (o.forge ? 'Plan guidance only. GitLab controls the merge.' : 'Local rehearsal only.')
  );
}

// Only a complete permutation of numbered steps can become a draft. Provider text
// cannot supply refs, targets, CI policy, credentials, commands or new steps.
export function suggestedSteps(answer:string, count:number) {
  if (count<2 || count>16) return;
  const lines=answer.trim().split(/\r?\n/).filter(line=>/^Suggested steps\b/i.test(line));
  if (lines.length!==1 || !/^Suggested steps +\d{1,2}(?: *→ *\d{1,2})+$/i.test(lines[0])) return;
  const steps=lines[0].slice('Suggested steps'.length).split('→').map(n=>Number(n)-1);
  if (steps.length!==count || new Set(steps).size!==count || steps.some(i=>i<0 || i>=count) ||
    steps.every((v,i)=>v===i)) return;
  return steps;
}

export function requestedOrder(answer:string, ref:{key:string; revision:number; count:number},
  project:Project, view:{observed?:Observation; policy:LandingPolicy; revision:number; error?:string}, now:number) {
  const o=view.observed;
  const indices=suggestedSteps(answer,ref.count);
  if (!indices || !o || view.error || view.revision!==ref.revision || o.key!==ref.key ||
      o.rows.length!==ref.count || !sameInputs(project,o) || needsBaseReview(view.policy,o,project.baseBranch) ||
      !currentObservation(o,view.policy,now) || threadAdviceExpired(o,now) ||
      o.rows.some((r,i)=>view.policy.order[i]!==r.branch || (r.landed && indices[i]!==i))) return;
  return indices.map(i=>o.rows[i].branch);
}
