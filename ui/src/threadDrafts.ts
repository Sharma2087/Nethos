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
}

const EMPTY: ThreadDraft = Object.freeze({ text: '', model: '', effort: '', revision: 0, edited: false });

/** Window memory only. Drafts are never written to a repo, browser storage or an agent. */
export function createThreadDraftStore() {
  const drafts = new Map<string, ThreadDraft>();
  const listeners = new Map<string, Set<() => void>>();
  const get = (id: string) => drafts.get(id) ?? EMPTY;
  const update = (id: string, change: Partial<ThreadDraft>) => {
    drafts.set(id, Object.freeze({ ...get(id), ...change, revision: get(id).revision + 1 }));
    for (const listener of listeners.get(id) ?? []) listener();
  };
  return {
    get,
    subscribe(id: string, listener: () => void) {
      const set = listeners.get(id) ?? new Set<() => void>(); set.add(listener); listeners.set(id, set);
      return () => { set.delete(listener); if (!set.size) listeners.delete(id); };
    },
    text(id: string, text: string, question?: string) {
      const current = get(id);
      update(id, { text, edited: true, loop: text ? current.loop : undefined, replyKey: text ? (current.replyKey === undefined ? question ?? null : current.replyKey) : undefined });
    },
    bindQuestion(id:string,question?:string | null) { update(id,{replyKey:question}); },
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
      update(id, { text: '', edited: true, loop:undefined, replyKey:undefined }); return true;
    },
  };
}

export const threadDrafts = createThreadDraftStore();
