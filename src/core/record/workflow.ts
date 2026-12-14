// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ThreadView } from '../coord/types';
import { decideLoop, type LoopDecision, type LoopView } from '../loops/preview';
import { reviewGroup } from '../loops/summary';
import type { Project, SourceHealth } from '../types';
import { clip } from '../util';
import { RECORD_VERSION, TITLE_MAX, type RecordWorkflow, type RecordWorkflowThread } from './schema';

function observation(row: LoopDecision): RecordWorkflowThread {
  return {
    title: clip(row.title, TITLE_MAX) ?? '',
    tool: row.tool,
    status: row.label,
    group: reviewGroup(row),
    ...(row.observedAt !== undefined && { observedAt: row.observedAt }),
  };
}

export function recordWorkflow(project: Project, view: LoopView, threads: ThreadView[], health: SourceHealth[], now = Date.now()): RecordWorkflow {
  const { policy } = view;
  const current = new Map(decideLoop(policy, project, threads, health).map(row => [row.id, observation(row)]));
  const enrollment: RecordWorkflowThread[] = policy.threads.map(person => ({
    ...(current.get(person.id) ?? { title: clip(person.title, TITLE_MAX) ?? '', tool: person.tool, status: 'Not observing', group: 'enrolled' }),
    ...(person.branch && { branch: person.branch }),
  }));
  const retained = !policy.preview && view.window?.endedAt !== undefined
    ? { endedAt: view.window.endedAt, threads: (view.window.finalRows ?? []).map(observation) }
    : undefined;
  const needs = (rows: RecordWorkflowThread[]) => rows.filter(row => row.group === 'needs').length;
  return {
    v: RECORD_VERSION,
    at: now,
    project: { id: project.slug, name: project.name },
    mode: policy.preview ? 'preview' : retained ? 'retained' : policy.revision ? 'off' : 'unconfigured',
    goal: policy.goal,
    check: policy.check,
    ...(policy.preview && policy.until !== undefined && { until: policy.until }),
    needsReview: needs(enrollment),
    threads: enrollment,
    ...(retained && { retained: { ...retained, needsReview: needs(retained.threads) } }),
  };
}
