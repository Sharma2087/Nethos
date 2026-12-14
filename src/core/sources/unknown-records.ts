// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { STATUS_LIMITS } from '../status';
import type { ToolId } from '../types';

const known: Record<string, Set<string>> = {
  claude: new Set('user assistant system progress attachment summary file-history-snapshot queue-operation last-prompt custom-title ai-title agent-name agent-color agent-setting saved_hook_context pr-link mode worktree-state permission-mode compact-boundary stop_hook_summary'.split(' ')),
  codex: new Set('session_meta turn_context response_item event_msg compacted'.split(' ')),
  cursor: new Set(['user', 'assistant', 'tool', 'system', 'turn_ended']),
};
export interface UnknownRecords { total: number; kinds: Record<string, number> }
export function countUnknown(tool: ToolId, rows: Record<string, unknown>[]): UnknownRecords | undefined {
  const names = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    const raw = tool === 'cursor' ? row.type ?? row.role : row.type;
    if (typeof raw === 'string' && known[tool]?.has(raw)) continue;
    const name = typeof raw === 'string' && /^[a-zA-Z][\w.-]{0,63}$/.test(raw) ? raw : '(unrecognized)';
    total++;
    if (names.has(name) || names.size < STATUS_LIMITS.unknownKinds) names.set(name, (names.get(name) ?? 0) + 1);
  }
  return total ? { total, kinds: Object.fromEntries(names) } : undefined;
}
export function combineUnknown(readings: UnknownRecords[]): UnknownRecords | undefined {
  if (!readings.length) return;
  const counts = new Map<string,number>();
  for (const value of readings) for (const [name,n] of Object.entries(value.kinds)) counts.set(name,(counts.get(name) ?? 0)+n);
  const sorted = [...counts].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
  return { total: readings.reduce((n,r) => n+r.total,0), kinds: Object.fromEntries(sorted.slice(0,STATUS_LIMITS.unknownKinds)) };
}
