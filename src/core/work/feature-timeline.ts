// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Landed } from '../landed';
import type { FeatureView } from './index';
import { branchTicketIds, ticketIds } from './ledger';
import { hasRepositoryDates, ticketIdentity } from './population';

export interface FeatureEvent {
  id: string;
  kind: 'completion' | 'start' | 'landing' | 'patch';
  at: number;
  label: string;
  detail: string;
  url?: string;
}

type TimelineFeature = Pick<FeatureView, 'id' | 'key' | 'tracker' | 'branches' | 'includedBranches' | 'tickets'>;

export function featureTimeline(feature: TimelineFeature, features: TimelineFeature[], landings: Landed[], now = Date.now()): FeatureEvent[] {
  const events = new Map<string, FeatureEvent>();
  const valid = (at?: number): at is number => Number.isFinite(at) && at! > 0 && at! <= now;
  const keys = new Set(feature.tickets.map((ticket) => ticket.id.toUpperCase()));
  const ownIdentities = new Set(feature.tickets.map((ticket) => ticketIdentity(feature.tracker, ticket)));
  keys.add(feature.key.toUpperCase());
  // A textual git match cannot tell two separate tracker issues with the same key apart.
  for (const other of features) {
    if (other.id === feature.id) continue;
    if (other.key.toUpperCase() === feature.key.toUpperCase()) keys.delete(other.key.toUpperCase());
    for (const ticket of other.tickets) {
      const key = ticket.id.toUpperCase();
      if (keys.has(key) && !ownIdentities.has(ticketIdentity(other.tracker, ticket))) keys.delete(key);
    }
  }
  for (const ticket of feature.tickets) {
    if (ticket.container) continue;
    const completed = ticket.status === 'done' && valid(ticket.doneAt);
    const started = valid(ticket.startedAt) && (ticket.status === 'active' || ticket.status === 'review');
    if (!completed && !started) continue;
    const identity = ticketIdentity(feature.tracker, ticket);
    const repository = hasRepositoryDates(feature.tracker, ticket);
    events.set(identity, {
      id: identity,
      kind: completed ? 'completion' : 'start',
      at: (completed ? ticket.doneAt : ticket.startedAt)!,
      label: completed
        ? repository ? 'Completion recorded in repository' : 'Completed in tracker'
        : repository ? 'First linked commit' : 'In progress in tracker',
      detail: `${ticket.id} · ${ticket.title}`,
      url: ticket.url,
    });
  }
  for (const landing of landings) {
    if (!valid(landing.at)) continue;
    const explicit = feature.branches.includes(landing.branch) || feature.includedBranches?.includes(landing.branch);
    const linked = [...branchTicketIds(landing.branch), ...ticketIds(landing.subject ?? '')].some((key) => keys.has(key.toUpperCase()));
    if (!explicit && !linked) continue;
    const id = `git:${landing.sha || landing.branch + ':' + landing.at}`;
    events.set(id, {
      id,
      kind: landing.how === 'copy' ? 'patch' : 'landing',
      at: landing.at,
      label: landing.how === 'copy' ? 'Patch on base · original commit date' : 'Landed on base',
      detail: `${landing.branch || landing.subject || 'Commit'}${landing.sha ? ` · ${landing.sha.slice(0, 8)}` : ''}`,
    });
  }
  return [...events.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

/** Count the full, deduplicated timeline. A copied patch only dates the original commit. */
export function recentFeatureActivity(events: readonly FeatureEvent[], now = Date.now()) {
  const since = now - 7 * 86_400_000;
  let completed = 0;
  let landed = 0;
  for (const event of events) {
    if (event.at < since || event.at > now) continue;
    if (event.kind === 'completion') completed++;
    if (event.kind === 'landing') landed++;
  }
  return { completed, landed };
}
