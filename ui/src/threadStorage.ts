// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { SpaceRow } from '../../src/core/thread-space';

export const disposable = (row: SpaceRow) => row.summary + row.temporary;
export const eligible = (row: SpaceRow) => !row.hold && !!(row.files || row.memory);

/** The rows shown at confirmation are exactly the ones sent for cleanup.
 * A mixed selection keeps disk-only threads untouched until disk is chosen. */
export function cleanupSelection(visible: SpaceRow[], ids: ReadonlySet<string>, includeDisk: boolean, thread?: string) {
  const picked = visible.filter(row => eligible(row) && (thread ? row.id === thread : ids.has(row.id)));
  let bytes = 0, files = 0, memory = 0;
  for (const row of picked) {
    bytes += disposable(row);
    files += row.files;
    memory += row.memory;
  }
  const optionalDisk = files > 0 && memory > 0;
  const memoryOnly = !files || (optionalDisk && !includeDisk);
  const selected = memoryOnly && files ? picked.filter(row => row.memory > 0) : picked;
  return { picked, selected, optionalDisk, memoryOnly, bytes, files, memory };
}
