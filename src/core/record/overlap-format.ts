// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RecordOverlap } from './schema';

/** Older records keep only the first 60 conflicting paths. */
export function conflictFileLabel(o: RecordOverlap, noun = 'file'): string | undefined {
  const count = o.conflictFileCount ?? o.conflictFiles.length;
  if (!count) return undefined;
  const prefix = o.conflictFileCount === undefined && count >= 60 ? 'at least ' : '';
  return prefix + count + ' ' + noun + (count === 1 ? '' : 's');
}
