// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** A short-lived intent for one draft and one exchange. Never persist it. */
export type Availability = {
  id: string;
  target?: string;
  question?: string;
  revision: number;
  route: string;
  blocked: boolean;
};

const WAIT_MS = 5 * 60_000;

export function armReply(state: Availability, now: number): (Availability & { until: number }) | undefined {
  if (state.route !== 'wait' || state.blocked || !state.id.trim() || !state.target?.trim() ||
      !Number.isFinite(now) || !Number.isSafeInteger(state.revision)) return;
  return { ...state, until: now + WAIT_MS };
}

/** Only an explicit request to wait can become a send. The caller consumes
 * the intent before dispatch and still verifies the recipient on the server. */
export function waitingAction(
  armed: NonNullable<ReturnType<typeof armReply>>, state: Availability, now: number,
): 'cancel' | 'expired' | 'wait' | 'send' {
  if (state.blocked || armed.blocked || armed.route !== 'wait' || !armed.target ||
      armed.id !== state.id || armed.target !== state.target ||
      armed.question !== state.question || armed.revision !== state.revision) return 'cancel';
  // Recheck wall time after sleep. A backwards clock jump cannot extend the wait.
  if (!Number.isFinite(now) || !Number.isFinite(armed.until) ||
      now >= armed.until || now < armed.until - WAIT_MS) return 'expired';
  if (state.route === 'wait') return 'wait';
  return state.route === 'send' || state.route === 'claude' ? 'send' : 'cancel';
}

/** Refresh availability only. Focus and tab changes share the active read.
 * No timers run in hidden windows or after the reader closes. */
export function watchReply(check: () => Promise<void>, interval: number): () => void {
  let stopped = false;
  let running = false;
  let timer: number | undefined;
  const refresh = async () => {
    window.clearTimeout(timer);
    if (stopped || document.hidden || running) return;
    running = true;
    try {
      await check();
    } catch {
      // A transient read failure must not stop the watch. Only a successful
      // read can establish that delivery is available.
    } finally {
      running = false;
      if (!stopped && !document.hidden) timer = window.setTimeout(refresh, interval);
    }
  };
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  void refresh();
  return () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
