// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ReviewContext } from './merge-review';

/** A sample can support a file finding while leaving the pair unresolved. */
export function coversPair(facts: ReviewContext) {
  return facts.git !== 'unknown' && !!facts.base && !facts.limits.length && !facts.dirty.length &&
    facts.sampledPaths === facts.changedPaths && facts.files.length === facts.conflictCount &&
    facts.files.every(file => file.complete);
}
