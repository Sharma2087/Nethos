// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { connectionLabels as routeLabel, repositoryLabel, trackerRoute } from '../../../src/core/repository-choice';
import { BrandMark } from '../BrandMark';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type Project, type TicketMcpStatus, type TrackerScopePreview, type TrackerSetupOptions, type TrackerStatus, type WorkView } from '../api';
import { SourceForm } from './Inbox';
import { RepositoryEditor } from './HealthSources';
import { Spinner } from '../bits';
import { FocusEditor, ScopeChoices, scopeSummary } from './TrackerFocus';
import { CodexSprintSetup, JiraBoardPicker, suggestedProject } from './JiraSetup';
import { TrackerPreview } from './TrackerPreview';
import { since } from '../format';
import './tracker-workspace.css';

type Result = { ok: boolean; message: string };
const commaList = (value?: string) => (value ?? '').split(',').map((part) => part.trim()).filter(Boolean);
const scopeList = (value?: string) => (value ?? '').split(/[,\n]+/).map((part) => part.trim()).filter(Boolean);
const keyList = (value?: string) => (value ?? '').toUpperCase().split(/[\s,]+/).filter(Boolean);
const toggled = (items: string[], item: string) => items.includes(item) ? items.filter((value) => value !== item) : [...items, item];
const countLabel = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function linearChoices(value: string | undefined, options: { id: string; label: string }[], canResolveName: boolean) {
  const selected = [...new Set(scopeList(value).flatMap((ref) => {
    const exact = options.find((item) => item.id.toLowerCase() === ref.toLowerCase());
    if (exact) return [exact.id];
    // Keep saved name filters intact when discovery may omit matching entries.
    const named = canResolveName ? options.filter((item) => item.label.toLowerCase() === ref.toLowerCase()) : [];
    return named.length ? named.map((item) => item.id) : [ref];
  }))];
  const retained = selected.filter((ref) => !options.some((item) => item.id === ref)).map((ref) => ({ id: ref, label: `Saved filter · ${ref}` }));
  return { values: [...options, ...retained], selected };
}

