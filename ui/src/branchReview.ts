// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { BranchDetail, RecordOverlap, RecordPacket } from './api';

export function matchesReview(detail: BranchDetail, packet: Pick<RecordPacket, 'branch' | 'head' | 'base' | 'baseHead'>): boolean {
  return detail.branch.name === packet.branch && detail.branch.head === packet.head &&
    detail.baseBranch === packet.base && detail.baseHead === packet.baseHead;
}

export function overlapStatus(o: RecordOverlap): string {
  if (o.merge === 'conflict') return 'Merge conflict';
  if (o.severity === 'both-editing') return 'Both editing';
  if (o.severity === 'intent') return 'Planned overlap';
  return o.merge === 'clean' ? 'Clean merge' : 'Merge unchecked';
}

export const amount = (n: number, noun: string, plural = noun + 's') =>
  n.toLocaleString() + ' ' + (n === 1 ? noun : plural);

export function peerOf(pair:RecordOverlap, branch:string) {
  return pair.a.branch === branch ? pair.b : pair.b.branch === branch ? pair.a : undefined;
}

/** Only active peers contribute to the collision check. Never call a shared path a conflict. */
export function reviewGroups(overlaps:RecordOverlap[], branch:string) {
  const conflicts:RecordOverlap[] = [], editing:RecordOverlap[] = [], other:RecordOverlap[] = [];
  for (const pair of overlaps) {
    const peer = peerOf(pair,branch);
    if (!peer) continue;
    if (peer.threads.length && pair.merge==='conflict') conflicts.push(pair);
    else if (peer.threads.length && pair.severity==='both-editing') editing.push(pair);
    else other.push(pair);
  }
  return {conflicts,editing,other};
}

/** A path can conflict in several pairs. Count it once per pair, even on older truncated records. */
export function conflictDigest(pairs:RecordOverlap[]) {
  const paths = new Map<string,number>();
  const seen = new Set<string>();
  let partial = false;
  for (const o of pairs) {
    if (o.merge !== 'conflict') continue;
    const key = JSON.stringify([o.a.branch,o.b.branch].sort());
    if (seen.has(key)) continue;
    seen.add(key);
    const unique = new Set(o.conflictFiles);
    if (!unique.size || (o.conflictFileCount === undefined ? unique.size >= 60 : unique.size < o.conflictFileCount)) partial=true;
    for (const path of unique) paths.set(path,(paths.get(path) ?? 0)+1);
  }
  const repeated=[...paths].filter(([,count])=>count>1).sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]));
  return {files:paths.size, pairs:seen.size, partial, repeated};
}
