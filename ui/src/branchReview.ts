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
