// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { waves, type DependencyItem } from '../../src/core/work/dependency-order';

interface Link { from: string; to: string }
interface Cluster {
  id: string;
  members: string[];
  depends: string[];
  internal: Link[];
  cyclic: boolean;
  example: string[];
  afterCycle: boolean;
}
export interface DependencyTopology {
  clusters: Cluster[];
  owner: Map<string, Cluster>;
  links: Link[];
  levels: Map<string, number>;
}

/** Find a real closed path through one group, preferring a short, readable example. */
function exampleLoop(group: Cluster): string[] {
  const next = new Map(group.members.map(id => [id, new Set<string>()]));
  for (const { from, to } of group.internal) {
    if (from === to) return [from, from];
    if (next.get(to)!.has(from)) return [from, to, from];
    next.get(from)!.add(to);
  }
  const { from:start, to:first } = group.internal[0];
  const previous = new Map([[first, first]]);
  const queue = [first];
  for (let i = 0; i < queue.length; i++) {
    for (const id of next.get(queue[i])!) {
      if (id === start) {
        const path = [queue[i]];
        while (path[path.length - 1] !== first) path.push(previous.get(path[path.length - 1])!);
        return [start, ...path.reverse(), start];
      }
      if (!previous.has(id)) { previous.set(id, queue[i]); queue.push(id); }
    }
  }
  return [];
}

/** Collapse strongly connected components for drawing only. Each original link is retained
 * for inspection. Iterative depth-first searches also work for long ticket chains. */
