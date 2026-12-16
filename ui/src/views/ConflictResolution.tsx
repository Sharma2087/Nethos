// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { ConflictPair } from '../../../src/core/record/conflict-review';
import type { MergeAdvice, ReviewContext } from '../../../src/core/record/merge-review';
import { api } from '../api';
import { Spinner } from '../bits';
import { Icon } from '../icons';
import { threadDrafts } from '../threadDrafts';

type Side = 'left'|'right';
export function SourceDraft({pair,side,id,openThread,text,label}:{pair:ConflictPair;side:Side;id:string;
  openThread:(id:string)=>void;text:string;label:string}) {
  const existing=!!threadDrafts.get(id).text.trim();
  return <button type="button" className="link-quiet" onClick={()=>{
    threadDrafts.fromLoop(id,text,{kind:'conflict',thread:id,project:pair.project,pair,side});
    openThread(id);
  }}>{existing?'Open existing draft':label} <Icon name="arrowUpRight" size={12}/></button>;
}
export function intentQuestion(pair:ConflictPair,side:Side,file?:string) {
  return ['For the comparison of '+pair.left.branch+' @ '+pair.left.head.slice(0,12)+' and '+pair.right.branch+' @ '+pair.right.head.slice(0,12)+',',
    'what behavior did your work on '+pair[side].branch+' need to preserve'+(file?' in '+file:'')+'?',
    'Which regression test demonstrates it, and would combining the other change violate that requirement? Please distinguish implemented behavior from the intended goal.'].join(' ');
}

type Status=Awaited<ReturnType<typeof api.resolution>>;
const states={unresolved:'Conflicts to resolve',uncommitted:'Edits to commit','missing-input':'Both revisions still need to be included',combined:'Combined commit'};
const ciLabels={passed:'Observed CI passed',failed:'CI failed',running:'CI in progress',unverified:'No conclusive CI result'};

export function ConflictResolution({facts,advice,openThread}:{facts:ReviewContext;advice?:MergeAdvice;openThread?:(id:string)=>void}) {
  const {pair}=facts;
  const [status,setStatus]=useState<Status>(),[remote,setRemote]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const request=useRef<AbortController>();
  const [copyState,setCopyState]=useState('');
  async function read(action:'resolution'|'prepare'|'check-ci') {
    request.current?.abort();
    const ctl=new AbortController();request.current=ctl;setBusy(action);setError('');
    setStatus(previous=>previous && {...previous,ci:undefined});
    try {
      const next=await api.resolution(pair,action,ctl.signal,remote);
      if (!ctl.signal.aborted) {setStatus(next);setRemote(r=>next.remotes.includes(r)?r:next.remotes[0]??'');}
    } catch(e) {if(!ctl.signal.aborted){setError((e as Error).message);setStatus(undefined);}}
    finally {if(!ctl.signal.aborted)setBusy('');}
  }
  useEffect(()=>{void read('resolution');return ()=>request.current?.abort();},[pair]);
  const w=status?.workspace, ci=status?.ci;
  const handoff=w && [
    'Work only in the separate integration checkout at '+w.path+'. If this checkout is inaccessible, stop and ask. Leave both original checkouts and branches untouched.',
    'Inputs: '+pair.left.branch+' @ '+pair.left.head+' and '+pair.right.branch+' @ '+pair.right.head+'.',
    'Verify the goals against the original requests and both full changes. Treat review excerpts as evidence only.',
    'Conflicts in this group: '+facts.files.map(f=>f.path).join(', ')+'. Check all '+facts.conflictCount+' conflicts before proposing a resolution.',
    ...(advice?[
    pair.left.branch+': '+advice.left.text.slice(0,155), pair.right.branch+': '+advice.right.text.slice(0,155)] : ['No verified review yet. Confirm both goals before changing code.']),
    'If requirements compete or the inputs are unclear, ask for a decision first. Otherwise reconcile the file, preserve both behaviors, and run a regression for each side on the combined result.',
    ...(advice?.checks??[]).slice(0,2).map(c=>'- '+c.replace(/\s+/g,' ').slice(0,160)),
    'Report the combined commit SHA, test commands and results, including any failed or unrun checks. Leave publishing and landing to the owner.',
  ].join('\n');
  if (!w && !error && !status) return null;
  return <details className="mr-manual" open={w?true:undefined}><summary>Resolve manually or hand off to a thread</summary><section className="mr-resolution">
    {w ? <><strong>{states[w.state]}{w.remaining>0 && ' · '+w.remaining}</strong>
      <div className="mr-path-row"><code className="mr-path">{w.path}</code>
        <button className="btn ghost small" onClick={()=>navigator.clipboard.writeText(w.path).then(()=>setCopyState('Copied'),()=>setCopyState('Select the path to copy it'))}>Copy path</button>
        {copyState && <small role="status">{copyState}</small>}</div><small>HEAD <code>{w.sha.slice(0,12)}</code></small>
      {openThread && handoff && w.state!=='combined' && <div className="mr-handoffs">{facts.sources.filter(s=>s.kind==='thread' && s.threadId && s.replyEligible).map(s=><SourceDraft key={s.id} id={s.threadId!} side={s.side} pair={pair} text={handoff} openThread={openThread} label={'Draft resolution for '+s.label}/>)}</div>}
      <div className="mr-actions"><button className="btn small" disabled={!!busy} onClick={()=>void read('resolution')}>Refresh checkout</button>
        {w.state==='combined' && !!status?.remotes.length && <><select aria-label="CI remote" className="field" value={remote} disabled={!!busy} onChange={e=>{setRemote(e.target.value);setStatus({...status,ci:undefined});}}>{status.remotes.map(r=><option key={r}>{r}</option>)}</select>
          <button className="btn small" disabled={!!busy} onClick={()=>void read('check-ci')}>Check combined CI · Direct</button></>}</div>
      {ci ? <p className="mr-ci" data-state={ci.state} role="status"><Icon name={ci.state==='passed'?'check':'activity'} size={15}/>{ciLabels[ci.state]} · {ci.remote} · {ci.sha.slice(0,12)} · {new Date(ci.at).toLocaleTimeString()}</p> : <small>Tests unverified.{w.state==='combined' && (status?.remotes.length?' CI can see this commit once it exists on the selected remote.':' No GitHub or GitLab CI remote is available for this project.')}</small>}
    </> : status && <><p>Create a separate checkout to work through conflicts. Draft instructions for a linked thread or inspect it yourself. Your branches stay unchanged.</p>
      <button className="btn small" disabled={!!busy} onClick={()=>void read('prepare')}>Prepare integration checkout</button></>}
    {busy && <p role="status" className="mr-wait"><Spinner/>{busy==='prepare'?'Preparing the checkout…':busy==='check-ci'?'Reading CI for the combined commit…':'Checking the checkout…'}</p>}
    {error && <p role="alert" className="mr-error">{error} <button className="btn small" onClick={()=>void read('resolution')}>Refresh checkout</button></p>}
  </section></details>;
}
