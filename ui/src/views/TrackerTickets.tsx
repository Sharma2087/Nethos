// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, type FeatureView, type IssueActivity, type TrackerCreateOptions, type TrackerTicketCreateInput, type WorkView } from '../api';
import { Spinner } from '../bits';
import { Icon } from '../icons';
import './tracker-workspace.css';

type Provider = 'jira' | 'linear';
const labels: Record<Provider, string> = { jira: 'Jira', linear: 'Linear' };
const providers = (work: WorkView) => work.trackers.filter((t) => t.enabled && t.config.ticketAccess !== 'read' && (t.id === 'jira' || t.id === 'linear')).map((t) => t.id as Provider);
const emptyDraft: TrackerTicketCreateInput = { externalProject: '', title: '', description: '' };
const when = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const labelFor = (row: IssueActivity) => row.state === 'pending' ? 'Creating ticket' : row.state === 'rejected' ? 'Draft needs changes' : row.state === 'uncertain' ? 'Create not confirmed' : row.issue?.verified ? 'Verified in tracker' : 'Created · verification pending';

function startDraft(provider: Provider, feature?: FeatureView): TrackerTicketCreateInput {
  if (feature?.tracker !== provider) return emptyDraft;
  if (provider === 'linear' && /^linear:[\da-f-]{36}$/i.test(feature.id)) return { ...emptyDraft, externalProject: feature.id.slice(7) };
  if (provider === 'jira' && /^[A-Z][A-Z0-9_]*-OTHER$/.test(feature.key)) return { ...emptyDraft, externalProject: feature.key.slice(0, -6) };
  if (provider === 'jira' && /^[A-Z][A-Z0-9_]*-\d+$/.test(feature.key)) return { ...emptyDraft, externalProject: feature.key.split('-')[0], parent: feature.key };
  return emptyDraft;
}

