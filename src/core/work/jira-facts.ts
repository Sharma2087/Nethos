// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { branchByThread, commitStatus } from '../commit-status';
import type { Attempt } from '../integration/desk';
import { tested } from '../integration/publication';
import { commitId } from '../landing/git';
import { currentObservation, reviewApplies, sameInputs, sameIntegrationInputs } from '../landing/progress';
import type { LandingView } from '../landing/store';
import type { Branch, Project, Session } from '../types';

export interface JiraFact {
  kind: 'commit' | 'included' | 'mr' | 'mr-merged' | 'ci' | 'tests' | 'review';
  text: string;
  fingerprint: string;
}

interface Evidence {
  now: number;
  landing?: LandingView;
  attempts?: readonly Attempt[];
}

/** Collapse overlapping evidence only in the prose. Preserve every
 * fingerprint so a later, partial observation cannot repeat a milestone. */
export function jiraComment(facts: readonly JiraFact[]) {
  const mr = facts.find(f => f.kind === 'mr');
  const ci = facts.find(f => f.kind === 'ci');
  return facts.flatMap(f => {
    if (f.kind === 'commit' && facts.some(x => ['mr','ci','tests','review'].includes(x.kind))) return [];
    if (mr && ci && f.kind === 'ci') return [];
    if (mr && ci && f.kind === 'mr') return [mr.text + ' The pipeline passed for this commit.'];
    return [f.text];
  }).join('\n');
}

const valid = (sha?: string): sha is string => !!sha && commitId.test(sha) && !/^0+$/.test(sha);
const short = (sha: string) => sha.slice(0, 12);

/** No free text crosses the Jira boundary. A thread identifies a branch, never a test result
 * or a workflow transition. Callers recheck both local refs before acting on a snapshot. */
export function jiraFacts(project: Project, session: Session, branch: Branch, evidence?: Evidence): JiraFact[] {
  const b = branchByThread(project)(session);
  if (!b || b.name !== branch.name || b.name === project.baseBranch || b.state === 'unavailable' ||
      !valid(b.head) || b.head !== branch.head || session.kind !== 'main' || session.tracking === 'stopped' ||
      !project.sessionIds.includes(session.id)) return [];
  if (session.worktreePath && project.worktrees.find(w => w.path === session.worktreePath)?.head !== b.head) return [];
  const status = commitStatus(project, b);
  if (!valid(status.targetHead) || status.kind === 'unknown' || status.kind === 'empty') return [];
  const facts: JiraFact[] = [];
  const tip = short(b.head);
  function add(kind: JiraFact['kind'], text: string, ...ids: (string | number)[]) {
    // A rescan, another session on the branch, or unrelated changes on the target are not new events.
    const key = [project.id, project.baseBranch, branch.name, branch.head, kind, ...ids];
    facts.push({ kind, text, fingerprint: createHash('sha256').update(JSON.stringify(key)).digest('hex') });
  }
  if (status.included) {
    const via = valid(status.merge) ? ' through merge ' + short(status.merge) : '';
    add('included', 'Local target history contains commit ' + tip + via + '.');
  } else if (b.head !== status.targetHead) {
    add('commit', 'Local branch tip is commit ' + tip + '.');
  }
  if (!evidence || !Number.isSafeInteger(evidence.now)) return facts;
  const { now, landing, attempts = [] } = evidence;
  const recent = (at: number) => Number.isSafeInteger(at) && at <= now && now - at <= 300_000;

  // "Verified" alone is insufficient. Require both source and combined receipts on this exact pair.
  const attempt = attempts.find(a => recent(a.updated) && a.expires > now &&
    [a.pair.left, a.pair.right].some(side => side.branch === b.name && side.head === b.head) &&
    a.pair.left.branch !== a.pair.right.branch && valid(a.pair.left.head) && valid(a.pair.right.head) &&
    valid(a.candidate?.sha) && sameIntegrationInputs(project, a) && tested(a));
  if (attempt?.candidate) {
    const sha = attempt.candidate.sha;
    add('tests', 'Selected tests passed on both source commits, including ' + tip +
      ', and on integration candidate ' + short(sha) + '.', sha);
  }

  const o = landing?.observed;
  if (!landing || landing.error || !o || !recent(o.at) || !sameInputs(project, o) ||
      !currentObservation(o, landing.policy, now) || landing.policy.base !== project.baseBranch ||
      !landing.policy.order.includes(b.name)) return facts;
  const rows = o.rows.filter(r => r.branch === b.name);
  if (rows.length !== 1 || rows[0].head !== b.head) return facts;
  const { review, checks, links, policy } = landing;
  if (review && recent(review.at) && reviewApplies(o, checks ?? [], review)) {
    add('review', 'A merge order review was recorded for commit ' + tip + '.', o.baseHead);
  }

  // readRequest verifies the source project, target, branch, request ID and pipeline SHA.
  // Cached remote-tracking refs or a successful agent turn cannot establish these facts.
  const forge = o.forge;
  if (!forge?.projectId || !Number.isSafeInteger(forge.projectId) || forge.projectId <= 0 ||
      !policy.forge || o.facts['GitLab project'] !== policy.forge || !landing.targets.includes(policy.forge) ||
      !links || links.forge !== policy.forge || links.base !== o.base) return facts;
  const gates = forge.gates.filter(g => g.branch === b.name);
  const requests = links.requests.filter(r => r.branch === b.name);
  const gate = gates[0];
  const id = gate?.request;
  if (gates.length !== 1 || gate.issue || gate.head !== b.head || !id || !Number.isSafeInteger(id) || id <= 0 ||
      gate.url !== policy.forge + '/-/merge_requests/' + id || requests.length !== 1 ||
      requests[0].projectId !== forge.projectId || requests[0].head !== b.head || requests[0].request !== id) return facts;
  const mr = 'GitLab MR !' + id;
  const identity = [policy.forge, forge.projectId, id];
  if (gate.state === 'merged' && valid(gate.mergedSha) && rows[0].landed && rows[0].landedRevision === gate.mergedSha) {
    add('mr-merged', mr + ' merged as ' + short(gate.mergedSha) + '.', ...identity, gate.mergedSha);
  } else if (gate.state === 'opened' && !gate.mergedSha && !rows[0].landedRevision) {
    const state = gate.draft || gate.mergeStatus === 'draft_status' ? 'a draft' : 'open';
    add('mr', mr + ' is ' + state + ' at commit ' + tip + '.', ...identity, state);
    if (gate.source === 'success') add('ci', mr + ' pipeline passed for commit ' + tip + '.', ...identity);
  }
  return facts;
}
