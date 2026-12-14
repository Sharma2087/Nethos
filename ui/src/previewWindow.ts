// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export type PreviewDuration = 'hour' | 'morning' | 'open';

export function previewEnd(duration: PreviewDuration, start: Date): number | undefined {
  if (duration === 'open') return undefined;
  if (duration === 'hour') return start.getTime() + 3_600_000;
  const next = new Date(start);
  next.setHours(7, 30, 0, 0);
  if (next <= start) next.setDate(next.getDate() + 1);
  return next.getTime();
}
