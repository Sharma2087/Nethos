// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import type { HomeThreadSource } from '../agent/home-answer';
import { workingAt } from '../status';
import { isReady } from '../lifecycle';
import type { ThreadView } from '../coord/types';
import type { HomeView } from '../home';
import type { WorkView } from '../work';
import { DAY, HOUR, clip } from '../util';
import type { PickedProject } from './metrics';

/**
 * Every project on one page, for questions that span them ("what needs me today across
 * everything?") and for briefs. Built from what Home already holds; nothing is read again.
 */
export interface PortfolioInput {
  now: number;
  projects: PickedProject[];
  home: HomeView;
  threads: Map<string, ThreadView[]>;
  work: Map<string, WorkView | undefined>;
  /** Explicit project selection excludes unassigned messages even when every Home project is selected. */
  strictScope?: boolean;
  threadSource?: (source: HomeThreadSource) => void;
}

const ago = (now: number, at: number) => {
  const d = Math.max(0, now - at);
  return d < HOUR ? `${Math.max(1, Math.round(d / 60_000))}m` : d < DAY ? `${Math.round(d / HOUR)}h` : `${Math.round(d / DAY)}d`;
};

const first = (text?: string) =>
  clip(
    (text ?? '')
      .split('\n')
      .map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').trim())
      .find((l) => l.length > 2) ?? '',
    180,
  ) ?? '';

export function portfolioDigest(i: PortfolioInput): string {
  const { now, home } = i;
  const picked = new Set(i.projects.map((p) => p.id));
  const whole = !i.strictScope && i.projects.length === home.projects.length;
  const out: string[] = [`# All projects, as of ${new Date(now).toLocaleString('en-CA', { hour12: false }).slice(0, 17)}`, ''];

  const needs = home.needs.filter((x) => picked.has(x.projectId) || whole).sort((a, b) => a.at - b.at);
  const asks = needs.filter((x) => x.ask);
  out.push(`${asks.length} waiting on you (${asks.filter((x) => x.type === 'agent').length} agent questions, ${asks.filter((x) => x.type === 'message').length} messages); ${needs.length - asks.length} unanswered messages.`, '');
  if (needs.length) {
    out.push('## Needs you (longest wait first)');
    for (const x of needs.slice(0, 20)) {
      const where = x.type === 'agent' ? `${x.where} thread “${clip(x.title, 70)}”${x.branch ? ` on ${x.branch}` : ''}` : `${x.where}${x.from ? ` from ${x.from}` : ''}: “${clip(x.title, 70)}”`;
      let link = '';
      if (i.threadSource && x.type === 'agent' && x.threadId) {
        const ref = 'home-thread-' + createHash('sha256').update(JSON.stringify([x.projectId, x.threadId])).digest('hex').slice(0, 24);
        i.threadSource({ ref, threadId: x.threadId, projectId: x.projectId, title: x.title, project: x.project });
        link = ` [Open thread](#${ref})`;
      }
      out.push(`- [${x.project || 'no project'}] ${where}${x.snippet ? `: ${clip(x.snippet, 160)}` : ''} (${x.ask ? 'waiting on you' : 'unanswered'} ${ago(now, x.at)})${link}`);
    }
    if (needs.length > 20) out.push(`- and ${needs.length - 20} more`);
    out.push('');
  }

  out.push('## Projects');
  for (const p of i.projects) {
    const open = p.branches.filter((b) => !b.isBase);
    const n = (st: string) => open.filter((b) => (st === 'ready' ? isReady(b) : b.state === st)).length;
    const threads = i.threads.get(p.id) ?? [];
    const by = (ph: string) => threads.filter(t => ph === 'working' ? workingAt(t.status, now) : t.status?.status === (ph === 'finished' ? 'handed-back' : ph));
    const week = p.landed.filter((l) => l.at >= now - 7 * DAY);
    const w = i.work.get(p.id);
    const v = !w?.progress?.incomplete && w?.features.some((f) => f.hasStatus) ? w.velocity : undefined;
    out.push(`### ${p.name}`);
    out.push(
      `Threads: ${p.waiting} waiting on you, ${p.working} working, ${by('finished').length} finished recently, ${by('stopped').length} stopped. ` +
        `Branches: ${n('working')} working, ${n('active')} in progress, ${n('ready')} ready to merge, ${n('stalled')} stalled. ` +
        `Local branch landings in 7 days: ${week.length}.` +
        (v ? ` Tickets done: ${v.done7} in 7 days, ${v.done30} in 30; ${v.remaining.tickets} left in Now and Next.` : w?.progress?.incomplete ? ' Ticket data incomplete. Withhold progress totals.' : ' No plan with tickets.') +
        (p.health ? ` Base CI: ${p.health}.` : ''),
    );
    for (const t of by('working').slice(0, 5)) out.push(`- working: ${t.tool} “${clip(t.title, 70)}”${t.branch ? ` on ${t.branch}` : ''}${t.running ? `, running ${t.running.tool}` : ''}`);
    for (const t of by('finished').slice(0, 5)) out.push(`- finished ${ago(now, t.since)} ago: ${t.tool} “${clip(t.title, 70)}”: ${first(t.reply)}`);
    for (const t of by('stopped').slice(0, 3)) out.push(`- stopped mid-turn ${ago(now, t.since)} ago: ${t.tool} “${clip(t.title, 70)}”`);
    const ready = open.filter((b) => isReady(b)).slice(0, 5);
    if (ready.length) out.push(`- ready to merge: ${ready.map((b) => `${b.name} (+${b.ahead ?? '?'})`).join(', ')}`);
    if (week.length) out.push(`- included in the local base this week: ${week.slice(0, 6).map((l) => l.branch || clip(l.subject ?? '', 50)).join(', ')}${week.length > 6 ? `, and ${week.length - 6} more` : ''}`);
    const slow = w?.features.filter((f) => f.lane === 'now' && f.counts.remaining > 0).sort((a, b) => b.counts.remaining - a.counts.remaining).slice(0, 4) ?? [];
    if (slow.length) out.push(`- features in flight: ${slow.map((f) => `${f.title} (${f.counts.done}/${f.counts.total - f.counts.dropped} done)`).join('; ')}`);
    out.push('');
  }

  const recent = home.timeline.filter((e) => e.at >= now - DAY && (picked.has(e.projectId) || whole)).slice(0, 25);
  if (recent.length) {
    out.push('## Last 24 hours');
    for (const e of recent) out.push(`- ${ago(now, e.at)} ago [${e.project || 'messages'}] ${e.kind}: ${clip(e.text, 150)}`);
  }
  return out.join('\n');
}
