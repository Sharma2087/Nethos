// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Session } from './api';
import { activityGroup, activityStatus, type overviewActivity } from './overviewFocus';

export const activityScopes = [
  ['all', 'All activity'], ['waiting', 'Waiting for you'], ['running', 'Running'],
  ['finished', 'Finished turns'], ['possible', 'Possible questions'], ['other', 'Other states'],
];

type Focus = ReturnType<typeof overviewActivity>;
type Row = Pick<Focus['rows'][number], 'entry' | 'status'>;

/** Apply the activity filter before nesting and pagination. A pending question
 * belongs to the exact recipient, even if the parent has a question too. */
export function overviewGroups(focus: Focus, scope: string, days?: number) {
  const rows: Row[] = [...focus.rows];
  // In the default project view, buildView supplies only main rows. Keep
  // their recorded subthreads available without reintroducing excluded mains
  // or expanding the results of a project search or branch filter.
  if (days) for (const children of focus.children.values()) {
    for (const session of children) {
      if (session.kind === 'main' || focus.byId.has(session.id)) continue;
      const entry = { session };
      rows.push({ entry, status: activityStatus(entry, focus.now) });
    }
  }
  const group = ({entry, status}: Row) => activityGroup(entry, status.kind, focus.now, days ?? 3, !focus.coordinated);
  const recent = ({entry: {session: s}}: Row) =>
    s.tracking === 'kept' || (s.updatedAt > 0 && focus.now - s.updatedAt < (days ?? 3) * 86_400_000);
  const active = (row: Row) => ['Needs you', 'Working', 'Paused'].includes(group(row));
  let matching = rows.filter(row => {
    if (scope === 'recent') return active(row) || recent(row);
    if (scope === 'current') return active(row);
    if (scope === 'other') return !activityScopes.some(([id]) => id === row.status.kind);
    return scope === 'all' || scope === row.status.kind;
  });
  if (scope === 'current' && !matching.length) matching = rows.filter(recent);

  const selected = new Map(matching.map(row => [row.entry.session.id, row]));
  const tree = new Map<string, Session[]>();
  const parents = new Map<string, Session>();
  const visible: Row[] = [], agents: Session[] = [], reviews: Session[] = [];
  for (const row of matching) {
    const s = row.entry.session;
    const parent = focus.nested.has(s.id) && s.parentId ? selected.get(s.parentId)?.entry.session : undefined;
    if (parent) {
      if (group(row) !== 'Needs you') {
        const children = tree.get(parent.id) ?? [];
        children.push(s);
        tree.set(parent.id, children);
        continue;
      }
      parents.set(s.id, parent);
    }
    // Unrelated background logs stay out of the main list. A matching child
    // whose parent was filtered out still opens directly.
    if (s.kind === 'main' || s.kind === 'automation' || focus.nested.has(s.id) || active(row)) visible.push(row);
    else (s.kind === 'review' ? reviews : agents).push(s);
  }
  const latest = new Map<string, number>();
  function visit(session: Session) {
    let time = session.updatedAt;
    for (const child of tree.get(session.id) ?? []) time = Math.max(time, visit(child));
    latest.set(session.id, time);
    return time;
  }
  if (scope === 'recent') {
    for (const row of visible) visit(row.entry.session);
    const newest = (a: Session, b: Session) => latest.get(b.id)! - latest.get(a.id)! || a.id.localeCompare(b.id);
    visible.sort((a,b) => newest(a.entry.session, b.entry.session));
    for (const children of tree.values()) children.sort(newest);
  }
  return { visible, agents, reviews, tree, parents, latest, selected };
}
