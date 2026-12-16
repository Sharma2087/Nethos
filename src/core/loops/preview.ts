// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project, SourceHealth } from '../types';
import type { ThreadView } from '../coord/types';

export const BRANCH_CHECK = 'Nethos verifies the branch is ready for review at its current commit.';
export const REVIEW_LIMIT = 4;

export interface LoopRule {
  scope?: string;
  question: string;
  answer: string;
}
export interface LoopScope {
  key: string;
  label: string;
  goal: string;
}
export interface Enrollment {
  id: string;
  title: string;
  tool: string;
  cwd: string;
  branch: string;
  feature: string;
}
export interface LoopReference {
  id: string;
  label: string;
  source: string;
  revision: string;
  doc?: string;
  detail?: string;
  /** Present for a note an engineer wrote in this workflow. Times are set by the server. */
  note?: { version: number; createdAt: number; updatedAt: number };
}
export const MEETING_NOTE_LIMITS = { count: 8, title: 100, text: 1800 } as const;
export interface MeetingNoteDraft {
  id?: string;
  title: string;
  text: string;
}
export interface LoopPolicy {
  reviewer?: import('../record/merge-review').ReviewProvider;
  project: string;
  revision: number;
  preview: boolean;
  keepAwake?: boolean;
  until?: number;
  goal: string;
  check: string;
  threads: Enrollment[];
  rules: LoopRule[];
  scopes: LoopScope[];
  references: LoopReference[];
}
export interface LoopDecision {
  id: string;
  title: string;
  tool: string;
  state: 'needs' | 'watching' | 'finished';
  label: string;
  reason: string;
  observedAt?: number;
  question?: string;
  candidate?: string;
  evidenceHead?: string;
  goal?: string;
}
export interface LoopHistory {
  threadId?: string;
  at: number;
  revision: number;
  title: string;
  detail: string;
}
export interface LoopHandoffGuard {kind:'handoff'; project:string; revision:number; source:string; destination:string; head:string}
export type LoopDraftGuard = LoopReplyGuard | LoopHandoffGuard | {
  kind:'conflict'; project:string; pair:import('../record/conflict-review').ConflictPair; side:'left'|'right'; thread:string;
};
export interface LoopReplyGuard { kind?: 'reply'; thread: string; project: string; revision: number; observedAt: number; question: string }
export interface LoopView {
  decisionReviews?: import('./decision-review').DecisionRecord[];
  window?: import('./summary').ReviewWindow;
  policy: LoopPolicy;
  rows: LoopDecision[];
  history: LoopHistory[];
}
export interface LoopDraft {
  /** When a pinned note answers a review, bind the edit to that observed decision. */
  answerReviewKey?: string;
  reviewer?: import('../record/merge-review').ReviewProvider | null;
  revision: number;
  preview: boolean;
  keepAwake?: boolean;
  until?: number;
  goal: string;
  check: string;
  ids: string[];
  rules: LoopRule[];
  scopes: LoopScope[];
  referenceIds: string[];
  /** Omitted by older clients. An empty array explicitly removes all meeting notes. */
  meetingNotes?: MeetingNoteDraft[];
  /** Explicitly reviewed replacements for an existing thread's saved scope. */
  scopeUpdates?: Enrollment[];
  /** Scope reviewed for each newly selected thread. Older clients supply only ids. */
  newSelections?: Enrollment[];
}
export function emptyLoop(project: string): LoopPolicy {
  return { project, revision: 0, preview: false, goal: '', check: '', threads: [], rules: [], scopes: [], references: [] };
}
export function enroll(project: Project, thread: ThreadView): Enrollment {
  const branches = project.branches.filter((b) => b.sessionIds.includes(thread.id));
  return {
    id: thread.id,
    title: thread.title,
    tool: thread.tool,
    cwd: thread.cwd,
    branch: branches.length === 1 && branches[0].worktrees.includes(thread.cwd) ? branches[0].name : '',
    feature: thread.feature?.id || '',
  };
}
export function scopeChoices(threads: Enrollment[]): LoopScope[] {
  const scopes = new Map<string, LoopScope>();
  for (const t of threads) {
    const entries = [];
    if (t.branch && t.cwd) entries.push({ key: JSON.stringify(['branch', t.cwd, t.branch]), label: t.branch + ' · ' + t.cwd });
    if (t.feature) entries.push({ key: JSON.stringify(['feature', t.feature]), label: t.feature });
    for (const option of entries) scopes.set(option.key, { ...option, goal: '' });
  }
  return [...scopes.values()];
}

export function sameEnrollmentScope(a: Enrollment, b: Enrollment): boolean {
  return a.id === b.id && a.tool === b.tool && a.cwd === b.cwd && a.branch === b.branch && a.feature === b.feature;
}

/** A moved thread must still be identifiable in a complete scan of this project. */
export function canUpdateScope(project: Project, prior: Enrollment, current: Enrollment, sources: SourceHealth[]): boolean {
  const source = sources.find(s => s.tool === current.tool);
  if (!source?.ok || source.degraded?.length || prior.id !== current.id || prior.tool !== current.tool ||
      !project.sessionIds.includes(current.id) || sameEnrollmentScope(prior, current)) return false;
  const branches = project.branches.filter(branch => branch.sessionIds.includes(current.id));
  if (!branches.length) return !prior.branch && !current.branch && !!current.cwd && prior.cwd === current.cwd;
  return branches.length === 1 && branches[0].name === current.branch && branches[0].worktrees.includes(current.cwd);
}

