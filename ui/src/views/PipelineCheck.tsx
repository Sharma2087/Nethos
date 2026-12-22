// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { api, type Project, type RecordPacket } from '../api';
import type { PipelineAgent } from '../../../src/core/record/schema';
import { connectionLabels } from '../../../src/core/repository-choice';
import { Icon } from '../icons';
import { RepositoryEditor } from './HealthSources';

interface Props {
  project: Project;
  packet: RecordPacket;
  refresh?: () => Promise<void>;
  notify?: (message:string) => void;
}

export function PipelineCheck({project,packet,refresh,notify}:Props) {
  const [editing,edit] = useState('');
  const [help,showHelp] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [failedAddress,setFailedAddress] = useState('');
  const ci = packet.evidence.ci;
  const sources = ci?.sources ?? [];
  const report = packet.says.report;
  const checks = packet.head && report?.head === packet.head && report.branch === packet.branch
    ? report.checks.filter(c => c.result !== 'not-run') : [];
  const passed = checks.filter(c => c.result === 'pass').length;
  const failed = checks.length - passed;
  async function recheck(agent?: PipelineAgent) {
    if (!refresh || busy || !packet.head) return;
    edit(''); setMessage(''); setFailedAddress(''); setBusy(true);
    try {
      if (agent) {
        try {
          await api.checkBranchSource(project.id, packet.base, agent.target, agent.id, packet.branch, packet.head);
        } catch (error) {
          setFailedAddress(agent.target.host + '/' + agent.target.project);
          throw error;
        } finally {
          // This also withdraws any earlier pass when a manual check failed.
          await refresh();
        }
      } else {
        await refresh();
        setMessage('Refreshed at ' + new Date().toLocaleTimeString([], {hour:'numeric', minute:'2-digit',second:'2-digit'}));
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Couldn’t refresh checks. Try again.');
    } finally { setBusy(false); }
  }
  return <div className="br-pipeline">
    <div className="br-pipeline-heading">
      <strong>Automated checks{sources.length === 1 && sources[0].label ? ' · ' + sources[0].label : ''}</strong>
      <button type="button" className="btn small ghost" aria-label="How automated checks work" title="How automated checks work"
        aria-expanded={help} onClick={()=>showHelp(!help)}><Icon name="info" size={14}/></button>
      <span className="br-pipeline-actions">
        {sources.length === 1 && sources[0].setup && sources[0].address &&
          <button className="btn small ghost" aria-expanded={!!editing} disabled={busy}
            onClick={()=>edit(editing ? '' : sources[0].address!)}>{editing ? 'Close' : sources[0].implicit ? 'Choose source' : 'Change source'}</button>}
        {refresh && packet.head && !editing && sources.some(s=>!s.agent && !s.setup) && <button className="btn small ghost" aria-label="Refresh automated checks"
          disabled={busy} title="Refresh results without starting an agent" onClick={()=>void recheck()}><Icon name="refresh" size={14}/></button>}
      </span>
    </div>
    {sources.map((source,i)=><div key={source.address || i} className="br-pipeline-source">
      <p>{sources.length > 1 && <b>{source.address || source.label} · </b>}{source.detail}
        {source.agent?.checkedAt && <> <time title={new Date(source.agent.checkedAt).toLocaleString()}>
          {new Date(source.agent.checkedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</time></>}
        {source.url && <> <a href={source.url} target="_blank" rel="noreferrer">View run <Icon name="arrowUpRight" size={12}/></a></>}</p>
      {source.agent && refresh && packet.head && !editing && <button className="btn small ghost" type="button" disabled={busy}
        onClick={()=>void recheck(source.agent)}>
        Check with {connectionLabels[source.agent.via]}{source.agent.via === 'claude' && ' · 1 turn'}
      </button>}
      {((sources.length > 1 && source.setup) || (source.agent && (help || editing === source.address || failedAddress === source.address))) &&
        source.address && <button className="btn small ghost" disabled={busy}
        aria-expanded={editing === source.address} onClick={()=>edit(editing === source.address ? '' : source.address!)}>
        {editing === source.address ? 'Close' : source.implicit ? 'Choose source' : 'Change source'}</button>}
    </div>)}
    {ci?.docker && <p>Loop · Docker command {ci.docker.outcome === 'passed' ? 'exited successfully' : 'needs attention'} · <time dateTime={new Date(ci.docker.at).toISOString()}>{new Date(ci.docker.at).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time></p>}
    {!!checks.length && <p>Agent reported {[passed && passed+' passed',failed && failed+' failed'].filter(Boolean).join(' · ')}</p>}
    <span className="br-pipeline-status" role="status">{busy ? 'Checking this commit…' : message}</span>
    {help && <div className="br-pipeline-help">
      <p>Continuous integration (CI) builds and tests code. Nethos reads existing results for {packet.head ? <code>{packet.head.slice(0,8)}</code> : 'this commit'} using each repository’s selected connection.</p>
      {sources.some(s=>s.agent) && <p>Claude and Codex check only when you ask. Results for this commit stay in memory for up to 15 minutes.</p>}
      <p>Loop checks and agent reports appear separately. Nethos can’t see independent Docker runs or other services unless the agent reports them.</p>
    </div>}
    {editing && <RepositoryEditor key={editing} project={project} address={editing} close={()=>edit('')}
      changed={()=>{edit(''); void recheck();}} notify={notify ?? setMessage}/>}
  </div>;
}
