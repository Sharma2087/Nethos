// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { api, subscribe, type ConnectedTool, type FollowView, type Project, type ToolsView } from '../api';
import { Icon } from '../icons';
import { Spinner } from '../bits';
import { since } from '../format';
import { ToolHub, type HubIntent, type HubDirectory } from './ToolHub';
import { WidgetDefaultSelect } from './WidgetDefaultSelect';
import { connectionService } from '../../../src/core/tool-hub/defaults';
import {
  claudeDiscoveryVerified, claudeServiceDiscovery, isDetectedService, providerName, retainKnownTools, widgetDefaultOptions, widgetHosts,
} from '../toolConnectionDiscovery';
import { AgentDoorCard } from './AgentDoor';
import { useReadCatalog } from './ReadSetup';
import { routeName, SourceForm } from './Inbox';
import { BrandMark, serviceMark } from '../BrandMark';
import { ATLASSIAN_INBOX_URL, ConnectPanel } from './Connect';
import { RepositoryEditor } from './HealthSources';
import { ConnectRepository, repositoryAddress, useRepositoryCheck } from './RepositoryCheck';
import { EVERYWHERE } from './Home';

type Notify = (m: string) => void;

const STATE: Record<ConnectedTool['state'], { label: string; cls: string }> = {
  connected: { label: 'Connected', cls: 'on' },
  'needs-sign-in': { label: 'Needs sign-in', cls: 'warn' },
  'signing-in': { label: 'Signing in…', cls: 'warn' },
  pending: { label: 'Waiting for approval in Claude Code', cls: 'warn' },
  failed: { label: 'Can’t connect', cls: 'bad' },
  'not-configured': { label: 'Not set up', cls: '' },
};

const WHERE: Record<ConnectedTool['scope'], string> = {
  'claude.ai': 'claude.ai connector on your account',
  plugin: 'from a Claude Code plugin',
  user: 'yours, in every folder',
  local: 'this project only, private to you',
  project: 'the repository’s .mcp.json',
};

/** "claude.ai Gmail" → "Gmail"; "plugin:design:slack" → "slack". */
const nice = (t: ConnectedTool) => (t.scope === 'claude.ai' ? t.name.slice('claude.ai '.length) : t.scope === 'plugin' ? (t.name.split(':').pop() ?? t.name) : t.name);

/** Services group available connections. Each saved view retains its original route. */
type Service = {
  key: string;
  title: string;
  what: string;
  /** Which connected tools are this service. */
  match?: RegExp;
  /** The vendor's own MCP server, added for every project in one click when nothing is set up. */
  official?: { name: string; url: string; clientId?: string; callbackPort?: number };
  /** Set up as a connector on your Claude account: the sign-in lives at claude.ai. */
  connector?: string;
  note?: string;
};

const SERVICE_GROUPS = [
  { id: 'yours', name: 'Your tools' },
  { id: 'agents', name: 'Available through Codex or Claude' },
  { id: 'other', name: 'More connections' },
] as const;

const CONNECTORS_URL = 'https://claude.ai/customize/connectors';

const SERVICES: Service[] = [
  {
    key: 'slack',
    title: 'Slack',
    what: 'Follow a channel or mentions.',
    match: /slack/i,
    official: { name: 'slack', url: 'https://mcp.slack.com/mcp', clientId: '1601185624273.8899143856786', callbackPort: 3118 },
    note: 'Slack MCP uses browser sign-in and may need workspace approval. Only Direct Slack needs a token.',
  },
  {
    key: 'gmail',
    title: 'Gmail',
    what: 'Follow mail by address, subject or text.',
    match: /gmail/i,
    connector: 'Gmail',
  },
  {
    key: 'outlook',
    title: 'Outlook',
    what: 'Mail and calendar via Microsoft 365.',
    match: /outlook|microsoft|m365|office ?365|work ?iq/i,
    connector: 'Microsoft 365',
    note: 'Available on every Claude plan. A work or school account needs a one-time approval from a Microsoft 365 administrator.',
  },
  {
    key: 'jira',
    title: 'Jira · Atlassian',
    what: 'Issues assigned to you and comments that mention you.',
    match: /atlassian|jira/i,
    official: { name: 'atlassian', url: ATLASSIAN_INBOX_URL },
  },
  {
    key: 'linear',
    title: 'Linear',
    what: 'Issues, projects and comments.',
    match: /linear/i,
    official: { name: 'linear', url: 'https://mcp.linear.app/mcp' },
  },
  {
    key: 'notion',
    title: 'Notion',
    what: 'Pages, comments and databases.',
    match: /notion/i,
    official: { name: 'notion', url: 'https://mcp.notion.com/mcp' },
  },
  {
    key: 'drive',
    title: 'Google Drive',
    what: 'Files shared with you and comments that mention you.',
    match: /drive/i,
    connector: 'Google Drive',
  },
  {
    key: 'company',
    title: 'Custom MCP server',
    what: 'Connect by URL or a command on this Mac.',
  },
];

