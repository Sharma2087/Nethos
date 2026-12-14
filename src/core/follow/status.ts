// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { FollowSource, SourceStatus } from './types';

/** Legacy successful checks still carry a trustworthy timestamp; failed attempts do not. */
export function lastSuccessfulRead(status: SourceStatus): number | undefined {
  return status.lastSuccessAt ?? (!status.error ? status.checkedAt : undefined);
}

export function afterSourceRead(previous: SourceStatus | undefined, attempt: SourceStatus): SourceStatus {
  const lastSuccessAt = attempt.error ? lastSuccessfulRead(previous ?? {}) : attempt.checkedAt;
  return { ...attempt, ...(lastSuccessAt !== undefined ? { lastSuccessAt } : {}),
    ...(attempt.error && previous?.found !== undefined ? { found: previous.found } : {}),
    ...(attempt.error && previous?.refreshNeeded ? { refreshNeeded: true } : {}) };
}

export function requestSourceRefresh(previous: SourceStatus | undefined): SourceStatus {
  return { ...previous, lastSuccessAt: lastSuccessfulRead(previous ?? {}), checkedAt: undefined, refreshNeeded: true };
}

export function sourceFreshness(source: Pick<FollowSource, 'enabled' | 'everyMin'> & { status: SourceStatus }, now = Date.now()): {
  state: 'paused' | 'checking' | 'never' | 'error' | 'stale' | 'fresh'; lastSuccessAt?: number;
} {
  const lastSuccessAt = lastSuccessfulRead(source.status);
  const state = !source.enabled ? 'paused' : source.status.running ? 'checking' : source.status.error ? 'error' : !lastSuccessAt ? 'never' : source.status.refreshNeeded || now - lastSuccessAt > source.everyMin * 60_000 ? 'stale' : 'fresh';
  return { state, lastSuccessAt };
}