/** Preview is a projection of observed evidence. It has no transport or agent dependencies. */
export function decideLoop(policy: LoopPolicy, project: Project, threads: ThreadView[], health: SourceHealth[]): LoopDecision[] {
  if (!policy.preview) return [];
  const observed = new Map(threads.map((t) => [t.id, t]));
  return policy.threads.map((saved) => {
    const result: LoopDecision = {
      id: saved.id,
      title: saved.title,
      tool: saved.tool,
      state: 'needs',
      label: 'Scope changed',
      reason: 'Review the thread’s project and checkout before continuing.',
    };
    const t = observed.get(saved.id);
    if (!t || !project.sessionIds.includes(t.id))
      return { ...result, label: 'Outside current scan', reason: 'The selected thread is missing from this project snapshot.' };
    if (project.branches.filter((b) => b.sessionIds.includes(t.id)).length > 1)
      return { ...result, label: 'Ambiguous branch', reason: 'More than one branch claims this thread.' };
    const current = enroll(project, t);
    if (!sameEnrollmentScope(saved, current)) return result;
    const source = health.find((s) => s.tool === t.tool);
    result.observedAt = t.updatedAt;
    if (!source?.ok || source.degraded?.length)
      return {
        ...result,
        label: source?.ok ? 'Partial scan' : 'Source unavailable',
        question: t.question?.text?.slice(0, 2000),
        reason: source?.degraded?.length
          ? 'Last observed thread. Provider data missing: ' + source.degraded.join(', ') + '.'
          : 'A complete provider scan is needed to evaluate this thread.',
      };
    if (t.requestClosed) return { ...result, state: 'watching', label: 'Out of review',
      reason: 'This request is closed in Nethos. Monitoring continues for the next turn.' };
    if (t.awaitingReceipt || t.status?.strength==='stale' || t.status?.status==='unknown')
      return {...result,label:'Check in tool',reason:'Confirm the latest thread state before another review.'};
    const keys = scopeChoices([current]).map((s) => s.key);
    result.goal = [policy.goal, ...policy.scopes.filter((s) => keys.includes(s.key)).map((s) => s.goal)].join('\n');
    result.title = t.title;
    if (t.waiting || t.phase === 'approval') return { ...result, label: 'Needs your approval', reason: 'Review the pending request in the coding tool.' };
    if (t.phase === 'asked') {
      const question =
        t.question?.text ||
        t.reply
          ?.trim()
          .split(/\n\s*\n/)
          .at(-1);
      const matches = policy.rules.filter((r) => r.question === question && (!r.scope || keys.includes(r.scope)));
      const scoped = matches.filter((r) => r.scope);
      const effective = scoped.length ? scoped : matches;
      if (new Set(effective.map((r) => r.answer)).size > 1)
        return { ...result, label: 'Conflicting rules', question, reason: 'The enrolled feature and checkout specify different answers.' };
      const rule = effective[0];
      const candidate = rule && (!t.question?.options?.length || t.question.options.includes(rule.answer)) ? rule.answer : undefined;
      return {
        ...result,
        label: candidate ? 'Suggested reply' : 'Question for you',
        question: question?.slice(0, 2000),
        candidate,
        reason: candidate
          ? 'Exact match to a saved answer rule. Review the last observed question in its thread.'
          : 'The last observed question needs a decision.',
      };
    }
    if (t.phase === 'stopped') return { ...result, label: 'Stopped', reason: 'Open the thread to review the interruption.' };
    const branch = project.branches.find((b) => b.name === current.branch && b.sessionIds.includes(t.id) && b.worktrees.includes(t.cwd));
    if (t.phase === 'finished' && policy.check === BRANCH_CHECK && branch?.head && branch.evidence?.verdict === 'ready') {
      return { ...result, state: 'finished', label: 'Ready for review', evidenceHead: branch.head, reason: 'Work Record · ' + branch.evidence.summary + ' · ' + branch.head.slice(0, 12) };
    }
    if (t.phase === 'finished')
      return { ...result, state: 'finished', label: 'Turn finished', reason: 'Check the result against your completion criterion.' };
    return {
      ...result,
      state: 'watching',
      label: t.phase === 'working' ? 'Last observed working' : 'Quiet',
      reason: t.phase === 'working' ? 'The provider owns this turn. Nethos is observing.' : 'Waiting for a new observation.',
    };
  });
}

/** Only catalog existing project metadata. References are labels pinned to the observed revision. */
export function loopReferences(project: Project, work: import('../work').WorkView): LoopReference[] {
  const refs = new Map<string, LoopReference>();
  const head = project.branches.find((b) => b.name === project.baseBranch)?.head;
  for (const f of work.features) {
    const tracker = work.trackers.find((t) => t.id === f.tracker);
    const readAt = tracker?.fetchedAt ?? (f.tracker === 'plan' ? work.generatedAt : undefined);
    const id = JSON.stringify(['feature', f.tracker, f.id, readAt]);
    if (readAt)
      refs.set(id, {
        id,
        label: f.key + ' · ' + f.title,
        source: f.tracker,
        revision: new Date(readAt).toISOString(),
        detail:
          f.counts.done +
          ' done · ' +
          f.counts.remaining +
          ' remaining' +
          (f.scopeComplete === false || tracker?.complete === false || tracker?.error ? ' · partial tracker scope' : ''),
      });
    if (head)
      for (const doc of [f.doc, ...(f.related ?? []).map((d) => d.path)]) {
        if (!doc) continue;
        const id = JSON.stringify(['doc', doc, head]);
        refs.set(id, { id, label: doc, source: project.baseBranch, revision: head, doc });
      }
  }
  return [...refs.values()];
}