/** Claude Code's reason for a failure, without the JSON it arrived in. */
export function plainError(detail?: string): string {
  if (!detail) return '';
  const msg = /"message"\s*:\s*"([^"]{3,200})"/.exec(detail)?.[1];
  const code = /\bHTTP (\d{3})\b/.exec(detail)?.[1];
  if (msg) return `${msg.replace(/\.$/, '')}${code ? ` (HTTP ${code})` : ''}`;
  return detail.replace(/\s*[{[].*$/s, '').trim().slice(0, 140) || detail.slice(0, 140);
}

function ScopedConnections({ project, close, refresh, notify, channels, chooseChannels, service, pin, openPlan }: { openPlan?:()=>void; service?:string; pin:(id:string)=>void;  project: Project; close: () => void; refresh: () => void; notify: Notify; channels: boolean; chooseChannels: () => void }) {
  const [view, setView] = useState<FollowView>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    api.follow(project.id).then(v => { if (active) setView(v); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [project.id, attempt]);
  if (error) return <p role="alert">{error} <button className="btn small" onClick={() => retry(n => n + 1)}>Retry</button></p>;
  if (!view) return <Spinner/>;
  if (service) return <SourceForm openPlan={openPlan} service={service} project={project} view={view} setView={setView} close={close} saved={s=>pin(s.id)} notify={notify}/>;
  if (channels) return <SourceForm project={project} view={view} setView={setView} kind0="slack" close={close} saved={refresh} notify={notify}/>;
  return <ConnectPanel project={project} view={view} setView={next => { setView(next); refresh(); }} close={close} followSlack={chooseChannels} notify={notify}/>;
}

export function ToolsPage({ notify, addToHome, projectId, openSource,openHealth,openTracker }: { openTracker?:(project:string,id:string)=>void; openHealth?:(id:string,address:string)=>void; openSource?:(project:string,id:string)=>void; projectId?: string; notify: Notify; addToHome: (id: string, project:string) => void }) {
  const [v, setV] = useState<ToolsView>();
  const sequence=useRef(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [focus, setFocus] = useState(projectId || '');
  const scope = focus || EVERYWHERE;
  const catalog = useReadCatalog(scope);
  const [more,expand] = useState(false);
  const [hiddenHints,saveHints] = useState<string[]>(()=>{
    try {
      const keys=JSON.parse(localStorage.getItem('nethos-hidden-tool-suggestions') ?? '[]');
      return Array.isArray(keys) ? keys.filter(k=>typeof k==='string') : [];
    } catch { return []; }
  });
  const hintKey=(service:string)=>JSON.stringify([scope,service]);
  const hideHint=(service:string,hide:boolean)=>{
    const key=hintKey(service);
    const next=hide ? [...new Set([...hiddenHints,key])] : hiddenHints.filter(k=>k!==key);
    saveHints(next);
    try {localStorage.setItem('nethos-hidden-tool-suggestions',JSON.stringify(next));}
    catch {notify('This preference lasts until the window closes.');}
  };
  const hubRef = useRef<HTMLDetailsElement>(null);
  const [hubRequest, setHubRequest] = useState<HubIntent>();
  const scopePicker = useRef<HTMLSelectElement>(null);
  const [hub,setHub] = useState<HubDirectory>();
  const [expandedTool, expandTool] = useState('');
  const [service,configure] = useState<string>();
  const [query,search] = useState('');
  const [viewIssue,reportIssue] = useState('');
  const [saved,retain] = useState<{project:string; sources:FollowView['sources']}>();
  const [onHome,showOnHome]=useState<string[]>([]);
  useEffect(()=>{
    let current=true;
    api.homeLayout().then(layout=>{if(current)showOnHome(layout.sections.filter(s=>s.type==='source' && s.projectId===scope).map(s=>s.sourceId || ''));},()=>{});
    return ()=>{ current=false; };
  },[scope]);
  const [intro,dismiss] = useState(()=>{try{return !localStorage.getItem('nethos-reads-intro');}catch{return true;}});
  useEffect(()=>{
    let active=true;
    let version=0;
    reportIssue('');
    const update=async()=>{
      const request=++version;
      try {
        const view=await api.follow(scope);
        if(active && version===request){retain({project:scope,sources:view.sources});reportIssue('');}
      }catch{
        if(active && version===request)reportIssue('Saved Inbox views could not be loaded. Choose Check again.');
      }
    };
    void update();
    const off=subscribe(e=>{if(e.type==='follow' && e.project===scope) void update();});
    return ()=>{active=false;off();};
  },[scope, v?.checkedAt]);
  const [signing, setSigning] = useState<string>();
  const [connectFor, setConnectFor] = useState<string>();
  const [channels, setChannels] = useState(false);
  const setupTrigger = useRef<HTMLElement | null>(null);
  const setupPanel = useRef<HTMLDivElement>(null);
  const closeSetup = () => {
    setConnectFor(undefined); configure(undefined);
    requestAnimationFrame(() => setupTrigger.current?.focus());
  };
  const showSetup = (scope: string, directSlack = false, useService?:string) => {
    configure(useService);
    setupTrigger.current = document.activeElement as HTMLElement;
    if (connectFor === scope && channels === directSlack && service===useService) {
      setupPanel.current?.querySelector<HTMLElement>('.setup-heading h3')?.focus();
      return;
    }
    setChannels(directSlack);
    requestAnimationFrame(()=>setupPanel.current?.scrollIntoView({block:'nearest'}));
    setConnectFor(scope);
  };
  const [editingRepo, editRepo] = useState('');
  const [allRepos, setAllRepos] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState<string>();

  const load = async (refresh = false) => {
    const current=++sequence.current;
    setBusy(true);
    try {
      const next=await api.tools(refresh);
      if(current!==sequence.current)return;
      setV(previous => retainKnownTools(previous,next));
      setErr(undefined);
    } catch (e) {
      if(current===sequence.current)setErr((e as Error).message);
    } finally {
      if(current===sequence.current)setBusy(false);
    }
  };
  useEffect(() => {
    load();
    return subscribe((e) => {
      // A listing landed, or a sign-in finished: the server has it ready (or fetches it if something changed).
      if (e.type === 'repository-source' || e.type === 'repository-requests') void load();
      if (e.type === 'tools') {
        setSigning(undefined);
        load();
      }
    });
  }, []);


  const selected = v?.projects.find(p => p.id===focus && p.repositories?.length);
  const inspection = useRepositoryCheck(selected?.id,selected?.baseBranch);
  if (!v) {
    return err ? (
      <div className="empty">
        Couldn’t list your tools: {err}{' '}
        <button className="btn small" onClick={() => load()}>
          Try again
        </button>
      </div>
    ) : (
      <div className="empty">
        <Spinner />
      </div>
    );
  }

  const names = new Map(v.projects.map((p) => [p.id, p.name]));
  const hiddenIn = (key: string) => v.projects.filter((p) => v.hidden[p.id]?.includes(key));
  // A project's view: tools it can reach (account-wide ones plus its own), relevant first.
  const list = v.tools.filter((t) => !focus || !t.projects.length || t.projects.includes(focus));
  const relevant = (t: ConnectedTool) => !focus || !v.hidden[focus]?.includes(t.key);
  const sorted = focus ? [...list].sort((a, b) => Number(relevant(b)) - Number(relevant(a))) : list;
  const count = (s: ConnectedTool['state']) => list.filter((t) => t.state === s).length;
  const claudeVerified = claudeDiscoveryVerified(v,err);
  const setRelevant = async (t: ConnectedTool, on: boolean) => {
    try {
      const r = await api.toolRelevant(focus, t.key, on);
      setV(current => current && {...current, hidden:r.hidden});
      notify(on ? `${nice(t)} shows for ${names.get(focus)} again` : `${nice(t)} is hidden from ${names.get(focus)}’s tool picker`);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const signIn = async (t: ConnectedTool) => {
    if (!claudeVerified) return;
    setSigning(t.name);
    try {
      // A project's own server signs in from that project's folder.
      const root = t.projects[0] ? v.projects.find((p) => p.id === t.projects[0])?.root : undefined;
      const r = await api.toolSignIn(t.name, root);
      notify(r.state === 'connected' ? `${nice(t)} is signed in` : 'Your browser opens to sign in. This page updates when it’s done.');
      if (r.state === 'connected') {
        setSigning(undefined);
        load(true);
      }
    } catch (e) {
      setSigning(undefined);
      notify((e as Error).message);
    }
  };
  // Before the first listing is back nothing is known, so nothing claims to be "not set up".
  const unknown = !v.checkedAt;
  const checking = unknown || (!catalog.data && !catalog.error);
  const discovery = new Map(SERVICES.map(sv => [sv.key,claudeServiceDiscovery(v,focus,sv,err)]));
  const routesOf = (sv: Service) => discovery.get(sv.key)!.routes;
  const verifiedRoutesOf = (sv: Service) => discovery.get(sv.key)!.verifiedRoutes;
  const reads = saved?.project===scope ? saved.sources : [];
  const matches = (sv:Service) => reads.filter(s=>s.kind==='codex' ? s.binding?.scope.service===sv.key : s.kind==='slack' ? sv.key==='slack' : sv.match?.test(s.tools?.join(' ') || ''));
  const directory = focus && hub?.project === focus && v.projects.some(p=>p.id === focus && p.root === hub.root) ? hub : undefined;
  const hubReads = (sv:Service) => directory?.connections.filter(row => {
    if (row.project !== focus) return false;
    const service = connectionService(row) ?? SERVICES.find(candidate =>
      !isDetectedService(candidate.key) && candidate.match?.test([row.server,row.tool].join(' ')))?.key;
    return (service ?? 'company') === sv.key;
  }) ?? [];
  const viaHub = (sv:Service) => isDetectedService(sv.key) && catalog.data?.hubServices?.includes(sv.key);
  const projectTools = v.projects.filter(p => !focus || p.id === focus);
  const planTrackers = projectTools.flatMap(p => p.trackers ?? []);
  const available = (sv:Service) => viaHub(sv) || catalog.data?.services.includes(sv.key) || verifiedRoutesOf(sv).some(t=>t.state==='connected') || (sv.key==='slack' && v.slack.saved);
  const term = query.trim().toLowerCase();
  const repos=projectTools.flatMap(p=>(p.repositories??[]).map(repo=>({...repo,p})))
    .filter(row=>!term||[row.provider,row.host,row.project,row.p.name,'pipelines checks',row.via].join(' ').toLowerCase().includes(term));
  const visible = SERVICES.map(sv => {
    const choice = isDetectedService(sv.key) && !directory?.loadFailed
      ? widgetDefaultOptions(sv.key, focus, widgetHosts(sv.key,focus,v,catalog.data,err), directory)
      : undefined;
    const saved = planTrackers.includes(sv.key) || matches(sv).length || hubReads(sv).length || (sv.key === 'slack' && v.slack.saved);
    const group = saved ? 'yours' : available(sv) || discovery.get(sv.key)!.stale || choice?.selected ? 'agents' : 'other';
    return {sv, group, choice};
  }).filter(({sv, group, choice}) => {
    if (term) return [sv.title, sv.connector, sv.official?.name, sv.key,
      ...matches(sv).map(routeName), ...projectTools.map(p=>p.trackerRoutes?.[sv.key]),
      ...matches(sv).map(s => s.label), ...hubReads(sv).flatMap(r=>[r.provider,r.label]),
      ...(routesOf(sv).length ? ['claude'] : []), choice?.selected === 'claude' ? 'claude' : '',
      ...(catalog.data?.services.includes(sv.key) || viaHub(sv) || choice?.selected === 'codex' ? ['codex'] : [])].join(' ').toLowerCase().includes(term);
    return more || group === 'yours' || choice?.selected || (group === 'agents' && !hiddenHints.includes(hintKey(sv.key)));
  });
  const routeLabel = (t: ConnectedTool) => (t.scope === 'claude.ai' ? 'claude.ai connector' : t.scope === 'plugin' ? 'Claude Code plugin' : 'MCP server');
  /** Add the vendor's own server for every project, then sign in through the browser. */
  const connectOfficial = async (sv: Service) => {
    const o = sv.official!;
    setAdding(sv.key);
    try {
      await api.followDo(EVERYWHERE, 'mcp', { name: o.name, transport: 'http', url: o.url, auth: 'oauth', clientId: o.clientId, callbackPort: o.callbackPort });
      await api.followDo(EVERYWHERE, 'mcp-sign-in', { name: o.name });
      notify(`${sv.title} added to Claude Code. Your browser opens to sign in.`);
      await load(true);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setAdding(undefined);
    }
  };
  const manageHub=()=>{
    if (hubRef.current) { hubRef.current.open=true; hubRef.current.scrollIntoView({block:'start'}); }
  };
  const connectProject: Project | undefined = connectFor ? ({ id: connectFor, name: names.get(connectFor) ?? 'All projects', root: '' } as unknown as Project) : undefined;

  return (
    <div className="tools-page">
      <div className="tools-bar">
        <label className="tools-scope">Show for<select ref={scopePicker} className="field" aria-label="Show for" value={focus} onChange={e=>{setFocus(e.target.value);editRepo('');setConnectFor(undefined);configure(undefined);setHubRequest(undefined);setHub(undefined);expandTool('');}}>
          <option value="">All projects</option>{v.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label className="tools-search"><Icon name="search" size={15}/>
          <input className="field" type="search" placeholder="Search tools" aria-label="Search tools" value={query} onChange={e=>search(e.target.value)}/>
        </label>
        <button className="btn small" disabled={busy || (v.checking && !catalog.data && !catalog.error)} onClick={()=>{catalog.retry(); directory?.refresh(); void inspection.run(undefined,true); if (!v.checking) void load(true);}}>
          <Icon name="refresh" size={14}/>Check again
        </button>
        <button className="btn small primary" aria-expanded={more} onClick={()=>{expand(!more);search('');}}>
          <Icon name={more?'chevronLeft':'plus'} size={15}/>{more?'Show available':'Add a tool'}
        </button>
      </div>
      {connectFor && connectProject && <div className="tools-connect" ref={setupPanel}>
        <ScopedConnections key={connectFor + ':' + channels + ':' + service} service={service} openPlan={openTracker && service && focus ? ()=>openTracker(focus,service) : undefined} project={connectProject} channels={channels} chooseChannels={() => setChannels(true)} close={closeSetup} refresh={() => void load(true)} pin={id=>addToHome(id,connectFor)} notify={notify}/>
      </div>}
      {err && <p role="alert">{err}</p>}
      {viewIssue && <p role="alert">{viewIssue}</p>}
      <section className="service-directory" aria-labelledby="services-title">
      <header className="services-heading">
        <h2 id="services-title">{term ? 'Search results' : more ? 'All tools' : focus ? 'Project tools' : 'Tools across projects'}</h2>
        <span role="status">{checking ? 'Checking connections…' : busy || v.checking ? 'Checking again…' :
          v.error || err || catalog.error ? 'Some checks unavailable' : `Checked ${since(v.checkedAt)}`}</span>
      </header>
      {directory?.loadFailed && <p role="alert">Couldn’t load saved connections or widget defaults. <button className="btn small" onClick={manageHub}>Review connection</button></p>}
      {!term && v.projects.length > 0 && <div className="tool-notice">{focus ? <>
        Defaults apply to new widgets in this project. You can review the source before adding a widget.
        {visible.some(row => row.choice) && <details className="service-note">
          <summary>How Automatic works</summary>
          <p>For message charts, Nethos uses a saved connection with widget access first. If several match, choose a default here.
            Otherwise, it uses the available agent, preferring Codex when both are available.</p>
          <p>Choosing a default grants no access. A one-time read applies only to that request. Manage saved filters and schedules under Advanced connections.</p>
        </details>}
      </> : 'Choose a project above to see its saved connections and set defaults for new widgets.'}</div>}
      {v.error && <p className="tool-notice" role="alert">{v.error}</p>}
      {(catalog.error || catalog.data?.message) && <p className="tool-notice">{catalog.error || catalog.data?.message}</p>}
      {!visible.length && !repos.length && <p className="muted">{term ? 'No matching tool. Try another name.' : checking ? 'Looking for tools…' : 'Choose Add a tool to browse services. Connections are optional.'}</p>}
      {SERVICE_GROUPS.filter(group=>visible.some(s=>s.group===group.id)).map(group=><section key={group.id} className="service-group" aria-labelledby={'services-'+group.id}>
        <h3 id={'services-'+group.id}>{group.id === 'agents' && visible.some(row => row.group === 'agents' && !available(row.sv))
          ? 'Codex and Claude tools' : group.name}</h3>
        {visible.filter(row=>row.group===group.id).map(({sv, choice}) => {
          const verifiedRoutes = verifiedRoutesOf(sv);
          const staleRoutes = discovery.get(sv.key)!.stale;
          const on = verifiedRoutes.filter((t) => t.state === 'connected');
          const direct = sv.key === 'slack' && v.slack.saved;
          const toSign = verifiedRoutes.find((t) => t.state === 'needs-sign-in' && t.scope !== 'claude.ai');
          const viaAccount = verifiedRoutes.find((t) => t.state === 'needs-sign-in' && t.scope === 'claude.ai');
          const failed = verifiedRoutes.find((t) => t.state === 'failed');
          const codex = catalog.data?.services.includes(sv.key);
          const ready = on.length > 0 || direct || codex;
          const hubOnly = viaHub(sv) && !ready;
          const tracked = planTrackers.includes(sv.key);
          const trackers = projectTools.filter(p => p.trackers?.includes(sv.key));
          const inUse = matches(sv);
          const grants=hubReads(sv);
          const hidden=hiddenHints.includes(hintKey(sv.key));
          const custom = sv.key === 'company';
          const pending = verifiedRoutes.find(t => t.state === 'pending' || t.state === 'signing-in');
          const savedRoutes = [...new Set([
            ...trackers.map(p => p.trackerRoutes?.[sv.key] === 'codex' ? 'Codex' : 'Direct'),
            ...inUse.map(routeName),
            ...grants.map(g => providerName(g.provider)),
          ])];
          const providers = [...new Set([...savedRoutes,
            ...(codex || viaHub(sv) ? ['Codex'] : []), ...(on.length || staleRoutes ? ['Claude'] : []), ...(direct ? ['Direct'] : []),
          ])];
          const expanded = expandedTool === sv.key;
          const detailsId = 'tool-options-' + sv.key;
          const defaultIssue = directory?.defaultError?.service === sv.key ? directory.defaultError.message : undefined;
          const problem = toSign || viaAccount || pending || failed;
          const description = hubOnly && sv.key==='linear' ? 'Use the Linear API for cycles or Codex for a widget.'
            : hubOnly ? 'Save a filtered read for this project or its widgets.'
            : codex && sv.key === 'jira' ? 'Follow sprints, epics and issues.'
            : codex && sv.key === 'slack' && !direct && !on.length ? 'Follow a Slack channel.' : sv.what;
          return (
            <article key={sv.key} className={`service-row${choice ? ' service-with-default' : ready && group.id === 'agents' ? ' service-available' : ''}`} aria-label={sv.title}>
              <div className="service-name">
                <BrandMark name={custom ? 'mcp' : sv.key} size={24}/>
                <div>
                  <strong>{sv.title}</strong>
                  <div className="service-routes">
                    {custom && !providers.length ? <span><BrandMark name="claude" size={13}/>Claude Code</span> : providers.length ? providers.map(provider =>
                      <span key={provider}>
                        {['Codex','Claude'].includes(provider) && <BrandMark name={provider.toLowerCase()} size={13}/>}
                        {provider}{provider === 'Claude' && !claudeVerified ? ' · Not verified' : ''}
                      </span>
                    ) : checking ? <><Spinner/> Checking…</> : problem ?
                      <span className={'tool-state ' + STATE[problem.state].cls}>{STATE[problem.state].label}</span> : 'Not set up'}
                    {choice && !expanded && (inUse.some(s=>s.status.error) || grants.some(g=>g.last?.ok === false)) &&
                      <span className="warn">Check access</span>}
                  </div>
                </div>
              </div>
              {choice && directory && <>
                {(expanded || choice.selected || choice.options.length > 1 || defaultIssue) && <WidgetDefaultSelect
                  choice={choice} disabled={directory.busy} checking={checking} error={defaultIssue}
                  onChange={route => directory.setDefault(choice.service,route)} />}
                <button className="btn small ghost service-toggle" aria-expanded={expanded} aria-controls={detailsId}
                  aria-label={sv.title + ' options'} onClick={()=>expandTool(expanded ? '' : sv.key)}>
                  Options <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14}/>
                </button>
              </>}
              <div className="service-options" id={detailsId} hidden={!!choice && !expanded}>
              <div className="service-content">
                {!inUse.length && !grants.length && !tracked && <div className="service-description">
                  {!ready && !hubOnly && problem === failed && failed?.detail ? plainError(failed.detail) : description}
                  {!ready && !hubOnly && sv.note && <details className="service-note"><summary>Setup details</summary><p>{sv.note}</p></details>}
                </div>}
                {trackers.map(p => <div key={p.id} className="service-view">
                  <div>
                    <strong>{!focus && p.name + ' · '}{sv.key === 'jira' ? 'Sprint and issues' : 'Cycles and issues'}</strong>
                    <span className="view-status">Plan{providers.length > 1 && (p.trackerRoutes?.[sv.key] === 'codex' ? ' · Codex' : ' · Direct')}</span>
                  </div>
                  {!focus && openTracker && <button className="btn small" onClick={() => openTracker(p.id,sv.key)}>Open in Plan</button>}
                </div>)}
                {inUse.map(s => {
                  const homeAction = onHome.includes(s.id) ? 'Show on Home' : 'Add to Home';
                  const status = s.status.running ? 'Checking…' : s.status.error ? 'Check access'
                    : s.status.lastSuccessAt ? 'Updated ' + since(s.status.lastSuccessAt) : 'Saved';
                  const label = s.label.startsWith(sv.title + ' · ') ? s.label.slice(sv.title.length + 3) : s.label;
                  return <div className="service-view" key={s.id} role="group" aria-label={s.label}>
                    <div>
                      <strong>{label === sv.title && ['gmail','outlook'].includes(sv.key) ? 'Inbox' : label}</strong>
                      <span className={'view-status' + (s.status.error ? ' bad' : '')}>{status}{(providers.length !== 1 || providers[0] !== routeName(s)) && ' · ' + routeName(s)}</span>
                    </div>
                    <div className="view-actions">
                      {focus && openSource && <button className="btn small" onClick={()=>openSource(focus,s.id)}>Open in Inbox</button>}
                      <button className="btn small ghost view-home" onClick={()=>addToHome(s.id,scope)}>
                        <Icon name="home" size={14}/>{homeAction}
                      </button>
                    </div>
                  </div>;
                })}
                {grants.map(g => <div key={g.id} className="service-view">
                  <div><strong>{g.label}</strong><span className={'view-status' + (g.last?.ok === false ? ' bad' : '')}>
                    {g.last?.ok === false ? 'Last read failed' : g.grants.widgets ? 'Widgets allowed' : g.grants.manual ? 'Manual read' : 'Paused'}
                    {providers.length > 1 && ' · ' + providerName(g.provider)}
                  </span></div>
                  <button className="btn small" onClick={manageHub}>Manage</button>
                </div>)}
              </div>
              <div className="service-actions">
                {focus && openTracker && (sv.key==='jira' || sv.key==='linear') &&
                  <button className="btn small" onClick={()=>openTracker(focus,sv.key)}>
                    {tracked ? 'Manage in Plan' : sv.key==='jira' ? 'Sprint tracking' : 'Cycle tracking'}
                  </button>}
                {custom ? (
                  <button className="btn small" onClick={() => showSetup(scope)}>Connect a tool</button>
                ) : hubOnly ? (
                  <button className="btn small" onClick={()=>{
                    if (!focus) {
                      scopePicker.current?.focus();
                      try { scopePicker.current?.showPicker?.(); } catch { /* native picker unavailable */ }
                      return;
                    }
                    setHubRequest({project:focus,service:sv.key,title:sv.title});
                    manageHub();
                  }}>{focus ? 'Set up read' : 'Choose project'}</button>
                ) : ready ? (
                  <button className={inUse.length || sv.key==='jira' || sv.key==='linear' ? 'btn small ghost' : 'btn small'} onClick={()=>showSetup(scope,false,sv.key)}>
                    {inUse.length ? <><Icon name="plus" size={14}/>New view</> : 'Set up for Home'}
                  </button>
                ) : staleRoutes || checking || tracked || grants.length || (pending && !toSign && !viaAccount) ? null : toSign ? (
                  <button className="btn small" disabled={!!signing} onClick={() => signIn(toSign)} title={`Signs in to ${routeLabel(toSign)} “${nice(toSign)}” through your browser`}>
                    {signing === toSign.name ? <Spinner /> : `Sign in to ${sv.title.split(' ')[0]}`}
                  </button>
                ) : viaAccount || sv.connector ? (
                  <a className="btn small" href={CONNECTORS_URL} target="_blank" rel="noreferrer" title={`Enable ${sv.connector ?? sv.title} for Claude Code`}>
                    Turn on at claude.ai<Icon name="arrowUpRight" size={14}/>
                  </a>
                ) : sv.official ? (
                  <button className="btn small" disabled={!!adding} onClick={() => connectOfficial(sv)} title={`Adds ${sv.official.url} to Claude Code for every project, then signs in through your browser`}>
                    {adding === sv.key ? <Spinner /> : `Connect ${sv.title.split(' ')[0]}`}
                  </button>
                ) : null}
                {(ready || hubOnly) && group.id === 'agents' && !choice?.selected && <button className="btn small ghost service-hide" aria-label={(hidden?'Show ':'Hide ')+sv.title+' suggestion'}
                  title={hidden ? 'Show suggestion' : 'Hide suggestion here. Find it again under Add a tool.'} onClick={()=>hideHint(sv.key,!hidden)}>
                  {hidden ? 'Show suggestion' : <Icon name="close" size={14}/>}
                </button>}
                {sv.key==='slack' && !staleRoutes && !checking && !ready && !hubOnly && <button className="btn small ghost" onClick={()=>showSetup(scope,true)}>Other Slack options</button>}
              </div>
              </div>
            </article>
          );
        })}
      </section>)}
      {repos.length>0 && <section className="service-group" aria-label="Repositories">
        <h3>Repositories</h3>
        {intro && <div className="tools-tip">
          <span>Nethos checks repository access when you open a project. Claude turns require your approval.</span>
          <button className="btn small ghost" onClick={()=>{dismiss(false);try{localStorage.setItem('nethos-reads-intro','seen');}catch{}}}>Got it</button>
        </div>}
        {(focus || term || allRepos ? repos : repos.slice(0,3)).map(({p,provider,host,project,via,verified,requestsVerified,noPipelines,problem,issues,primary,sourceId})=>{
          const address = host + '/' + project;
          const key = JSON.stringify([p.id,address,p.baseBranch]);
          const expanded = editingRepo === key;
          const multiple = (p.repositories ?? []).filter(r => r.provider === provider).length > 1;
          const found = p.id===focus && inspection.result && repositoryAddress(inspection.result)===address ? inspection.result : undefined;
          const showCheck = found && (found.state==='available' || found.state==='failed');
          const reader = via || found?.via;
          const agent = reader === 'claude' || reader === 'codex';
          const label = via === 'local' ? 'Local only' : reader === 'claude' ? 'Claude Code' : reader === 'codex' ? 'Codex' : via === 'direct' ? 'Direct' : '';
          return <article key={key} className="service-row" aria-label={address}>
            <div className="service-name"><BrandMark name={provider} size={24}/><div>
              <strong>{provider==='gitlab'?'GitLab':'GitHub'}</strong>
              {label && <div className="service-routes"><span>{agent && reader && <BrandMark name={reader} size={13}/>}{label}{multiple && primary && ' · Default'}</span></div>}
            </div></div>
            <div className="service-content">
              <div>{!focus && <strong>{p.name} · </strong>}{address}</div>
              <span className={'view-status' + (problem ? ' bad' : '')}>
                {via === 'local' ? 'Remote checks off' : found?.state==='sign-in' ? 'Sign in to continue' :
                  found?.state==='failed' ? 'Couldn’t verify repository access' :
                  found?.state==='unavailable' ? 'Connection unavailable' :
                  [requestsVerified && 'MR access verified', verified && 'CI access verified',
                   noPipelines && 'No pipeline tool', problem && 'Check pipeline access'].filter(Boolean).join(' · ') ||
                  (inspection.busy && focus ? 'Checking access…' : showCheck ? 'Ready to verify' :
                    via ? 'Check access' : focus ? 'Review connections' : 'Check when opened')}
                {via && via !== 'local' && <>
                  {issues && ' · Issues in Plan'}
                </>}
              </span>
            </div>
            <div className="service-actions">
              {showCheck && !expanded && <ConnectRepository key={found.id} check={inspection}/>}
              <button className="btn small ghost" aria-expanded={expanded} onClick={()=>editRepo(expanded?'':key)}>
                {expanded ? 'Close' : found?.state==='sign-in' ? 'Review sign-in' : 'Manage'} <Icon name={expanded?'chevronDown':'chevronRight'} size={14}/>
              </button>
            </div>
            {expanded && <div className="repo-settings">
              <RepositoryEditor project={{...p,baseBranch:p.baseBranch ?? ''}} address={address} purpose="project"
                notify={notify} changed={()=>void load()} close={()=>editRepo('')}/>
              <div className="service-actions">
                {multiple && !primary && sourceId && via !== 'local' &&
                  <button className="btn small" onClick={async () => {
                    try {
                      await api.preferRepository(p.id,p.baseBranch ?? '',address,sourceId);
                      editRepo('');
                      notify('Default for new ' + (provider === 'gitlab' ? 'GitLab plans and trackers' : 'GitHub trackers') + ' in ' + p.name);
                      void load();
                    } catch (error) { notify((error as Error).message); }
                  }}>Use as default</button>}
                {openTracker && via !== 'local' && (issues || !multiple || primary || p.trackers?.includes(provider)) && <button className="btn small ghost" onClick={()=>openTracker(p.id,provider)}>
                  {issues ? 'Manage issues in Plan' : p.trackers?.includes(provider) ? 'Change issue tracker' : 'Track issues in Plan'}
                </button>}
                {openHealth && <button className="btn small ghost" onClick={()=>openHealth(p.id,address)}>Open Health<Icon name="chevronRight" size={14}/></button>}
              </div>
            </div>}
          </article>;
        })}
        {!focus && !term && repos.length>3 && <button className="btn small ghost" onClick={()=>setAllRepos(!allRepos)}>{allRepos?'Show fewer':'Show all '+repos.length+' repositories'}</button>}
      </section>}
      </section>

      <details ref={hubRef} className="advanced-tools"><summary>Advanced connections and agent permissions</summary>
        <ToolHub key={scope} projects={focus ? v.projects.filter(p=>p.id===focus) : v.projects} initialProject={focus || undefined} report={setHub} request={hubRequest}/>
      <section className="connection-inventory" aria-label="Claude Code connections">
      <div className="section-title with-control">
        <BrandMark name="claude" size={17}/> Claude Code connections
        <span className="hint">
          {unknown ? '…' : !claudeVerified ? 'Last known list · Not verified' : `${count('connected')} connected`}
          {claudeVerified && showAll && count('needs-sign-in') ? ` · ${count('needs-sign-in')} need sign-in` : ''}
          {claudeVerified && showAll && count('failed') ? ` · ${count('failed')} can’t connect` : ''}
        </span>
        <button className="btn small ghost" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Hide the list' : 'Show the list'}
        </button>
      </div>
      {showAll && (
      <div className="card tools-list">
        {!sorted.length && !v.error && !unknown && <div className="muted tool-none">No Claude Code connections were found{focus ? ` for ${names.get(focus)}` : ''}.</div>}
        {sorted.map((t) => {
          const st = !claudeVerified ? {label:'Not verified · Check again',cls:'warn'} : signing === t.name ? STATE['signing-in'] : STATE[t.state];
          const off = !relevant(t);
          const hid = hiddenIn(t.key);
          return (
            <div key={`${t.scope}:${t.projects[0] ?? ''}:${t.name}`} className={`tool-row${off ? ' off' : ''}`}>
              <BrandMark name={serviceMark(nice(t)) ?? 'mcp'} size={19}/>
              <div className="tool-main">
                <div>
                  <b>{nice(t)}</b>{' '}
                  <span className="muted">
                    · {WHERE[t.scope]}
                    {t.projects.length ? ` (${t.projects.map((p) => names.get(p) ?? 'a project').join(', ')})` : ''}
                  </span>
                </div>
                <div className={`muted tool-state ${st.cls}`}>
                  {st.label}
                  {t.detail ? ` · ${plainError(t.detail)}` : ''}
                  {t.target && t.scope !== 'claude.ai' ? (
                    <>
                      {' · '}
                      <code className="tool-target" title={t.target}>
                        {t.target}
                      </code>
                    </>
                  ) : null}
                </div>
                {(t.usedBy.length > 0 || (!focus && hid.length > 0)) && (
                  <div className="tool-uses">
                    {t.usedBy.map((u, i) => (
                      <span key={i} className="tag">
                        {u.source}
                        {u.project ? ` · ${u.project}` : ''}
                      </span>
                    ))}
                    {!focus && hid.length > 0 && <span className="muted">Hidden in {hid.map((p) => p.name).join(', ')}</span>}
                  </div>
                )}
              </div>
              <div className="tool-acts">
                {claudeVerified && (t.state === 'needs-sign-in' || signing === t.name) &&
                  (t.scope === 'claude.ai' ? (
                    <span className="tf-help">Sign in at claude.ai → Settings → Connectors</span>
                  ) : (
                    <button className="btn small" disabled={!!signing} onClick={() => signIn(t)}>
                      {signing === t.name ? <Spinner /> : 'Sign in'}
                    </button>
                  ))}
                {focus && (
                  <label className="check tool-rel" title={`Off: ${nice(t)} stays out of ${names.get(focus)}’s tool picker`}>
                    <input type="checkbox" checked={!off} onChange={(e) => setRelevant(t, e.target.checked)} />
                    Relevant to {names.get(focus)}
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}
      {!focus && showAll && v.tools.length > 0 && <div className="tf-help tools-foot">Choose a project above to hide individual Claude tools from its Inbox and widget choices.</div>}
      </section>
        {v.slack.saved && <p className="direct-status"><BrandMark name="slack"/>Direct Slack · Token saved {v.slack.from === 'env' ? 'in SLACK_USER_TOKEN' : 'in your Keychain'}</p>}
        <button className="btn small" onClick={()=>showSetup(scope)}><BrandMark name="mcp"/>Connect a custom tool</button>
        <AgentDoorCard notify={notify} />
      </details>
    </div>
  );
}
