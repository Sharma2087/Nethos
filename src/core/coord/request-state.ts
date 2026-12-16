// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { freshStatus } from '../status';
import type { InboxItem, ThreadView } from './types';

export function waitingStatus(status: ThreadView['status'], now: number) {
  return status?.status === 'needs-you' && freshStatus(status, now) && !status.disagreement;
}

export type RequestTurn = Pick<ThreadView, 'phase' | 'waiting' | 'question' | 'status' | 'awaitingReceipt' | 'requestClosed'> & { live?: boolean };

/** Display evidence only. A saved question or the wording of a reply alone
 * cannot establish that a particular thread still needs an answer. */
export function requestState(turn: RequestTurn, now: number, item?: InboxItem) {
  if (turn.awaitingReceipt || turn.requestClosed || (turn.status && !waitingStatus(turn.status, now))) return;
  if (item && (item.status !== 'open' || item.kind !== turn.phase || !item.question.trim())) return;
  if (turn.phase === 'approval') return turn.live || turn.waiting?.trim() ? 'confirmed' : undefined;
  if (turn.phase !== 'asked') return;
  const question = turn.question?.text.trim();
  if (!question) return 'possible';
  if (!item || question === item.question.trim()) return 'confirmed';
}

/** A live prompt can arrive before the inbox item. Once linked, require that
 * exact open item on the original recipient. */
export function confirmedRequest(turn: ThreadView, now: number, item?: InboxItem) {
  if (turn.item !== item?.id || (item && (item.threadId !== turn.id || item.tool !== turn.tool))) return false;
  return requestState(turn, now, item) === 'confirmed';
}

/** Only offer to restore a prompt that would still qualify for review today. */
export function canRestoreRequest(turn: ThreadView, now: number, item: InboxItem) {
  return item.status === 'dismissed' && waitingStatus(turn.status, now) &&
    confirmedRequest({ ...turn, requestClosed: false }, now, { ...item, status: 'open' });
}
