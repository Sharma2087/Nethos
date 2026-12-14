// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { LoopPolicy } from '../core/loops/preview';

export interface IdleSleepBlocker {
  start(type: 'prevent-app-suspension'): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
}

type Request = Pick<LoopPolicy, 'project' | 'preview' | 'keepAwake' | 'until'>;
export type LoopPowerStatus = 'desktop-required' | 'off' | 'active' | 'unavailable';

/** A single OS assertion covers all opted-in projects, including when the window is closed. */
export class LoopPower {
  private requests = new Map<string, number>();
  private id?: number;
  private timer?: ReturnType<typeof setTimeout>;
  private held = false;
  private closed = false;

  constructor(private blocker?: IdleSleepBlocker, private changed: (project: string) => void = () => {}, private now = Date.now) {}

  private remember(p: Request) {
    if (p.preview && p.keepAwake === true) this.requests.set(p.project, p.until ?? Infinity);
    else this.requests.delete(p.project);
  }
  update(p: Request) {
    if (this.closed || !this.blocker) return;
    this.remember(p);
    this.refresh();
  }
  restore(policies: Request[]) {
    if (this.closed || !this.blocker) return;
    this.requests.clear();
    for (const p of policies) this.remember(p);
    this.refresh();
  }
  status(project: string): LoopPowerStatus {
    if (!this.blocker) return 'desktop-required';
    if (!this.requests.has(project)) return 'off';
    return this.held ? 'active' : 'unavailable';
  }
  refresh() {
    clearTimeout(this.timer);
    if (!this.blocker || this.closed) return;
    const now = this.now();
    const notify = new Set<string>();
    let delay = 60_000;
    for (const [project, until] of this.requests) {
      if (until <= now) { this.requests.delete(project); notify.add(project); }
      else delay = Math.min(delay, until - now);
    }
    const wasHeld = this.held;
    try {
      if (this.id !== undefined && !this.blocker.isStarted(this.id)) this.id = undefined;
      if (this.requests.size && this.id === undefined) this.id = this.blocker.start('prevent-app-suspension');
      if (!this.requests.size && this.id !== undefined) {
        this.blocker.stop(this.id);
        this.id = undefined;
      }
      this.held = this.id !== undefined && this.blocker.isStarted(this.id);
    } catch { this.held = false; }
    if (wasHeld !== this.held) for (const project of this.requests.keys()) notify.add(project);
    if (this.requests.size || this.id !== undefined) {
      this.timer = setTimeout(() => this.refresh(), delay);
      this.timer.unref();
    }
    for (const project of notify) this.changed(project);
  }
  close() {
    this.restore([]);
    this.closed = true;
    clearTimeout(this.timer);
  }
}