export function dependencyTopology(items: DependencyItem[]): DependencyTopology {
  const parents = new Map<string, string[]>(), children = new Map<string, string[]>();
  for (const item of items) { parents.set(item.id, []); children.set(item.id, []); }
  const links: Link[] = [];
  for (const item of items) for (const parent of new Set(item.depends)) {
    if (!parents.has(parent)) continue;
    parents.get(item.id)!.push(parent);
    children.get(parent)!.push(item.id);
    links.push({ from: parent, to: item.id });
  }
  const visited = new Set<string>(), finished: string[] = [];
  for (const root of parents.keys()) {
    if (visited.has(root)) continue;
    visited.add(root);
    const stack = [{ id: root, next: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const next = children.get(frame.id)![frame.next++];
      if (next === undefined) { finished.push(frame.id); stack.pop(); }
      else if (!visited.has(next)) { visited.add(next); stack.push({ id: next, next: 0 }); }
    }
  }
  const owner = new Map<string, Cluster>();
  for (const root of finished.reverse()) {
    if (owner.has(root)) continue;
    const group: Cluster = { id: root, members: [], depends: [], internal: [], example: [], cyclic: false, afterCycle: false };
    const stack = [root];
    owner.set(root, group);
    while (stack.length) {
      for (const parent of parents.get(stack.pop()!)!) if (!owner.has(parent)) {
        owner.set(parent, group); stack.push(parent);
      }
    }
  }
  // Keep the user's feature order for cards, regardless of traversal order.
  for (const { id } of items) owner.get(id)!.members.push(id);
  const clusters = [...new Set(items.map(item => owner.get(item.id)!))];
  const prerequisites = new Map(clusters.map(c => [c.id, new Set<string>()]));
  for (const link of links) {
    const a = owner.get(link.from)!, b = owner.get(link.to)!;
    if (a === b) { a.internal.push(link); a.cyclic = true; }
    else prerequisites.get(b.id)!.add(a.id);
  }
  for (const c of clusters) {
    c.depends = [...prerequisites.get(c.id)!];
    if (c.cyclic) c.example = exampleLoop(c);
  }
  const levels = waves(clusters);
  // waves yields groups in topological order. A downstream group need not belong to a cycle.
  for (const id of levels.keys()) {
    const group = owner.get(id)!;
    group.afterCycle = group.depends.some(p => owner.get(p)!.cyclic || owner.get(p)!.afterCycle);
  }
  return { clusters, owner, links, levels };
}

export const CARD_HEIGHT = 88;
const CARD_WIDTH = 202, GAP = 12, GUTTER = 46, PAD = 14, GROUP_HEADER = 76;
interface Box { x: number; y: number; width: number; height: number }
export function layoutDependencyMap(topology: DependencyTopology, viewport: number) {
  const columns = new Map<number, Cluster[]>();
  for (const group of topology.clusters) {
    const level = topology.levels.get(group.id)!;
    const col = columns.get(level) ?? [];
    col.push(group); columns.set(level, col);
  }
  const levels = [...columns.keys()].sort((a, b) => a - b);
  const available = Math.max(240, (viewport || 960) - 2 * PAD);
  const budget = Math.max(CARD_WIDTH + 2 * GAP, (available - (levels.length - 1) * GUTTER) / Math.max(1, levels.length));
  const cards = new Map<string, Box>(), boxes = new Map<string, Box>();
  const headings: { level: number; x: number }[] = [];
  const rightEdge = new Map<number, number>();
  let x = PAD, bottom = 0;
  for (const level of levels) {
    const col = columns.get(level)!;
    let y = levels.length === 1 && col.length === 1 && col[0].cyclic ? PAD : 34, occupied = 0;
    headings.push({ level, x });
    // With no ordering links to draw, siblings can share rows as well as columns.
    const tile = levels.length === 1 && col.every(group => !group.cyclic);
    const across = tile ? Math.max(1, Math.min(6, Math.floor((budget + GAP) / (CARD_WIDTH + GAP)))) : 1;
    col.forEach((group, i) => {
      const inset = group.cyclic ? GAP : 0;
      const capacity = Math.min(5, Math.max(1, Math.floor((budget - 2 * inset + GAP) / (CARD_WIDTH + GAP))));
      const ncols = Math.ceil(group.members.length / Math.ceil(group.members.length / capacity));
      const cardWidth = group.cyclic ? Math.min(242, Math.max(CARD_WIDTH, Math.floor((budget - 2 * inset - (ncols-1)*GAP) / ncols))) : CARD_WIDTH;
      const w = ncols * cardWidth + (ncols-1)*GAP + 2*inset;
      const rows = Math.ceil(group.members.length / ncols);
      const h = rows * CARD_HEIGHT + (rows-1)*GAP + (group.cyclic ? GROUP_HEADER + inset : 0);
      const left = x + (i % across) * (CARD_WIDTH + GAP);
      boxes.set(group.id, { x:left, y, width:w, height:h });
      group.members.forEach((id, j) => cards.set(id, { x:left + inset + (j % ncols)*(cardWidth + GAP),
        y:y + (group.cyclic ? GROUP_HEADER : 0) + Math.floor(j / ncols)*(CARD_HEIGHT + GAP), width:cardWidth, height:CARD_HEIGHT }));
      occupied = Math.max(occupied, left - x + w);
      bottom = Math.max(bottom, y + h);
      if ((i+1) % across === 0) y += h + GAP;
    });
    rightEdge.set(level, x + occupied);
    x += occupied + GUTTER;
  }
  let railCount = 0;
  const edges = topology.clusters.flatMap(group => group.depends.map(from => {
    const a = boxes.get(from)!, b = boxes.get(group.id)!;
    const x1 = a.x + a.width, y1 = a.y + a.height/2, x2 = b.x-3, y2 = b.y + b.height/2;
    // Leave the widest box in this layer before turning, so a smaller sibling's
    // line cannot pass behind the circular group above or below it.
    const level = topology.levels.get(from)!;
    const exitX = rightEdge.get(level)!;
    const start = `M${x1} ${y1} H${exitX}`;
    let path: string;
    if (topology.levels.get(group.id)! === level + 1) {
      const mid = (exitX+x2)/2;
      path = `${start} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
    } else {
      const rail = bottom + PAD + (railCount++ % 6) * 6;
      path = `${start} h7 q6 0 6 6 V${rail-5} q0 5 5 5 H${x2-17} q5 0 5 -5 V${y2+5} q0 -5 5 -5 H${x2}`;
    }
    return { from, to:group.id, path };
  }));
  return { headings, cards, boxes, edges, width:Math.max(1, x - GUTTER + PAD), height:bottom + PAD + (railCount ? 44 : 0) };
}
