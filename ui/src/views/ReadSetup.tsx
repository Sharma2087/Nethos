// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { api } from '../api';
import type { ConnectedScope, MailRules, ReadCatalog, ReadPreview } from '../../../src/core/follow/types';

export function useReadCatalog(id: string) {
  const [state,set] = useState<{ project:string; data?:ReadCatalog; error?:string }>();
  const [tick,check] = useState(0);
  useEffect(() => {
    let current = true;
    set(undefined);
    api.followCatalog(id,tick > 0).then(data => { if(current) set({project:id,data}); },
      () => { if(current) set({project:id,error:'Couldn’t list Codex reads. Check the CLI and account in this workspace.'}); });
    return () => { current = false; };
  },[id,tick]);
  return { ...(state?.project === id ? state : {}), retry:() => check(v => v+1) };
}

export function CodexScope({ project, scope, change, search, workspaces }: { workspaces:boolean; project:string; scope:ConnectedScope; change:(s:ConnectedScope)=>void; search:boolean }) {
  const [teams,list]=useState<{name:string;id:string}[]>();
  const [results,setResults] = useState<{name:string; id:string; team:string}[]>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  if (scope.service === 'slack') {
    const listTeams = async () => {
      setBusy(true); setError(''); setResults(undefined);
      try { list(await api.followWorkspaces(project)); }
      catch(e) {setError((e as Error).message);}
      finally {setBusy(false);}
    };
    const lookup = async () => {
      setBusy(true); setError(''); setResults(undefined);
      try { setResults(await api.followChannels(project,scope.name || '',scope.workspace)); }
      catch(e) { setError((e as Error).message+(scope.workspace?' To paste a channel ID, select Default workspace first.':'')); }
      finally { setBusy(false); }
    };
    return <div className="tf full">
      {search && workspaces && (teams?.length ? <label className="tf">Slack workspace
        <select className="field" disabled={busy} value={scope.workspace || ''} onChange={e=>{
          setResults(undefined);setError('');change({service:'slack',channel:'',workspace:e.target.value});
        }}>
          <option value="">Default workspace</option>
          {teams.map(t=><option key={t.id} value={t.id}>{t.name} · {t.id}</option>)}
        </select></label> :
        <div><button className="btn small ghost" disabled={busy} onClick={listTeams}>{scope.workspace?'Workspace '+scope.workspace+' · Change':'Choose workspace'}</button>
        {teams && <span role="status"> No workspaces returned. Check the account in Codex.</span>}</div>)}
      <label className="tf-label" htmlFor="inbox-channel">Slack channel</label>
      <div className="fc-input"><input id="inbox-channel" className="field" placeholder={scope.workspace ? 'Search this workspace' : search ? '#release, release or channel ID' : 'Channel ID, such as C01234567'}
        disabled={busy} value={scope.name || scope.channel} onChange={e=>{
          const v=e.target.value.trim().replace(/^#/,''); setResults(undefined); setError('');
          change({service:'slack',workspace:scope.workspace,...(!scope.workspace && /^[CG][A-Z0-9]{6,}$/.test(v) ? {channel:v} : {channel:'',name:v})});
        }} onKeyDown={e=>{if(e.key==='Enter' && search && scope.name && !busy) void lookup();}}/>
        {search && <button className="btn small" disabled={busy || !scope.name} onClick={lookup}>{busy?'Finding…':'Find channels'}</button>}
      </div>
      {scope.channel && <span className="tf-help">Selected {scope.name && '#'+scope.name+' · '}{scope.channel}</span>}
      {results && <div className="gs-act">{results.length ? results.map(c=><button className="btn small" key={c.id} onClick={()=>{change({service:'slack',workspace:scope.workspace,name:c.name,channel:c.id}); setResults(undefined);}}>#{c.name} · {c.team || c.id}</button>) : scope.workspace ? 'No matching joined channels. Check the workspace or try a shorter prefix.' : 'No matching joined channels. Check the workspace or paste a channel ID.'}</div>}
      {error && <span role="alert">{error}</span>}
      <span className="tf-help">{scope.workspace ? 'Select a search result for this workspace.' : 'Search the default workspace or paste a channel ID.'} Up to 50 recent posts. Select a saved post to read available replies.</span>
    </div>;
  }
  if (scope.service === 'jira') return <>
    <label className="tf">Jira Cloud site<input className="field" value={scope.site} placeholder="team.atlassian.net" onChange={e=>change({...scope,site:e.target.value})}/></label>
    <label className="tf">Project key<input className="field" value={scope.key} placeholder="HBR" onChange={e=>change({...scope,key:e.target.value})}/></label>
    <label className="tf full"><span><input type="checkbox" checked={!!scope.currentSprint} onChange={e=>change({...scope,currentSprint:e.target.checked})}/> Only issues in open sprints</span>
    <span className="tf-help">Atlassian in Codex reads up to 50 recent issues. Plan manages the separate forecast scope.</span></label>
  </>;
  const fields: [keyof MailRules,string][] = [['from','From'],['recipient','To or Cc, including aliases'],['subject','Subject'],['opening','First two lines'],['body','Anywhere in the body']];
  return <>
    <span className="tf full tf-help">Each filled field must contain your phrase. Nethos checks the Gmail account and filters the latest {scope.rules.body || scope.rules.opening ? '10 messages, including their plain-text bodies' : '50 Inbox summaries'}. Leave fields blank to see all of those results.</span>
    {fields.map(([key,label])=><label className="tf" key={key}>{label}<input className="field" maxLength={140} value={scope.rules[key] ?? ''} onChange={e=>change({...scope,rules:{...scope.rules,[key]:e.target.value}})}/></label>)}
  </>;
}

export function PreviewRows({preview}: {preview:ReadPreview}) {
  return <div className="read-preview" role="status"><strong>{preview.count ? preview.count+(preview.count===1?' match':' matches') : 'Read succeeded · No matches'} · {preview.summary}</strong>
    {preview.coverage && <p>{preview.coverage}</p>}
    {preview.examples.map(item=><div key={item.id}>{item.where} · {item.title}</div>)}
  </div>;
}
