// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { JiraFilters, groupedRows, IssueLine } from './JiraFollow';
import { api } from '../api';
import type { ConnectedScope, MailRules, ReadCatalog, ReadPreview } from '../../../src/core/follow/types';

export function readCatalogError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message || 'Couldn’t list Codex reads. Check the CLI and account in this workspace.';
}

export function useReadCatalog(id: string) {
  const [state,set] = useState<{ project:string; data?:ReadCatalog; error?:string }>();
  const [tick,check] = useState(0);
  useEffect(() => {
    let current = true;
    set(undefined);
    api.followCatalog(id,tick > 0).then(data => { if(current) set({project:id,data}); },
      error => { if(current) set({project:id,error:readCatalogError(error)}); });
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
      <div className="fc-input channel-search"><input id="inbox-channel" className="field" placeholder={scope.workspace ? 'Search this workspace' : search ? '#release, release or channel ID' : 'Channel ID, such as C01234567'}
        disabled={busy || (!!scope.workspace && !search)} value={scope.name || scope.channel} onChange={e=>{
          const v=e.target.value.trim().replace(/^#/,''); setResults(undefined); setError('');
          const id = !scope.workspace && /^[CG][A-Z0-9]{6,}$/.test(v);
          change({service:'slack',workspace:scope.workspace,...(id ? {channel:v} : {channel:'',name:v})});
        }} onKeyDown={e=>{if(e.key==='Enter' && search && scope.name && !busy) void lookup();}}/>
        {search && <button className="btn small" disabled={busy || !scope.name} onClick={lookup}>{busy?'Finding…':'Find channels'}</button>}
      </div>
      {scope.channel && <span className="tf-help">Selected {scope.name && '#'+scope.name+' · '}{scope.channel}</span>}
      {results && <div className="gs-act">{results.length ? results.map(c=><button className="btn small" key={c.id} onClick={()=>{change({service:'slack',workspace:scope.workspace,name:c.name,channel:c.id}); setResults(undefined);}}>#{c.name} · {c.team || c.id}</button>) : scope.workspace ? 'No matching joined channels. Check the workspace or try a shorter prefix.' : 'No matching joined channels. Check the workspace or paste a channel ID.'}</div>}
      {error && <span role="alert">{error}</span>}
      <span className="tf-help">{!search && scope.workspace ? 'Search is unavailable for this workspace. Check the Codex connection.' :
        !search ? 'Channel search isn’t available. Copy the channel ID from Slack’s channel details.' :
        scope.workspace ? 'Choose a channel from this workspace.' : 'Search by name with or without #, or paste a channel ID.'} Up to 50 recent posts.</span>
    </div>;
  }
  if (scope.service === 'jira') return <>
    <span className="tf full tf-help">These filters apply to Inbox. For sprint progress and estimates, use Plan → Trackers → Jira.</span>
    <JiraFilters project={project} scope={scope} change={change}/>
  </>;
  const fields: [keyof MailRules,string][] = [['from','From'],['recipient','To or Cc, including aliases'],['subject','Subject'],['opening','First two lines'],['body','Anywhere in the body']];
  return <>
    <span className="tf full tf-help">Each filled field must contain your phrase. Nethos checks the Gmail account and filters the latest {scope.rules.body || scope.rules.opening ? '10 messages, including their plain-text bodies' : '50 Inbox summaries'}. Leave fields blank to see all of those results.</span>
    {fields.map(([key,label])=><label className="tf" key={key}>{label}<input className="field" maxLength={140} value={scope.rules[key] ?? ''} onChange={e=>change({...scope,rules:{...scope.rules,[key]:e.target.value}})}/></label>)}
  </>;
}

export function PreviewRows({preview}: {preview:ReadPreview}) {
  if (preview.examples.some(i=>i.jira)) return <section className="jira-preview" aria-label="Jira preview">
    <div role="status">{preview.count} {preview.count===1?'issue':'issues'} · {preview.summary}</div>
    {preview.coverage && <p>{preview.coverage}</p>}
    <div className="jira-results" tabIndex={0}>{groupedRows(preview.examples,i=><IssueLine key={i.id} item={i}/>,undefined,()=>preview.sprints)}</div>
  </section>;
  return <div className="read-preview" role="status"><strong>{preview.count ? preview.count+(preview.count===1?' match':' matches') : 'Read succeeded · No matches'} · {preview.summary}</strong>
    {preview.coverage && <p>{preview.coverage}</p>}
    {preview.examples.map(item=><div key={item.id}>{item.where} · {item.title}</div>)}
  </div>;
}
