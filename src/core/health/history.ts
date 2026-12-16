// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { git } from '../util';
import { gitlab } from './ci';

export interface HistoryEntry {
  sha: string;
  at: number;
  subject: string;
  request?: number;
  source?: string;
}

export interface TargetHistory {
  kind: 'gitlab' | 'merges';
  ref: string;
  remote?: string;
  head?: string;
  issue?: string;
  entries: HistoryEntry[];
}

/** Calendar days including today, using local midnight even across a DST change. */
export function historyStart(now: number, days: number) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  return start.getTime();
}

/** Git evidence, independent of agent filters and of the live state of any MR.
 * Only use a remote when this exact target tracks it. Never union unrelated remotes. */
export async function targetHistory(
  root: string, base: string, localHead: string | undefined, upstream: string | undefined,
  remotes: { name: string; url: string; head?: string }[], now: number,
): Promise<TargetHistory> {
  const remote = remotes.find(r => upstream === r.name + '/' + base);
  const project = remote && gitlab.target(remote.name, remote.url)?.project;
  const head = remote ? remote.head : localHead;
  const result: TargetHistory = {
    kind: project ? 'gitlab' : 'merges', ref: remote ? remote.name + '/' + base : base,
    remote: remote?.name, head, entries: [],
  };
  if (!head || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head))
    return { ...result, issue: 'Target revision unavailable' };
  const shallow = await git(root, ['rev-parse', '--is-shallow-repository']);
  if (shallow.code || shallow.stdout.trim() !== 'false')
    return { ...result, issue: shallow.stdout.trim() === 'true' ? 'Shallow checkout · history incomplete' : 'History unavailable' };

  // Syncing the target into an integration branch can move older target
  // merges off the first-parent line. Require both target and MR footer.
  const start = historyStart(now, 10);
  const log = await git(root, ['--no-replace-objects', 'log', '--merges', '--no-show-signature',
    ...(project ? ['--max-parents=2', '--grep=^See merge request '] : ['--first-parent']),
    '--since-as-filter=' + Math.floor(start / 1000), '-z', '--format=%H%x00%ct%x00%s%x00%b', head, '--']);
  if (log.code) return { ...result, issue: 'Couldn’t read merge history' };
  const fields = log.stdout.split('\0');
  const seen = new Set<number>();
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [sha, ct, subject, body] = fields.slice(i, i + 4);
    const at = Number(ct) * 1000;
    if (!Number.isFinite(at) || at < start || at > now) continue;
    if (!project) {
      result.entries.push({ sha, at, subject });
      continue;
    }
    const source = /^Merge branch '(.+)' into '(.+)'$/.exec(subject);
    // GitLab can append a CI directive after the MR reference.
    const trailer = body.trimEnd().replace(/\s+\[(?:skip ci|ci skip)\]$/i, '');
    const footer = /^See merge request (.+)!([1-9]\d*)$/.exec(trailer.split(/\r?\n/).at(-1) ?? '');
    if (!source || source[2] !== base || !footer || footer[1].toLowerCase() !== project.toLowerCase()) continue;
    const request = Number(footer[2]);
    if (!Number.isSafeInteger(request) || seen.has(request)) continue;
    seen.add(request);
    result.entries.push({ sha, at, subject, source: source[1], request });
  }
  result.entries.sort((a, b) => b.at - a.at);
  return result;
}
