// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TicketView } from '../../../src/core/work';
import { ticketStatusDisplay } from '../../../src/core/work/status-display';

const jiraTones = { new: 'neutral', indeterminate: 'blue', done: 'green' };
const statusKey = (text: string) => text.toLowerCase().replace(/[\s_-]/g, '');

export function TicketState({ ticket, tracker, known }: { ticket: TicketView; tracker: string; known: boolean }) {
  const jira = tracker === 'jira';
  const raw = ticket.rawStatus?.trim();
  const external = jira || tracker === 'linear';
  // An incomplete feature may still contain useful provider labels. Keep
  // their wording without inventing a category or coloring a cancellation green.
  const delivery = ticketStatusDisplay[ticket.status];
  const exception = ticket.status === 'blocked' || ticket.status === 'dropped';
  const knownState = known && (!jira || !!ticket.jiraStatusCategory);
  const label = external && raw ? raw : knownState ? delivery.label : 'Unrecorded';
  const tone = !knownState ? 'neutral'
    : jira && ticket.jiraStatusCategory && !exception ? jiraTones[ticket.jiraStatusCategory] : delivery.tone;
  const detail = external ? (exception ? delivery.label : undefined) : raw;
  return <div className="ticket-state">
    <span className={'ticket-state-pill ' + tone}>{label}</span>
    {knownState && detail && statusKey(detail) !== statusKey(label) && (detail.length > 48
      ? <details className="ticket-status-note"><summary>Status note</summary>{detail}</details>
      : <span className="muted small">{detail}</span>)}
  </div>;
}
