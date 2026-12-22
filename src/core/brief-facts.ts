// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { CoordEvent, ThreadView } from './coord/types';
import { requestState } from './coord/request-state';
import type { TargetHistory } from './health/history';
import type { LandingView } from './landing/store';
import type { RunEvent, RunLog } from './loops/run-types';
import type { BranchEvidence } from './session-branches';
import type { Project, Session } from './types';
import type { WorkView } from './work';
import { populationOf } from './work/population';

export interface BriefFactsInput {
  project: Project;
  from: number;
  until: number;
  events: CoordEvent[];
  threads: ThreadView[];
  /** A merged branch can leave the watch list while its conversation remains readable. */
  sessions?: Pick<Session,'id'|'tool'|'projectId'|'closed'|'kind'|'title'|'branch'|'updatedAt'>[];
  runs: RunLog[];
  history?: TargetHistory;
  landing?: LandingView;
  work?: WorkView;
}

export interface BriefFact extends BranchEvidence {
  at: number;
  observed?: boolean;
  kind: 'merge' | 'plan' | 'progress' | 'thread' | 'loop';
  title: string;
  detail?: string;
  thread?: string;
  tool?: string;
}

const short = (s: string) => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > 110 ? line.slice(0, 109).trimEnd() + '…' : line;
};

// Run events arrive newest first. A receipt can precede the transport response.
// Neither a request nor a matching transcript message proves that work resumed.
function loopOutcome(steps: RunEvent[]) {
  if (steps.some(e => e.kind === 'confirmed')) return 'Loop reply confirmed';
  if (steps.some(e => e.title === 'Delivery unconfirmed')) return 'Loop delivery unconfirmed';
  if (steps.some(e => e.kind === 'send')) return 'Loop requested delivery';
  const last = steps[0];
  if (last.kind === 'error') return 'Loop review failed';
  if (last.kind === 'owner') {
    if (last.answer && !steps.some(e => e.decision?.outcome === 'held' || e.decision?.outcome === 'pending')) return 'Loop drafted a reply';
    if (!last.question) return short(last.title);
    return 'Loop left the decision to you';
  }
  if (last.title === 'Reply reserved') return 'Loop delivery unconfirmed';
  return 'Loop started a review';
}

const transitions: Partial<Record<CoordEvent['kind'], string>> = {
  asked: 'Asked a question', possible: 'Possible question', approval: 'Requested approval', 'approval-handled': 'Approval prompt closed',
  sent: 'Turn requested', queued: 'Message queued', delivered: 'Message delivered', answered: 'Reply recorded',
  resumed: 'Work resumed', finished: 'Turn finished', stopped: 'Stopped mid-turn',
};

/** One project's observed changes in [from, until). Questions that need action
 * come from the live inbox, never from this historical record. */
