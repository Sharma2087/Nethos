// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {useEffect,useState} from 'react';
import {api,type CoordView} from '../api';
import type {Workstream} from '../workstreams';

async function digest(data:unknown) {
  const bytes=new TextEncoder().encode(JSON.stringify(data));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
}
async function signatures(project:string,g:Workstream) {
  const threads=[...g.threads,...g.branches.flatMap(r=>r.threads)];
  const fields=await Promise.all([
    digest([project,g.feature?.id??null]),
    digest(g.branches.map(({branch:b})=>[b.name,b.head,b.dirty,b.state]).sort()),
    digest(threads.map(t=>[t.id,t.updatedAt,t.item,t.status?.status??t.phase,t.status?.strength]).sort()),
    digest(g.branches.map(({branch:b,review,mergeRank})=>[b.name,b.evidence?.verdict,review?.label,mergeRank]).sort()),
    digest([g.feature?.counts,g.feature?.scopeComplete,g.feature?.tickets.map(t=>[t.id,t.status]).sort()]),
  ]);
  return {scope:fields[0],marks:fields.slice(1)};
}
const labels=['Branches','Threads','Checks or order','Ticket status'];
export function ReviewPoint({group,project,coord,setCoord}:{group:Workstream;project:string;coord:CoordView;setCoord:(c:CoordView)=>void}) {
  const [point,setPoint]=useState<Awaited<ReturnType<typeof signatures>>>();
  const [saving,busy]=useState(false);
  const [error,issue]=useState('');
  useEffect(()=>{
    let active=true;
    setPoint(undefined);
    void signatures(project,group).then(state=>{if(active)setPoint(state);},()=>{if(active)issue('Review point unavailable.');});
    return ()=>{active=false;};
  },[group,project]);
  const prior=coord.points?.find(v=>v.scope===point?.scope);
  const changes=prior && point ? labels.filter((_,i)=>prior.marks[i]!==point.marks[i]):[];
  async function save() {
    if (!point) return;
    issue('');busy(true);
    try {setCoord(await api.coordDo(project,'reviewed',{...point,expected:prior?.at??0}));}
    catch(e){issue((e as Error).message);}finally{busy(false);}
  }
  return <div className="stream-point">
    <small role="status">{error || (prior?'Reviewed '+new Date(prior.at).toLocaleString()+' · '+(changes.length?changes.join(', ')+' changed':'No changes in visible evidence'):'Save your place for the next review.')}</small>
    <button type="button" className="btn small" disabled={saving || !point || (!!prior && !changes.length)} onClick={()=>void save()}
      title="Local comparison only. Leaves messages, approvals and notifications untouched.">Mark reviewed</button>
  </div>;
}
