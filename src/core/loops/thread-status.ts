// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { RECEIPT_PENDING, type Reading } from './run-policy';
import type { RunLog, RunMode } from './run-types';

export type RunSummary = Pick<RunLog, 'id'|'started'|'until'|'state'> & {
  goal:string; mode:RunMode; projects:string[]; count:number;
};
export type ThreadLoopStatus = {
  state: RunMode | 'off' | 'paused' | 'expired' | 'check' | 'limit' | 'pending';
  run?:string; until?:number; branch?:string; reason?:string;
};

// A summary is a read only snapshot. The runner owns persistence, expiry and
// delivery, including when the machine resumes before its next tick.
function stateAt(run: RunLog, now: number, sending: boolean): RunLog['state'] {
  if (run.state!=='running') return run.state;
  if (now>=run.until) return 'expired';
  return run.draft.mode==='auto' && !sending ? 'paused' : 'running';
}

export function runSummaries(runs: RunLog[], project:string, now:number, sending:boolean): RunSummary[] {
  return runs.filter(r=>r.members.some(m=>m.project===project)).map(r=>({
    id:r.id, started:r.started, until:r.until, state:stateAt(r,now,sending), goal:r.draft.goal,
    mode:r.draft.mode, projects:[...new Set(r.members.map(m=>m.project))], count:r.members.length,
  }));
}

/** Read only the selected thread's membership. No recipients, prompts, answers,
 * or events are sent to the header. An inactive thread needs no candidate scan. */
export function threadStatus(runs: RunLog[], project:string, thread:string, now:number, sending:boolean,
    current:()=>Reading[]): ThreadLoopStatus {
  let history: ThreadLoopStatus | undefined;
  for (const run of runs) {
    const saved = run.members.find(m=>m.project===project && m.id===thread);
    if (!saved) continue;
    const state = stateAt(run,now,sending);
    if (state!=='running') {
      history ??= {state,run:run.id};
      continue;
    }
    const details = {run:run.id,until:run.until,branch:saved.branch};
    const row = current().find(o=>o.member.id===thread && o.member.project===project);
    if (!row || row.member.identity!==saved.identity || row.member.branch!==saved.branch)
      return {...details,state:'check',reason:'This thread or its checkout changed. Review loop membership.'};
    const mode = run.draft.mode;
    if (mode==='auto' && row.member.phase==='asked' && !row.requestClosed) {
      const latest=run.events.find(e=>e.thread===thread && e.turn===row.turn);
      if (row.awaitingReceipt && row.issue===RECEIPT_PENDING && latest?.kind==='send')
        return {...details,state:'pending',reason:RECEIPT_PENDING};
      if (!row.issue && (latest?.kind==='owner' || latest?.kind==='error'))
        return {...details,state:'check',reason:'This question needs you. Open it in Activity to see why.'};
    }
    if (row.issue) return {...details,state:'check',reason:row.issue};
    if (mode!=='observe' && run.reviews>=12)
      return {...details,state:'limit',reason:'Review limit reached. Answer the next question yourself.'};
    if (mode==='auto' && run.sends>=6)
      return {...details,state:'limit',reason:'Reply limit reached. Answer the next question yourself.'};
    if (mode==='auto' && row.hold) return {...details,state:'check',reason:row.hold};
    if (mode==='auto' && (row.contextual || row.listed) && run.draft.match!=='meaning')
      return {...details,state:'check',reason:'Review this question in context before replying.'};
    if (mode==='auto' && !saved.branch)
      return {...details,state:'check',reason:'Confirm the checkout before using automatic replies.'};
    return {...details,state:mode};
  }
  return history ?? {state:'off'};
}
