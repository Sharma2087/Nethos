// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { LoopDraftGuard } from '../../src/core/loops/preview';
export interface ThreadDraft {
  text: string;
  model: string;
  effort: string;
  revision: number;
  edited: boolean;
  seeded?: string;
  loop?: LoopDraftGuard;
  replyKey?: string | null;
  route?: ReturnType<typeof import('./threadMessaging').replyRoute>;
  target?: string;
  submitting?: 'send' | 'codex' | 'claude' | 'queue';
  receipt?: import('./threadMessaging').OutgoingReply;
  /** Custom text to restore when the user switches back from a suggested answer. */
  alternate?: string;
}

const EMPTY: ThreadDraft = Object.freeze({ text: '', model: '', effort: '', revision: 0, edited: false });

/** Window memory only. Drafts are never written to a repo, browser storage or an agent. */
export function createThreadDraftStore() {
  const drafts = new Map<string, ThreadDraft>();
  const listeners = new Map<string, Set<() => void>>();
  const get = (id: string) => drafts.get(id) ?? EMPTY;
  const update = (id: string, change: Partial<ThreadDraft>, edit = true) => {
    drafts.set(id, Object.freeze({ ...get(id), ...change, revision: get(id).revision + Number(edit) }));
    for (const listener of listeners.get(id) ?? []) listener();
  };
  return {
    get,
    subscribe(id: string, listener: () => void) {
      const set = listeners.get(id) ?? new Set<() => void>(); set.add(listener); listeners.set(id, set);
      return () => { set.delete(listener); if (!set.size) listeners.delete(id); };
    },
    text(id: string, text: string, question?: string, route?: ThreadDraft['route'], target?: string) {
      const current = get(id);
      update(id, { text, route: text.trim() ? current.route ?? route : undefined, target: text.trim() ? current.target ?? target : undefined, alternate: undefined, edited: true, loop: text ? current.loop : undefined, replyKey: text ? (current.replyKey === undefined ? question ?? null : current.replyKey) : undefined });
    },
    choose(id: string, option: string | undefined, question?: string, route?: ThreadDraft['route'], target?: string) {
      const current = get(id);
      if (current.loop || (current.replyKey !== undefined && current.replyKey !== (question ?? null))) return;
      const text = option ?? current.alternate ?? current.text;
      update(id, { text, route: text.trim() ? current.route ?? route : undefined, target: text.trim() ? current.target ?? target : undefined, edited: true, replyKey: text ? question ?? null : undefined,
        alternate: option === undefined ? undefined : current.alternate ?? current.text });
    },
    bindRoute(id: string, route: ThreadDraft['route'], target?: string) { update(id, { route, target }); },
    begin(id: string, method: NonNullable<ThreadDraft['submitting']>) {
      const current = get(id);
      if (current.submitting || !current.text.trim() || current.receipt?.text.trim() === current.text.trim()) return;
      update(id, { submitting: method }, false);
      return current;
    },
    finish(id: string, receipt?: ThreadDraft['receipt']) {
      update(id, { submitting: undefined, ...(receipt && { receipt }) }, false);
    },
    clearReceipt(id: string, receipt: ThreadDraft['receipt']) {
      if (get(id).receipt === receipt) update(id, { receipt: undefined }, false);
    },
    bindQuestion(id:string,question?:string | null) { update(id,{replyKey:question, alternate:undefined}); },
    pick(id: string, model: string, effort: string) { update(id, { model, effort }); },
    fromLoop(id: string, text: string, guard: LoopDraftGuard) {
      if (get(id).text.trim()) return false;
      update(id,{text, edited:true, loop:guard});
      return true;
    },
    detach(id: string) { update(id,{loop:undefined}); },
    seed(id: string, text: string) {
      const current = get(id);
      if (!text || current.edited || (current.text && current.text !== current.seeded) || current.seeded === text) return;
      update(id, { text, seeded: text });
    },
    redraft(id: string) { if (!get(id).text) update(id, { edited: false, seeded: undefined }); },
    /** A late success cannot erase edits made after that request, even identical retyped text. */
    submitted(id: string, revision: number): boolean {
      if (get(id).revision !== revision) return false;
      update(id, { text: '', route: undefined, target: undefined, edited: true, loop:undefined, replyKey:undefined, alternate:undefined }); return true;
    },
  };
}

export const threadDrafts = createThreadDraftStore();
