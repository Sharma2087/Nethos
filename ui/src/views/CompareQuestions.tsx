// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BranchNote, ComparisonTarget } from '../../../src/server/thread-suggestions';
import { api, type HomeItem, type ThreadDetail } from '../api';
import { BranchName } from '../bits';
import { Icon } from '../icons';
import { WorkflowDialog } from './WorkflowDialogs';

type Props = {
  items:HomeItem[]; choice?:ThreadDetail['suggestionProvider'];
  openThread:(id:string)=>void; current?:string;
};

export function CompareQuestions({items,choice,current,openThread}:Props) {
  if (!choice || items.length<2 || items.length>6) return null;
  const targets:ComparisonTarget[]=[];
  for (const item of items) {
    if (!item.threadId || !item.checkoutBranch || !item.comparisonKey || item.branch!==item.checkoutBranch) return null;
    targets.push({thread:item.threadId,branch:item.checkoutBranch,revision:item.comparisonKey});
  }
  // A refresh that replaces a question must also retire any comparison of it.
  return <Comparison key={JSON.stringify([targets,choice.id])} targets={targets} first={items[0]}
    choice={choice} current={current} openThread={openThread}/>;
}

function Comparison({targets,first,choice,current,openThread}:Pick<Props,'openThread'|'current'> & {
  first:HomeItem; targets:ComparisonTarget[]; choice:NonNullable<Props['choice']>;
}) {
  const [open,setOpen]=useState(false);
  const [notes,setNotes]=useState<BranchNote[]>();
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const request=useRef<AbortController>();
  const closeButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const close=()=>{
    request.current?.abort();
    request.current=undefined;
    setOpen(false); setError(''); setPending(false); setNotes(undefined);
  };
  const compare=async (button:HTMLButtonElement)=>{
    if (request.current) return;
    const controller=new AbortController();
    request.current=controller;
    setError(''); setPending(true);
    try {
      const result=await api.compareQuestions(first.projectId,targets,choice.id,controller.signal);
      if (controller.signal.aborted) return;
      if (button===document.activeElement) closeButton.current?.focus({preventScroll:true});
      setNotes(result.notes);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Couldn’t compare these branches.');
    } finally {
      if (!controller.signal.aborted) { request.current=undefined; setPending(false); }
    }
  };
  const provider=choice.shortLabel || choice.label;
  return <>
    <button type="button" className={current ? 'btn small ghost compare-questions' : 'link-quiet compare-questions'}
      aria-haspopup="dialog" onClick={e=>{
        e.currentTarget.closest('details.chat-actions')?.querySelector('summary')?.focus();
        setOpen(true);
      }}>Compare branches</button>
    {open && createPortal(<WorkflowDialog title="Compare branches" close={close}>
      <div className="question-comparison" onKeyDown={e=>{
        if (e.key==='Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); close(); }
      }}>
        <p>{first.question || first.snippet}</p>
        <div aria-live="polite">
          {targets.map(t=>{
            const row=notes?.find(n=>n.thread===t.thread);
            return <div className="compared-branch" key={t.thread}>
              <button type="button" className="link-quiet" onClick={()=>{
                close();
                if (current!==t.thread) openThread(t.thread);
              }} aria-label={(current===t.thread ? 'Return to thread on ' : 'Open thread on ')+t.branch}>
                <BranchName name={t.branch}/><Icon name="chevronRight" size={14}/>
              </button>
              {row ? <>
                <div>{row.note}</div>
                <details><summary>{row.source}</summary>{row.excerpt}</details>
              </> : !!notes?.length && <div>No distinct constraint found.</div>}
            </div>;
          })}
          {notes && <p className="muted">{notes.length ? 'Compared by '+provider : 'No clear difference in the available context.'}</p>}
        </div>
        {!notes && <p className="muted">{provider} will receive short excerpts from these threads, saved guidance and earlier decisions.</p>}
        {error && <p className="bad" role="alert">{error}</p>}
        <div className="workflow-dialog-actions">
          <button className="btn small ghost" type="button" ref={closeButton} onClick={close}>{notes ? 'Close' : 'Cancel'}</button>
          {!notes && <button className="btn small primary" type="button" aria-disabled={pending}
            onClick={e=>void compare(e.currentTarget)}>{pending ? 'Comparing…' : error ? 'Try again' : 'Compare'}</button>}
        </div>
      </div>
    </WorkflowDialog>,document.body)}
  </>;
}
