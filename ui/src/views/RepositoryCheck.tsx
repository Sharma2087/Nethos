// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import type {Activation, RepositoryCheck} from '../../../src/core/health/discovery';
import {api, subscribe} from '../api';
import {BrandMark} from '../BrandMark';
import {Icon} from '../icons';

type State = {key:string; result?:RepositoryCheck; busy?:boolean; error?:string};
export function useRepositoryCheck(project?:string, branch?:string, identity?:string) {
  const key = JSON.stringify([project,branch,identity]);
  const [state,set] = useState<State>();
  const sequence = useRef(0);
  const checking = useRef(false);
  const entered = useRef<string>();
  const run = useCallback(async (activation?:Activation, fresh=false, onEntry=false) => {
    if (!project || !branch || checking.current) return;
    const n = ++sequence.current;
    checking.current=true;
    set(old=>({key,busy:true,result:old?.key===key ? old.result : undefined}));
    try {
      const {result} = await api.inspectRepository(project,branch,activation,fresh,onEntry);
      if (sequence.current===n) set({key,result});
    } catch {
      if (sequence.current===n) set({key,error:'Couldn’t check the repository.'});
    } finally {
      if (sequence.current===n) checking.current=false;
    }
  },[project,branch,key]);
  useEffect(()=>{
    if (!project || !branch) { entered.current=undefined; return; }
    const entry = JSON.stringify([project,branch]);
    void run(undefined,false,entered.current!==entry);
    entered.current=entry;
    const stop = subscribe(e=>{
      if ((e.type==='repository-source' || e.type==='repository-requests') && e.project===project) void run();
      if (e.type==='tools') void run(undefined,true);
    });
    return ()=>{ stop(); sequence.current++; checking.current=false; };
  },[run,project,branch]);
  const expires = state?.key===key && state.result?.expiresAt;
  useEffect(()=>{
    if (!expires) return;
    // Expiring a badge is never permission for a new model turn.
    const timer = setTimeout(()=>void run(),Math.max(0,expires-Date.now()+10));
    return ()=>clearTimeout(timer);
  },[expires,run]);
  return { ...state?.key===key ? state : undefined, run };
}
export const RepositoryContext = createContext<ReturnType<typeof useRepositoryCheck> | null>(null);

export const repositoryAddress = (r: RepositoryCheck) => r.target.host + '/' + r.target.project;
const verdicts = {passing:'Pipeline passed',failing:'Pipeline failed',running:'Pipeline running',none:'No recent run for this commit',unknown:'Pipeline unverified'};
export function ConnectRepository({check,compact=false}: {check: ReturnType<typeof useRepositoryCheck>; compact?:boolean}) {
  const {result:r,busy,run} = check;
  const [onOpen,setOnOpen] = useState(!!r?.onOpen);
  useEffect(()=>setOnOpen(!!r?.onOpen),[r?.id,r?.onOpen]);
  if (!r?.id || !r.via) return null;
  const lab = r.target.provider==='gitlab';
  const provider = lab ? 'GitLab' : 'GitHub';
  const cost = lab ? 'Up to 3 Claude turns per check' : '1 Claude turn per check';
  return <div className="repository-connect">
    <button className="btn small" type="button" disabled={busy}
      onClick={()=>void run({id:r.id!,address:repositoryAddress(r),onOpen})}>
      {busy ? 'Checking ' + provider + '…' : r.state==='failed' ? 'Retry' : 'Check ' + provider}
    </button>
    {r.via==='claude' && !compact && <>
      <label><input type="checkbox" disabled={busy} checked={onOpen} onChange={e=>setOnOpen(e.target.checked)}/>Refresh on open</label>
      <small>{cost}</small>
    </>}
  </div>;
}

/** Only surface a relevant next action or a verified result, never an inventory of servers. */
export function RepositorySummary({goto}: {goto:(tab:string)=>void}) {
  const check = useContext(RepositoryContext);
  const r = check?.result;
  const [searching,showSearching] = useState(false);
  useEffect(()=>{
    if (!check?.busy || r) { showSearching(false); return; }
    const timer=setTimeout(()=>showSearching(true),500);
    return ()=>clearTimeout(timer);
  },[check?.busy,r]);
  if (searching && check?.busy && !r) return <div className="repository-summary" role="status">Checking repository connections…</div>;
  if (check?.error) return <div className="repository-summary" role="status">
    <span>{check.error}</span><button type="button" className="link-quiet" onClick={()=>void check.run(undefined,true)}>Retry</button>
  </div>;
  if (!r || !check || (r.state==='choose' && !r.ambiguous)) return null;
  const lab = r.target.provider==='gitlab';
  const provider = lab ? 'GitLab' : 'GitHub';
  const via = r.via==='claude' ? 'Claude Code' : 'Codex';
  const review = r.state==='available' || r.state==='failed';
  return <div className="repository-summary">
    <strong title={repositoryAddress(r)}><BrandMark name={r.target.provider} size={16}/>{provider}</strong>
    {r.via && <span>via {via}</span>}
    {r.state==='sign-in' || r.state==='unavailable' || r.ambiguous ? <button type="button" className="link-quiet" onClick={()=>goto('health')}>
        {r.state==='sign-in'?'Review sign-in':r.ambiguous?'Choose account':'Check connection'} <Icon name="chevronRight" size={14}/></button>
      : review ? <>
        {r.state==='failed' && <span role="status">Couldn’t verify access.</span>}
        <ConnectRepository key={r.id} check={check}/>
      </> : <>
        {r.requests!==undefined && <button type="button" className="link-quiet" onClick={()=>goto('merge')}>
          {r.requests}{r.limited?'+' : ''} open {r.requests===1 && !r.limited?'MR':'MRs'}<Icon name="chevronRight" size={14}/>
        </button>}
        {r.requestsError && <button type="button" className="link-quiet" onClick={()=>goto('merge')}>Check MR access <Icon name="chevronRight" size={14}/></button>}
        {(r.pipeline || r.pipelineError) && <button type="button" className="link-quiet" onClick={()=>goto('health')} title={r.sha?.slice(0,8)}>
          {r.pipeline ? verdicts[r.pipeline] : 'Check pipeline access'}<Icon name="chevronRight" size={14}/>
        </button>}
      </>}
  </div>;
}
