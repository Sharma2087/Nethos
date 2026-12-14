// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Decision, Project, RecordNote, ThreadView } from './api';

export interface WorkingThreadGroup {
  key: string;
  label: string;
  checkout?: string;
  threads: ThreadView[];
}

export function groupWorkingThreads(threads: ThreadView[], branches: Project['branches']): WorkingThreadGroup[] {
  const membership = new Map(branches.map(({ name, sessionIds }) => [name, new Set(sessionIds)]));
  const groups = new Map<string, WorkingThreadGroup>();
  // Preserve the order of the most recent thread in each group.
  for (const thread of threads) {
    const feature = thread.feature;
    const branch = thread.branch;
    // A defined project can include sessions from several repositories. A name
    // recorded by an agent alone cannot identify one branch across checkouts.
    const checkout = !feature && branch && !membership.get(branch)?.has(thread.id) ? thread.cwd : undefined;
    const key = feature ? `feature:${feature.id}` : branch ? `branch:${JSON.stringify([branch, checkout])}` : 'unassigned';
    let group = groups.get(key);
    if (!group) {
      group = { key, label: feature?.title ?? branch ?? 'No feature or branch', checkout, threads: [] };
      groups.set(key, group);
    }
    group.threads.push(thread);
  }
  return [...groups.values()];
}

// A rescan must never turn an explicit selection into the default set of answers.
export type DecisionEntry = Decision | RecordNote;

function sameEntry(a: DecisionEntry, b: DecisionEntry): boolean {
  if (a.at !== b.at || a.branch !== b.branch || a.tool !== b.tool || a.head !== b.head) return false;
  if ('answer' in a)
    return 'answer' in b && a.threadId === b.threadId && a.question === b.question && a.answer === b.answer;
  return 'text' in b && a.thread === b.thread && a.kind === b.kind && a.text === b.text;
}

export function decisionCopy(
  selected: ReadonlyMap<string, DecisionEntry>,
  all: DecisionEntry[],
  answers: Decision[],
  notes: RecordNote[],
) {
  if (!selected.size) return { ids: answers.slice(0, 25).map(d => d.id), hidden: 0, issue: '' };
  const current = new Map(all.map(entry => [entry.id, entry]));
  const visible = new Set([...answers, ...notes].map(entry => entry.id));
  let hidden = 0;
  for (const [id, entry] of selected) {
    const latest = current.get(id);
    if (!latest || !sameEntry(entry, latest))
      return { ids: [], hidden: 0, issue: 'A selected item changed or disappeared. Clear the selection and choose again.' };
    if (!visible.has(id)) hidden++;
  }
  if (selected.size > 200) return { ids: [], hidden, issue: 'Choose up to 200 items to copy.' };
  return { ids: [...selected.keys()], hidden, issue: '' };
}
