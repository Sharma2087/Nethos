// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { LoopView } from '../../src/core/loops/preview';
import { scopeChoices } from '../../src/core/loops/preview';

/** A human previews this text before copying it to another conversation. */
export function workflowBriefing(project: { id: string; name: string }, view: LoopView, threadId: string, includeNotes = false): string | undefined {
  if (view.policy.project !== project.id) return;
  const thread = view.policy.threads.find(item => item.id === threadId);
  if (!thread) return;
  const { policy } = view;
  const row = policy.preview ? view.rows.find(item => item.id === threadId) : undefined;
  const scopeKeys = new Set(scopeChoices([thread]).map(scope => scope.key));
  const mode = policy.preview ? 'preview' : view.window?.endedAt ? 'paused' : 'off';
  const toolName = ({ claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' } as Record<string, string>)[thread.tool] ?? thread.tool;
  const lines = [
    project.name + ' · ' + thread.title,
    toolName + ' · ' + thread.id,
    ...(thread.branch ? ['Enrolled branch: ' + thread.branch] : []),
    ...(thread.cwd ? ['Enrolled checkout: ' + thread.cwd] : []),
    '',
    'Project goal: ' + (policy.goal || 'No goal saved'),
    ...policy.scopes.filter(scope => scopeKeys.has(scope.key)).map(scope => 'Scope goal: ' + scope.goal),
    ...(policy.check ? ['Ready for review when: ' + policy.check] : []),
    '',
    'Workflow ' + mode + ' · revision ' + policy.revision,
  ];
  if (row) {
    lines.push('Observation: ' + row.label);
    if (row.observedAt) lines.push('Last observed: ' + new Date(row.observedAt).toISOString());
    if (row.reason) lines.push(row.reason);
    if (row.question) lines.push('Open question: ' + row.question);
    if (row.evidenceHead) lines.push('Evidence commit: ' + row.evidenceHead);
  }
  if (includeNotes) {
    for (const ref of policy.references.filter(item => item.note)) {
      lines.push('', 'Meeting note · ' + ref.label + ' · ' + ref.revision, ref.detail ?? '');
    }
  }
  return lines.join('\n');
}
