// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Session } from './types';

/** A fork alone doesn't mean the fork is a lane. Follow only explicit links
 * within a project. Break incomplete chains at the last visible main thread. */
export function sessionHierarchy(candidates: Map<string, Session>, visible: ReadonlyMap<string, unknown>) {
  const children = new Map<string, Session[]>();
  const nested = new Set<string>();
  const link = (s: Session) => s.kind !== 'main' || s.meta?.desktopSpawn === true ? s.parentId : undefined;
  for (const s of candidates.values()) {
    const direct = link(s);
    if (!direct || s.closed) continue;
    const seen = new Set([s.id]);
    let next: string | undefined = direct;
    let anchored = false;
    while (next) {
      if (seen.has(next) || seen.size > 32) { anchored = false; break; }
      const parent = candidates.get(next);
      if (!parent || parent.closed || parent.tool !== s.tool || parent.projectId !== s.projectId) break;
      if (parent.kind === 'main' && visible.has(parent.id)) anchored = true;
      seen.add(next);
      next = link(parent);
    }
    if (!anchored) continue;
    const group = children.get(direct) ?? [];
    group.push(s);
    children.set(direct, group);
    nested.add(s.id);
  }
  for (const group of children.values()) group.sort((a,b) => Number(b.kind === 'main') - Number(a.kind === 'main') ||
    b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  return { children, nested };
}
