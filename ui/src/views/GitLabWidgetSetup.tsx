// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useContext, useEffect, useRef, useState } from 'react';
import { gitLabHosts, gitLabIdentityPrompt, needsGitLabAuthor, suggestedGitLabSource, type GitLabFilter, type GitLabSource } from '../../../src/core/widget-sources/gitlab-intent';
import { api, type WidgetResult, type WidgetSpec } from '../api';
import { RepositoryContext, repositoryAddress } from './RepositoryCheck';

export function GitLabWidgetSetup({place,initial,ask,prior,back,reviewed}:{
  place:{id:string;name:string}; initial:GitLabFilter; ask:string; prior?:WidgetSpec;
  back:()=>void; reviewed:(result:WidgetResult)=>void;
}) {
  const old=prior?.activity?.filter.service==='gitlab' ? prior.activity : undefined;
  const [author,setAuthor]=useState(initial.author ?? '');
  const [scope,setScope]=useState(initial.author ? 'author' : initial.mine || (!old && needsGitLabAuthor(ask)) ? 'mine' : 'all');
  const authorField=useRef<HTMLInputElement>(null);
  const [days,setDays]=useState(String(initial.days));
  const [event,setEvent]=useState(initial.event);
  const [compare,setCompare]=useState(initial.compare);
  const [rows,setRows]=useState<GitLabSource[]>();
  const [selected,select]=useState('');
  const [busy,setBusy]=useState('Checking project connections…');
  const [error,setError]=useState('');
  const [attempt,retry]=useState(0);
  const [reset,setReset]=useState(false);
  const request=useRef<AbortController>();
  const repository=useContext(RepositoryContext);
  const check=repository?.result;
  const required=scope==='author';
  const username=required ? author.trim().replace(/^@/,'') : '';
  const mine=scope==='mine';
  const sameIdentity=mine===(old?.filter.service==='gitlab' && !!old.filter.mine);
  const clarify=error===gitLabIdentityPrompt;
  const source=rows?.find(r=>r.available && r.id===selected);
  const explicitHost=/\bcodex\b/i.test(ask) ? 'codex' : /\bclaude\b/i.test(ask) ? 'claude' : undefined;
  const offered=check?.target.provider==='gitlab' && check.id && check.via && (!explicitHost || explicitHost===check.via)
    && rows?.some(r=>r.repository===repositoryAddress(check)) ? check : undefined;
  const available=rows?.filter(r=>r.available);
  const valid=Number.isInteger(Number(days)) && Number(days)>=1 && Number(days)<=90;

  useEffect(()=>{
    const ctrl=new AbortController();
    request.current=ctrl;
    setBusy('Checking project connections…');
    setError('');
    setRows(undefined);
    void api.widgetGitLabSources(place.id,ctrl.signal).then(list=>{
      if (ctrl.signal.aborted) return;
      const matching=explicitHost ? list.filter(s=>s.via===explicitHost) : list;
      select(suggestedGitLabSource(matching,old?.route)?.id ?? '');
      setRows(list);
    }).catch(e=>{if (!ctrl.signal.aborted) setError(e.message);})
      .finally(()=>{if (!ctrl.signal.aborted) setBusy('');});
    return ()=>{ctrl.abort();request.current?.abort();};
  },[place.id,attempt,old?.route,explicitHost]);

  useEffect(()=>{
    if (required && !busy && !username) authorField.current?.focus();
  },[required,busy]);

  async function preview() {
    if (!source || busy || !valid || (required && !username)) return;
    const ctrl=new AbortController();
    request.current=ctrl;
    setBusy('Reading merge requests…');
    setError('');
    try {
      const next=await api.widgetPreview({
        kind:'activity',id:prior?.id,place:place.id,projects:[place.id],refreshMin:0,
        title:old ? prior?.title : 'GitLab merge requests',cols:prior?.cols,appearance:old ? prior?.appearance : undefined,
        view:!compare && (prior?.view==='line' || /\bline (graph|chart)\b/i.test(ask)) ? 'line' : 'bars',
        activity:{...(!reset && sameIdentity && old?.route===source.id ? old : {}),route:source.id,
          filter:{service:'gitlab',days:Number(days),event,compare,...(mine ? {mine:true as const} : username ? {author:username} : {})}},
      },ctrl.signal);
      if (next.error || !next.data) throw Error(next.error || 'No chart returned. Check this connection.');
      if (!ctrl.signal.aborted) reviewed(next);
    } catch(e) {
      if (ctrl.signal.aborted) return;
      const message=(e as Error).message;
      if (mine && message===gitLabIdentityPrompt) {setAuthor('');setScope('author');}
      setError(message);
    }
    finally { if (!ctrl.signal.aborted) setBusy(''); }
  }

  const unsupported=/\b(?:open|pending|closed|review(?:ed|er|s)?|assigned|latency|duration|all[- ]time|across|median|average|year|labels?)\b/i.test(ask);
  const label=(r:GitLabSource)=>r.repository+' via '+gitLabHosts[r.via];
  return <div className="wm-source">
    <div className="wm-source-heading"><h4>GitLab merge requests</h4><button className="btn small ghost" onClick={back}>Back</button></div>
    <fieldset disabled={!!busy}>
      {available?.length ? <>
        {available.length===1 && source ? <p className="help">{label(source)}</p> :
          <label>Repository<select className="field" value={selected} onChange={e=>{select(e.target.value);if (clarify) setScope('mine');setError('');}}>
            <option value="" disabled>Choose a repository</option>
            {rows?.map(r=><option key={r.id} disabled={!r.available} value={r.id}>{r.available ? label(r) : r.repository+' · Unavailable'}</option>)}
          </select></label>}
        {!source && old && <p className="help">Your saved source is unavailable. Choose a replacement to preview.</p>}
        {!source && explicitHost && <p className="help">Check the connection for {gitLabHosts[explicitHost]} or select another source.</p>}
        {unsupported && <p role="status" className="help">This chart counts requests created or merged in one repository. It can’t apply every filter in your request.</p>}
        <div className="wm-source-inputs">
          <label>Count by<select className="field" value={event} onChange={e=>setEvent(e.target.value as GitLabFilter['event'])}>
            <option value="created">Date created</option><option value="merged">Date merged</option>
          </select></label>
          <label>Author<select className="field" value={scope} onChange={e=>{setScope(e.target.value);setError('');}}>
            <option value="mine">My GitLab account</option><option value="all">All authors</option><option value="author">Specific author…</option>
          </select></label>
          <label>Days to include<input className="field" type="number" min={1} max={90} value={days} onChange={e=>setDays(e.target.value)}/></label>
          {required && <label>GitLab username<input ref={authorField} className="field" autoComplete="off" placeholder="@username" required
            maxLength={256} value={author} onChange={e=>{setAuthor(e.target.value);setError('');}}/></label>}
        </div>
        {clarify && <p role="status" className="help">{error}</p>}
        <label className="wm-compare"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/>
          {valid ? 'Compare with the previous '+(Number(days)===1 ? 'day' : days+' days') : 'Compare with the previous period'}</label>
        <p className="help">{valid ? 'The window includes today. Refresh pulls the latest counts.' : 'Choose a window of 1 to 90 days.'}
          {source?.via==='claude' && ' Preview and refresh use Claude Code turns.'}</p>
        <button className="btn primary" disabled={!source || !valid || (required && !username)}
          onClick={()=>void preview()}>{compare ? 'Preview comparison' : 'Preview chart'}</button>
      </> : rows && <>
        {offered && repository ?
          <><p className="help">{repositoryAddress(offered)} is available via {gitLabHosts[offered.via!]}. Connect it for this project to check access.
            {offered.via==='claude' && ' This uses up to three Claude turns.'}</p>
            <button className="btn" disabled={repository.busy} onClick={async ()=>{
              await repository.run({id:offered.id!,address:repositoryAddress(offered),onOpen:!!offered.onOpen});
              retry(n=>n+1);
            }}>Connect GitLab</button>
            {repository.error && <p role="alert" className="wg-error">{repository.error}</p>}</> :
          <p className="help">{rows.length ? 'GitLab history is unavailable. '+(rows.length===1 && rows[0].reason ? rows[0].reason : 'Choose a source in Connected tools → Repositories.') :
            'No GitLab repository found for '+place.name+'. Add a GitLab remote to this project, then check again.'}</p>}
      </>}
      {busy && <p role="status" className="help">{busy}</p>}
      {error && !clarify && <p role="alert" className="wg-error">{error}</p>}
      {!busy && !clarify && (error || (!available?.length && !offered)) && <button className="btn small" onClick={()=>{setReset(true);retry(n=>n+1);}}>
        {old && error ? 'Review current project source' : 'Check again'}</button>}
    </fieldset>
  </div>;
}
