// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export interface DependencyItem { id: string; depends: string[] }

/** Assign levels inside the supplied scope. Cycles and nodes downstream of them have no level. */
export function waves(items: DependencyItem[]): Map<string, number> {
  const ids = new Set(items.map(item => item.id));
  const remaining = new Map<string, number>();
  const children = new Map<string, string[]>();
  const levels = new Map<string, number>();
  const queue: string[] = [];
  for (const { id, depends } of items) {
    const parents = new Set(depends.filter(d => ids.has(d)));
    remaining.set(id, parents.size);
    if (!parents.size) { queue.push(id); levels.set(id, 1); }
    for (const parent of parents) {
      const list = children.get(parent) ?? [];
      list.push(id);
      children.set(parent, list);
    }
  }
  const highest = new Map<string, number>();
  for (let index = 0; index < queue.length; index++) {
    const parent = queue[index];
    for (const id of children.get(parent) ?? []) {
      highest.set(id, Math.max(highest.get(id) ?? 0, levels.get(parent)!));
      const left = remaining.get(id)! - 1;
      remaining.set(id, left);
      if (!left) { levels.set(id, highest.get(id)! + 1); queue.push(id); }
    }
  }
  return levels;
}

/** Reconstruct a longest known path. A cycle makes the overall critical path indeterminate. */
export function criticalPath(items: DependencyItem[]): string[] {
  const levels = waves(items);
  if (!items.length || levels.size !== items.length) return [];
  const byId = new Map(items.map(item => [item.id, item]));
  let end = items[0].id;
  for (const { id } of items) if (levels.get(id)! > levels.get(end)!) end = id;
  const path = [end];
  while (levels.get(end)! > 1) {
    end = byId.get(end)!.depends.find(id => levels.get(id) === levels.get(end)! - 1)!;
    path.push(end);
  }
  return path.reverse();
}