export function CreateTrackerTicket({ projectId, projectName, work, feature, close, created }: {
  projectId: string;
  projectName: string;
  work: WorkView;
  feature?: FeatureView;
  close: () => void;
  created: (item: IssueActivity) => void;
}) {
  const choices = providers(work);
  const [provider, setProvider] = useState<Provider>(() => choices.includes(feature?.tracker as Provider) ? feature!.tracker as Provider : choices[0]);
  const [transport, setTransport] = useState<'api' | 'mcp'>('api');
  const [draft, setDraft] = useState(() => startDraft(provider, feature));
  const [options, setOptions] = useState<TrackerCreateOptions>();
  const [projectChoices, setProjectChoices] = useState<TrackerCreateOptions['projects']>([]);
  const [mcpSaved, setMcpSaved] = useState(false);
  const [linkLocalFeature, setLinkLocalFeature] = useState(!!feature && feature.tracker !== 'jira' && feature.tracker !== 'linear');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState<'idle' | 'sending' | 'finished'>('idle');
  const [result, setResult] = useState<IssueActivity>();
  const dialog = useRef<HTMLDialogElement>(null);
  const locked = useRef(false);
  const alive = useRef(true);
  const busy = attempt === 'sending';
  const jiraSite = work.trackers.find((tracker) => tracker.id === 'jira')?.config.site;
  const offersMcp = provider === 'linear' || (provider === 'jira' && /^https:\/\/[^/]+\.atlassian\.net\/?$/i.test(String(jiraSite)));
  const versionRequired = provider === 'jira' && !!String(work.trackers.find((tracker) => tracker.id === 'jira')?.config.releaseVersions ?? '').trim();

  useEffect(() => {
    alive.current = true;
    const node = dialog.current;
    node?.showModal();
    return () => { alive.current = false; node?.close(); };
  }, []);
  useEffect(() => {
    if (!provider) return;
    let current = true;
    api.trackerCreateOptions(projectId, provider).then((next) => {
      if (current) {
        setProjectChoices(next.projects);
        setMcpSaved(!!next.mcpSaved);
      }
    }, () => {});
    return () => { current = false; };
  }, [projectId, provider, retry]);
  useEffect(() => {
    if (!provider) return;
    let current = true;
    setLoading(true);
    setError(undefined);
    api.trackerCreateOptions(projectId, provider, { externalProject: draft.externalProject || undefined }).then((next) => {
      if (!current) return;
      setOptions(next);
      setLoading(false);
      setDraft((value) => ({
        ...value,
        ...(value.externalProject && versionRequired && next.releases.length === 1 && !value.releaseVersion ? { releaseVersion: next.releases[0].id } : {}),
        ...(value.externalProject && next.teams.length === 1 && !value.externalTeam ? { externalTeam: next.teams[0].id } : {}),
        ...(value.externalProject && next.issueTypes.length === 1 && !value.issueType ? { issueType: next.issueTypes[0].id } : {}),
        ...(value.externalProject && !next.projects.some((p) => p.id === value.externalProject) ? { externalProject: '', externalTeam: undefined, issueType: undefined, parent: undefined, releaseVersion: undefined } : {}),
      }));
    }, (e) => {
      if (!current) return;
      setError((e as Error).message);
      setLoading(false);
      setOptions(undefined);
    });
    return () => { current = false; };
  }, [projectId, provider, draft.externalProject, retry, versionRequired]);

  const set = <K extends keyof TrackerTicketCreateInput>(key: K, value: TrackerTicketCreateInput[K]) => setDraft((old) => ({ ...old, [key]: value }));
  const availableProjects = projectChoices.length ? projectChoices : options?.projects ?? [];
  const destination = availableProjects.find((p) => p.id === draft.externalProject);
  const team = options?.teams.find((t) => t.id === draft.externalTeam);
  const type = options?.issueTypes.find((t) => t.id === draft.issueType);
  const origin = startDraft(provider, feature);
  const belongsToFeature = !!feature && (feature.tracker === 'jira' || feature.tracker === 'linear'
    ? feature.tracker === provider && !!origin.externalProject && origin.externalProject === draft.externalProject && (provider === 'linear' || (origin.parent ?? '') === (draft.parent ?? '').trim().toUpperCase())
    : linkLocalFeature);
  const ready = !!destination && !!draft.title.trim() && (provider === 'jira' ? !!type && (!type.subtask || !!draft.parent?.trim()) && (!versionRequired || !!options?.releases.some((version) => version.id === draft.releaseVersion)) : !!team);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (locked.current || attempt !== 'idle' || !ready || loading) return;
    locked.current = true;
    setAttempt('sending');
    setError(undefined);
    setResult(undefined);
    let rejected = false;
    try {
      const receipt = await api.trackerCreate(projectId, provider, crypto.randomUUID(), draft, belongsToFeature ? feature?.id : undefined, transport);
      rejected = receipt.state === 'rejected';
      if (alive.current) setResult(receipt);
      created(receipt);
    } catch (e) {
      if (alive.current) setError(`The create result is unavailable. Open ${belongsToFeature ? 'Activity' : 'the project’s Ticket activity'} or check ${labels[provider]} before trying again. ${(e as Error).message}`);
    } finally {
      if (alive.current) setAttempt(rejected ? 'idle' : 'finished');
      if (rejected) locked.current = false;
    }
  };

  return <dialog className="tw-dialog" ref={dialog} aria-labelledby="tw-create-title" onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }} onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={save} className="tw-dialog-body">
      <header className="tw-heading">
        <div><h2 id="tw-create-title">Create ticket</h2><p className="muted">{projectName}{feature ? ` · ${feature.title}` : ''}</p></div>
        <button type="button" className="btn small ghost" aria-label="Close ticket form" disabled={busy} onClick={close}>✕</button>
      </header>
      {work.trackers.some(t => t.id === provider && (t.config.periods || t.config.issueKeys)) &&
        <p className="muted">This creates an issue in {labels[provider]}. The new issue may fall outside your Plan filters. Set its {provider === 'jira' ? 'sprint in Jira' : 'cycle in Linear'} or change the tracked issues in Plan → Trackers.</p>}
      <fieldset disabled={attempt !== 'idle'} className="tw-fields">
        <label>Tracker
          <select className="field" value={provider} onChange={(e) => { const next = e.target.value as Provider; setProvider(next); setTransport('api'); setOptions(undefined); setProjectChoices([]); setMcpSaved(false); setDraft({ ...startDraft(next, feature), title: draft.title, description: draft.description }); }}>
            {choices.map((id) => <option key={id} value={id}>{labels[id]}</option>)}
          </select>
        </label>
        {offersMcp && <label>Connection
          <select className="field" value={transport} onChange={(e) => setTransport(e.target.value === 'mcp' ? 'mcp' : 'api')}>
            <option value="api">Tracker API</option>
            <option value="mcp" disabled={!mcpSaved}>{mcpSaved ? 'Vendor MCP' : 'Vendor MCP · set up in Trackers'}</option>
          </select>
        </label>}
        <label>Destination project
          <select className="field" value={draft.externalProject} disabled={loading || !options} required onChange={(e) => setDraft({ ...draft, externalProject: e.target.value, externalTeam: undefined, issueType: undefined, parent: undefined, releaseVersion: undefined })}>
            <option value="">Choose a project</option>
            {availableProjects.map((p) => <option key={p.id} value={p.id}>{p.key ? `${p.key} · ` : ''}{p.label}</option>)}
          </select>
        </label>
        {provider === 'linear' && <label>Team
          <select className="field" value={draft.externalTeam ?? ''} required disabled={loading || !destination} onChange={(e) => set('externalTeam', e.target.value)}>
            <option value="">Choose a team</option>{options?.teams.map((t) => <option key={t.id} value={t.id}>{t.key} · {t.label}</option>)}
          </select>
        </label>}
        {provider === 'jira' && <label>Work type
          <select className="field" value={draft.issueType ?? ''} required disabled={loading || !destination} onChange={(e) => set('issueType', e.target.value)}>
            <option value="">Choose a work type</option>{options?.issueTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>}
        <label>Parent {provider === 'jira' ? 'work item' : 'issue'}
          <input className="field" value={draft.parent ?? ''} placeholder={type?.subtask ? 'Required for a subtask' : 'Optional issue key'} maxLength={200} required={!!type?.subtask} onChange={(e) => set('parent', e.target.value)} />
        </label>
        {(versionRequired || !!options?.releases.length) && <label>{provider === 'jira' ? 'Fix version' : 'Project milestone'}
          <select className="field" value={draft.releaseVersion ?? ''} disabled={loading || !destination} required={versionRequired} onChange={(e) => set('releaseVersion', e.target.value)}>
            <option value="">{versionRequired ? 'Choose a version in this scope' : 'None'}</option>{options?.releases.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>}
        <label className="tw-full">Title<input className="field" value={draft.title} required maxLength={255} onChange={(e) => set('title', e.target.value)} /></label>
        <label className="tw-full">Description <span className="muted">optional</span><textarea className="field" value={draft.description ?? ''} maxLength={20000} rows={4} onChange={(e) => set('description', e.target.value)} /></label>
      </fieldset>
      {feature && feature.tracker !== 'jira' && feature.tracker !== 'linear' && <label className="check">
        <input type="checkbox" checked={linkLocalFeature} disabled={attempt !== 'idle'} onChange={(e) => setLinkLocalFeature(e.target.checked)} /> Keep the receipt under {feature.title}
      </label>}
      {feature && !belongsToFeature && attempt === 'idle' && <p className="muted">This destination is tracked in the project’s Ticket activity.</p>}
      {loading && <div className="muted" role="status"><Spinner /> Reading configured projects and fields</div>}
      {options?.diagnostics.map((item) => <div className="muted small" key={item.code + item.message}>{item.message}</div>)}
      {error && <div className="tw-callout" role="alert">{error} {attempt === 'idle' && <button type="button" className="link-quiet" onClick={() => setRetry((n) => n + 1)}>Try again</button>}</div>}
      {result && <div className="tw-callout" role="status"><strong>{labelFor(result)}</strong>{result.issue && <> · <a href={result.issue.url} target="_blank" rel="noreferrer">{result.issue.key} ↗</a></>}{result.problem && <p>{result.problem}</p>}{result.issue?.verificationError && <p>{result.issue.verificationError}</p>}</div>}
      <footer className="tw-actions">
        {destination && attempt === 'idle' && <span className="muted">{labels[provider]} · {destination.label}{team ? ` · ${team.label}` : ''}</span>}
        <span className="spacer" />
        <button type="button" className="btn small ghost" onClick={close} disabled={busy}>{attempt === 'finished' ? 'Done' : 'Cancel'}</button>
        {attempt !== 'finished' && <button className="btn small primary" type="submit" disabled={!ready || loading || busy}>{busy ? <><Spinner /> Creating</> : `Create in ${labels[provider]}`}</button>}
      </footer>
    </form>
  </dialog>;
}

export function TrackerTickets({ projectId, projectName, work, feature, activity, refresh }: {
  projectId: string;
  projectName: string;
  work: WorkView;
  feature?: FeatureView;
  activity?: { summary: ReactNode; history: ReactNode };
  refresh: () => void;
}) {
  const canCreate = providers(work).length > 0 && !work.trackers.some(t => t.id === feature?.tracker && t.config.ticketAccess === 'read');
  const [modal, setModal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [rows, setRows] = useState<IssueActivity[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!expanded) return;
    let current = true;
    setError(undefined);
    api.trackerActivity(projectId).then((items) => {
      if (!current) return;
      setRows((previous) => {
        const merged = new Map(items.map((item) => [item.requestId, item]));
        for (const item of previous ?? []) {
          const loaded = merged.get(item.requestId);
          if (!loaded || (item.checkedAt ?? item.at) > (loaded.checkedAt ?? loaded.at) || (loaded.state === 'pending' && item.state !== 'pending')) merged.set(item.requestId, item);
        }
        return [...merged.values()].sort((a, b) => b.at - a.at);
      });
    }, (e) => { if (current) setError((e as Error).message); });
    return () => { current = false; };
  }, [expanded, projectId]);
  const remember = (item: IssueActivity) => setRows((previous) => [item, ...(previous ?? []).filter((row) => row.requestId !== item.requestId)].sort((a, b) => b.at - a.at));
  const verify = async (id: string) => {
    setBusy(id);
    setError(undefined);
    try {
      const item = await api.trackerVerify(projectId, id);
      if (!active.current) return;
      remember(item);
      if (item.issue?.verified && !item.problem) refresh();
    } catch (e) {
      if (active.current) setError((e as Error).message);
    } finally {
      if (active.current) setBusy(undefined);
    }
  };
  const shown = rows?.filter((row) => !feature || row.featureId === feature.id);
  const limit = activity && !showAll ? 3 : undefined;
  return <section className={activity ? 'tw-tickets feature-activity' : 'tw-tickets'} aria-label={activity ? 'Feature activity' : 'Tracker ticket activity'}>
    <div className="tw-actions">
      {activity && <button type="button" className="feature-disclosure" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setShowAll(false); }}>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14} />
        Activity
        <span>{activity.summary}</span>
      </button>}
      {canCreate && <button className="btn small tonal create-ticket" onClick={() => setModal(true)}><Icon name="plus" size={14} />Create ticket</button>}
      {!activity && <button className="btn small ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Icon name={expanded ? "chevronDown" : "chevronRight"} size={14} />Ticket activity</button>}
    </div>
    {expanded && <div className="tw-history">
      {error && <div className="tw-callout" role="alert">{error}</div>}
      {!rows && !error && <p className="muted"><Spinner /> Loading ticket submissions</p>}
      {!activity && shown?.length === 0 && <p className="muted">Tickets created here will appear with their tracker link and verification status.</p>}
      {activity && !!shown?.length && <strong>Ticket submissions</strong>}
      {shown?.slice(0, limit).map((row) => <div className="tw-history-row" key={row.requestId}>
        <div>
          <strong>{row.issue ? <a href={row.issue.url} target="_blank" rel="noreferrer">{row.issue.key} ↗</a> : row.title}</strong>{row.issue && <span> · {row.issue.title}</span>}
          <p className="muted">{labels[row.provider]}{row.transport === 'mcp' && ' via MCP'} · {labelFor(row)}{row.issue?.status && ` · ${row.issue.status}`}</p>
          <p className="muted">Submitted {when(row.at)}{row.checkedAt && ` · Last verified ${when(row.checkedAt)}`}</p>
          {row.problem && <p>{row.problem}</p>}
          {row.issue?.verificationError && <p>{row.issue.verificationError}</p>}
        </div>
        {row.issue && <button className="btn small ghost" disabled={!!busy} onClick={() => verify(row.requestId)}>{busy === row.requestId ? 'Checking…' : 'Verify'}</button>}
      </div>)}
      {limit && shown && shown.length > limit && <button className="btn small ghost" onClick={() => setShowAll(true)}>Show all {shown.length} submissions</button>}
      {activity?.history}
    </div>}
    {canCreate && modal && <CreateTrackerTicket projectId={projectId} projectName={projectName} work={work} feature={feature} close={() => setModal(false)} created={(item) => {
      if (!active.current) return;
      remember(item);
      if (!feature || item.featureId === feature.id) setExpanded(true);
      if (item.issue) refresh();
    }} />}
  </section>;
}
