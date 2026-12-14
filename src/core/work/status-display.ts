// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TicketStatus } from './ledger';

export const ticketStatusDisplay = {
  todo: { label: 'To do', tone: 'neutral' },
  active: { label: 'In progress', tone: 'blue' },
  review: { label: 'In review', tone: 'blue' },
  blocked: { label: 'Blocked', tone: 'amber' },
  done: { label: 'Done', tone: 'green' },
  dropped: { label: 'Dropped', tone: 'neutral' },
} as const satisfies Record<TicketStatus, { label: string; tone: string }>;

export function displayStatus(key: string) {
  return Object.hasOwn(ticketStatusDisplay, key) ? ticketStatusDisplay[key as TicketStatus] : undefined;
}
