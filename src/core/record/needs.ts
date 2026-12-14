// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { reviewPriorities, comparePriority, type Priority } from '../coord/priority';
import type { ThreadView } from '../coord/types';
import type { Branch, Project, Session } from '../types';
import type { RecordNeed, RecordOverlap, RecordThread } from './schema';
import { conflictFileLabel, toThread } from './schema';

/**
 * What needs you across every project, most consequential first:
 *
 *   blocking  an agent's question or approval that other work is waiting behind
 *   conflict  two live threads whose work conflicts
 *   question  the other agent questions, oldest first
 *   ready     branches the evidence calls ready to merge, oldest first
 *
 * Slack and mail items are not part of this list; they stay in the window.
 */
export interface NeedsInput {
  project: Project;
  sessions: Map<string, Session>;
  views: ThreadView[];
  overlaps: RecordOverlap[];
}

const ORDER: Record<RecordNeed['rank'], number> = { blocking: 0, conflict: 1, question: 2, ready: 3 };
const WAITING = (v: ThreadView) => v.phase === 'asked' || v.phase === 'approval';

export function rankNeeds(inputs: NeedsInput[]): RecordNeed[] {
  const out: RecordNeed[] = [];
  const priorities=new Map<RecordNeed,Priority>();
  for (const { project, sessions, views, overlaps } of inputs) {
    const p = { id: project.id, name: project.name };
    const thread = (v: ThreadView): RecordThread | undefined => {
      const s = sessions.get(v.id);
      return s ? toThread(s, v) : undefined;
    };
    const ranks=reviewPriorities(views);
    for (const v of views.filter(WAITING)) {
      const rank=ranks.get(v.id)!;
      const blocking = rank.tier>0;
      const t = thread(v);

      out.push({
        rank: blocking ? 'blocking' : 'question',
        project: p,
        branch: v.branch,
        thread: t,
        title: t?.ask ?? (v.phase === 'approval' ? 'Waiting on your approval' : 'Asked you a question'),
        detail: blocking ? rank.reason : undefined,
        since: v.since,
      });
      priorities.set(out[out.length-1],rank);
    }
    const live = (ids: string[]) => ids.some((id) => sessions.get(id)?.live);
    for (const o of overlaps) {
      if (o.severity !== 'conflict' || !live(o.a.threads) || !live(o.b.threads)) continue;
      out.push({
        rank: 'conflict',
        project: p,
        branch: o.a.branch,
        title: `${o.a.branch} and ${o.b.branch} conflict`,
        detail: (conflictFileLabel(o) ?? 'Merge conflict') + (o.conflictFiles.length ? ': ' + o.conflictFiles.slice(0, 2).join(', ') : '') + (o.conflictFiles.length > 2 ? ', …' : '') + (o.crossTool ? ` (${o.a.tools.join('/')} and ${o.b.tools.join('/')})` : ''),
        since: o.firstSeenAt,
      });
    }
    for (const b of project.branches.filter((x: Branch) => x.state === 'ready' && x.evidence?.verdict === 'ready')) {
      out.push({ rank: 'ready', project: p, branch: b.name, title: `${b.name} is ready to merge`, detail: b.features[0], since: b.lastActivityAt });
    }
  }
  // Oldest first within a rank: what has waited longest comes up first.
  return out.sort((a, b) => ORDER[a.rank] - ORDER[b.rank] || (priorities.has(a) && priorities.has(b) ? comparePriority(priorities.get(a)!,priorities.get(b)!) : 0) || a.since - b.since);
}
