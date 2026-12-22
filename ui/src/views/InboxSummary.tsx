// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark, sourceMark } from '../BrandMark';
import { useEffect, useState } from 'react';
import { api, type FollowView } from '../api';
import { since } from '../format';
import { routeName, sourceCategory } from './Inbox';
import { readMessage } from './InboxReader';

export function InboxSummary({project,view,open,notify}:{project:string;view?:FollowView;open:(id?:string,message?:string)=>void;notify:(s:string)=>void}) {
  if(!view) return null;
  const sources=[...view.sources,...(view.sharedSources ?? [])];
  if(!sources.length) return null;
  const items=[...view.items,...view.related];
  const pins=sources.filter(s=>view.pins?.includes(s.id));
  const toggle=async(id:string,on:boolean)=>{
    try { await api.followDo(project,'pin',{id,on}); }
    catch(e) {notify((e as Error).message);}
  };
  const unpinned = sources.filter(s => !pins.includes(s) && (s.status.error || items.some(item => item.sourceId === s.id)));
  if (!pins.length && !unpinned.length) return null;
  const emptyPins = pins.filter(s => !items.some(i => i.sourceId === s.id));
  const populated = pins.filter(s => !emptyPins.includes(s));
  return <section className="inbox-summary" aria-label="Project Inbox">
    {!!unpinned.length && <div className="inbox-routes">
      <button className="btn small ghost" onClick={()=>open()}>Inbox{items.length ? ' · ' + items.length : ''}</button>
      {unpinned.map(s=><button className={'btn small inbox-route '+sourceCategory(s)} key={s.id}
        title={routeName(s)} onClick={()=>open(s.id)}><BrandMark name={sourceMark(s)} size={15}/>{s.label} · {items.filter(i=>i.sourceId===s.id).length}{s.status.error?' · Check access':''}</button>)}
      <select className="field small" value="" aria-label="Pin an Inbox view" onChange={e=>void toggle(e.target.value,true)}>
        <option value="" disabled>Pin to Overview…</option>
        {unpinned.map(s=><option key={s.id} value={s.id}>{s.label} · {routeName(s)}</option>)}
      </select>
    </div>}
    {emptyPins.map(s => <div className="inbox-empty-pin" key={s.id}>
      <button className="btn small ghost" onClick={() => open(s.id)} title="Open in Inbox">
        <BrandMark name={sourceMark(s)} size={16}/>{s.label}{s.status.error && !s.status.running && ' · Review in Inbox'}
      </button>
      <span>{routeName(s)} · {s.status.running ? 'Checking…' : s.status.error ? 'Read failed' : s.status.lastSuccessAt ? 'No open messages · Updated ' + since(s.status.lastSuccessAt) : 'Awaiting first read'}</span>
      <button className="btn small ghost" onClick={()=>toggle(s.id,false)}>Unpin</button>
    </div>)}
    <div className="inbox-pins">{populated.map(s=>{
      const list=items.filter(i=>i.sourceId===s.id);
      return <article className={'card inbox-pin '+sourceCategory(s)} key={s.id}>
        <div className="read-line"><BrandMark name={sourceMark(s)}/><strong>{s.label}</strong><button className="btn small ghost" onClick={()=>toggle(s.id,false)}>Unpin</button></div>
        <div className="inbox-open">
          <span>{routeName(s)} · {s.status.running?'Checking…':s.status.error?'Read failed':s.status.lastSuccessAt?'Updated '+since(s.status.lastSuccessAt):'Awaiting read'} · {list.length} open</span>
          {list.slice(0,3).map(i=><button key={i.id} onClick={()=>readMessage(project,i.url,()=>open(s.id,i.id))}>{i.title}</button>)}
          <button className="inbox-all" onClick={()=>open(s.id)}>Open in Inbox →</button>
        </div>
      </article>;
    })}</div>
  </section>;
}

/** A saved Inbox view already has a read scope. Pinning never calls its host. */
export function SavedReads({project}:{project:string}) {
  const [loaded,store]=useState<{id:string;view:FollowView}>();
  const view=loaded?.id===project ? loaded.view : undefined;
  const set=(next:FollowView)=>store({id:project,view:next});
  const [error,report]=useState('');
  const [busy,wait]=useState(false);
  const [confirmation,confirm]=useState('');
  useEffect(()=>{
    let active=true;
    report('');
    api.follow(project).then(v=>{if(active)set(v);},()=>{if(active)report('Could not load saved Inbox views.');});
    return ()=>{active=false;};
  },[project]);
  const sources=[...(view?.sources ?? []),...(view?.sharedSources ?? [])];
  return <div className="read-preview"><b>Show a saved Inbox view</b>
    <p className="help">{error || (!view?'Loading saved reads…':sources.length?'Pin the same results to Overview without a new sign-in or read.':'For Slack, mail or Jira activity, save a view in this project’s Inbox first.')}</p>
    <div className="gs-act">{sources.map(s=><button className="btn small" key={s.id} disabled={busy || view?.pins?.includes(s.id)} onClick={async()=>{
      wait(true); report(''); confirm('');
      try{ set(await api.followDo(project,'pin',{id:s.id,on:true})); confirm(s.label+' is pinned to Overview. Close to see it.'); }catch(e){report((e as Error).message);}finally{wait(false);}
    }}><BrandMark name={sourceMark(s)}/>{view?.pins?.includes(s.id)?'Pinned':'Pin'} {s.label} · {routeName(s)}</button>)}</div>
    {confirmation && <p role="status">{confirmation}</p>}
  </div>;
}