export function briefFacts({ project, from, until, events, threads, sessions, runs, history, landing, work }: BriefFactsInput): BriefFact[] {
  const inside = (at?: number): at is number => at !== undefined && Number.isFinite(at) && at >= from && at < until;
  const facts: BriefFact[] = [];
  const base = project.baseBranch;
  if (history && !history.issue && history.ref === (history.remote ? history.remote + '/' + base : base)) {
    for (const entry of history.entries) {
      if (!inside(entry.at)) continue;
      const mr = history.kind === 'gitlab' && entry.request;
      const source = history.kind === 'gitlab' ? 'Saved GitLab history' : history.remote ? 'Saved Git history' : 'Local Git history';
      facts.push({
        kind: 'merge', at: entry.at, branch: entry.source,
        title: mr ? `Merged !${mr} into ${base}` : `Merge commit ${entry.sha.slice(0, 8)} on ${base}`,
        detail: short(entry.source || entry.subject) + ' · ' + source + ' · ' + history.ref,
      });
    }
  }
  const checked = landing?.observed;
  if (checked && !landing?.error && checked.base === base && inside(checked.at) && checked.rows.length) {
    const conflict = checked.rows.find(r => r.rehearsal?.state === 'conflict');
    facts.push({
      kind: 'plan', at: checked.at,
      title: conflict ? 'Merge order check found a conflict' : 'Checked merge order into ' + base,
      detail: short(checked.rows.map(r => r.branch).join(' → ')), branch: conflict?.branch,
    });
  }
  const population = work && !work.progress.incomplete && populationOf(work.features);
  if (population && !population.conflicts) {
    const done = population.items.filter(i => i.statusKnown && i.ticket.status === 'done' && inside(i.ticket.doneAt));
    if (done.length) facts.push({
      kind: 'progress', at: done.reduce((at, i) => Math.max(at, i.ticket.doneAt!), from),
      title: done.length === 1 ? '1 ticket marked done' : done.length + ' tickets marked done',
      detail: short(done.slice(0, 3).map(i => i.ticket.id).join(', ') + (done.length > 3 ? '…' : '')),
    });
  }

  type Conversation = BranchEvidence & Pick<ThreadView,'id'|'tool'|'title'|'updatedAt'|'replyAt'|'lastAskAt'> &
    Partial<Pick<ThreadView,'phase'|'since'|'status'|'question'>>;
  const current = new Map<string,Conversation>(threads.map(t => [t.id,t]));
  for (const s of sessions ?? []) {
    if (s.projectId !== project.id || s.closed || s.kind !== 'main' || current.has(s.id)) continue;
    current.set(s.id,{id:s.id,title:s.title,tool:s.tool,branch:s.branch,updatedAt:s.updatedAt});
  }
  const loopAt = new Map<string, number>();
  for (const run of runs) {
    const members = new Map(run.members.filter(m => m.project === project.id).map(m => [m.id, m]));
    const turns = new Map<string, RunEvent[]>();
    for (const e of run.events) {
      if (!e.thread || !members.has(e.thread) || !(e.at < until) || e.kind === 'watch' || e.kind === 'end') continue;
      const key = e.turn ? JSON.stringify([e.thread, e.turn]) : e.id;
      const steps = turns.get(key);
      if (steps) steps.push(e);
      else turns.set(key, [e]);
    }
    for (const steps of turns.values()) {
      const last = steps.find(e => e.kind === 'confirmed') ?? steps[0];
      if (!inside(last.at)) continue;
      const m = members.get(last.thread!)!;
      const review = steps.find(e => e.basis === 'rule' || e.basis === 'goal');
      const basis = review?.basis === 'rule' ? 'Rule' + (review.ruleIndex === undefined ? '' : ' ' + (review.ruleIndex + 1))
        : review ? 'Goal' : '';
      facts.push({
        at: last.at, kind: 'loop', title: loopOutcome(steps), detail: [short(m.title), basis].filter(Boolean).join(' · '),
        thread: current.get(m.id)?.tool === m.tool ? m.id : undefined, branch: m.branch, tool: m.tool,
      });
      loopAt.set(m.id, Math.max(last.at, loopAt.get(m.id) ?? 0));
    }
  }

  const changes = new Map<string, CoordEvent[]>();
  for (const e of events) {
    if (!inside(e.at)) continue;
    if (e.kind === 'unblocked' || e.kind === 'feature-done') {
      // One dependency can clear while others still block the feature.
      facts.push({
        kind: 'progress', at: e.at, title: e.kind === 'unblocked' ? 'Dependency cleared' : 'All feature tickets marked done',
        detail: short(e.text.replace(' can go ahead.', ' has one fewer dependency.')),
      });
    }
    if (!e.threadId || !transitions[e.kind] || (e.tool && current.get(e.threadId)?.tool !== e.tool)) continue;
    const list = changes.get(e.threadId);
    if (list) list.push(e);
    else changes.set(e.threadId, [e]);
  }
  for (const t of current.values()) {
    const after = loopAt.get(t.id) ?? -Infinity;
    // The coordinator can observe work before the loop sees its receipt.
    // Keep independent activity even when the loop covers the message exchange.
    const list = (changes.get(t.id) ?? []).filter(e => e.at > after ||
      ['resumed', 'finished', 'stopped', 'approval-handled'].includes(e.kind)).sort((a, b) => a.at - b.at);
    const latest = list.at(-1);
    const labels = list.slice(-3).map(e => transitions[e.kind]);
    let at = latest?.at ?? after;
    // The transcript can still date a turn when the first scan saw no transition.
    if (inside(t.replyAt) && t.replyAt > Math.max(after, at) && (t.lastAskAt === undefined || t.replyAt >= t.lastAskAt)) {
      at = t.replyAt;
      // On first observation there may be no timeline event. Classify the
      // recorded reply independently of whether it still needs attention.
      labels.push(t.phase === 'asked'
        ? transitions[requestState({phase:t.phase,question:t.question}, at) === 'confirmed' ? 'asked' : 'possible']
        : 'Agent replied');
    }
    if (!labels.length && t.phase === 'stopped' && inside(t.since) && t.since > after &&
        t.status?.strength !== 'stale' && !t.status?.disagreement) {
      at = t.since;
      labels.push('Stopped mid-turn');
    }
    if (t.phase === 'working' && t.status?.strength !== 'stale' && !t.status?.disagreement && inside(t.updatedAt) && t.updatedAt > Math.max(after, at) && latest?.kind !== 'resumed') {
      at = t.updatedAt;
      labels.push('Work observed');
    }
    if (!labels.length) continue;
    // A checkout can change after an event. Keep both names from the same
    // observation, even when an older event only recorded a single branch.
    const { branch, reportedBranch, checkoutBranch } = latest?.at === at ? latest : t;
    facts.push({
      kind: 'thread', at, observed: at !== t.replyAt || undefined, title: short(t.title), detail: labels.slice(-3).filter((s, i, a) => s !== a[i - 1]).join(' → '),
      thread: t.id, tool: t.tool, branch: reportedBranch ?? checkoutBranch ?? branch, reportedBranch, checkoutBranch,
    });
  }
  return facts.sort((a, b) => b.at - a.at);
}
