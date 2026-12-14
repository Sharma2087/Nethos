// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project, SourceHealth } from '../types';
import type { ThreadView } from '../coord/types';
import { decideLoop, type LoopPolicy, type LoopReplyGuard, type LoopHandoffGuard } from './preview';

function currentRow(policy: LoopPolicy, p: Project, threads: ThreadView[], health: SourceHealth[], id: string, revision: number) {
  if (!policy.preview || policy.project !== p.id || policy.revision !== revision || (policy.until !== undefined && policy.until <= Date.now()))
    throw new Error('This workflow changed or ended. Reopen its run review.');
  const row = decideLoop(policy, p, threads, health).find((r) => r.id === id);
  if (!row?.observedAt || !row.goal || row.state !== 'needs') throw new Error('This thread or its project evidence changed. Reopen its run review.');
  return row;
}

export function reviewSuggestion(policy: LoopPolicy, p: Project, threads: ThreadView[], health: SourceHealth[], id: string, guard: LoopReplyGuard) {
  if (!guard || guard.project !== p.id || guard.thread !== id || (guard.kind !== undefined && guard.kind !== 'reply'))
    throw new Error('The selected thread or project changed.');
  const row = currentRow(policy, p, threads, health, id, guard.revision);
  if (!row.candidate || !row.question || row.question !== guard.question || row.observedAt !== guard.observedAt)
    throw new Error('The observed question changed. Review the current thread before replying.');
  return { thread: id, text: row.candidate, guard };
}

export function reviewContext(policy: LoopPolicy, p: Project, threads: ThreadView[], health: SourceHealth[], id: string, revision: number) {
  const row = currentRow(policy, p, threads, health, id, revision);
  return JSON.stringify({
    project: p.name,
    revision,
    goal: row.goal,
    completion: policy.check,
    observation: row.label,
    question: row.question,
    proposedReply: row.candidate,
    reason: row.reason,
    references: policy.references.map((ref) => ({
      label: ref.label,
      source: ref.source,
      revision: ref.revision,
      excerpt: ref.detail?.slice(0, 1800),
      ...(ref.note && { provenance: 'Entered by the user in this project workflow', updatedAt: ref.note.updatedAt, createdAt: ref.note.createdAt }),
    })),
  });
}

/** Construct the packet from currently enrolled threads and Work Record evidence on the source head. */
export function reviewHandoff(
  policy: LoopPolicy,
  project: Project,
  threads: ThreadView[],
  health: SourceHealth[],
  destination: string,
  guard: LoopHandoffGuard,
) {
  if (
    !guard ||
    guard.project !== project.id ||
    policy.project !== project.id ||
    guard.revision !== policy.revision ||
    !policy.preview ||
    (policy.until !== undefined && policy.until <= Date.now()) ||
    !destination ||
    destination !== guard.destination ||
    destination === guard.source
  )
    throw new Error('Select another enrolled thread in the current workflow.');
  const rows = decideLoop(policy, project, threads, health);
  const source = rows.find((r) => r.id === guard.source);
  const target = rows.find((r) => r.id === destination);
  if (!source?.evidenceHead || source.evidenceHead !== guard.head || source.label !== 'Ready for review')
    throw new Error('The source check or commit changed. Review its latest evidence.');
  if (!target?.goal || target.observedAt === undefined)
    throw new Error('The recipient is outside the current workflow or its provider scan is incomplete.');
  const enrolled = policy.threads.find((t) => t.id === source.id)!;
  const text = [
    'Handoff from ' + source.title + ' (' + project.name + ')',
    'Branch: ' + enrolled.branch,
    'Commit: ' + source.evidenceHead,
    'Recorded check: ' + source.reason,
    'Please review this result against your goal before continuing.',
  ].join('\n');
  return { thread: destination, text, guard };
}
