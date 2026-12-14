// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';
import type { ThreadStatus } from '../../src/core/status';
import { statusChip } from './format';

let time = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    time = Date.now();
    timer = setInterval(() => { time = Date.now(); for (const notify of listeners) notify(); }, 15_000);
  }
  return () => { listeners.delete(listener); if (!listeners.size) { clearInterval(timer); timer = undefined; } };
}
export const useStatusClock = () => useSyncExternalStore(subscribe, () => time, () => time);
export function StatusChip({ status }: { status?: ThreadStatus }) {
  const c = statusChip(status, useStatusClock());
  return <span className={'thread-status ' + c.kind + (c.full ? ' confirmed' : '') + (c.pulse ? ' pulse' : '')} title={c.title}>
    <span className="status-mark" aria-hidden="true">{c.kind === 'handed-back' ? '✓' : c.kind === 'self-waiting' ? '◷' : c.kind === 'unknown' ? '?' : ''}</span>
    <span>{c.word}{c.clock && ' · ' + c.clock}</span>
  </span>;
}
