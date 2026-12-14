// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Enrollment, LoopDecision, LoopReference, LoopView } from '../../src/core/loops/preview';
import { reviewGroup } from '../../src/core/loops/summary';

export interface MapThread {
  enrollment: Enrollment;
  decision?: LoopDecision;
  available: boolean;
  status: string;
  tone: 'neutral' | 'needs' | 'ready' | 'working';
  identity?: string;
}

/** Render enrolled identities only. Historical rows may belong to a previous enrollment. */
export function workflowThreads(view: LoopView, threadIds: ReadonlySet<string>, stale: boolean): MapThread[] {
  const rows = view.policy.preview ? view.rows : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const threads = view.policy.threads.map((enrollment): MapThread => {
    const row = byId.get(enrollment.id);
    const available = threadIds.has(enrollment.id);
    const decision = available && row?.tool === enrollment.tool ? row : undefined;
    const status = decision?.label ?? (available ? (view.policy.preview ? 'Awaiting observation' : 'Enrolled') : 'Outside current scan');
    const group = decision && reviewGroup(decision);
    let tone: MapThread['tone'] = 'neutral';
    if (view.policy.preview && !stale && available && decision) {
      if (group === 'needs') tone = 'needs';
      else if (group === 'ready') tone = 'ready';
      else if (decision.label === 'Last observed working') tone = 'working';
    }
    return { enrollment, decision, available, status, tone };
  });

  // Only disambiguate equal names. Most threads can be recognized by their title and tool.
  const identities = new Map<string, MapThread[]>();
  for (const thread of threads) {
    const key = JSON.stringify([thread.decision?.title || thread.enrollment.title, thread.enrollment.tool]);
    const twins = identities.get(key);
    if (twins) twins.push(thread);
    else identities.set(key, [thread]);
  }
  for (const twins of identities.values()) {
    if (twins.length < 2) continue;
    for (const twin of twins) {
      const { branch, id } = twin.enrollment;
      twin.identity = branch && twins.filter((item) => item.enrollment.branch === branch).length === 1 ? branch : id;
    }
  }
  // Keep scan ordering within a priority so identical refreshes leave the map steady.
  const priority = (t: MapThread) => {
    if (t.tone === 'needs') return ['Suggested reply', 'Question for you', 'Needs your approval'].includes(t.status) ? 0 : 1;
    if (t.tone === 'ready') return 2;
    return 3;
  };
  return threads.sort((a, b) => priority(a) - priority(b));
}

export type MapSelection = { kind: 'goal' } | { kind: 'thread' | 'reference'; id: string };
const goalSelection: MapSelection = { kind: 'goal' };

/** Only the initial view chooses a recipient. An enrollment removed by a refresh returns to the goal. */
export function mapSelection(picked: MapSelection | undefined, threads: MapThread[], references: LoopReference[]): MapSelection {
  if (picked?.kind === 'goal') return picked;
  if (picked?.kind === 'thread') return threads.some((t) => t.enrollment.id === picked.id) ? picked : goalSelection;
  if (picked?.kind === 'reference') return references.some((r) => r.id === picked.id) ? picked : goalSelection;
  const initial = threads.find((t) => t.tone === 'needs') || threads[0];
  return initial ? { kind: 'thread', id: initial.enrollment.id } : goalSelection;
}

export function visibleNodes<T>(nodes: T[], limit: number, selected: T | undefined): T[] {
  if (nodes.length <= limit) return nodes;
  const visible = nodes.slice(0, limit);
  if (selected && nodes.includes(selected) && !visible.includes(selected)) visible[limit - 1] = selected;
  return visible;
}

export interface ObservationFrame {
  scope: string;
  observations: Map<string, number>;
}

/** A UI refresh or a policy edit does not establish new agent activity. */
export function observationFrame(view: LoopView, threads: MapThread[], stale: boolean): ObservationFrame | undefined {
  if (!view.policy.preview || stale) return;
  const observations = new Map<string, number>();
  for (const { enrollment, decision, available } of threads) {
    if (available && decision?.goal && decision.observedAt !== undefined && Number.isFinite(decision.observedAt)) {
      observations.set(enrollment.id, decision.observedAt);
    }
  }
  return { scope: JSON.stringify([view.policy.project, view.policy.revision, view.window?.since]), observations };
}

export function changedObservations(previous: ObservationFrame | undefined, current: ObservationFrame | undefined, now: number): Map<string, number> {
  const changed = new Map<string, number>();
  if (!previous || !current || previous.scope !== current.scope) return changed;
  for (const [id, at] of current.observations) {
    const prior = previous.observations.get(id);
    if (prior !== undefined && at > prior && at <= now && now - at < 60_000) changed.set(id, at);
  }
  return changed;
}
