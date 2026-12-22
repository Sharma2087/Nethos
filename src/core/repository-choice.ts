// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TrackerStatus } from './work/trackers/types';

export const connectionLabels = { claude: 'Claude', codex: 'Codex', direct: 'Direct', local: 'Local only' };

export function repositoryLabel(source?: { via?: keyof typeof connectionLabels; implicit?: boolean }) {
  if (!source?.via) return 'Choose repository';
  return source.implicit ? 'Choose source' : connectionLabels[source.via];
}

export function trackerRoute(t: TrackerStatus) {
  const source = t.github ?? t.gitlab;
  if (source) return repositoryLabel(source);
  if (t.id === 'jira' && t.config.jiraSource === 'codex') return 'Codex';
  return t.id === 'jira' || t.id === 'linear' ? 'Direct' : '';
}

/** Choose only among the current project's remotes for one provider. Saved
 * plans and trackers keep their own exact target ahead of this suggestion. */
export function preferredRepository<T>(
  rows: T[],
  access: (row: T) => { via: string; implicit?: boolean; primary?: boolean } | undefined,
): T | undefined {
  const active = rows.filter(row => {
    const source = access(row);
    return source && !source.implicit && source.via !== 'local';
  });
  if (active.length === 1) return active[0];
  const primary = active.filter(row => access(row)?.primary);
  return primary.length === 1 ? primary[0] : undefined;
}
