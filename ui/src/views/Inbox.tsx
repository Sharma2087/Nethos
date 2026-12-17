// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark, serviceMark, sourceMark } from '../BrandMark';
import { useEffect, useRef, useState } from 'react';
import { api, type FollowItem, type FollowSource, type FollowView, type FoundTool, type Project } from '../api';
import { InboxReader, type LocalDrafts } from './InboxReader';
import { CodexScope, PreviewRows, useReadCatalog } from './ReadSetup';
import type { ConnectedScope, ReadPreview } from '../../../src/core/follow/types';
import { Icon } from '../icons';
import { IntegrationRow, SetupHeading } from './IntegrationRow';
import { Spinner } from '../bits';
import { since } from '../format';
import { ConnectPanel } from './Connect';
import { sourceFreshness } from '../../../src/core/follow/status';

type Notify = (m: string) => void;

const every = (min: number) => (min % 60 === 0 ? `${min / 60}h` : `${min} min`);
const EVERYWHERE = '~everywhere';
const mailTool = (name: string) => /gmail|outlook|e-?mail/i.test(name);
const isMailSource = (source: FollowSource) => source.purpose === 'email' || (source.tools ?? []).some(mailTool);

/** One thread, message or ticket that needs you. */
export function NeedRow({
  title,
  where,
  from,
  snippet,
  at,
  ask,
  why,
  url,
  project,
  match,
  onDone,
  onMute,
  onGo,
  actionLabel,
}: {
  /** The project words this item matched, when it shows here for that reason. */
  match?: string;
  title: string;
  where: string;
  from?: string;
  snippet?: string;
  at: number;
  ask: boolean;
  why?: string;
  url?: string;
  project?: string;
  onDone?: () => void;
  onMute?: () => void;
  onGo?: () => void;
  actionLabel?: string;
}) {
  const go = onGo ?? (url ? () => window.open(url, '_blank') : undefined);
  return (
    <div
      className={`need${ask ? ' ask' : ''}`}
      onClick={go}
      role={go ? 'button' : undefined}
      tabIndex={go ? 0 : undefined}
      onKeyDown={(e) => go && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go())}
    >
      <span className="need-mark" title={ask ? 'Someone is waiting on you' : 'Recent activity'} />
      <div className="need-main">
        <div className="need-top">
          <span className="need-title">{title}</span>
        </div>
        {snippet && <div className="need-snippet">{snippet}</div>}
        <div className="need-meta">
          {project && <span className="tag base">{project}</span>}
          <span className="need-where">{where}</span>
          {from && <span>{from}</span>}
          {why && <span className={ask ? 'need-why' : ''}>{why}</span>}
          {match && (
            <span className="tag" title="Read for everything; it shows here because it names this project">
              matches “{match}”
            </span>
          )}
          <span className="num">{since(at)}</span>
        </div>
      </div>
      <div className="need-acts" onClick={(e) => e.stopPropagation()}>
        {url && (
          <a className="btn small ghost" href={url} target="_blank" rel="noreferrer">
            Open
          </a>
        )}
        {onGo && (
          <button className="btn small" onClick={onGo}>
            {actionLabel ?? 'Answer'}
          </button>
        )}
        {onMute && <button className="btn small ghost" onClick={onMute} title="Hide this thread here, including new replies">Mute</button>}
        {onDone && (
          <button className="btn small ghost" onClick={onDone} title="Mark done; a new reply brings it back">
            ✓ Done
          </button>
        )}
      </div>
    </div>
  );
}

const servicePattern: Record<string,RegExp> = { slack:/slack/i, gmail:/gmail/i, outlook:/outlook|m365|microsoft|office.?365/i, jira:/jira|atlassian/i, linear:/linear/i, notion:/notion/i, drive:/drive/i };

