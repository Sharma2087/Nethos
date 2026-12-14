// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { AgentEvent } from './api';
import { phaseForStatus, type AskPhase } from './projectChat';

export type AcrossMode = 'quick' | 'deep';
export interface AcrossOptions {
  mode: AcrossMode;
  /** Absent is all projects; an explicit empty list never broadens the request. */
  projects?: string[];
  provider?: string;
  model?: string;
  effort?: string;
  contextWindow?: number;
}
export interface AcrossTurn {
  id: number;
  phase: AskPhase;
  startedAt: number;
  lastActivityAt: number;
  q: string;
  a: string;
  mode: AcrossMode;
  projects?: string[];
  provider?: string;
  pending?: boolean;
  stopped?: boolean;
  status?: string;
  error?: string;
  ms?: number;
  firstMs?: number;
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number };
  saved?: boolean;
  sources?: import('../../src/core/agent/home-answer').HomeThreadSource[];
}
export interface AcrossState { turns: AcrossTurn[]; busy: boolean }
export type AcrossStream = (path: string, body: unknown, onEvent: (e: AgentEvent) => void, signal: AbortSignal) => Promise<void>;

/** A store independent of the mounted Home view. Tests inject a stream; imports do no browser IO. */
export function createAcrossChatStore(now: () => number = () => performance.now()) {
  let state: AcrossState = { turns: [], busy: false };
  let sequence = 0;
  let active: { id: number; ctl: AbortController; at: number } | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: AcrossState) => { state = next; for (const listener of listeners) listener(); };
  const update = (id: number, fn: (t: AcrossTurn) => AcrossTurn) => publish({ ...state, turns: state.turns.map((t) => t.id === id ? fn(t) : t) });
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async send(raw: string, options: AcrossOptions, stream: AcrossStream): Promise<boolean> {
      const question = raw.trim();
      if (!question || state.busy || (options.mode === 'deep' && options.projects !== undefined && !options.projects.length)) return false;
      // Earlier answers contain project facts too. Narrowing or switching providers must not
      // quietly send those facts outside the new Deep scope; Quick keeps its existing behavior.
      const scope = options.projects === undefined ? undefined : new Set(options.projects);
      const history = state.turns.filter((t) => !t.pending && !t.error && !t.stopped && t.a)
        .filter((t) => options.mode !== 'deep' || (!!options.provider && t.provider === options.provider &&
          (scope === undefined || (t.projects !== undefined && t.projects.every((id) => scope.has(id))))))
        .flatMap((t) => [{ role: 'user', text: t.q }, { role: 'assistant', text: t.a }]);
      const at = now();
      const turn: AcrossTurn = { id: ++sequence, q: question, a: '', mode: options.mode, phase: 'preparing', startedAt: at, lastActivityAt: at, pending: true, ...(options.mode === 'deep' ? { projects: options.projects?.slice(), provider: options.provider } : {}) };
      const run = { id: turn.id, ctl: new AbortController(), at };
      active = run;
      publish({ turns: [...state.turns.slice(-3), turn], busy: true });
      try {
        await stream('/api/ask', {
          projectId: '~everywhere', question, history, mode: options.mode,
          ...(options.mode === 'deep' ? { projects: options.projects?.slice(), provider: options.provider || undefined, model: options.model || undefined, effort: options.effort || undefined } : options.provider ? { provider: options.provider } : {}),
          ...(options.mode === 'deep' && options.contextWindow !== undefined ? { contextWindow: options.contextWindow } : {}),
        }, (event) => {
          if (active !== run || run.ctl.signal.aborted) return;
          if (event.type === 'thread-source') update(run.id, (t) => ({ ...t, sources: [...(t.sources ?? []).filter(s => s.ref !== event.source.ref), event.source] }));
          else if (event.type === 'provider') update(run.id, (t) => ({ ...t, provider: event.id }));
          else if (event.type === 'text') update(run.id, (t) => ({ ...t, a: t.a + event.text, phase: 'writing', status: undefined, firstMs: t.firstMs ?? now() - run.at, lastActivityAt: now() }));
          else if (event.type === 'status') update(run.id, (t) => ({ ...t, phase: phaseForStatus(event.text), status: event.text, lastActivityAt: now() }));
          else if (event.type === 'error') update(run.id, (t) => ({ ...t, error: event.message }));
          else if (event.type === 'done') update(run.id, (t) => ({ ...t, usage: event.usage }));
        }, run.ctl.signal);
      } catch (e) {
        if (active === run && !run.ctl.signal.aborted) update(run.id, (t) => ({ ...t, error: String((e as Error).message ?? e) }));
      } finally {
        if (active === run) {
          active = undefined;
          publish({ turns: state.turns.map((t) => t.id === run.id ? { ...t, phase: t.error ? 'failed' : 'complete', pending: false, status: undefined, ms: now() - run.at } : t), busy: false });
        }
      }
      return true;
    },
    stop() {
      const run = active;
      if (!run) return;
      active = undefined;
      run.ctl.abort();
      publish({ turns: state.turns.map((t) => t.id === run.id ? { ...t, phase: 'stopped', pending: false, stopped: true, status: undefined, ms: now() - run.at } : t), busy: false });
    },
    clear() {
      if (!state.busy) publish({ turns: [], busy: false });
    },
    markSaved(id: number) { update(id, (t) => ({ ...t, saved: true })); },
  };
}

/** Lives for the app window, so leaving Home neither loses a turn nor stops its request. */
export const acrossChat = createAcrossChatStore();
