// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { PopulationItem } from '../../../src/core/work/population';
import type { TrackerTicket } from '../../../src/core/work/trackers/types';

export type IssueStage = 'all' | 'new' | 'indeterminate' | 'done' | 'dropped';
export const issueStages: Record<IssueStage, string> = {
  all: 'All', new: 'To do', indeterminate: 'In progress', done: 'Done', dropped: 'Excluded',
};
export const issueFilters = { query: '', kind: '', owner: '', relation: '', status: '' };
export const relations: Record<string, string> = {
  blocks: 'Blocking others', blocked: 'Blocked', linked: 'With dependencies', flagged: 'Flagged in Jira',
};
export type IssueFilters = typeof issueFilters;
export interface SprintRow {
  ticket: TrackerTicket;
  group: string;
  blocks: TrackerTicket[];
  waits: TrackerTicket[];
  outside: string[];
  stage?: Exclude<IssueStage, 'all'>;
  flagged: boolean;
  priority: number;
}

const pending = (t: TrackerTicket) => t.status !== 'done' && t.status !== 'dropped';

// Build links before narrowing the list. A blocker can have a different status,
// assignee and type, or be inside a different epic in the same sprint.
export function sprintRows(items: PopulationItem[], stale = false): SprintRow[] {
  const tickets = new Map(items.map(i => [i.ticket.id, i.ticket]));
  const blocks = new Map<string, TrackerTicket[]>();
  const rows: SprintRow[] = items.map(({ticket, sourceFeature}) => {
    const waits: TrackerTicket[] = [], outside: string[] = [];
    if (!stale && pending(ticket)) {
      for (const key of new Set(ticket.depends)) {
        if (key === ticket.id) continue;
        const other = tickets.get(key);
        if (!other) { outside.push(key); continue; }
        if (!pending(other)) continue;
        waits.push(other);
        const dependents = blocks.get(key) ?? [];
        dependents.push(ticket);
        blocks.set(key, dependents);
      }
    }
    return {
      ticket, group: sourceFeature, waits, outside, blocks: [], priority: 0,
      stage: ticket.status === 'dropped' ? 'dropped' : ticket.jiraStatusCategory,
      flagged: !stale && pending(ticket) && !!ticket.jiraFlagged,
    };
  });
  for (const row of rows) {
    if (stale) continue;
    row.blocks = blocks.get(row.ticket.id) ?? [];
    // Surface the upstream issue before the work waiting on it.
    row.priority = !pending(row.ticket) ? 6
      : row.blocks.length && !row.waits.length ? 0
      : row.flagged || row.ticket.status === 'blocked' || row.blocks.length ? 1
      : row.waits.length ? 5
      : row.ticket.status === 'review' ? 2 : row.ticket.status === 'active' ? 3 : 4;
  }
  return rows.sort((a,b) => a.priority - b.priority || b.blocks.length - a.blocks.length);
}

export function matchesIssue(row: SprintRow, filters: IssueFilters) {
  const { ticket, waits, blocks, outside, flagged } = row;
  if (filters.kind && ticket.type !== filters.kind) return false;
  if (filters.owner && ticket.assignee !== filters.owner) return false;
  if (filters.status && ticket.rawStatus !== filters.status) return false;
  switch (filters.relation) {
    case 'blocked': if (!waits.length && ticket.status !== 'blocked') return false; break;
    case 'blocks': if (!blocks.length) return false; break;
    case 'linked': if (!blocks.length && !waits.length && !outside.length) return false; break;
    case 'flagged': if (!flagged) return false; break;
  }
  const query = filters.query.trim().toLowerCase();
  return !query || [ticket.id, ticket.title, ticket.assignee, ticket.rawStatus, ticket.type, ticket.parentId]
    .some(value => value?.toLowerCase().includes(query));
}

export function estimateLabel(ticket: TrackerTicket) {
  if (ticket.sp == null || !Number.isFinite(ticket.sp)) return;
  return ticket.sp.toLocaleString() + ' ' + (ticket.estimateField?.unit === 'points' ? 'SP' : ticket.estimateField?.label || 'units');
}

export function issueKind(type?: string) {
  if (/^(?:user )?story$/i.test(type || '')) return 'story';
  if (/^(bug|defect)$/i.test(type || '')) return 'bug';
  if (/^(?:sub[- ]?)?task$/i.test(type || '')) return 'task';
  return 'document';
}
