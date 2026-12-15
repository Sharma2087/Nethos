// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { api, subscribe, type ConnectedTool, type FollowView, type Project, type ToolsView } from '../api';
import { Icon, type IconName } from '../icons';
import { Spinner } from '../bits';
import { since } from '../format';
import { ToolHub } from './ToolHub';
import { AgentDoorCard } from './AgentDoor';
import { useReadCatalog } from './ReadSetup';
import { SourceForm } from './Inbox';
import { IntegrationMark } from './IntegrationRow';
import { ATLASSIAN_INBOX_URL, ConnectPanel } from './Connect';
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
  group: 'messages' | 'knowledge' | 'custom';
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

const SERVICE_GROUPS: { id: Service['group']; name: string; tone: string; icon: IconName }[] = [
  { id: 'messages', name: 'Messages and email', tone: 'teal', icon: 'mail' },
  { id: 'knowledge', name: 'Issues and documents', tone: 'indigo', icon: 'layers' },
  { id: 'custom', name: 'Custom connections', tone: 'teal', icon: 'plug' },
];

const CONNECTORS_URL = 'https://claude.ai/customize/connectors';

const SERVICES: Service[] = [
  {
    key: 'slack', group: 'messages',
    title: 'Slack',
    what: 'Threads that mention you, and the channels you pick for a project.',
    match: /slack/i,
    official: { name: 'slack', url: 'https://mcp.slack.com/mcp', clientId: '1601185624273.8899143856786', callbackPort: 3118 },
    note: 'Slack’s own server signs in through your browser; your workspace admin must have approved it. Or paste a token from your own Slack app and nothing goes through a model.',
  },
  {
    key: 'gmail', group: 'messages',
    title: 'Gmail',
    what: 'Mail written to you that you haven’t answered.',
    match: /gmail/i,
    connector: 'Gmail',
  },
  {
    key: 'outlook', group: 'messages',
    title: 'Outlook and Microsoft 365',
    what: 'Outlook mail and calendar, through the Microsoft 365 connector.',
    match: /outlook|microsoft|m365|office ?365|work ?iq/i,
    connector: 'Microsoft 365',
    note: 'Available on every Claude plan. A work or school account needs a one-time approval from a Microsoft 365 administrator.',
  },
  {
    key: 'jira', group: 'knowledge',
    title: 'Jira · Atlassian',
    what: 'Issues assigned to you and comments that mention you.',
    match: /atlassian|jira/i,
    official: { name: 'atlassian', url: ATLASSIAN_INBOX_URL },
  },
  {
    key: 'linear', group: 'knowledge',
    title: 'Linear',
    what: 'Issues, projects and comments.',
    match: /linear/i,
    official: { name: 'linear', url: 'https://mcp.linear.app/mcp' },
  },
  {
    key: 'notion', group: 'knowledge',
    title: 'Notion',
    what: 'Pages, comments and databases.',
    match: /notion/i,
    official: { name: 'notion', url: 'https://mcp.notion.com/mcp' },
  },
  {
    key: 'drive', group: 'knowledge',
    title: 'Google Drive',
    what: 'Files shared with you and comments that mention you.',
    match: /drive/i,
    connector: 'Google Drive',
  },
  {
    key: 'company', group: 'custom',
    title: 'Your company’s tools',
    what: 'Any MCP server: its address and how it signs in, or a command that runs on your Mac.',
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

function ScopedConnections({ project, close, refresh, notify, channels, chooseChannels, service, pin }: { service?:string; pin:(id:string)=>void;  project: Project; close: () => void; refresh: () => void; notify: Notify; channels: boolean; chooseChannels: () => void }) {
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
  if (service) return <SourceForm service={service} project={project} view={view} setView={setView} close={close} saved={s=>pin(s.id)} notify={notify}/>;
  if (channels) return <SourceForm project={project} view={view} setView={setView} kind0="slack" close={close} saved={refresh} notify={notify}/>;
  return <ConnectPanel project={project} view={view} setView={next => { setView(next); refresh(); }} close={close} followSlack={chooseChannels} notify={notify}/>;
}

export function ToolsPage({ notify, addToHome, projectId, openSource }: { openSource?:(project:string,id:string)=>void; projectId?: string; notify: Notify; addToHome: (id: string, project:string) => void }) {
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
  const [hub,setHub] = useState<{project:string;rows:import('../../../src/core/tool-hub/types').Connection[]}>();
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
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState<string>();

  const load = async (refresh = false) => {
    const current=++sequence.current;
    setBusy(true);
    try {
      const next=await api.tools(refresh);
      if(current!==sequence.current)return;
      setV(next);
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
      if (e.type === 'tools') {
        setSigning(undefined);
        load();
      }
    });
  }, []);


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
  const setRelevant = async (t: ConnectedTool, on: boolean) => {
    try {
      const r = await api.toolRelevant(focus, t.key, on);
      setV({ ...v, hidden: r.hidden });
      notify(on ? `${nice(t)} shows for ${names.get(focus)} again` : `${nice(t)} is hidden from ${names.get(focus)}’s tool picker`);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const signIn = async (t: ConnectedTool) => {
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
  const routesOf = (sv: Service) => (sv.match ? list.filter(t => relevant(t) && !!(focus || !t.projects.length) && sv.match!.test(t.name) && (sv.key!=='jira' || !/confluence/i.test(t.name) || /jira/i.test(t.name))) : []);
  const reads = saved?.project===scope ? saved.sources : [];
  const matches = (sv:Service) => reads.filter(s=>s.kind==='codex' ? s.binding?.scope.service===sv.key : s.kind==='slack' ? sv.key==='slack' : sv.match?.test(s.tools?.join(' ') || ''));
  const hubReads = (sv:Service) => hub?.project===focus ? hub.rows.filter(r=>sv.match?.test([r.provider,r.server,r.tool].join(' '))) : [];
  const available = (sv:Service) => hubReads(sv).length>0 || matches(sv).length>0 || catalog.data?.services.includes(sv.key) || routesOf(sv).some(t=>t.state==='connected') || (sv.key==='slack' && v.slack.saved);
  const visible = SERVICES.filter(sv=>query.trim() ? sv.title.toLowerCase().includes(query.trim().toLowerCase()) :
    more || matches(sv).length>0 || hubReads(sv).length>0 || (available(sv) && !hiddenHints.includes(hintKey(sv.key))));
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
      {intro && <div className="read-intro"><div><strong>Use the accounts you already have</strong>
        <p>Check your connections in Claude Code or Codex, then choose Check again here. You can also connect directly. Preview a read to check access. Nothing is followed until you save.</p></div>
        <button className="btn small" onClick={()=>{dismiss(false);try{localStorage.setItem('nethos-reads-intro','seen');}catch{}}}>Got it</button></div>}
      <div className="subbar read-toolbar">
        <label>Show for <select className="field" value={focus} onChange={e=>{setFocus(e.target.value);setConnectFor(undefined);configure(undefined);}}>
          <option value="">All projects</option>{v.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <input className="field" type="search" placeholder="Search tools" aria-label="Search tools" value={query} onChange={e=>search(e.target.value)}/>
        <button className="btn small" disabled={busy || v.checking} onClick={()=>{catalog.retry(); void load(true);}}>Check again</button>
        <button className="btn small primary" aria-expanded={more} onClick={()=>{expand(!more);search('');}}>{more?'Show available':'Add a tool'}</button>
      </div>
      {connectFor && connectProject && <div className="tools-connect" ref={setupPanel}>
        <ScopedConnections key={connectFor + ':' + channels + ':' + service} service={service} project={connectProject} channels={channels} chooseChannels={() => setChannels(true)} close={closeSetup} refresh={() => void load(true)} pin={id=>addToHome(id,connectFor)} notify={notify}/>
      </div>}
      {err && <p role="alert">{err}</p>}
      {viewIssue && <p role="alert">{viewIssue}</p>}
      <p className="tools-freshness">{catalog.error || catalog.data?.message || (!catalog.data?'Looking for Codex reads…':catalog.data.services.length+' supported Inbox services via Codex')}</p>

      <section className="service-directory" aria-labelledby="services-title">
      <div className="services-heading"><div><h2 id="services-title">{more?'All services':'Available and in use'}</h2>
        <p>Choose a saved view or preview a new one for {names.get(focus) || 'all projects'}. Home uses the same saved read.</p>
      </div><span className="tools-freshness">{unknown?'Checking connections…':v.checking?'Checking again…':`Checked ${since(v.checkedAt)}`}</span></div>
      {!visible.length && <p className="muted">{query ? 'No matching service. Try another name.' : 'Use Add a tool to browse services. Local projects work without any connections.'}</p>}
      {SERVICE_GROUPS.filter(group=>visible.some(s=>s.group===group.id)).map(group=><section key={group.id} className={'service-group section-surface tone-'+group.tone} aria-labelledby={'services-'+group.id}>
        <h3 id={'services-'+group.id}><Icon name={group.icon} size={17}/>{group.name}</h3>
        <div className={'tool-guides group-'+group.id}>
        {visible.filter(sv=>sv.group===group.id).map((sv) => {
          const routes = routesOf(sv);
          const on = routes.filter((t) => t.state === 'connected');
          const direct = sv.key === 'slack' && v.slack.saved;
          const toSign = routes.find((t) => t.state === 'needs-sign-in' && t.scope !== 'claude.ai');
          const viaAccount = routes.find((t) => t.state === 'needs-sign-in' && t.scope === 'claude.ai');
          const failed = routes.find((t) => t.state === 'failed');
          const codex = catalog.data?.services.includes(sv.key);
          const ready = on.length > 0 || direct || codex;
          const inUse = matches(sv);
          const grants=hubReads(sv);
          const hidden=hiddenHints.includes(hintKey(sv.key));
          const st =
            sv.key === 'company'
              ? { label: `${v.tools.filter((t) => t.scope !== 'claude.ai' && t.scope !== 'plugin').length} added`, cls: '' }
              : ready || grants.length
                ? { label: [grants.length>0 && 'Tools hub',codex && 'Codex', on.length>0 && 'Claude', direct && 'Direct Slack'].filter(Boolean).join(' · '), cls: 'on' }
                : unknown
                  ? { label: 'Checking…', cls: '' }
                  : toSign || viaAccount
                    ? { label: 'Needs sign-in', cls: 'warn' }
                    : failed
                      ? { label: 'Can’t connect', cls: 'bad' }
                      : { label: 'Not set up', cls: '' };
          return (
            <div key={sv.key} className="tool-guide">
              <div className="tg-head">
                <span className="service-identity"><IntegrationMark kind={sv.key === 'slack' ? 'channels' : sv.group === 'messages' ? 'mail' : sv.group === 'knowledge' ? 'issues' : 'tool'}/><b>{sv.title}</b></span>
                <span className={`tg-state ${st.cls}`}>
                  {unknown && sv.key !== 'company' && !ready ? <Spinner /> : <span className={`src-dot ${st.cls}`} />}
                  {st.label}
                </span>
              </div>
              <div className="muted tg-how">
                {codex ? (sv.key==='slack'?'Follow recent posts in a channel.':sv.key==='gmail'?'Filter Inbox threads by address, subject or text.':'Track recent issues through Atlassian, including open sprints.') : sv.what}
                {!ready && failed && !toSign && !viaAccount ? ` ${plainError(failed.detail)}.` : ''}
              </div>
              {!ready && sv.note && <details className="service-note"><summary>Setup details</summary><p>{sv.note}</p></details>}
              <div className="gs-act">
                {grants.map(g=><button key={g.id} className="btn small" onClick={manageHub}>{g.label} · {g.grants.widgets?'Widgets allowed':g.grants.manual?'Manual read':'Paused'} · Manage</button>)}
                {inUse.map(s=><div className="saved-service" key={s.id}>
                  <span>{s.status.error?'Check access':s.status.lastSuccessAt?'Following':'Saved'} · {s.label} · {s.kind==='codex'?'Codex':s.kind==='slack'?'Direct':'Claude'}</span>
                  {focus && openSource && <button className="btn small" onClick={()=>openSource(focus,s.id)}>Open in Inbox</button>}
                  <button className="btn small" onClick={()=>addToHome(s.id,scope)}>{onHome.includes(s.id)?'Show on Home':'Add to Home'}</button></div>)}
                {sv.key === 'company' ? (
                  <button className="btn small tonal" onClick={() => showSetup(focus || EVERYWHERE)}>
                    Connect a tool
                  </button>
                ) : ready ? (
                  <button className="btn small tonal" onClick={()=>showSetup(scope,false,sv.key)}>{inUse.length?'New view':'Set up for Home'}</button>
                ) : unknown || grants.length ? null : toSign ? (
                  <button className="btn small tonal" disabled={!!signing} onClick={() => signIn(toSign)} title={`Signs in to ${routeLabel(toSign)} “${nice(toSign)}” through your browser`}>
                    {signing === toSign.name ? <Spinner /> : `Sign in to ${sv.title.split(' ')[0]}`}
                  </button>
                ) : viaAccount || sv.connector ? (
                  <a className="btn small tonal" href={CONNECTORS_URL} target="_blank" rel="noreferrer" title={`Turn on the ${sv.connector ?? sv.title} connector on your Claude account; Claude Code then has it`}>
                    Turn on at claude.ai
                  </a>
                ) : sv.official ? (
                  <button className="btn small tonal" disabled={!!adding} onClick={() => connectOfficial(sv)} title={`Adds ${sv.official.url} to Claude Code for every project, then signs in through your browser`}>
                    {adding === sv.key ? <Spinner /> : `Connect ${sv.title.split(' ')[0]}`}
                  </button>
                ) : null}
                {ready && !inUse.length && !grants.length && <button className="btn small ghost" aria-label={(hidden?'Show ':'Hide ')+sv.title+' suggestion'}
                  title="Only changes suggestions for the selected scope. Add a tool shows hidden services." onClick={()=>hideHint(sv.key,!hidden)}>{hidden?'Show suggestion':'Hide suggestion'}</button>}
                {sv.key==='slack' && !ready && <button className="btn small" onClick={()=>showSetup(scope,true)}>Other Slack options</button>}
              </div>
            </div>
          );
        })}
        </div>
      </section>)}
      </section>

      <section className="connection-inventory" aria-label="Everything Claude Code can reach">
      <div className="section-title with-control">
        Everything Claude Code can reach{' '}
        <span className="hint">
          {unknown ? '…' : `${count('connected')} connected`}
          {count('needs-sign-in') ? ` · ${count('needs-sign-in')} need sign-in` : ''}
          {count('failed') ? ` · ${count('failed')} can’t connect` : ''}
        </span>
        <button className="btn small ghost" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Hide the list' : 'Show the list'}
        </button>
      </div>
      <details ref={hubRef} className="advanced-tools"><summary>Advanced connections and agent permissions</summary>
        <button className="btn small" onClick={()=>showSetup(scope)}>Connect a custom tool</button>
        <ToolHub key={scope} projects={focus ? v.projects.filter(p=>p.id===focus) : v.projects} initialProject={focus || undefined} report={setHub} />
        <AgentDoorCard notify={notify} />
      </details>
      {v.error && <div className="card tracker-result bad">{v.error}</div>}

      {showAll && (
      <div className="card tools-list">
        <div className="tool-row tool-slack">
          <span className={`src-dot${v.slack.saved ? ' on' : ''}`} />
          <div className="tool-main">
            <div>
              <b>Slack</b> <span className="muted">· read directly, no MCP and no model</span>
            </div>
            <div className="muted">
              {v.slack.saved
                ? `Token saved ${v.slack.from === 'env' ? 'in SLACK_USER_TOKEN' : 'in your Keychain'}. Used by Slack channel and mention sources.`
                : 'Optional. Only Direct Slack needs a token. You can use a supported Codex or Claude connection separately.'}
            </div>
          </div>
        </div>
        {!sorted.length && <div className="muted tool-none">Claude Code has no MCP servers or connectors{focus ? ` for ${names.get(focus)}` : ''} yet. Connect one above, or turn on connectors at claude.ai → Settings → Connectors.</div>}
        {sorted.map((t) => {
          const st = signing === t.name ? STATE['signing-in'] : STATE[t.state];
          const off = !relevant(t);
          const hid = hiddenIn(t.key);
          return (
            <div key={`${t.scope}:${t.projects[0] ?? ''}:${t.name}`} className={`tool-row${off ? ' off' : ''}`}>
              <span className={`src-dot ${st.cls}`} />
              <div className="tool-main">
                <div>
                  <b>{nice(t)}</b>{' '}
                  <span className="muted">
                    · {WHERE[t.scope]}
                    {t.projects.length ? ` (${t.projects.map((p) => names.get(p) ?? 'a project').join(', ')})` : ''}
                  </span>
                </div>
                <div className={`muted tool-state${t.state === 'failed' ? ' bad' : ''}`}>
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
                {(t.state === 'needs-sign-in' || signing === t.name) &&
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
      {!focus && showAll && v.tools.length > 0 && <div className="tf-help tools-foot">Pick a project under “Show for” to mark which of these matter to it. The ones you turn off stay out of its Inbox tool picker.</div>}
      </section>
    </div>
  );
}
