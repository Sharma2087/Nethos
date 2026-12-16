// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';

/** Only an opaque question key and ownership state reach the renderer. Draft text stays in that window. */
export interface ReplyEditView {
  key: string;
  owner: 'free' | 'you' | 'other';
}
export interface ReplyEditor {
  key: string;
  window: string;
}
export const REPLY_EDIT_TTL = 45_000;
const changed = () => new Error('The question or its reply changed. Review the thread before using your draft.');
const occupied = () => new Error('Another Nethos window is already replying to this question.');
type Entry = { identity: string; key: string; owner?: string; until: number };

/** One request per click, even if a response is lost and the same POST is replayed.
 * The window token changes at restart. Keep only opaque IDs, never reply bodies. */
export class ReplyAttempts {
  private pending = new Set<string>();
  private finished = new Set<string>();

  async once<T>(id: unknown, request: () => Promise<T>): Promise<T> {
    if (id === undefined) return request(); // Earlier desktop clients
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Refresh this thread before sending.');
    if (this.pending.has(id) || this.finished.has(id))
      throw new Error('Already submitted. Check the conversation before sending again.');
    this.pending.add(id);
    try {
      return await request();
    } finally {
      this.pending.delete(id);
      this.finished.add(id);
      if (this.finished.size > 2048) this.finished.delete(this.finished.values().next().value!);
    }
  }
}

export class ReplyEdits {
  private entries = new Map<string, Entry>();
  private pending = new Map<string, symbol>();
  constructor(
    private notify: (thread: string) => void,
    private now = Date.now,
  ) {}

  private current(thread: string, identity: string | undefined) {
    const previous = this.entries.get(thread);
    if (!identity) {
      this.entries.delete(thread);
      return undefined;
    }
    if (previous?.identity === identity) {
      if (!this.pending.has(thread) && previous.until <= this.now()) previous.owner = undefined;
      return previous;
    }
    const entry: Entry = { identity, key: randomUUID(), until: 0 };
    this.entries.set(thread, entry);
    return entry;
  }

  view(thread: string, identity: string | undefined, window?: string): ReplyEditView | undefined {
    const entry = this.current(thread, identity);
    if (!entry) return;
    return { key: entry.key, owner: entry.owner === window && window ? 'you' : entry.owner || this.pending.has(thread) ? 'other' : 'free' };
  }

  claim(thread: string, identity: string | undefined, editor: ReplyEditor) {
    if (!editor || typeof editor.window !== 'string' || !/^[a-f0-9-]{36}$/i.test(editor.window))
      throw new Error('Reopen this thread to edit its reply.');
    const entry = this.current(thread, identity);
    if (!entry || editor.key !== entry.key) throw changed();
    if (this.pending.has(thread) || (entry.owner && entry.owner !== editor.window)) throw occupied();
    const fresh = !entry.owner;
    entry.owner = editor.window;
    entry.until = this.now() + REPLY_EDIT_TTL;
    if (fresh) this.notify(thread);
  }

  release(thread: string, editor: ReplyEditor) {
    const entry = this.entries.get(thread);
    if (!entry || !editor || entry.key !== editor.key || entry.owner !== editor.window || this.pending.has(thread)) return;
    entry.owner = undefined;
    this.notify(thread);
  }

  /** The same operation checks the question before and after asynchronous destination/model lookup. */
  delivery(thread: string, editor?: ReplyEditor) {
    const attempt = Symbol();
    let captured: Entry | undefined;
    let started = false;
    return {
      check: (identity: string | undefined) => {
        const entry = this.current(thread, identity);
        if (started && entry !== captured) throw changed();
        const pending = this.pending.get(thread);
        if (pending && pending !== attempt) throw occupied();
        if (!started && editor) this.claim(thread, identity, editor);
        if (entry) {
          if (entry.owner && entry.owner !== editor?.window) throw occupied();
        } else if (editor) throw changed();
        // Unprompted messages also need one writer while the CLI is starting.
        this.pending.set(thread, attempt);
        captured = entry;
        started = true;
      },
      finish: (delivered: boolean) => {
        if (this.pending.get(thread) !== attempt) return;
        this.pending.delete(thread);
        if (delivered && captured && this.entries.get(thread) === captured) {
          captured.owner = undefined;
          captured.key = randomUUID();
        }
        this.notify(thread);
      },
    };
  }
}