function ToolPicker({ project, picked, setPicked, connect, emailOnly, service }: { service?:string;  project: Project; picked: string[]; setPicked: (t: string[]) => void; connect: () => void; emailOnly?: boolean }) {
  const [tools, setTools] = useState<FoundTool[]>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const find = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const t = (await api.followTools(project.id)).filter(x => {
        const name = x.server+' '+x.name;
        return service && servicePattern[service] ? servicePattern[service].test(name) && (service !== 'jira' || !/confluence/i.test(x.name)) : !emailOnly || mailTool(name);
      });
      setTools(t);
      setPicked(picked.filter(name => t.some(x => x.name === name && x.readOnly)));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const servers = [...new Set((tools ?? []).map((t) => t.server))];
  return (
    <div className="tf full">
      <span className="tf-label">Tools it may use</span>
      {!tools && picked.length > 0 && (
        <div className="tool-chips">
          {picked.map((t) => (
            <span key={t} className="tool-chip" title={t}>
              {t.split('__').slice(2).join('__') || t}
            </span>
          ))}
        </div>
      )}
      {!tools ? (
        <span className="fc-input">
          <button className="btn small" onClick={find} disabled={busy}>
            {busy ? <Spinner /> : picked.length ? 'Change tools' : 'Find read-only tools'}
          </button>
          <span className="tf-help">
            Claude lists enabled tools for this project without reading messages. Missing one?{' '}
            <button className="link" onClick={connect}>
              Connect a tool
            </button>
          </span>
        </span>
      ) : (
        <div className="tool-pick">
          {!tools.length && (
            <span className="muted">
              No matching reads in this Claude project.{' '}
              <button className="link" onClick={connect}>
                Connect a tool
              </button>{' '}
              first.
            </span>
          )}
          {servers.map((s) => {
            const mine = tools.filter((t) => t.server === s);
            const reads = mine.filter((t) => t.readOnly);
            const writes = mine.length - reads.length;
            return (
              <div key={s} className="tool-server">
                <div className="tool-server-name">
                  <BrandMark name={serviceMark(s) ?? 'mcp'} size={15}/>
                  {s.replace(/^claude_ai_/, '')}
                  {s.startsWith('claude_ai_') && <span className="muted"> · claude.ai connector</span>}
                  <span className="muted"> · {reads.length} read-only{writes ? ` · ${writes} write tools blocked` : ''}</span>
                </div>
                <div className="tool-chips">
                  {(showAll ? mine : reads).map((t) => (
                    <label key={t.name} className={`tool-chip${t.readOnly ? '' : ' off'}`} title={t.name}>
                      <input
                        type="checkbox"
                        disabled={!t.readOnly}
                        checked={picked.includes(t.name)}
                        onChange={(e) => setPicked(e.target.checked ? [...picked, t.name] : picked.filter((x) => x !== t.name))}
                      />
                      {t.name.split('__').slice(2).join('__') || t.name}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
          {tools.some((t) => !t.readOnly) && (
            <button className="btn ghost small" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Hide the ones that change things' : 'Show the ones that change things'}
            </button>
          )}
        </div>
      )}
      {err && <span className="tracker-result bad">{err}</span>}
    </div>
  );
}

export function SourceForm({
  project,
  view,
  setView,
  start,
  kind0,
  preset,
  heading,
  close,
  notify,
  saved,
  emailOnly,
  service: requested,
  openPlan,
}: {
  openPlan?: () => void;
  service?:string;
  project: Project;
  view: FollowView;
  setView: (v: FollowView) => void;
  start?: FollowSource;
  kind0?: FollowSource['kind'];
  /** Starting values for a new source (Home's Jira, Drive or Slack sections). */
  preset?: Partial<FollowSource>;
  heading?: string;
  close: () => void;
  notify: Notify;
  /** Called with the source as saved. */
  saved?: (source: FollowSource) => void;
  emailOnly?: boolean;
}) {
  const [connections, setConnections] = useState(false);
  const connectionTrigger = useRef<HTMLElement | null>(null);
  const first = start ?? preset;
  const catalog = useReadCatalog(project.id);
  const initial = first?.binding?.scope.service ?? requested ?? (first?.kind === 'slack' || kind0 === 'slack' ? 'slack' :
    Object.keys(servicePattern).find(s => servicePattern[s].test(first?.label ?? '')) ?? (emailOnly ? 'gmail' : ''));
  const [service,chooseService] = useState<string>(initial);
  const [choice,setChoice] = useState<FollowSource['kind'] | ''>(start?.kind ?? (preset?.slackMode==='mentions' ? 'slack' : ''));
  const canCodex = !!catalog.data?.services.includes(service);
  // A late catalog response must never change the provider once the user starts editing.
  const primary = view.sources.find(s=>s.id===view.defaultSlack && sourceCategory(s)==='channels');
  const preferred = start && service === initial ? undefined : view.sourceDefaults?.[service] ??
    (service === 'slack' && primary ? {kind:primary.kind, tools:primary.tools?.filter(t=>/slack/i.test(t)), scope:primary.binding?.scope} : undefined);
  const needsChoice = !choice && !preferred?.kind && (preferred?.ambiguous || preferred?.tracker === 'direct');
  const kind = choice || preferred?.kind || (canCodex ? 'codex' : service === 'slack' && view.slack.saved ? 'slack' : 'claude');
  const [scope,setScope] = useState<ConnectedScope | undefined>(first?.binding?.scope);
  const current:ConnectedScope = scope ?? (service === 'jira' && preferred?.scope?.service === 'jira' ? preferred.scope : undefined) ??
    (service==='slack' ? {service:'slack',channel:'',workspace:preferred?.scope?.service==='slack'?preferred.scope.workspace:undefined} : service==='jira' ? {service:'jira',key:'',site:'',allDates:true} : {service:'gmail',rules:{}});
  const [preview,review] = useState<(ReadPreview & {draft:string})>();
  const [auto,setAuto] = useState(!!start?.enabled);
  const [slackMode, setSlackMode] = useState<'channels' | 'mentions'>(first?.slackMode ?? 'channels');
  const [label, setLabel] = useState(first?.label ?? '');
  const [channels, setChannels] = useState((first?.channels ?? []).join(', '));
  const [watch, setWatch] = useState(first?.watch ?? '');
  const [tools, setTools] = useState<string[]>(first?.tools ?? (preferred?.kind==='claude' ? preferred.tools : undefined) ?? []);
  const [everyMin, setEveryMin] = useState(String(first?.everyMin ?? (kind === 'claude' ? 30 : 10)));
  const [lookback, setLookback] = useState(String(first?.lookbackDays ?? 3));
  const [token, setToken] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const replaceToken = kind === 'slack' && view.slack.from === 'keychain' && replacing;
  const pendingToken = kind === 'slack' && !view.slack.saved && !!token.trim();
  const checkToken = async () => {
    const next = await api.followDo(project.id, 'slack-token', { token: token.trim() });
    setView(next);
    review(undefined);
    setToken('');
    setReplacing(false);
  };
  const directPreset = !!preset?.slackMode;
  const draft: Partial<FollowSource> = {
    id:start?.id, kind, purpose:emailOnly || service==='gmail' || service==='outlook' ? 'email' : undefined,
    label:(directPreset && kind!=='slack' && label===preset?.label ? '' : label) || (kind==='claude' ? ({slack:'Slack',jira:'Jira',gmail:'Gmail',outlook:'Outlook',linear:'Linear',notion:'Notion',drive:'Google Drive'} as Record<string,string>)[service] ?? '' : ''), slackMode:kind==='slack' ? slackMode : undefined,
    channels:channels.split(/[,\s]+/).filter(Boolean), watch:watch.trim() || (['gmail','outlook','slack'].includes(service) ? service+' recent conversations and replies' : (service+' messages that need my reply').trim()), tools,
    everyMin:Number(everyMin), lookbackDays:Number(lookback), enabled:kind!=='codex' && auto, manual:kind==='codex' || !auto,
    binding:kind==='codex' ? {scope:current,fingerprints:{}} : undefined,
  };
  const signature = JSON.stringify(draft);
  const jira=kind==='codex' && current.service==='jira' ? current : undefined;
  const jiraIncomplete=jira && (!jira.site.trim() || !jira.key.trim() || jira.sprints?.length===0 || jira.epics?.length===0);
  const valid = preview?.draft === signature ? preview : undefined;
  const save = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      setChoice(kind);
      if (!valid) {
        if (pendingToken) await checkToken();
        review({...await api.followPreview(project.id,draft),draft:signature});
        return;
      }
      const v = await api.followDo(project.id,'apply',{key:valid.key});
      setView(v);
      const made = v.sources.find(x => x.id === valid.sourceId);
      notify((made?.label || 'View')+' saved to '+(project.id===EVERYWHERE?'shared Inbox':project.name)+' · '+valid.count+(valid.count===1?' match':' matches'));
      if (made) saved?.(made);
      close();
    } catch (e) {
      review(undefined);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const saveToken = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      await checkToken();
      notify('Slack token checked and saved in your Keychain');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const channelSource = kind === 'slack';
  const sourceTitle = start ? 'Edit '+start.label : 'Choose what to follow';
  const saveLabel = valid ? (start ? 'Save changes' : 'Save source') : pendingToken ? 'Save token and preview' : 'Preview read';
  return <>
    {connections && <ConnectPanel project={project} view={view} setView={setView} notify={notify} close={() => {
      setConnections(false);
      requestAnimationFrame(() => connectionTrigger.current?.focus());
    }} />}
    <div hidden={connections} className="card follow-form integration-editor">
      <SetupHeading title={directPreset && kind!=='slack' ? sourceTitle : heading ?? sourceTitle} scope={project.id === EVERYWHERE ? 'Shared across projects' : project.name} close={close}/>
      <fieldset disabled={busy} className="read-fields"
        onChangeCapture={()=>{if(!choice && !needsChoice) setChoice(kind);}}
        onClickCapture={e=>{if(!choice && !needsChoice && (e.target as HTMLElement).closest('button')) setChoice(kind);}}>
      <div className="read-choices">
        <label className="tf"><span className="field-identity"><BrandMark name={service || 'mcp'} size={15}/>Service</span><select className="field" value={service} onChange={e=>{
          chooseService(e.target.value); setChoice(''); setScope(undefined); setLabel(''); setWatch(''); setChannels(''); setSlackMode('channels'); setTools(view.sourceDefaults?.[e.target.value]?.tools ?? []); setReplacing(false); setToken(''); setErr(undefined); review(undefined); setAuto(false);
        }}>
          {!emailOnly && <option value="">Other connected tool</option>}
          {!emailOnly && <option value="slack">Slack</option>}
          <option value="gmail">Gmail</option><option value="outlook">Outlook · Microsoft 365</option>
          {!emailOnly && <><option value="jira">Jira · Atlassian</option><option value="linear">Linear</option><option value="notion">Notion</option><option value="drive">Google Drive</option></>}
        </select></label>
        <label className="tf"><span className="field-identity"><BrandMark name={needsChoice?'mcp':kind} size={15}/>Read through</span><select className="field" value={needsChoice?'':kind} onChange={e=>{ setChoice(e.target.value as FollowSource['kind']); if(directPreset && label===preset?.label)setLabel(''); setReplacing(false); setToken(''); setErr(undefined); review(undefined); setAuto(false); }}>
          {needsChoice && <option value="" disabled>Choose a connection</option>}
          {(canCodex || kind==='codex') && <option value="codex">Codex · {canCodex?'Available':'Check connection'}</option>}
          <option value="claude">Claude Code{!view.claude.available?' · Unavailable':''}</option>
          {service==='slack' && <option value="slack">Direct Slack · {view.slack.saved?'Token saved':'Requires a token'}</option>}
        </select></label>
      </div>
      {needsChoice ? <p className="tf-help" role="status">
        {preferred?.tracker === 'direct'
          ? <>Issues already sync through Direct in Plan. Choose a connection here only for a separate Inbox view. {openPlan && <button className="link" onClick={openPlan}>View issues in Plan</button>}</>
          : 'This project uses several connections. Choose one for this view.'}
      </p> : <>
      {directPreset && kind==='slack' && <p className="tf-help">Workspace-wide mentions require Direct Slack. For channel posts through Codex or Claude Code, choose that connection under Read through.</p>}
      {!catalog.data && !catalog.error && <p className="tf-help" role="status">Looking for compatible Codex reads…</p>}
      {(kind==='codex' && !canCodex && !!(catalog.error || catalog.data) || catalog.error && ['jira','slack','gmail'].includes(service) && !choice) && <p className="tf-help">{catalog.error || 'This Codex read is unavailable.'} <button className="link" onClick={catalog.retry}>Check again</button></p>}
      <div className="muted ff-sub">
        {jira ? 'Preview and refresh are read-only. Saved issues stay on this Mac.' : kind==='codex' ? 'Preview reads once. Saved summaries stay on this Mac. Refresh manually for updates. Opening a message may fetch its text and replies.' : channelSource
          ? (view.slack.from === 'env' ? 'Direct Slack uses SLACK_USER_TOKEN.' : 'Direct Slack shares one Keychain token across projects.')
          : 'Each read sends your instructions and selected results through Claude. Choose only the reads this view needs.'}
      </div>
      <div className={jira?'tracker-form jira-form':'tracker-form'}>
        {kind==='codex' ? <CodexScope key={project.id+':'+service} workspaces={!!catalog.data?.workspaceSearch} project={project.id} scope={current} change={setScope} search={!!catalog.data?.channelSearch}/> : kind === 'slack' ? (
          <>
            <div className="tf">
              <span className="tf-label">Read</span>
              <div className="seg small" role="group" aria-label="What to read">
                <button className={slackMode === 'channels' ? 'sel' : ''} aria-pressed={slackMode === 'channels'} onClick={() => setSlackMode('channels')}>
                  Channels
                </button>
                <button className={slackMode === 'mentions' ? 'sel' : ''} aria-pressed={slackMode === 'mentions'} onClick={() => setSlackMode('mentions')}>
                  Mentions of you, anywhere
                </button>
              </div>
            </div>
            {slackMode === 'channels' ? (
              <label className="tf">
                <span className="tf-label">Channels</span>
                <input className="field" value={channels} placeholder="#api-team, #release-updates" onChange={(e) => setChannels(e.target.value)} spellCheck={false} />
              </label>
            ) : (
              <span className="tf tf-help">Needs the search:read scope on your token, on top of the ones below.</span>
            )}
            {view.slack.from === 'keychain' && !replacing && <div className="tf full">
              <button type="button" className="btn small" onClick={() => { review(undefined); setReplacing(true); }}>Replace Slack token</button>
            </div>}
            {(!view.slack.saved || replaceToken) && (
              <div className="tf full">
                <span className="tf-label">{replaceToken ? 'New token for all projects' : 'Slack token'}</span>
                <span className="fc-input">
                  <input className="field" type="password" aria-label={replaceToken ? 'New Slack token for all projects' : 'Slack token'} autoComplete="off" value={token} placeholder="xoxp-…" onChange={(e) => setToken(e.target.value)} style={{ flex: 1 }} />
                  <button className={replaceToken ? 'btn small primary' : 'btn small'} disabled={!token.trim() || busy} onClick={saveToken}>
                    {replaceToken ? 'Check and replace' : 'Check and save'}
                  </button>
                  {replaceToken && <button className="btn small ghost" onClick={() => { setToken(''); setErr(undefined); setReplacing(false); }}>Cancel</button>}
                </span>
                <details className="tf-help">
                  <summary>Kept in your macOS Keychain and only sent to slack.com. How to get one</summary>
                  Make a Slack app for your workspace at api.slack.com/apps, add the user scopes channels:history, groups:history, channels:read, groups:read and users:read (and search:read for mentions anywhere),
                  install it, and paste its User OAuth Token.
                </details>
              </div>
            )}
          </>
        ) : (
          <>
            <label className="tf full">
              <span className="tf-label">What to watch</span>
              <input className="field" value={watch} placeholder={service==='slack'?'Follow release questions in #release':'Email about the Harbor release and Jira bugs assigned to me in HARBOR'} onChange={(e) => {setChoice('claude');setWatch(e.target.value);}} />
            </label>
            {view.claude.available ? <ToolPicker key={service} service={service} project={project} picked={tools} setPicked={t=>{setChoice('claude');setTools(t);}} connect={() => {
              connectionTrigger.current = document.activeElement as HTMLElement;
              setConnections(true);
            }} emailOnly={emailOnly} /> : <span className="tracker-result bad">{view.claude.detail}</span>}
          </>
        )}
        <label className="tf">
          <span className="tf-label">Name (optional)</span>
          <input className="field" value={label} placeholder={service==='slack'?'Release channel':service==='jira'?'Release issues':'Project updates'} onChange={(e) => setLabel(e.target.value)} />
        </label>
        {kind!=='codex' && <label className="tf"><span><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/> Check automatically</span></label>}
        {kind!=='codex' && auto && <label className="tf">
          <span className="tf-label">Check every (minutes)</span>
          <input className="field" value={everyMin} onChange={(e) => setEveryMin(e.target.value.replace(/[^0-9]/g, ''))} />
          {kind === 'claude' && Number(everyMin) > 0 && <span className="tf-help">About {Math.round((24 * 60) / Math.max(5, Number(everyMin)))} Claude runs a day</span>}
        </label>}
        {jira ? <label className="tf">Updated
          <select className="field" value={jira.allDates?'all':lookback} onChange={e=>{
            const days=e.target.value;
            if(days!=='all') setLookback(days);
            setScope({...jira,allDates:days==='all'});
          }}>
            <option value="all">Any time</option>
            {[...new Set([1,3,7,14,30,Number(lookback)])].sort((a,b)=>a-b).map(d=><option key={d} value={d}>Last {d} {d===1?'day':'days'}</option>)}
          </select></label> : <label className="tf">
          <span className="tf-label">Look back (days)</span>
          <input className="field" value={lookback} onChange={(e) => setLookback(e.target.value.replace(/[^0-9]/g, ''))} />
        </label>}
      </div>
      </>}
      </fieldset>
      {valid && <PreviewRows preview={valid}/>}
      <div className="tracker-actions">
        {!needsChoice && !replaceToken && <button className="btn small primary" onClick={save} disabled={busy || !!jiraIncomplete || !(Number(lookback)>=1 && Number(lookback)<=30) || (kind === 'codex' ? !canCodex || (current.service==='slack' && !current.channel) : kind === 'slack' ? (!view.slack.saved && !pendingToken) || slackMode === 'channels' && !channels.trim() : !tools.length || !view.claude.available)}>
          {busy ? <Spinner /> : saveLabel}
        </button>}
        {err && <span className="tracker-result bad" role="alert">{err}</span>}
      </div>
    </div>
  </>;
}

function ReadStatus({ source }: { source: FollowView['sources'][number] }) {
  const freshness = sourceFreshness(source);
  const labels = { paused: 'Paused', checking: 'Checking now…', never: 'No successful read yet', error: 'Last read failed', stale: 'Refresh due', fresh: 'Up to date' };
  return <div className="source-read-status">
    <span className={'source-state state-' + freshness.state}><i aria-hidden="true"/>{source.manual && freshness.state==='paused' ? 'On demand' : labels[freshness.state]}</span>
    {freshness.lastSuccessAt && <span>Last successful read <time title={new Date(freshness.lastSuccessAt).toLocaleString()}>{since(freshness.lastSuccessAt)}</time>{source.status.found !== undefined && ` · ${source.status.found} found`}</span>}
    {source.status.error && <p role="status">{source.status.error}{freshness.lastSuccessAt && !!source.status.found && ' Showing the last successful results.'}</p>}
    {source.status.refreshNeeded && <p>Settings changed. Cached results will update after the next successful read.</p>}
  </div>;
}

function SharedSetup({ start, close, saved, notify }: { start?: FollowSource; close: () => void; saved: () => void; notify: Notify }) {
  const [view, setView] = useState<FollowView>();
  const [error, setError] = useState<string>();
  const shared = { id: EVERYWHERE, name: 'Shared Inbox', root: '' } as Project;
  useEffect(() => { let active = true; api.follow(EVERYWHERE).then((next) => { if (active) setView(next); }, (e: Error) => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  if (error) return <div className="card follow-form"><div className="tracker-result bad">{error}</div><button className="btn small ghost" onClick={close}>Close</button></div>;
  if (!view) return <div className="muted small"><Spinner /> Loading shared source…</div>;
  return <SourceForm project={shared} view={view} setView={setView} start={start} preset={start ? undefined : { kind: 'claude', label: 'Shared email', watch: 'Recent email conversations and replies. Return sender, subject, a short snippet and a link. Only read; never send, draft, label or archive.', everyMin: 30, lookbackDays: 7 }}
    emailOnly={!start || isMailSource(start)} heading={start ? 'Edit ' + start.label : 'Set up shared email'} close={close} notify={notify} saved={saved} />;
}

export const routeName = (s:FollowSource) => s.kind==='codex'?'Codex':s.kind==='slack'?'Direct':'Claude';
export const sourceCategory = (s?:FollowSource) => !s?'tool':isMailSource(s)?'mail':s.kind==='slack' || s.binding?.scope.service==='slack' || s.tools?.some(t=>/slack/i.test(t))?'channels':'issues';

type Source = FollowView['sources'][number];

function SavedSource({ source, edit, refresh, manage }: { source: Source; edit: () => void; refresh: () => void; manage?: React.ReactNode }) {
  const slack = source.kind === 'slack';
  const route = source.kind==='codex' ? 'Codex' : slack ? 'Direct Slack' : 'Claude Code';
  return <IntegrationRow kind={sourceCategory(source)} brand={sourceMark(source)} title={source.label} actions={<>
    <button className="btn small" disabled={source.status.running} onClick={refresh}>{source.status.running ? 'Checking…' : source.status.error ? 'Retry read' : 'Check now'}</button>
    <button className="btn small ghost" onClick={edit} aria-label={'Edit ' + source.label}>Edit</button>
  </>}>
    <div className="source-byline">via {route}</div>
    <ReadStatus source={source}/>
    <details className="source-details"><summary>Source details</summary>
      {source.status.coverage && <p>{source.status.coverage}</p>}<p>{source.manual ? "On demand" : "Every "+every(source.everyMin)} · Looks back {source.lookbackDays} days</p>
      <p>{slack ? source.slackMode === 'mentions' ? 'Mentions anywhere in Slack' : source.channels?.join(', ') : source.watch}</p>
      {source.tools?.map(tool => <div className="mono" key={tool}>{tool}</div>)}
      {manage && <div className="source-management">{manage}</div>}
    </details>
  </IntegrationRow>;
}

/**
 * The words that route a message to this project: its name and plan keys (found for you) and
 * any you add. Slack mentions and mail are read once for everything; whatever uses one of
 * these words shows in this Inbox too.
 */
function Words({ project, view, act }: { project: Project; view: FollowView; act: (fn: () => Promise<FollowView>, done?: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (project.id === EVERYWHERE) return null;
  const save = (words: string[]) => act(() => api.followDo(project.id, 'keywords', { words }));
  const add = () => {
    const w = text
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!w.length) return;
    setText('');
    save([...view.keywords, ...w]);
  };
  return (
    <div className="inbox-words">
      <button className="rules-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="sliders" size={15}/> Project matching rules
        {!!view.related.length && <span>{view.related.length} matched</span>}
        <Icon name="chevronDown" size={14}/>
      </button>
      {open && (
        <div className="card words-card">
          <div className="words-row inbox-exact-rules">
            <span className="muted">From its name and plan</span>
            {view.terms.length ? (
              (view.matchRules?.filter((rule) => rule.kind !== 'keyword') ?? view.terms.map((value) => ({ kind: 'name', value }))).map((rule) => (
                <span key={`${rule.kind}:${rule.value}`} className="tag" title={rule.kind === 'ticket' ? 'Ticket prefix: a numbered key matches in any case; a bare prefix requires capitals and at least three characters.' : rule.kind === 'phrase' ? 'Whole phrase, any case.' : 'Whole name, any case.'}>{rule.value}<span className="muted"> · {rule.kind}</span></span>
              ))
            ) : (
              <span className="muted">none yet</span>
            )}
          </div>
          <div className="words-row">
            <span className="muted">Yours</span>
            {view.keywords.map((k) => (
              <span key={k} className="tag word">
                {k}
                <button aria-label={`Remove ${k}`} title="Remove" onClick={() => save(view.keywords.filter((x) => x !== k))}>
                  ✕
                </button>
              </span>
            ))}
            <input
              className="field small"
              value={text}
              placeholder="a customer, a channel, a codename"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && add()}
              aria-label={`Words that mean ${project.name}`}
            />
            <button className="btn small" disabled={!text.trim()} onClick={add}>
              Add
            </button>
          </div>
          <div className="help">One matching name, phrase, keyword or ticket prefix is enough. Whole words are matched across the sender, subject, location and cached snippet; this does not search an email’s full body. Matches ignore case except bare ticket prefixes, which need capitals and at least three characters. Numbered keys such as AE-12 match in any case. These project rules and the shared read setup are saved by Nethos.</div>
        </div>
      )}
    </div>
  );
}

type InboxProps = { openPlan?:()=>void; initialSource?:string; initialMessage?:string; project: Project; view?: FollowView; setView: (v: FollowView) => void; notify: Notify };

/** Project changes discard unfinished setup and cannot publish a previous project's async result. */
export function InboxView(props: InboxProps) {
  return <ProjectInbox key={props.project.id} {...props} />;
}

type InboxEditor =
  | { page: 'source'; service?:string; kind?: FollowSource['kind']; start?: FollowSource }
  | { page: 'shared'; start?: FollowSource }
  | { page: 'connections' };

function ProjectInbox({ project, openPlan, initialSource, initialMessage, view, setView: publish, notify }: InboxProps) {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const setView = (next: FollowView) => { if (alive.current) publish(next); };
  const [filter, setFilter] = useState<'all' | 'ask' | 'new' | 'tracked' | 'missing'>('all');
  const drafts=useRef<LocalDrafts>(new Map()).current;
  const [selected,select] = useState(initialSource || '');
  const [days,range] = useState(0);
  const [editor, setEditor] = useState<InboxEditor>();
  const [showSources, setShowSources] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const sourcesButton = useRef<HTMLButtonElement>(null);
  const open = (next: InboxEditor) => {
    if (!editor) trigger.current = document.activeElement as HTMLElement;
    setEditor(next);
  };
  const close = () => {
    setEditor(undefined);
    requestAnimationFrame(() => (trigger.current?.getClientRects().length ? trigger.current : sourcesButton.current)?.focus());
  };
  if (!view) return <div className="empty"><Spinner /> Reading Inbox sources…</div>;
  const act = async (fn: () => Promise<FollowView>, done?: string) => {
    try {
      setView(await fn());
      if (done) notify(done);
    } catch (e) { notify((e as Error).message); }
  };
  const all: (FollowItem & { match?: string })[] = [...view.items, ...view.related].sort((a, b) => b.at - a.at);
  const sources = [...view.sources,...(view.sharedSources ?? [])];
  const active = sources.find(s=>s.id===selected);
  const recent = all.filter(i=>(!active || i.sourceId===active.id) && (!days || i.at>=Date.now()-days*86400000));
  const tracked = recent.filter(i=>view.tracked?.includes(i.id));
  const jiraOnly=(active ? [active] : sources).every(s=>s.binding?.scope.service==='jira');
  const missing=recent.filter(i=>i.jira?.points===null);
  const shown = filter==='missing' ? missing : filter==='tracked' ? tracked : recent.filter(i => filter === 'all' || i.kind === filter);
  const asks = recent.filter(i => i.kind === 'ask').length;
  const primarySlack = view.sources.find(s=>s.id===view.defaultSlack && sourceCategory(s)==='channels');
  const shared = project.id === EVERYWHERE ? [] : view.sharedSources ?? [];
  const setupOnly = !view.sources.length && !all.length && !shared.length && !view.hidden?.length;
  const errorCount = [...view.sources, ...shared].filter(s => s.status.error).length;
  const sourcesOpen = setupOnly || showSources;
  const current = active ?? (sources.length === 1 ? sources[0] : undefined);
  const visible = current ? [current] : sources;
  const failed = visible.filter(s => s.status.error);
  const freshness = current && sourceFreshness(current);
  const reset = () => { select(''); range(0); setFilter('all'); };
  const makePrimary = (s: Source) => sourceCategory(s) === 'channels' && view.sources.includes(s) && primarySlack !== s &&
    <button className="btn small ghost" onClick={() => act(() => api.followDo(project.id, 'primary', { id: s.id }), 'Primary Slack updated for ' + project.name)}>Make primary</button>;
  const restore = (id:string) => act(()=>api.followDo(project.id,'done',{ids:[id],done:false}));
  const togglePin = (s:Source) => act(()=>api.followDo(project.id,'pin',{id:s.id,on:!view.pins?.includes(s.id)}));
  const refresh = (s:Source) => act(async()=>{
    if (view.sources.includes(s)) return api.followDo(project.id,'check',{id:s.id});
    await api.followDo(EVERYWHERE,'check',{id:s.id});
    return api.follow(project.id);
  });
  const done = (items: FollowItem[]) => act(() => api.followDo(project.id, 'done', { ids: items.map(i => i.id) }), items.length === 1 ? 'Done. A new reply brings it back.' : `${items.length} marked done`);

  return <div className="project-inbox">
    {editor?.page === 'shared' && <SharedSetup start={editor.start} close={close} notify={notify} saved={() => { void act(() => api.follow(project.id)); }}/>}
    {editor?.page === 'source' && <SourceForm project={project} openPlan={openPlan} view={view} setView={setView} start={editor.start} service={editor.service} kind0={editor.kind} close={close} notify={notify}
      saved={source=>{ select(source.id); setShowSources(false);setFilter('all');range(0); }}/>}
    {editor?.page === 'connections' && <ConnectPanel project={project} view={view} setView={setView} notify={notify} close={close} followSlack={() => open({ page: 'source', kind: 'slack' })}/>}
    <div hidden={!!editor}>
      {!setupOnly && <div className="inbox-controls">
        {sourcesOpen ? <strong>Inbox sources</strong> : <>
          {sources.length > 1 ? <label className="source-choice">
            {current && <BrandMark name={sourceMark(current)} size={16}/>}
            <select className="field small" aria-label="Inbox source" value={active?.id ?? ''} onChange={e => {select(e.target.value); setFilter('all');}}>
              <option value="">All sources</option>
              {sources.map(s => <option key={s.id} value={s.id}>{s.label} · {routeName(s)}{s === primarySlack ? ' · Primary' : ''}{s.status.error ? ' · Check access' : ''}</option>)}
            </select>
          </label> : current && <span className="source-choice">
            <BrandMark name={sourceMark(current)} size={18}/><strong>{current.label}</strong><span>via {routeName(current)}</span>
          </span>}
          {current && !failed.length && <>
            <span className="source-time" role="status">{freshness?.state === 'checking' ? 'Checking…' :
              freshness?.state === 'paused' && !current.manual ? 'Paused' : current.status.refreshNeeded ? 'Refresh needed' :
              freshness?.lastSuccessAt ? 'Updated ' + since(freshness.lastSuccessAt) : 'Awaiting first read'}</span>
            <button className="btn small ghost" aria-label={'Refresh ' + current.label} title="Refresh" disabled={current.status.running} onClick={() => refresh(current)}><Icon name="refresh" size={15}/></button>
          </>}
          <span className="spacer"/>
          {(!!all.length || !!days) && <select className="field small" aria-label="Show activity from" value={days} onChange={e=>range(Number(e.target.value))}>
            <option value={0}>Saved range</option><option value={1}>Last day</option><option value={2}>Last 2 days</option><option value={7}>Last 7 days</option>
          </select>}
        </>}
        <button ref={sourcesButton} className="btn small" aria-expanded={sourcesOpen} onClick={() => setShowSources(!sourcesOpen)}>
          <Icon name={sourcesOpen ? 'chevronLeft' : 'sliders'} size={15}/>{sourcesOpen ? 'Back to Inbox' : 'Manage sources'}
          {!sourcesOpen && errorCount > 0 && !failed.length && <span className="n warn" aria-label={errorCount + ' source errors'}>{errorCount}</span>}
        </button>
      </div>}
      {!sourcesOpen && failed.map(s => <div className="read-line inbox-source-info" key={s.id}>
        {sources.length > 1 && <strong>{s.label}</strong>}<ReadStatus source={s}/>
        <div className="inbox-actions">
          <button className="btn small" disabled={s.status.running} onClick={()=>refresh(s)}>Retry read</button>
          <button className="btn small ghost" onClick={()=>open({page:view.sources.includes(s)?'source':'shared',start:s})}>Edit</button>
        </div>
      </div>)}
      {!sourcesOpen && !!recent.length && <div className="subbar inbox-toolbar">
        <div className="seg" role="group" aria-label="Filter messages">
          {(jiraOnly
            ? [['all','All',recent.length],['missing','No estimate',missing.length],['tracked','Tracking',tracked.length]] as const
            : [['all', 'All', recent.length], ['ask', 'Waiting on you', asks], ['new', 'Recent', recent.length - asks], ['tracked','Tracking',tracked.length]] as const).map(([value, text, count]) =>
            <button key={value} className={filter === value ? 'sel' : ''} aria-pressed={filter === value} onClick={() => setFilter(value)}>{text} <span className="n">{count}</span></button>)}
        </div>
        <span className="spacer" />
        {primarySlack && <button className="btn small ghost" onClick={()=>open({page:'source',service:'slack'})}><Icon name="plus" size={14}/>Channel</button>}
        {!jiraOnly && shown.length > 1 && <button className="btn small ghost" onClick={() => {if(window.confirm('Mark '+shown.length+' visible conversations done? You can restore them here.')) void done(shown);}}>Mark all done</button>}
      </div>}
      {!sourcesOpen && !!view.hidden?.length && <details className="inbox-hidden"><summary>Done and muted · {view.hidden.length}</summary>
        {view.hidden.map(i=><div key={i.id} className="read-line"><span>{i.muted?'Muted':'Done'} · {i.title}</span><button className="btn small" onClick={()=>restore(i.id)}>Restore</button></div>)}
      </details>}
      {sourcesOpen && <section className="inbox-directory" aria-label="Inbox sources">
        {setupOnly && <header className="inbox-directory-head"><h2>Choose what to follow</h2></header>}
        <section className="source-group" aria-label="Project sources">
          <header><h3>{project.id === EVERYWHERE ? 'Shared sources' : 'For this project'}</h3>
            {view.sources.length > 0 && <button className="btn small tonal" onClick={() => open({ page: 'source' })}><Icon name="plus" size={14}/> Add source</button>}
          </header>
          {view.sources.length ? <div className="integration-list">{view.sources.map(s => <SavedSource key={s.id} source={s}
            edit={() => open({ page: 'source', start: s })} refresh={() => void act(() => api.followDo(project.id, 'check', { id: s.id }))}
            manage={<>
              {makePrimary(s)}
              <button className="btn small" onClick={()=>togglePin(s)}>{view.pins?.includes(s.id)?'Unpin':'Pin to Overview'}</button>
              {!s.manual && <button className="btn small" onClick={() => act(() => api.followDo(project.id, 'source', { ...s, enabled: !s.enabled }))}>{s.enabled ? 'Pause' : 'Resume'}</button>}
              {s.kind === 'slack' && view.slack.from === 'keychain' && <button className="btn small" onClick={() => window.confirm('Remove the shared Slack token from Keychain? Direct Slack reads in all projects will stop until you add another token.') && act(() => api.followDo(project.id, 'slack-token-remove', {}), 'Shared Slack token removed.')}>Remove Slack token</button>}
              <button className="btn small ghost" onClick={() => window.confirm(`Stop following ${s.label}? Its items and done marks go too.`) && act(() => api.followDo(project.id, 'remove', { id: s.id }), `Stopped following ${s.label}`)}>Remove</button>
            </>}/>)}</div> :
            <div className="inbox-routes add-inbox-source">
              <button className="btn small inbox-route channels" onClick={()=>open({page:'source',kind:'slack'})}><BrandMark name="slack"/>Choose channels</button>
              <button className="btn small inbox-route mail" onClick={()=>open({page:'source',service:'gmail'})}><BrandMark name="gmail"/>Gmail or <BrandMark name="outlook"/>Outlook</button>
              <button className="btn small inbox-route issues" onClick={()=>open({page:'source',service:'jira'})}><BrandMark name="jira"/>Jira or <BrandMark name="linear"/>Linear</button>
              <button className="btn small" onClick={()=>open({page:'source'})}>Other source</button>
            </div>
          }
        </section>
        {project.id !== EVERYWHERE && <section className="source-group" aria-label="Shared sources">
          <header><div><h3>Shared across projects</h3><p>Only messages that match this project’s names, ticket keys or keywords appear here.</p></div></header>
          <div className="integration-list">
            {shared.map(s => <SavedSource key={s.id} source={s} edit={() => open({ page: 'shared', start: s })}
              refresh={() => refresh(s)}
              manage={<button className="btn small" onClick={()=>togglePin(s)}>{view.pins?.includes(s.id)?'Unpin':'Pin to Overview'}</button>}/>)}
            {!shared.some(isMailSource) && <IntegrationRow kind="mail" title="Shared email" actions={<button className="btn small" onClick={() => open({ page: 'shared' })}>Set up email</button>}>
              <p>Read Gmail or Outlook once for all your projects.</p>
            </IntegrationRow>}
            <Words project={project} view={view} act={act}/>
          </div>
        </section>}
        <button className="btn small ghost inbox-more" onClick={() => open({ page: 'connections' })}><Icon name="plug" size={15}/>More connections</button>
      </section>}
      {!setupOnly && <div hidden={sourcesOpen}>
        {shown.length ? <InboxReader drafts={drafts} project={project.id} view={view} items={shown} showAllSprints={filter==='all' && !days} initialMessage={initialMessage}
          update={(action,body,notice)=>act(()=>api.followDo(project.id,action,body),notice)}/> :
          !failed.length && <div className="inbox-empty" role="status">
            {filter === 'missing' ? <strong>No issues with a confirmed missing estimate</strong> :
             jiraOnly ? <strong>{filter==='tracked'?'No tracked issues':visible.some(s=>s.status.running)?'Checking Jira…':'No matching issues'}</strong> :
             filter === 'tracked' ? <strong>No tracked messages</strong> :
             all.length ? <strong>No messages match these filters</strong> :
             visible.some(s => s.status.running) ? <strong>Checking for messages…</strong> :
             visible.some(s => !sourceFreshness(s).lastSuccessAt) ? <strong>No results yet</strong> :
             <strong>{view.done ? 'No open messages' : 'No matching messages'}</strong>}
            {all.length ? <button className="link-quiet" onClick={reset}>Clear filters</button> :
             shared.length > 0 && (!current || shared.includes(current)) && <span>Shared messages appear here when they match {project.name}, a ticket key or a project keyword.</span>}
          </div>}
      </div>}

    </div>
  </div>;
}
