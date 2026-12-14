// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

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
  const from = Math.max(since, Date.now() - WEEK);
  const byFeature = new Map<string, number>();
  for (const f of work?.features ?? []) {
    const n = f.tickets.filter((t) => t.status === 'done' && (t.doneAt ?? 0) > from).length;
    if (n) byFeature.set(f.key, n);
  }
  const done = [...byFeature.values()].reduce((a, b) => a + b, 0);
  const top = [...byFeature].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const landed = health?.landings.filter((l) => l.at > from).length ?? 0;
  const events = coord?.events.filter((e) => e.at > from) ?? [];
  // Threads, not events: a thread that hits five permission prompts asked once as far as you're concerned.
  const threads = (...kinds: string[]) => new Set(events.filter((e) => kinds.includes(e.kind)).map((e) => e.threadId ?? e.text)).size;
  const handedBack = threads('finished', 'stopped');
  const asked = threads('asked', 'approval');
  const waiting = coord?.items.filter((i) => i.status === 'open').length ?? 0;
  const finished = events.filter((e) => e.kind === 'feature-done').length;

  const parts: { text: string; tab: string; title?: string }[] = [];
  if (done) parts.push({ text: `${done} ticket${done === 1 ? '' : 's'} done (${top.map(([k, n]) => `${k} ${n}`).join(', ')}${byFeature.size > 3 ? ', …' : ''})`, tab: 'plan' });
  if (finished) parts.push({ text: `${finished} feature${finished === 1 ? '' : 's'} finished`, tab: 'plan' });
  if (landed) parts.push({ text: `${landed} landed on base`, tab: 'health' });
  if (handedBack) parts.push({ text: `${handedBack} thread${handedBack === 1 ? '' : 's'} handed back`, tab: 'coord' });
  if (asked) parts.push({ text: `${asked} thread${asked === 1 ? '' : 's'} asked you something${waiting ? ` (${waiting} still waiting)` : ''}`, tab: 'coord' });

  return (
    <div className="since">
      <span className="since-when">Since you looked {from > since ? 'in the last week' : `${ago(since)} ago`}</span>
      {parts.length ? (
        parts.map((p, i) => (
          <button key={i} className="link-btn" onClick={() => goto(p.tab)}>
            {p.text}
          </button>
        ))
      ) : (
        <span className="muted">nothing new</span>
      )}
      <span className="spacer" />
      <button className="btn ghost small" onClick={dismiss} aria-label="Hide until next time">
        ✕
      </button>
    </div>
  );
}
