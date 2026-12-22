// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';
import { api, type Project, type TrackerConfig, type TrackerScopePreview, type TrackerSetupOptions, type WorkView } from '../api';
import { Spinner } from '../bits';

export function suggestedProject(list:TrackerSetupOptions, name:string, automatic = false) {
  if (!list.complete) return '';
  const inbox = list.jiraDirectory?.inboxProject;
  if (inbox !== undefined) return inbox && list.projects.some(p=>p.key===inbox) ? inbox : '';
  const normalized = name.trim().toLowerCase();
  const matches = list.projects.filter(p => [p.key, p.label].some(s => s?.trim().toLowerCase() === normalized));
  // A sole visible project is not evidence that it belongs to this repository.
  const only = !automatic && list.projects.length === 1 ? list.projects[0] : matches.length === 1 ? matches[0] : undefined;
  return only?.key ?? '';
}

export function JiraBoardPicker({boards=[], value, disabled, change}:{
  boards?:TrackerSetupOptions['boards']; value:string; disabled:boolean; change:(value:string)=>void;
}) {
  if (!boards.length && !value) return null;
  return <label className="tf">
    <span className="tf-label">Follow active sprints from</span>
    <select className="field" disabled={disabled} value={value} onChange={e=>change(e.target.value)}>
      <option value="">All boards in this project</option>
      {value && !boards.some(b=>b.id===value) && <option value={value}>Saved board #{value}</option>}
      {boards.map(b=><option key={b.id} value={b.id}>{b.label} · #{b.id}</option>)}
    </select>
  </label>;
}

type Preview = {config:TrackerConfig; result:TrackerScopePreview};
export function CodexSprintSetup({project, saved, done, direct, automatic = false, inbox}:{
  project: Project; saved:TrackerConfig; done:(work:WorkView)=>void; direct:()=>void;
  automatic?:boolean; inbox?:ReactNode;
}) {
  const [choices, setChoices] = useState<TrackerSetupOptions>();
  const [key, setKey] = useState('');
  const [board, setBoard] = useState('');
  const [boards, setBoards] = useState<TrackerSetupOptions['boards']>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState('Finding Jira projects…');
  const [error, setError] = useState('');
  const directory = choices?.jiraDirectory;
  const prior = saved.jiraSource === 'codex' ? saved : undefined;
  const result = preview?.result;

  async function check(list:TrackerSetupOptions, selected:string, boardId:string) {
    setKey(selected); setPreview(undefined); setBoard(boardId); setError('');
    const option = list.projects.find(p=>p.key===selected);
    const source = list.jiraDirectory;
    if (!source?.site || !option) { setBusy(''); return; }
    const config:TrackerConfig = {enabled:true,jiraSource:'codex',ticketAccess:'read',periods:'current',
      site:source.site,projects:selected,jiraProjectId:option.id,jiraConnector:source.connector,jiraBoard:boardId,
      issueKeys:'',featureKeys:'',jql:'',releaseVersions:''};
    setBusy('Checking active sprints…');
    try {
      const result = await api.previewTracker(project.id,'jira',config);
      if (result.boards) setBoards(result.boards);
      if (!result.complete) throw new Error(result.diagnostics.find(d=>d.code==='SOURCE_READ_FAILED')?.message || 'Jira returned incomplete results. Check project access.');
      setPreview({config,result});
    } catch(e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }

  async function find(site='', cancelled=()=>false, autoJira=false) {
    setBusy('Finding Jira projects…'); setError(''); setPreview(undefined); setChoices(undefined); setKey(''); setBoards(undefined); setBoard('');
    try {
      const list = await api.discoverTracker(project.id,'jira',{jiraSource:'codex',site,projects:'',jiraBoard:'',autoJira});
      if (cancelled()) return;
      if (!list.jiraDirectory) throw new Error(list.diagnostics[0]?.message || 'Jira is unavailable in Codex.');
      setChoices(list);
      const sameSite = prior?.site === list.jiraDirectory.site;
      const previous = prior && sameSite && list.projects.find(p=>p.id===prior.jiraProjectId && p.key===prior.projects);
      const selected = previous ? previous.key : prior ? '' : suggestedProject(list,project.name,true);
      if (selected) return check(list,selected,previous ? String(prior?.jiraBoard || '') : '');
      if (prior && list.jiraDirectory.site) setError('The saved Jira project is unavailable here. Check access or choose another project.');
      setBusy('');
    } catch(e) { if (!cancelled()) { setError((e as Error).message); setBusy(''); } }
  }

  // Mounted only by an explicit setup action. Do not double-read in Strict Mode.
  useEffect(()=>{
    let cancelled=false;
    queueMicrotask(()=>{ if (!cancelled) void find(String(prior?.site || ''),()=>cancelled,automatic); });
    return ()=>{cancelled=true;};
  },[]);

  async function apply() {
    if (!preview || busy) return;
    setBusy('Saving…'); setError('');
    try { done(await api.applyTracker(project.id,'jira',preview.config)); }
    catch(e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }

  return <section className="tw-discovery jsprint-setup" aria-label="Jira through Codex">
    <div className="tw-fields">
      {directory && (directory.sites.length > 1 || !directory.site ? <label className="tf"><span className="tf-label">Jira site</span>
        <select className="field" value={directory.site || ''} disabled={!!busy} onChange={e=>void find(e.target.value)}>
          <option disabled value="">Choose a site</option>
          {directory.sites.map(s=><option key={s} value={s}>{new URL(s).hostname}</option>)}
        </select>
      </label> : <span className="tw-full muted">{directory.site && new URL(directory.site).hostname} · Read through Codex</span>)}
      {directory?.site && choices && <label className="tf"><span className="tf-label">Jira project</span>
        <select className="field" value={key} disabled={!!busy} onChange={e=>{setBoards(undefined); void check(choices,e.target.value,'');}}>
          <option disabled value="">Choose a project</option>
          {choices.projects.map(p=><option key={p.id} value={p.key}>{p.label} · {p.key}</option>)}
        </select>
      </label>}
      {key && choices && <JiraBoardPicker boards={boards} value={board} disabled={!!busy} change={b=>void check(choices,key,b)}/>}
    </div>
    {!directory?.site && directory?.inboxProject === null && choices?.diagnostics[0]?.message &&
      <span className="muted">{choices.diagnostics[0].message}</span>}
    {choices && directory?.site && (!choices.complete || !choices.projects.length) &&
      <span className="muted">Some projects may be unavailable. Use the Jira API to enter a project key.</span>}
    {busy ? <div role="status"><Spinner /> {busy}</div> : result && <div className="jsprint-check" role="status">
      <strong>{result.sprintNames?.length === 1 ? result.sprintNames[0] : result.sprintNames?.length ? result.sprintNames.length + ' active sprints' : result.tickets ? 'Active sprint work' : 'No visible issues in active sprints'}</strong>
      {result.tickets > 0 && <span>{result.checked?.done} of {result.tickets} issues done</span>}
      <span className="muted">Nethos follows the next sprint automatically. Backlog issues stay out.</span>
      {saved.enabled && saved.site && !prior && <span className="warn-text">Following through Codex replaces your saved Jira filters and switches to read-only access.</span>}
      {result.diagnostics.filter(d=>d.code==='SOURCE_WARNING').map(d=><span key={d.message} className="muted">{d.message}</span>)}
    </div>}
    {error && <span role="alert" className="warn-text">{error}</span>}
    <div className="tw-actions">
      {preview && <button className="btn small primary" disabled={!!busy} onClick={apply}>Follow active sprints</button>}
      {error && <button className="btn small" disabled={!!busy} onClick={()=>void find()}>Find projects in Codex</button>}
      <button className="btn small ghost" disabled={!!busy} onClick={direct}>Use Jira API</button>
      {!busy && inbox}
    </div>
  </section>;
}
