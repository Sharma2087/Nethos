// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { pendingThreadQuestion } from './types';
import { branchTicketIds } from '../work/ledger';
import { createHash } from 'node:crypto';
import type { Project, Session } from '../types';
import type { FeatureView, WorkView } from '../work';
import type { Decision, ThreadDetail, ThreadView } from './types';

interface Source {
  label: string;
  at?: number;
  partial?: boolean;
  failedRefresh?: boolean;
  url?: string;
}

export interface ThreadEvidence {
  key: string;
  question?: string;
  feature?: { title: string; source: Source };
  dependencies: { id: string; title: string; reason: string; status: string; source?: Source; threads: { id: string; title: string; tool: string }[] }[];
  tickets: { id: string; title: string; status: string; source: Source }[];
  decisions: { question: string; answer: string; at: number }[];
}

const reasonLabels = { plan: 'Project plan', tracker: 'Tracker dependency', tickets: 'Ticket dependency', stacked: 'Stacked branches' };

export function threadEvidence(project: Project, detail: ThreadDetail, work: WorkView | undefined, decisions: Decision[], threads: ThreadView[], sessions: Session[]): ThreadEvidence {
  const session = detail.session;
  if (session.projectId !== project.id || !project.sessionIds.includes(session.id)) throw new Error('Reopen this thread in its current project.');
  const question = pendingThreadQuestion(detail);
  const comparison = work?.comparison;
  const base = project.branches.find(b => b.isBase);
  const features = comparison && comparison.branch === project.baseBranch && comparison.head === base?.head ? work!.features : [];
  const branchOf = new Map<string, string | null>();
  for (const branch of project.branches) for (const id of branch.sessionIds) {
    branchOf.set(id, branchOf.has(id) ? null : branch.name);
  }
  // The plan can suggest features from words in a branch name. Use only a recorded
  // mapping, tracker branch hint, or a ticket key that resolves to a single feature.
  const ticketOwners = new Map<string, Set<FeatureView>>();
  const hinted = new Map<string, FeatureView | null>();
  for (const feature of features) {
    if (feature.branchHint) hinted.set(feature.branchHint, hinted.has(feature.branchHint) ? null : feature);
    for (const ticket of feature.tickets) {
      const owners = ticketOwners.get(ticket.id) ?? new Set<FeatureView>();
      owners.add(feature);
      ticketOwners.set(ticket.id, owners);
    }
  }
  const featureByBranch = new Map<string, FeatureView>();
  for (const f of features) for (const branch of f.branches) {
    const mapped = work?.plan.branches[branch];
    if (mapped !== undefined) {
      if (mapped === f.id) featureByBranch.set(branch, f);
    } else if (hinted.has(branch)) {
      if (hinted.get(branch) === f) featureByBranch.set(branch, f);
    } else {
      const matches = new Set(branchTicketIds(branch).flatMap(key => [...(ticketOwners.get(key) ?? [])]));
      if (matches.size === 1 && matches.has(f)) featureByBranch.set(branch, f);
    }
  }
  const verifiedFeature = (s: Session) => {
    const branch = branchOf.get(s.id);
    return branch && (!s.reportedBranch || s.reportedBranch === branch) ? featureByBranch.get(branch) : undefined;
  };
  const branch = branchOf.get(session.id);
  const feature = verifiedFeature(session);
  const source = (f: FeatureView, url = f.url, trackerId = f.tracker): Source => {
    const tracker = work?.trackers.find(s => s.id === trackerId);
    return { label: tracker?.label || f.doc || (f.tracker === 'plan' ? 'Project plan' : f.tracker), at: tracker ? tracker.fetchedAt : work?.generatedAt,
      partial: tracker?.complete === false || f.scopeComplete === false, failedRefresh: !!tracker?.error,
      url: url && /^https?:\/\//i.test(url) ? url : undefined };
  };
  const members = new Map(sessions.filter(s => s.projectId === project.id && s.kind === 'main' && !s.closed).map(s => [s.id, s]));
  const dependencies = (feature?.dependsOn ?? []).slice(0, 20).map(edge => {
    const target = features.find(f => f.id === edge.id);
    const related = target ? threads.filter(t => {
      const member = members.get(t.id);
      return !!member && member.updatedAt === t.updatedAt && t.id !== session.id
        && ['working', 'approval', 'asked'].includes(t.phase) && verifiedFeature(member) === target;
    }) : [];
    return { id: edge.id, title: target?.title ?? edge.id, reason: reasonLabels[edge.why],
      status: !target || !target.hasStatus ? 'Status unknown' : target.status === 'done' ? 'Done' : 'Open',
      source: target && source(target), threads: related.slice(0, 5).map(({ id, title, tool }) => ({ id, title, tool })) };
  });
  const mentions = (text: string, key: string) => {
    const id = key.toUpperCase();
    if (!id || !text.includes(id)) return false;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(?:^|[^A-Z0-9])' + escaped + '(?:$|[^A-Z0-9])').test(text);
  };
  const stated = (question ?? '').toUpperCase();
  const verifiedBranch = feature ? (branch ?? '').toUpperCase() : '';
  const tickets: ThreadEvidence['tickets'] = [];
  for (const [id, owners] of ticketOwners) {
    if (!mentions(stated, id) && !(feature && owners.has(feature) && mentions(verifiedBranch, id))) continue;
    // Without a verified feature, a question may still name a unique project ticket.
    const owner = feature && owners.has(feature) ? feature : owners.size === 1 ? [...owners][0] : undefined;
    const matches = owner?.tickets.filter(t => t.id === id);
    if (!owner || matches?.length !== 1) continue;
    const t = matches[0];
    tickets.push({ id, title: t.title.slice(0, 250), status: owner.hasStatus ? t.status : 'unknown', source: source(owner, t.url, t.statusSource ?? owner.tracker) });
    if (tickets.length === 5) break;
  }
  const data = { question, feature: feature && { title: feature.title, source: source(feature) }, dependencies, tickets,
    decisions: decisions.filter(d => d.threadId === session.id && d.tool === session.tool).slice(-2).map(d => ({
      question: d.question.slice(0, 400), answer: d.answer.slice(0, 800), at: d.at })) };
  const key = createHash('sha256').update(JSON.stringify([project.id, session.id, session.updatedAt, data])).digest('hex');
  return { key, ...data };
}
