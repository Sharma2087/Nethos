// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { git, pool, run } from '../util';
import type { PickedProject } from './metrics';
import type { WidgetQuery } from './types';

interface CommitDay { day: number; month: string; weekday: string; count: number }
export type CommitObservation = { branch: string; head: string; days: CommitDay[] } | { error: string };

const weekdays = ['sun','mon','tue','wed','thu','fri','sat'];
const maxCommits = 100_000;

function startOfWindow(now: number, query: WidgetQuery) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (query.days) start.setDate(start.getDate() - query.days + 1);
  else start.setMonth(start.getMonth() - (query.months ?? 12) + 1, 1);
  return start;
}

function calendarCounts(stamps: number[], start: Date, now: number): CommitDay[] {
  const days = new Map<number, CommitDay>();
  for (const d = new Date(start); d.getTime() <= now; d.setDate(d.getDate() + 1)) {
    days.set(d.getTime(), { day: d.getTime(), month: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'),
      weekday: weekdays[d.getDay()], count: 0 });
  }
  for (const stamp of stamps) {
    if (stamp > now) continue;
    const bin = days.get(new Date(stamp).setHours(0, 0, 0, 0));
    if (bin) bin.count++;
  }
  return [...days.values()];
}

/** Share bounded, immutable reads by tip. Refresh always resolves the actual local ref again. */
export class CommitHistories {
  private cache = new Map<string, Promise<number[]>>();

  private timestamps(dir: string, head: string, start: Date): Promise<number[]> {
    const key = JSON.stringify([dir, head, start.getTime()]);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const read = (async () => {
      const result = await run('git', ['--git-dir=.', '--no-optional-locks', '--no-replace-objects', 'log', '--no-patch', '--no-notes', '--no-decorate', '--no-show-signature',
        '--format=%ct', '--since-as-filter=@' + Math.floor(start.getTime() / 1000), '--max-count=' + (maxCommits + 1), head, '--'],
        {cwd:dir, timeoutMs:20_000, maxBuffer:2 * 1024 * 1024, env:{...process.env, GIT_NO_LAZY_FETCH:'1', GIT_ALLOW_PROTOCOL:''}});
      if (result.code) throw Error('Git could not read the complete history.');
      const stamps = result.stdout.trim() ? result.stdout.trim().split('\n') : [];
      if (stamps.length > maxCommits) throw Error('Over 100,000 commits in this window. Choose a shorter window.');
      if (stamps.some(stamp => !/^\d+$/.test(stamp))) throw Error('Git returned an unreadable commit date.');
      return stamps.map(stamp => Number(stamp) * 1000);
    })();
    if (this.cache.size >= 24) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, read);
    void read.catch(() => { if (this.cache.get(key) === read) this.cache.delete(key); });
    return read;
  }

  async observe(projects: PickedProject[], query: WidgetQuery, now: number) {
    const named = query.filters?.find(f => f.field === 'branch')?.value;
    const start = startOfWindow(now, query);
    const pairs = await pool(projects, 3, async (project): Promise<[string, CommitObservation]> => {
      const repo = project.repository;
      const branch = typeof named === 'string' ? named : repo?.baseBranch;
      if (!repo || !branch) return [project.id, { error: 'No configured Git repository or base branch.' }];
      const dir = repo.commonDir;
      const [ref, shallow] = await Promise.all([
        git(dir, ['--git-dir=.', 'show-ref', '--verify', '--hash', 'refs/heads/' + branch]),
        git(dir, ['--git-dir=.', 'rev-parse', '--is-shallow-repository']),
      ]);
      const head = ref.stdout.trim();
      if (ref.code || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return [project.id, { error: 'Local branch “' + branch + '” is unavailable.' }];
      if (shallow.code || shallow.stdout.trim() !== 'false') return [project.id, { error: 'A complete local history is required for “' + branch + '”.' }];
      try {
        const stamps = await this.timestamps(dir, head, start);
        return [project.id, { branch, head, days: calendarCounts(stamps, start, now) }];
      } catch (e) {
        return [project.id, { error: (e as Error).message }];
      }
    });
    return new Map(pairs);
  }
}
