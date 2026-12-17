// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { populationOf } from '../../../src/core/work/population';
import { threadsForReview } from '../coordinateThreads';
import { Icon } from '../icons';
import type { BaseHealth, CoordView, WorkView } from '../api';
import { ago } from '../format';

const WEEK = 7 * 86_400_000;

/**
 * What changed in a project since you last had it open: tickets done, branches landed on base, threads
 * that handed back or stopped to ask, features finished. Each part opens the tab that has the detail.
 * The sources keep about a week, so an older visit is read as "in the last week".
 */
export function SinceStrip({
  since,
  work,
  health,
  coord,
  goto,
  dismiss,
}: {
  since: number;
  work?: WorkView;
  health?: BaseHealth;
  coord?: CoordView;
  goto: (tab: string) => void;
  dismiss: () => void;
}) {
  const now = Date.now();
  const from = Math.max(since, now - WEEK);
  const population = work && !work.progress.incomplete && populationOf(work.features);
  const done = population && !population.conflicts ? population.items.filter(({ticket:t, statusKnown}) =>
    statusKnown && t.status === 'done' && t.doneAt && t.doneAt > from && t.doneAt <= now).length : 0;
  const history = health?.history;
  const landed = history?.entries.filter(l => l.at > from).length ?? 0;
  const events = coord?.events.filter((e) => e.at > from) ?? [];
  // Threads, not events: a thread that hits five permission prompts asked once as far as you're concerned.
  const threads = (...kinds: string[]) => new Set(events.filter((e) => kinds.includes(e.kind)).map((e) => e.threadId ?? e.text)).size;
  const handedBack = threads('finished', 'stopped');
  const requested = new Set(events.filter(e => e.kind === 'asked' || e.kind === 'approval').map(e => e.threadId));
  const asked = coord ? threadsForReview(coord.threads, now, coord.items).filter(t => requested.has(t.id)).length : 0;
  const finished = events.filter((e) => e.kind === 'feature-done').length;

  const parts: { text: string; tab: string }[] = [];
  if (done) parts.push({ text: `${done} ticket${done === 1 ? '' : 's'} done`, tab: 'plan' });
  if (finished) parts.push({ text: `${finished} feature${finished === 1 ? '' : 's'} finished`, tab: 'plan' });
  if (history && landed) parts.push({ text: `${landed} ${history.kind === 'gitlab' ? 'merged MR' : 'merge commit'}${landed === 1 ? '' : 's'} on ${history.ref}`, tab: 'health' });
  if (handedBack) parts.push({ text: `${handedBack} thread${handedBack === 1 ? '' : 's'} handed back`, tab: 'chats' });
  if (asked) parts.push({ text: `${asked} thread${asked === 1 ? '' : 's'} awaiting input`, tab: 'chats' });
  if (!parts.length) return null;

  return (
    <details className="since">
      <summary><Icon name="chevronRight" size={14}/>{from > since ? 'Changes in the last week' : `Changes since your visit ${ago(since)} ago`}</summary>
      <div>
        {parts.map(p => <button key={p.text} className="link-btn" onClick={() => goto(p.tab)}>{p.text}</button>)}
        <button className="btn ghost small" onClick={dismiss}>Dismiss</button>
      </div>
    </details>
  );
}
