// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { RunEvent, RunLog } from '../../src/core/loops/run-types';

/** A turn belongs to a single conversation. Older logs have no turn IDs, so
 * never join two entries just because their questions or answers are similar. */
export function runTimeline(run: Pick<RunLog, 'events' | 'state'>, scope?:string | ReadonlySet<string>) {
  const turns = new Map<string, RunEvent[]>();
  const background: RunEvent[] = [];
  // Stored newest first. Reverse rather than sorting by the clock, since a
  // decision, reservation and delivery request can share the same timestamp.
  for (let index=run.events.length-1; index>=0; index--) {
    const event=run.events[index];
    // Scope before grouping. A different thread's receipt, warning or work
    // update must never affect this thread's decisions or attention count.
    if (scope!==undefined && (typeof scope==='string' ? event.thread!==scope : !event.thread || !scope.has(event.thread))) {
      if (!event.thread && !event.question && (event.kind==='end' ||
          (event.kind==='watch' && event.title==='Loop started'))) background.push(event);
      continue;
    }
    if ((event.kind === 'watch' || event.kind === 'end') && !event.question) {
      background.push(event);
      continue;
    }
    const key = event.thread && event.turn ? JSON.stringify([event.thread, event.turn]) : event.id;
    const steps = turns.get(key);
    if (steps) steps.push(event);
    else turns.set(key, [event]);
  }
  const rows = [...turns.values()].map(steps => {
    const first = steps[0], latest = steps[steps.length - 1];
    const original = steps.find(s => s.question)?.question;
    const context = steps.findLast(s => s.context)?.context;
    const reviewed = steps.findLast(s => s.basis || s.confidence !== undefined || s.decision);
    const decision = steps.findLast(s=>s.decision)?.decision;
    // Plain text menus can be part of the question itself. Hide only an
    // identical set of option lines already available in the decision.
    const lines=original?.split('\n').map(line=>line.trim()).filter(Boolean) ?? [];
    const options=decision?.options ?? [];
    const trimmed=lines.filter(line=>!options.includes(line.replace(/^(?:\*{2})?(?:\d{1,2}|[A-Za-z])[.)](?:\*{2})?\s+/,'')));
    const question=options.length && lines.length-trimmed.length===options.length && trimmed.length===1 &&
      trimmed[0].endsWith('?') ? trimmed[0] : original;
    // The transcript can arrive before the transport returns its acknowledgement.
    const receipt = steps.findLast(s=>s.kind==='confirmed');
    const confirmed = !!receipt;
    // A reservation is written before the transport call. If the app exits
    // then, we cannot tell whether the message reached the thread.
    const reservation = steps.findLast(s=>s.kind==='review' && s.title==='Reply reserved');
    const request = steps.findLast(s=>s.kind==='send');
    const deliveryIssue = steps.findLast(s=>s.title==='Delivery unconfirmed');
    const requested = !!request || !!deliveryIssue || confirmed;
    const resolved = steps.some(s => s.resolved);
    const interrupted = run.state !== 'running' && ['review','test','wait'].includes(latest.kind);
    const unconfirmed = !confirmed && (!!deliveryIssue || ((!!reservation || !!request) &&
      (run.state !== 'running' || resolved)));
    // A model proposal isn't a draft for the owner or proof that a reply left Nethos.
    const withheld = decision?.outcome==='held' || decision?.outcome==='pending';
    const answer = receipt?.answer || request?.answer || deliveryIssue?.answer ||
      (!withheld ? steps.findLast(s=>s.answer)?.answer : undefined);
    const suggested = steps.findLast(s => s.suggestion && s.question);
    // Keep attempts in Review history. Only a receipt, a draft or an open
    // question should invite the user to turn this answer into a rule.
    const source = withheld || (!confirmed && (requested || reservation || interrupted ||
      latest.kind==='review' || latest.title==='Already requested')) ? undefined :
      suggested ?? (reviewed?.question && reviewed.ruleIndex!==undefined ? reviewed :
      steps.findLast(s => s.question && ['send','confirmed','owner','error','test'].includes(s.kind)));
    const needs = !confirmed && !resolved && (latest.kind === 'owner' || latest.kind === 'error' || interrupted || unconfirmed);
    const label = confirmed ? 'Reply confirmed' :
      unconfirmed ? 'Delivery unconfirmed' :
      resolved ? 'No longer waiting' :
      interrupted ? 'Check thread' :
      latest.kind === 'owner' && latest.answer && !withheld ? 'Draft ready' :
      latest.kind === 'owner' && question ? 'Needs you' :
      request?.title === 'Turn requested' ? 'Awaiting confirmation' :
      request ? request.title :
      latest===reservation ? 'Sending reply' :
      latest.title;
    const status = confirmed ? 'confirmed' : resolved ? 'resolved' : latest.kind==='error' ? 'error' : needs ? 'owner' : latest.kind;
    const basis = reviewed?.basis==='rule' ? 'Rule' + (reviewed.ruleIndex===undefined ? '' : ' '+(reviewed.ruleIndex+1)) :
      reviewed?.basis==='goal' ? 'Goal' : undefined;
    const reason = confirmed ? reviewed?.detail || receipt.detail :
      unconfirmed ? deliveryIssue?.detail || 'Open the thread to check for the reply before sending again.' :
      interrupted ? (resolved ? 'The question is closed. This loop recorded no reply request.' :
        'The loop stopped before requesting a reply. Review the question in the thread.') :
      latest.kind==='error' || latest.kind==='owner' ? latest.detail : reviewed?.detail || latest.detail;
    return { first, latest, steps, question, answer, context, reviewed, source, label, confirmed, resolved, needs, reason,
      requested, decision, basis, status };
  });
  return { rows, background };
}

export type TimelineRow = ReturnType<typeof runTimeline>['rows'][number];
