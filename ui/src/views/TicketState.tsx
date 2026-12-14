// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { TicketView } from '../../../src/core/work';
import { ticketStatusDisplay } from '../../../src/core/work/status-display';

const jiraTones = { new: 'neutral', indeterminate: 'blue', done: 'green' };

export function TicketState({ ticket, tracker, known }: { ticket: TicketView; tracker: string; known: boolean }) {
  const jira = tracker === 'jira';
  const raw = ticket.rawStatus?.trim();
  const knownState = known && (!jira || !!raw || !!ticket.jiraStatusCategory);
  const label = !knownState ? 'Unrecorded' : jira && raw ? raw : ticketStatusDisplay[ticket.status].label;
  const tone = !knownState ? 'neutral' : jira ? (ticket.jiraStatusCategory ? jiraTones[ticket.jiraStatusCategory] : 'neutral') : ticketStatusDisplay[ticket.status].tone;
  const detail = jira ? (['blocked', 'dropped'].includes(ticket.status) ? ticketStatusDisplay[ticket.status].label : undefined) : raw;
  return <div className="ticket-state">
    <span className={'ticket-state-pill ' + tone}>{label}</span>
    {knownState && detail && detail.toLowerCase() !== label.toLowerCase() && <span className="muted small">{detail}</span>}
  </div>;
}
