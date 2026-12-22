// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import type { ThreadLoopStatus } from '../../../src/core/loops/thread-status';
import { api, subscribe } from '../api';
import { Icon } from '../icons';
import type { LoopTarget } from '../threadLoop';
import { RunWindow } from './RunLoop';
import './thread-loop.css';

const descriptions: Record<ThreadLoopStatus['state'],[string,string]> = {
  off: ['Loop','Set up a loop for this thread, branches or project.'],
  paused: ['Loop paused','View this thread’s timeline or start a new loop.'],
  expired: ['Loop ended','View this thread’s timeline or start a new loop.'],
  observe: ['Monitoring','View recorded questions in this thread’s timeline. No automatic replies.'],
  assist: ['Collecting answers','View drafts in this thread’s timeline. You decide what to send.'],
  auto: ['Loop on','Auto-answer is on. Open this thread’s timeline to see replies and decisions that need you.'],
  pending: ['Loop · Pending','Waiting for the reply to appear in this thread.'],
  check: ['Check loop','Open loops to check this thread.'],
  limit: ['Loop limit','Review the loop before continuing.'],
};

type Props = LoopTarget & {
  project:string; historyOnly?:boolean;
  openThread?:(id:string)=>void;
};

export function ThreadLoop({project,openThread,historyOnly,...scope}:Props) {
  const {thread,branch} = scope;
  const [target,setTarget] = useState<LoopTarget>();
  const [status,setStatus] = useState<ThreadLoopStatus>();
  useEffect(()=>{
    let seq = 0;
    let timer:number;
    let active = false;
    const refresh = async () => {
      const id = ++seq;
      window.clearTimeout(timer);
      if (document.hidden) {
        setStatus(undefined);
        return;
      }
      let next:ThreadLoopStatus;
      try {
        next = await api.threadLoop(project,thread);
        if (!Object.hasOwn(descriptions,next?.state)) throw Error();
      } catch {
        next = {state:'check',reason:'Loop status is unavailable. Open loops to try again.'};
      }
      if (id!==seq) return;
      if (next.until && next.until<=Date.now()) next = {state:'expired',run:next.run};
      active = !!next.until;
      setStatus(next);
      if (historyOnly && !active) return;
      const expires = next.until ? Math.max(0,next.until-Date.now()) : Infinity;
      timer = window.setTimeout(()=>{
        if (next.until && next.until<=Date.now()) setStatus({state:'expired',run:next.run});
        void refresh();
      },Math.min(15_000,expires));
    };
    setStatus(undefined);
    void refresh();
    const stop = subscribe(e=>{
      if (active && (e.type==='updated' || ((e.type==='coord' || e.type==='project-git') && e.project===project)))
        void refresh();
    },refresh);
    window.addEventListener('nethos-runs-changed',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      ++seq;
      stop();
      window.clearTimeout(timer);
      window.removeEventListener('nethos-runs-changed',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[project,thread,historyOnly]);
  if (historyOnly && !status?.run && !target) return null;
  const moved = status?.branch!==undefined && branch!==undefined && branch!==status.branch;
  const state = moved ? 'check' : status?.state;
  const [label,hint] = state ? descriptions[state] : ['Loop…','Checking loop status.'];
  const reason = moved ? 'The checkout changed. Check this loop’s scope.' : status?.reason || hint;
  const until = status?.until && new Date(status.until).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const title = until ? reason+' Ends at '+until+'.' : reason;
  return <>
    <button type="button" className="btn small ghost thread-loop" data-state={state} aria-haspopup="dialog"
      aria-label={state === 'off' && !historyOnly ? 'Set up loop for this thread' : undefined}
      title={historyOnly ? 'Review earlier loop decisions for this thread.' : title}
      onClick={()=>setTarget(scope)}>
      <Icon name="activity" size={15}/><span>{historyOnly ? 'Loop history' : label}</span>
    </button>
    {target && <RunWindow project={project} target={target} openThread={openThread} historyOnly={historyOnly}
      notice={status?.run && (state==='check' || state==='limit') ? {run:status.run,text:reason} : undefined}
      close={()=>setTarget(undefined)}/>}
  </>;
}