function TrackerMcpSettings({ project, tracker }: { project: Project; tracker: TrackerStatus }) {
  const canReuse = tracker.secret?.saved && (tracker.id === 'linear' || String(tracker.config.scopedToken) === 'true');
  const [secret, setSecret] = useState('');
  const [useTrackerToken, setUseTrackerToken] = useState(!!canReuse);
  const [result, setResult] = useState<TicketMcpStatus>();
  const [busy, setBusy] = useState<'test' | 'save'>();
  const [error, setError] = useState<string>();
  const run = async (kind: 'test' | 'save') => {
    setBusy(kind);
    setError(undefined);
    setResult(undefined);
    try {
      const current = await api.trackerMcp(project.id, tracker.id, useTrackerToken ? undefined : secret.trim() || undefined, kind === 'save', useTrackerToken);
      setResult(current);
      if (kind === 'save') setSecret('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return <details className="tw-preview">
    <summary>Vendor MCP access</summary>
    <p className="muted">Use the vendor MCP server for ticket creation and status checks. Plan sync and full ticket verification use the API connection above.</p>
    {canReuse && <label className="check"><input type="checkbox" disabled={!!busy} checked={useTrackerToken} onChange={(event) => {
      setUseTrackerToken(event.target.checked); setSecret(''); setResult(undefined); setError(undefined);
    }} /> Use the tracker token for this vendor’s MCP</label>}
    {!useTrackerToken && <label className="tf">
      <span className="tf-label">MCP access token</span>
      <input className="field" type="password" autoComplete="off" value={secret} disabled={!!busy} onChange={(e) => { setSecret(e.target.value); setResult(undefined); setError(undefined); }} placeholder="Paste a token or test saved access" />
    </label>}
    <p className="muted">{tracker.id === 'jira' ? 'Use an Atlassian personal API token with the scopes for these tools. Your organization must allow MCP token access.' : 'Use a Linear API key with Read and Create issues access. Pasted OAuth access tokens must be replaced when they expire.'} Saved access stays in Keychain.</p>
    <div className="tw-actions">
      <button className="btn small" disabled={!!busy} onClick={() => run('test')}>{busy === 'test' ? 'Checking…' : 'Test MCP access'}</button>
      <button className="btn small primary" disabled={!!busy || (!useTrackerToken && !secret.trim()) || !result?.canCreate || !result?.canRead || result.saved} onClick={() => run('save')}>{busy === 'save' ? 'Saving…' : 'Save MCP access'}</button>
      {result && <span className="muted" role="status">{result.saved ? 'Saved · ' : ''}{result.canRead ? 'Issue read tool available' : 'Issue reads unavailable'} · {result.canCreate ? 'Create tool available' : 'Issue creation unavailable'}</span>}
      {error && <span className="warn-text" role="alert">{error}</span>}
    </div>
  </details>;
}

function ActivityOption({project,service,forecast,codex,complete,setup}:{
  project:Project; service:string; forecast:()=>void; codex:()=>void; complete:(label:string)=>void;
  setup?:(inbox:ReactNode)=>ReactNode;
}) {
  const [opened,open] = useState(false);
  const [message,setMessage] = useState('');
  const [view,setView] = useState<import('../api').FollowView>();
  const inbox = <button className="btn small ghost" onClick={async()=>{
    try{setView(await api.follow(project.id));open(true);setMessage('');}catch(e){setMessage((e as Error).message);}
  }}>Set up an Inbox view</button>;
  return <div className={setup && !opened ? 'tw-full' : 'tf full read-preview'}>
    {!opened && (setup ? setup(inbox) : <>
    <p>{service === 'jira' ? 'Choose a project once. Plan follows each new sprint automatically.' : 'Plan checks for saved Linear API access to read cycles and estimates. Inbox follows recent activity.'}</p>
    <div className="tw-actions">{service === 'jira' ? <>
      <button className="btn small primary" onClick={codex}>Find projects in Codex</button>
      <button className="btn small" onClick={forecast}>Use Jira API</button>
    </> : <button className="btn small primary" onClick={forecast}>Track in Plan</button>}
    {inbox}</div></>)}
    {opened && view && <SourceForm project={project} service={service} view={view} setView={setView} close={()=>open(false)}
      notify={setMessage} saved={s=>complete(s.label)}/>}
    {message && <p role="status">{message}</p>}
  </div>;
}

function TrackerCard({ t, project, setWork, adding, finish, showSprint }: { showSprint?:()=>void; adding:boolean; finish:(label?:string)=>void; t: TrackerStatus; project: Project; setWork: (w: WorkView) => void }) {
  const initialSprint = adding && t.id==='jira' && !t.config.site && !t.config.projects;
  const saved = (k: string) => String((k === 'repo' ? t.github?.repo : k === 'repository' ? t.gitlab?.repo : undefined) ?? t.config[k] ?? (initialSprint && k==='periods' ? 'current' : undefined) ?? (k === 'ticketAccess' && t.enabled ? 'create' : undefined) ?? t.fields.find((f) => f.key === k)?.options?.[0]?.value ?? '');
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(t.fields.map((f) => [f.key, saved(f.key)])));
  const [configuring, setConfiguring] = useState(adding);
  const repos = draft.api === String(t.config.api || '') ? t.github?.choices ?? [] : [];
  const repository = t.github ?? t.gitlab;
  const gitlab = t.gitlab?.choices.find(r => r.repo === (configuring ? draft.repository : t.gitlab?.repo));
  const github = repos.find(r=>r.repo.toLowerCase()===draft.repo?.trim().toLowerCase());
  const selected = gitlab ?? github;
  const [editingSource, setEditingSource] = useState(false);
  const agent = selected?.via==='claude' || selected?.via==='codex';
  const githubAddress = github?.address;
  const blocked = editingSource || selected?.via==='local' || !!(githubAddress && selected?.implicit && !t.enabled) || (t.id === 'gitlab' && (!gitlab || gitlab.implicit));
  const singleRepo = repos.length===1 && selected && selected.repo===t.github?.repo;
  const [token, setToken] = useState('');
  const [replaceToken, setReplaceToken] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [advanced, setAdvanced] = useState(false);
  const [forecast,setForecast] = useState(false);
  const viaCodex = t.id==='jira' && t.config.jiraSource==='codex';
  const [codex, setCodex] = useState(viaCodex);
  const directDraft = { ...draft, enabled:true, ...(t.connectionVersion !== undefined && {connectionVersion:String(t.connectionVersion)}), ...(t.id==='jira' && {jiraSource:'api', jiraConnector:'', jiraProjectId:''}) };
  const pickActivity = adding && !forecast && (t.id==='jira' || t.id==='linear');
  const [received, setPreview] = useState<TrackerScopePreview & { connectionVersion?: number }>();
  const preview = received?.connectionVersion === t.connectionVersion ? received : undefined;
  useEffect(() => {
    setEditingSource(false);
    setResult(previous => previous?.ok ? previous : undefined);
  }, [t.connectionVersion]);
  const [discovery, setDiscovery] = useState<TrackerSetupOptions>();
  const sameAccount = t.id==='linear' || (t.id==='jira' && !viaCodex &&
    ['site','email','scopedToken'].every(key => draft[key] === saved(key)));
  const knownAccess = sameAccount && (t.secret?.saved || (!token && discovery?.complete));
  const [cleared, setCleared] = useState<string[]>([]);
  const allWhenEmpty: Record<string, string> = {
    issueKeys: 'Include all matching issues', featureKeys: 'Include all matching features',
    periods: t.id === 'jira' ? 'Include all sprints and backlog' : 'Include all cycles and backlog',
    ledgerFiles: 'Return to automatic file matching',
    ...(t.id === 'linear' ? {
    projects: 'Use all visible Linear projects', teams: 'Use all visible Linear teams', initiatives: 'Include projects from any initiative',
  } : t.id === 'jira' ? { releaseVersions: 'Include all Jira fix versions and unversioned work' } : {}),
  };
  const applyReady = !cleared.length && !!preview && (!['docs','tasks'].includes(t.id) || preview.complete) && !preview.diagnostics.some((diagnostic) => diagnostic.code === 'SOURCE_READ_FAILED');
  const dirty = t.fields.some((f) => (draft[f.key] ?? '') !== saved(f.key));
  const change = (key: string, value: string) => {
    if (key === 'api' || key === 'repo' || t.id === 'jira' && ['site','email','scopedToken'].includes(key)) {
      setToken('');
      setReplaceToken(false);
    }
    setDraft((previous) => ({ ...previous, [key]: value }));
    if (allWhenEmpty[key]) setCleared((previous) => {
      if (value.trim()) return previous.filter((field) => field !== key);
      return draft[key]?.trim() && !previous.includes(key) ? [...previous, key] : previous;
    });
    setPreview(undefined);
    setResult(undefined);
    if (key==='jiraBoard' && preview?.boards) {
      setDiscovery(prev => prev ? {...prev,boards:preview.boards} : {boards:preview.boards,projects:[],teams:[],diagnostics:[],versionsByProject:{},complete:false});
    }
    if (t.id==='jira' && (key==='site' || key==='projects' || key==='periods' && value!=='current')) {
      setDraft(previous => ({...previous,jiraBoard:''}));
      setDiscovery(prev => prev && {...prev,boards:undefined});
    }
    if (key === 'api' || key === 'site' || key === 'email' || key === 'scopedToken') setDiscovery(undefined);
    if (['projects', 'teams', 'initiatives', 'featureTypes', 'countMode'].includes(key)) {
      setDiscovery(prev => prev && { ...prev, focus: undefined });
    }
    if (key === 'groupBy' && value === 'field') setAdvanced(true);
  };

  const act = async (name: string, fn: () => Promise<Result | void>) => {
    setBusy(name);
    setResult(undefined);
    try {
      const r = await fn();
      if (r) setResult(r);
    } catch (e) {
      setResult({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };
  const discover = (browse = false) => act(browse ? 'browse' : 'discover', async () => {
    const options = await api.discoverTracker(project.id, t.id, directDraft, token.trim() || undefined, browse);
    if (initialSprint && !draft.projects && !browse) {
      const key = suggestedProject(options, project.name);
      if (key) change('projects', key);
    }
    if (adding && t.id==='linear' && options.complete && !browse && !draft.projects && !draft.teams && !draft.initiatives && !t.config.projects) {
      const matches = options.projects.filter(p=>p.label.trim().toLowerCase()===project.name.trim().toLowerCase());
      if (matches.length===1) change('projects',matches[0].id);
    }
    setDiscovery(options);
  });
  const previewScope = () => act('preview', async () => {
    setPreview(undefined);
    const scope = await api.previewTracker(project.id, t.id, directDraft, token.trim() || undefined);
    setPreview({ ...scope, connectionVersion: t.connectionVersion });
  });
  const apply = () => act('apply', async () => {
    if (!applyReady) return;
    setWork(await api.applyTracker(project.id, t.id, directDraft, token.trim() || undefined));
    setToken('');
    setPreview(undefined);
    setConfiguring(false);
    finish();
    if (t.id==='jira' && draft.periods) showSprint?.();
  });
  const sync = () =>
    act('sync', async () => {
      setWork(await api.work(project.id, t.id, t.connectionVersion));
    });
  const chosenJira = keyList(draft.projects);
  const lastCompleteAt = t.lastCompleteAt ?? (t.complete !== false && !t.error ? t.fetchedAt : undefined);
  const remoteIssues = t.id === 'jira' || t.id === 'linear' || !!repository;
  const scopeLabel = remoteIssues && t.complete === false && !t.tickets ? 'Issue count unavailable'
    : [countLabel(t.features, t.id === 'linear' ? 'project' : t.id === 'jira' ? 'group' : 'feature'), countLabel(t.tickets, 'ticket')].join(' · ');
  const estimateFields = discovery?.estimateFields ?? [];
  const estimateByProject = new Map(commaList(draft.estimateFields).flatMap((part) => {
    const [key, id] = part.split('=');
    return key && id ? [[key.trim().toUpperCase(), id.trim()] as const] : [];
  }));
  const setEstimateField = (key: string, id: string) => {
    if (id) estimateByProject.set(key, id);
    else estimateByProject.delete(key);
    change('estimateFields', [...estimateByProject].map(([projectKey, fieldId]) => `${projectKey}=${fieldId}`).join(', '));
  };
  const canResolveLinearNames = !!discovery?.complete && !keyList(draft.teams).length;
  const linearProjects = t.id === 'linear' ? linearChoices(draft.projects, discovery?.projects ?? [], canResolveLinearNames) : undefined;
  const linearInitiatives = t.id === 'linear' ? linearChoices(draft.initiatives, discovery?.initiatives ?? [], canResolveLinearNames) : undefined;
  const versions = new Map(commaList(draft.releaseVersions).flatMap((part) => {
    const [key, ids] = part.split('=');
    return key && ids ? [[key.trim().toUpperCase(), ids.split('|').map((id) => id.trim()).filter(Boolean)] as const] : [];
  }));
  const changeJiraProject = (id: string) => {
    const next = toggled(chosenJira, id);
    change('projects', next.join(', '));
    if (!next.includes(id) && estimateByProject.has(id)) setEstimateField(id, '');
    if (!next.includes(id) && versions.delete(id)) change('releaseVersions', [...versions].map(([key, ids]) => `${key}=${ids.join('|')}`).join(', '));
  };
  const changeVersion = (projectKey: string, id: string) => {
    const next = toggled(versions.get(projectKey) ?? [], id);
    if (next.length) versions.set(projectKey, next);
    else versions.delete(projectKey);
    change('releaseVersions', [...versions].map(([key, ids]) => `${key}=${ids.join('|')}`).join(', '));
  };

  const field = (f: TrackerStatus['fields'][number]) => (
    <label key={f.key} className="tf">
      <span className="tf-label">{f.label}</span>
      {f.options ? (
        <select className="field" disabled={!!busy} value={draft[f.key] ?? f.options[0]?.value ?? ''} onChange={(e) => change(f.key, e.target.value)}>
          {f.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      ) : <input className="field" disabled={!!busy} value={draft[f.key] ?? ''} placeholder={f.placeholder} spellCheck={false} onChange={(e) => change(f.key, e.target.value)} />}
      {f.help && <span className="tf-help">{f.help}</span>}
    </label>
  );

  const advancedField = (f: TrackerStatus['fields'][number]) => !!f.advanced || ['projects', 'teams', 'groupBy', 'includeUnparented'].includes(f.key)
    || (agent && f.key==='group' && !t.config.group);
  const active = scopeSummary(t);
  const local = t.id === 'docs' || t.id === 'tasks';
  const openDirect = () => {
    setCodex(false); setForecast(true);
    if (t.id==='linear' || (t.config.site && !viaCodex)) void discover();
  };
  const followSprint = (w:WorkView) => {setWork(w); finish(); setConfiguring(false); showSprint?.();};
  const sourceButton = gitlab && <button type="button" className="btn small ghost" disabled={!!busy}
    aria-expanded={editingSource} onClick={() => { setResult(undefined); setEditingSource(!editingSource); }}>
    {editingSource ? 'Close' : gitlab.implicit ? repositoryLabel(gitlab) : 'Change source'}
  </button>;
  return (
    <div className={`card tracker${t.enabled ? '' : ' off'}${t.id==='jira' ? ' jira-tracker' : ''}`} role="region" aria-label={t.label + ' tracker'}>
      <div className="tracker-head">
        <div style={{ minWidth: 0 }}>
          <div className="card-title" style={{ marginBottom: 2 }}>
            <span className="field-identity"><BrandMark name={t.id} fallback="layers" size={18}/>{t.label}</span>
          </div>
          {!pickActivity && !(configuring && codex) && <div className="muted" style={{ fontSize: 12 }}>
            {local ? <>{t.id === 'docs' ? 'Markdown ticket files' : 'Markdown checklists'} committed to <code>{project.baseBranch || 'the base branch'}</code>.</>
              : agent && (t.github || selected?.via === 'claude') ? 'Reads up to 100 issues on request. Preview, Apply and Read again each start a read.'
              : t.id === 'jira' ? 'Jira issues grouped by epic or project. Sprint membership comes from Jira.' : t.description}
          </div>}
        </div>
        <span className="spacer" />
        <button className="btn small" aria-expanded={configuring} disabled={!!busy} onClick={() => {
          setEditingSource(false);
          if (configuring || t.gitlab) {
            setDraft(Object.fromEntries(t.fields.map((f) => [f.key, saved(f.key)])));
            setPreview(undefined);
            setResult(undefined);
            setToken('');
            setReplaceToken(false);
            setDiscovery(undefined);
            setCleared([]); setCodex(viaCodex);
          }
          if (adding) finish();
          setConfiguring(!configuring);
        }}>{configuring ? 'Cancel setup' : t.enabled ? 'Edit scope' : 'Set up'}</button>
      </div>

      {t.enabled && !(configuring && t.gitlab) && (
        <div className="tracker-status">
          {!gitlab?.implicit && <span className="tag">{local ? 'Local Git' : trackerRoute(t)}</span>}
          {!configuring && repository?.repo && <code>{repository.repo.replace(/^https:\/\//,'')}</code>}
          {!configuring && sourceButton}
          {t.error ? (
            <span className="tag warn" title={t.error}>
              ✕ {t.error}
            </span>
          ) : (
            <span className="tag">
              {t.complete === false && t.tickets ? (lastCompleteAt ? 'Saved · ' : 'Partial · ') : configuring && 'Currently tracking · '}{scopeLabel}
            </span>
          )}
          {t.config.ticketAccess === 'read' && <span className="muted">Track only</span>}
          {lastCompleteAt && <span className="muted">Last complete read <time dateTime={new Date(lastCompleteAt).toISOString()} title={new Date(lastCompleteAt).toLocaleString()}>{since(lastCompleteAt)}</time></span>}
          {t.attemptedAt && (t.error || t.complete === false) && <span className="muted">Latest attempt <time dateTime={new Date(t.attemptedAt).toISOString()} title={new Date(t.attemptedAt).toLocaleString()}>{since(t.attemptedAt)}</time></span>}
        </div>
      )}

      {t.enabled && (t.complete === false || !!t.warnings?.length) && <div className="help" style={{ marginBottom: 10 }}>
        {t.complete === false && <strong>The latest read was incomplete. Forecasts are paused. </strong>}
        {t.warnings?.map((warning) => <div key={warning}>{warning}</div>)}
      </div>}
      {t.enabled && !configuring && active && <p className="tw-applied">{active}</p>}
      {configuring && !codex && !discovery && active && !dirty && <p className="tw-applied">Saved scope · {active}</p>}
      {pickActivity && <ActivityOption project={project} service={t.id} forecast={openDirect} codex={()=>{setCodex(true);setForecast(true);}} complete={finish}
        setup={initialSprint && !t.config.jiraSource ? inbox=><CodexSprintSetup project={project} saved={t.config}
          done={followSprint} direct={openDirect} automatic inbox={inbox}/> : undefined}/>}
      {!pickActivity && configuring && codex && <CodexSprintSetup project={project} saved={t.config}
        done={followSprint} direct={()=>setCodex(false)}/>}
      {!pickActivity && !(configuring && codex) && <>
      {configuring && <div className="tracker-form">
        {t.fields.filter(f => !advancedField(f) && !(t.id === 'gitlab' && f.key === 'repository') && (f.key!=='repo' || advanced || !singleRepo)).map(field)}

        {t.id === 'gitlab' && <div className="tw-actions tw-full tw-repository">
          {t.gitlab?.choices.length === 1 && gitlab
            ? <span><code>{gitlab.repo.slice(8)}</code>{!gitlab.implicit && ' · ' + repositoryLabel(gitlab)}</span>
            : t.gitlab?.choices.length ? <label>Repository
              <select className="field" disabled={!!busy || editingSource} value={gitlab?.repo ?? ''} onChange={e=>change('repository',e.target.value)}>
                <option value="">Choose a GitLab repository</option>
                {t.gitlab.choices.map(row=><option key={row.repo} value={row.repo}>{row.repo.slice(8)}{!row.implicit && ' · ' + repositoryLabel(row)}</option>)}
              </select>
            </label> : <span role="status">No GitLab repository is linked to this project.</span>}
          {sourceButton}
        </div>}
        {t.id === 'github' && <div className="tf full">
            {selected && <span className="muted">{draft.api && <>{draft.api.replace(/^https?:\/\//,'').split('/')[0]} · </>}{singleRepo && !advanced && <><code>{selected.repo}</code> · </>}{selected.implicit && !t.enabled ? 'Check access' : routeLabel[selected.via]}</span>}
            {githubAddress && <button className="btn small ghost" type="button" disabled={!!busy}
              aria-expanded={editingSource} onClick={()=>setEditingSource(!editingSource)}>
              {editingSource ? 'Close' : 'Manage connection'}</button>}
            {blocked && !githubAddress && <span role="status">To read issues, choose a GitHub connection in Connected tools.</span>}
            {repos.length>1 && !discovery && <div className="tw-actions">{repos.filter(r=>r!==selected).map(({repo})=>
              <button key={repo} className="btn small" disabled={!!busy} onClick={()=>change('repo',repo)}>{repo}</button>)}</div>}
            {!blocked && !agent && (!selected || advanced) && <button className="btn small" disabled={!!busy} onClick={()=>discover()}>Find repositories</button>}
            {discovery && <ScopeChoices label="Repositories" values={discovery.projects} selected={[draft.repo]} toggle={id=>change('repo',id)} disabled={!!busy}/>}
            {discovery && !discovery.complete && <span className="muted">Showing available results. You can also paste the repository URL.</span>}
          </div>}
        {knownAccess && !replaceToken && <div className="tw-full tw-actions">
          <span className="muted">{t.secret?.from === 'env' ? 'Using access from the environment' : 'Using saved access'}</span>
          <button className="btn small ghost" disabled={!!busy} onClick={()=>setReplaceToken(true)}>Change access</button>
        </div>}
        {t.secret && !blocked && !agent && (t.id!=='github' || advanced || !selected) &&
         (!sameAccount || replaceToken || (!knownAccess && busy!=='discover')) && (
          <label className="tf full">
            <span className="tf-label">
              {t.secret.label}
              {t.secret.saved && t.id==='github' && <span className="tag">{t.secret.from === 'env' ? 'from environment' : 'saved in Keychain'}</span>}
            </span>
            <span className="fc-input">
              <input className="field" type="password" autoComplete="off" disabled={!!busy} value={token} placeholder={knownAccess || t.id==='github' && t.secret.saved ? 'Leave blank to keep saved access' : 'Paste a token'} onChange={(e) => { setToken(e.target.value); setPreview(undefined); setResult(undefined); setDiscovery(undefined); }} style={{ flex: 1 }} />
            </span>
            <span className="tf-help">{t.secret.help} Saved in Keychain on apply.</span>
          </label>
        )}
      </div>}

      {editingSource && (gitlab || githubAddress) && <RepositoryEditor project={project} address={gitlab?.repo.slice(8) ?? githubAddress!} purpose="issues"
        close={() => setEditingSource(false)}
        changed={() => setPreview(undefined)}
        notify={message => setResult({ok:true,message})}/>}

      {configuring && (t.id === 'jira' || t.id === 'linear') && <div className="tw-discovery">
        <div className="tw-actions">
          {t.id === 'jira' && <label className="tf">
            <span className="tf-label">Jira project keys</span>
            <input className="field" placeholder="APP, OPS" spellCheck={false} disabled={!!busy} value={draft.projects ?? ''} onChange={e => change('projects', e.target.value)} />
          </label>}
          <button className="btn small" disabled={!!busy || (t.id === 'jira' && !draft.site?.trim())} onClick={() => discover()}>{busy === 'discover' ? <><Spinner /> Loading choices</> : discovery ? 'Refresh projects' : t.id === 'jira' ? 'Find Jira projects' : 'Find projects and teams'}</button>
          {t.id === 'linear' && <span className="muted">Choose your teams and projects by name.</span>}
        </div>
        {discovery && <div className="tw-scope-choices">
          {discovery.cloudId && <p className="muted small">Jira Cloud site verified for scoped API access.</p>}
          {t.id === 'jira' && !!discovery.projects.length && <ScopeChoices label="Jira projects" disabled={!!busy}
            values={discovery.projects.map((item) => ({ id: item.key ?? item.id, label: `${item.key ?? item.id} · ${item.label}` }))}
            selected={chosenJira} toggle={changeJiraProject} />}
          {!!linearProjects?.values.length && <ScopeChoices label="Linear projects" disabled={!!busy} {...linearProjects}
            toggle={(id) => change('projects', toggled(linearProjects.selected, id).join(', '))} />}
          {!!linearInitiatives?.values.length && <ScopeChoices label="Linear initiatives" disabled={!!busy} {...linearInitiatives}
            toggle={(id) => change('initiatives', toggled(linearInitiatives.selected, id).join(', '))} />}
          {t.id === 'linear' && !!discovery.teams.length && <ScopeChoices label="Linear teams" disabled={!!busy}
            values={discovery.teams.map((item) => ({ id: item.key, label: `${item.key} · ${item.label}` }))}
            selected={keyList(draft.teams)} toggle={(id) => change('teams', toggled(keyList(draft.teams), id).join(', '))} />}
        </div>}
      </div>}

      {configuring && !['github','gitlab'].includes(t.id) && <FocusEditor id={t.id} draft={draft} change={change} discovery={discovery} busy={busy} load={() => discover(true)} />}
      {configuring && t.id==='jira' && draft.periods==='current' && chosenJira.length===1 && <JiraBoardPicker
        boards={preview?.boards ?? discovery?.boards} value={draft.jiraBoard || ''} disabled={!!busy}
        change={b=>change('jiraBoard',b)}/>}
      {configuring && t.id === 'jira' && discovery && !!chosenJira.length && <details className="tw-preview">
        <summary>Releases and estimate fields{versions.size > 0 && ' · Release filter on'}</summary>
        <div className="tw-scope-choices">
          {chosenJira.map((key) => discovery.versionsByProject[key]?.length
            ? <ScopeChoices key={key} label={`${key} fix versions`} disabled={!!busy} values={discovery.versionsByProject[key]}
              selected={versions.get(key) ?? []} toggle={(id) => changeVersion(key, id)} />
            : <div key={key} className="muted">{Object.hasOwn(discovery.versionsByProject, key) ? `${key} has no visible active fix versions.` : `Browse epics, sprints & issues to load releases for ${key}.`}</div>)}
          {versions.size > 0 && <p className="muted">Only projects with selected fix versions contribute work while release filtering is on.</p>}
          {estimateFields.length > 0 && <fieldset className="tw-choices tw-estimate-fields">
            <legend>Estimate fields</legend>
            {chosenJira.map((key) => {
              const current = estimateByProject.get(key) ?? '';
              return <label className="tf" key={key}><span className="tf-label">Estimate field for {key}</span>
                <select className="field" disabled={!!busy} value={current} onChange={(e) => setEstimateField(key, e.target.value)}>
                  <option value="">{draft.pointsField ? 'Use the shared field' : 'Automatic from this project’s work'}</option>
                  {current && !estimateFields.some((field) => field.id === current) && <option value={current}>Saved field · {current}</option>}
                  {estimateFields.map((field) => <option value={field.id} key={field.id}>{field.label} · {field.id}</option>)}
                </select>
              </label>;
            })}
            <p className="muted small">Choose the field your team estimates in, then preview scope.</p>
          </fieldset>}

        </div>
      </details>}

      {configuring && <>
        {discovery?.diagnostics.filter(item => item.code !== 'VISIBLE_SCOPE_ONLY').map(item => <p key={item.code + item.message} className="muted" role="status">{item.message}</p>)}
      </>}
      {configuring && t.fields.some(advancedField) && <button className="btn small ghost tw-mapping" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>{t.id==='github' ? advanced ? 'Hide connection details' : 'Connection details' : advanced ? 'Hide advanced mapping' : 'Advanced mapping'}</button>}
      {configuring && advanced && <div className="tracker-form tw-advanced">
        {t.fields.filter(f => advancedField(f) && !['ledgerFiles', 'issueMode'].includes(f.key) && !(t.id === 'jira' && ['projects','jiraBoard'].includes(f.key))).map(field)}
      </div>}
      {configuring && !!cleared.length && <div className="tw-callout" role="status">
        <p>Clearing these filters broadens the plan. Choose a new scope or confirm the change before previewing.</p>
        <div className="tw-actions">{cleared.map((key) => <button key={key} className="btn small" disabled={!!busy} onClick={() => setCleared((previous) => previous.filter((field) => field !== key))}>{allWhenEmpty[key]}</button>)}</div>
      </div>}

      {configuring && t.id==='jira' && <button type="button" className="btn small ghost" disabled={!!busy} onClick={()=>{setToken(''); setPreview(undefined); setDiscovery(undefined); setCodex(true);}}>Find projects in Codex</button>}
      {configuring && preview && <>
        <TrackerPreview preview={preview} />
        {preview.complete && !preview.tickets && <p className="muted">No tickets match. Applying keeps this empty scope until matching work appears or you edit the filters.</p>}
      </>}

      <div className="tracker-actions">
        {configuring && !blocked && <>
          <button className="btn small" disabled={!!busy || !!cleared.length || (t.id === 'jira' && (!chosenJira.length || !draft.site?.trim()))} onClick={previewScope}>{busy === 'preview' ? <><Spinner /> Reading scope</> : 'Preview scope'}</button>
          <button className="btn small primary" disabled={!applyReady || !!busy} onClick={apply}>{busy === 'apply' ? <Spinner /> : 'Apply to project'}</button>
        </>}
        {t.enabled && !configuring && !blocked && (
          <button className="btn small ghost" disabled={!!busy} onClick={sync}>
            {busy === 'sync' ? <Spinner /> : 'Read again'}
          </button>
        )}
        {t.enabled && !configuring && <button className="btn small ghost" disabled={!!busy} onClick={() => act('disable', async () => { setWork(await api.saveTracker(project.id, t.id, { enabled: false })); })}>Stop tracking</button>}
        {result && <span role={result.ok ? 'status' : 'alert'} className={`tracker-result ${result.ok ? 'ok' : 'bad'}`}>{result.message}</span>}
      </div>
      </>}
      {t.enabled && !configuring && t.config.ticketAccess !== 'read' && (t.id === 'linear' || (t.id === 'jira' && /^https:\/\/[^/]+\.atlassian\.net\/?$/i.test(String(t.config.site)))) && <TrackerMcpSettings project={project} tracker={t} />}
    </div>
  );
}

/**
 * Shown while no tracker has found a feature: the ways to bring features in, with what the zero-setup
 * one would find in this repository before you turn it on.
 */
export function GetStarted({ project, work, setWork, setup, explore }: { project: Project; work: WorkView; setWork: (w: WorkView) => void; setup: () => void; explore?: () => void }) {
  const [tasks, setTasks] = useState<string>();
  const [busy, setBusy] = useState(false);
  const tasksOn = work.trackers.find((t) => t.id === 'tasks')?.enabled;
  useEffect(() => {
    if (!project.commonDir || tasksOn) return;
    let live = true;
    api.testTracker(project.id, 'tasks').then(
      (r) => live && setTasks(r.message),
      () => live && setTasks(undefined),
    );
    return () => {
      live = false;
    };
  }, [project.id, project.commonDir, tasksOn]);
  const turnOn = async () => {
    setBusy(true);
    try {
      setWork(await api.saveTracker(project.id, 'tasks', { enabled: true }));
    } finally {
      setBusy(false);
    }
  };
  const found = tasks && !/^Found 0 /.test(tasks);
  return <section className="plan-start">
    <h3>Plan by feature</h3>
    <p>Choose Jira for sprint progress or Linear for cycles.{project.commonDir && ' You can also plan from Markdown files in this repository.'}</p>
    <div>
      <button className="btn small" onClick={setup}>Choose a tracker</button>
      {project.commonDir && !tasksOn && found && <button className="btn small" disabled={busy} onClick={turnOn}>Use repository checklists</button>}
      {explore && <button className="btn small ghost" onClick={explore}>Explore sample workspace</button>}
    </div>
  </section>;
}

export function TrackersView({ project, work, setWork, showSprint, setupTracker }: { setupTracker?: string; showSprint?:()=>void; project: Project; work: WorkView; setWork: (w: WorkView) => void }) {
  const [adding,setAdding] = useState(() => work.trackers.find(t => t.id === setupTracker && !t.enabled)?.id ?? '');
  const [activity,saved] = useState('');
  const available = work.trackers.filter(t=>!t.enabled);
  const jiraAvailable = available.some(t => t.id === 'jira');
  const remoteEnabled = work.trackers.some(t => t.enabled && ['jira', 'linear', 'github', 'gitlab'].includes(t.id));
  const hasDocs = work.trackers.some(t => t.id === 'docs' && t.enabled && t.tickets > 0);
  return (
    <>
      {!adding && <div className="tw-actions" style={{marginBlock:'12px 14px'}}>
        <strong>Tracking in {project.name}</strong>
        <span className="spacer" />
        {!!available.length && <select className="field" style={{width:'auto'}} aria-label="Add source" value={adding} onChange={e=>{setAdding(e.target.value);saved('');}}>
          <option value="">+ Add source</option>
          {available.map(s=><option key={s.id} value={s.id}>{s.id === 'jira' ? 'Jira · Projects and sprints' : s.label}</option>)}
        </select>}
      </div>}
      {!adding && !remoteEnabled && jiraAvailable && <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
        {hasDocs && 'Markdown tickets are local, even when a filename mentions Jira. '}For sprint progress, choose <strong>Add source → Jira</strong>.
      </p>}
      {hasDocs && (adding === 'jira' || work.trackers.some(t => t.id === 'jira' && t.enabled)) && (
        <p className="muted">Sprint filters apply to Jira. Repository tickets keep their own scope in Docs in the repo.</p>
      )}
      {activity && <p role="status" className="tw-applied">{activity} is ready in Inbox. Your forecast is unchanged.</p>}
      {work.trackers.filter(t=>adding ? t.id===adding : t.enabled).sort((a,b)=>Number(b.id===setupTracker)-Number(a.id===setupTracker)).map((t) => (
        // Preserve the draft GitLab project while its connection changes. Previews are versioned separately.
        <TrackerCard showSprint={showSprint} adding={!t.enabled} finish={label=>{setAdding('');saved(label || '');}} key={`${project.id}:${t.id}:${JSON.stringify([t.config,t.gitlab?.choices.map(r => r.repo) ?? [t.github,t.connectionVersion]])}`} t={t} project={project} setWork={setWork} />
      ))}
    </>
  );
}
