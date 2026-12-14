// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { api, type FollowItem, type FollowSource, type FollowView, type FoundTool, type Project } from '../api';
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
  onGo,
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
  onGo?: () => void;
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
      <span className="need-mark" title={ask ? 'Someone is waiting on you' : 'Nobody has answered yet'} />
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
            Answer
          </button>
        )}
        {onDone && (
          <button className="btn small ghost" onClick={onDone} title="Mark done; a new reply brings it back">
            ✓ Done
          </button>
        )}
      </div>
    </div>
  );
}

function ToolPicker({ project, picked, setPicked, connect, emailOnly }: { project: Project; picked: string[]; setPicked: (t: string[]) => void; connect: () => void; emailOnly?: boolean }) {
  const [tools, setTools] = useState<FoundTool[]>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const find = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const t = await api.followTools(project.id);
      setTools(t);
      if (!picked.length) setPicked(t.filter((x) => x.readOnly && /search|list|get_thread|read/i.test(x.name) && (!emailOnly || mailTool(`${x.server} ${x.name}`))).map((x) => x.name));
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
              {t.split('__').slice(2).join('__')}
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
            Asks Claude Code in this project which MCP tools and claude.ai connectors it has. Nothing is called. Tools you turned off for this project in Connected tools stay out. Missing one?{' '}
            <button className="link" onClick={connect}>
              Connect a tool
            </button>
          </span>
        </span>
      ) : (
        <div className="tool-pick">
          {!tools.length && (
            <span className="muted">
              No MCP tools found.{' '}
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
                  {s.replace(/^claude_ai_/, '')}
                  {s.startsWith('claude_ai_') && <span className="muted"> · claude.ai connector</span>}
                  <span className="muted"> · {reads.length} read-only{writes ? `, ${writes} that change things (never allowed)` : ''}</span>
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
                      {t.name.split('__').slice(2).join('__')}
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
}: {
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
  const [kind, setKind] = useState<FollowSource['kind']>(first?.kind ?? kind0 ?? 'slack');
  const [slackMode, setSlackMode] = useState<'channels' | 'mentions'>(first?.slackMode ?? 'channels');
  const [label, setLabel] = useState(first?.label ?? '');
  const [channels, setChannels] = useState((first?.channels ?? []).join(', '));
  const [watch, setWatch] = useState(first?.watch ?? '');
  const [tools, setTools] = useState<string[]>(first?.tools ?? []);
  const [everyMin, setEveryMin] = useState(String(first?.everyMin ?? (kind === 'claude' ? 30 : 10)));
  const [lookback, setLookback] = useState(String(first?.lookbackDays ?? 3));
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const pendingToken = kind === 'slack' && !view.slack.saved && !!token.trim();
  const checkToken = async () => {
    const next = await api.followDo(project.id, 'slack-token', { token: token.trim() });
    setView(next);
    setToken('');
  };
  const save = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const before = new Set(view.sources.map((x) => x.id));
      if (pendingToken) await checkToken();
      const v = await api.followDo(project.id, 'source', {
        id: start?.id,
        kind,
        purpose: emailOnly ? 'email' : start?.purpose,
        label,
        slackMode: kind === 'slack' ? slackMode : undefined,
        channels: channels.split(/[,\s]+/).filter(Boolean),
        watch,
        tools,
        everyMin: Number(everyMin),
        lookbackDays: Number(lookback),
      });
      setView(v);
      notify(start ? 'Saved. A refresh is scheduled; cached results stay visible until it succeeds.' : 'Saved. The source will be checked on its schedule.');
      const made = v.sources.find((x) => (start ? x.id === start.id : !before.has(x.id)));
      if (made) saved?.(made);
      close();
    } catch (e) {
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
  const sourceTitle = start ? 'Edit ' + start.label : channelSource ? 'Follow Slack conversations' : 'Follow a connected tool';
  let saveLabel = emailOnly ? 'Set up shared email' : 'Follow source';
  if (channelSource) saveLabel = slackMode === 'channels' ? 'Follow channels' : 'Follow mentions';
  if (start) saveLabel = 'Save changes';
  if (pendingToken) saveLabel = 'Check token and ' + saveLabel.toLowerCase();
  return <>
    {connections && <ConnectPanel project={project} view={view} setView={setView} notify={notify} close={() => {
      setConnections(false);
      requestAnimationFrame(() => connectionTrigger.current?.focus());
    }} />}
    <div hidden={connections} className="card follow-form integration-editor">
      <SetupHeading title={heading ?? sourceTitle} scope={project.id === EVERYWHERE ? 'Shared across projects' : project.name} close={close}/>
        {!start && !preset && !kind0 && (
          <div className="seg small">
            <button
              className={kind === 'slack' ? 'sel' : ''}
              onClick={() => {
                setKind('slack');
                setEveryMin('10');
              }}
            >
              Slack channels
            </button>
            <button
              className={kind === 'claude' ? 'sel' : ''}
              onClick={() => {
                setKind('claude');
                setEveryMin('30');
              }}
            >
              Connected tools
            </button>
          </div>
        )}
      <div className="muted ff-sub">
        {channelSource ? slackMode === 'mentions'
          ? 'Read conversations that mention you anywhere in your Slack workspace using your Slack token.'
          : 'Read unanswered threads and replies from the channels you choose using your Slack token.'
          : 'Choose the read-only tools Claude Code can use to find matching messages.'}
      </div>
      <div className="tracker-form">
        {kind === 'slack' ? (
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
            {!view.slack.saved && (
              <label className="tf full">
                <span className="tf-label">Slack user token</span>
                <span className="fc-input">
                  <input className="field" type="password" value={token} placeholder="xoxp-…" onChange={(e) => setToken(e.target.value)} style={{ flex: 1 }} />
                  <button className="btn small" disabled={!token.trim() || busy} onClick={saveToken}>
                    Check and save
                  </button>
                </span>
                <details className="tf-help">
                  <summary>Kept in your macOS Keychain and only sent to slack.com. How to get one</summary>
                  Make a Slack app for your workspace at api.slack.com/apps, add the user scopes channels:history, groups:history, channels:read, groups:read and users:read (and search:read for mentions anywhere),
                  install it, and paste its User OAuth Token.
                </details>
              </label>
            )}
          </>
        ) : (
          <>
            <label className="tf full">
              <span className="tf-label">What to watch</span>
              <input className="field" value={watch} placeholder="Email about the Harbor release and Jira bugs assigned to me in HARBOR" onChange={(e) => setWatch(e.target.value)} />
            </label>
            {view.claude.available ? <ToolPicker project={project} picked={tools} setPicked={setTools} connect={() => {
              connectionTrigger.current = document.activeElement as HTMLElement;
              setConnections(true);
            }} emailOnly={emailOnly} /> : <span className="tracker-result bad">{view.claude.detail}</span>}
          </>
        )}
        <label className="tf">
          <span className="tf-label">Name (optional)</span>
          <input className="field" value={label} placeholder={kind === 'slack' ? 'Shown on each item' : 'Billing email'} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="tf">
          <span className="tf-label">Check every (minutes)</span>
          <input className="field" value={everyMin} onChange={(e) => setEveryMin(e.target.value.replace(/[^0-9]/g, ''))} />
          {kind === 'claude' && Number(everyMin) > 0 && <span className="tf-help">About {Math.round((24 * 60) / Math.max(5, Number(everyMin)))} Claude runs a day</span>}
        </label>
        <label className="tf">
          <span className="tf-label">Look back (days)</span>
          <input className="field" value={lookback} onChange={(e) => setLookback(e.target.value.replace(/[^0-9]/g, ''))} />
        </label>
      </div>
      <div className="tracker-actions">
        <button className="btn small primary" onClick={save} disabled={busy || (kind === 'slack' ? slackMode === 'channels' && !channels.trim() : !tools.length)}>
          {busy ? <Spinner /> : saveLabel}
        </button>
        {err && <span className="tracker-result bad">{err}</span>}
      </div>
    </div>
  </>;
}

function ReadStatus({ source }: { source: FollowView['sources'][number] }) {
  const freshness = sourceFreshness(source);
  const labels = { paused: 'Paused', checking: 'Checking now…', never: 'No successful read yet', error: 'Last read failed', stale: 'Refresh due', fresh: 'Up to date' };
  return <div className="source-read-status">
    <span className={'source-state state-' + freshness.state}><i aria-hidden="true"/>{labels[freshness.state]}</span>
    {freshness.lastSuccessAt && <span>Last successful read <time title={new Date(freshness.lastSuccessAt).toLocaleString()}>{since(freshness.lastSuccessAt)}</time>{source.status.found !== undefined && ` · ${source.status.found} found`}</span>}
    {source.status.error && <p role="status">{source.status.error} Cached messages are still available.</p>}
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
  return <SourceForm project={shared} view={view} setView={setView} start={start} preset={start ? undefined : { kind: 'claude', label: 'Shared email', watch: 'Email threads that need my reply: unanswered questions, mentions, or replies after mine. Return sender, subject, a short snippet and a link. Only read; never send, draft, label or archive.', everyMin: 30, lookbackDays: 7 }}
    emailOnly={!start || isMailSource(start)} heading={start ? 'Edit ' + start.label : 'Set up shared email'} close={close} notify={notify} saved={saved} />;
}

type Source = FollowView['sources'][number];

function SavedSource({ source, edit, refresh, manage }: { source: Source; edit: () => void; refresh: () => void; manage?: React.ReactNode }) {
  const slack = source.kind === 'slack';
  const route = slack ? 'Slack token' : 'Claude Code';
  return <IntegrationRow kind={slack ? 'channels' : isMailSource(source) ? 'mail' : 'tool'} title={source.label} actions={<>
    <button className="btn small" disabled={source.status.running} onClick={refresh}>{source.status.running ? 'Checking…' : source.status.error ? 'Retry read' : 'Check now'}</button>
    <button className="btn small ghost" onClick={edit} aria-label={'Edit ' + source.label}>Edit</button>
  </>}>
    <ReadStatus source={source}/>
    <details className="source-details"><summary>Source details</summary>
      <p>{route} · Every {every(source.everyMin)} · Looks back {source.lookbackDays} days</p>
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

type InboxProps = { project: Project; view?: FollowView; setView: (v: FollowView) => void; notify: Notify };

/** Project changes discard unfinished setup and cannot publish a previous project's async result. */
export function InboxView(props: InboxProps) {
  return <ProjectInbox key={props.project.id} {...props} />;
}

type InboxEditor =
  | { page: 'source'; kind?: FollowSource['kind']; start?: FollowSource }
  | { page: 'shared'; start?: FollowSource }
  | { page: 'connections' };

function ProjectInbox({ project, view, setView: publish, notify }: InboxProps) {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const setView = (next: FollowView) => { if (alive.current) publish(next); };
  const [filter, setFilter] = useState<'all' | 'ask' | 'new'>('all');
  const [editor, setEditor] = useState<InboxEditor>();
  const [showSources, setShowSources] = useState<boolean>();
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
  const shown = all.filter(i => filter === 'all' || i.kind === filter);
  const asks = all.filter(i => i.kind === 'ask').length;
  const label = new Map(view.sources.map(s => [s.id, s.label]));
  const shared = project.id === EVERYWHERE ? [] : view.sharedSources ?? [];
  const setupOnly = !view.sources.length && !all.length;
  const errorCount = [...view.sources, ...shared].filter(s => s.status.error).length;
  const sourcesOpen = setupOnly || (showSources ?? errorCount > 0);
  const done = (items: FollowItem[]) => act(() => api.followDo(project.id, 'done', { ids: items.map(i => i.id) }), items.length === 1 ? 'Done. A new reply brings it back.' : `${items.length} marked done`);

  return <div className="project-inbox">
    {editor?.page === 'shared' && <SharedSetup start={editor.start} close={close} notify={notify} saved={() => { void act(() => api.follow(project.id)); }}/>}
    {editor?.page === 'source' && <SourceForm project={project} view={view} setView={setView} start={editor.start} kind0={editor.kind} close={close} notify={notify}/>}
    {editor?.page === 'connections' && <ConnectPanel project={project} view={view} setView={setView} notify={notify} close={close} followSlack={() => open({ page: 'source', kind: 'slack' })}/>}
    <div hidden={!!editor}>
      {!setupOnly && <div className="subbar inbox-toolbar">
        <div className="seg" role="group" aria-label="Filter messages">
          {([['all', 'All', all.length], ['ask', 'Waiting on you', asks], ['new', 'Unanswered', all.length - asks]] as const).map(([value, text, count]) =>
            <button key={value} className={filter === value ? 'sel' : ''} aria-pressed={filter === value} onClick={() => setFilter(value)}>{text} <span className="n">{count}</span></button>)}
        </div>
        <span className="spacer" />
        {shown.length > 1 && <button className="btn small ghost" onClick={() => done(shown)}>Mark all done</button>}
        <button ref={sourcesButton} className="btn small" aria-expanded={sourcesOpen} onClick={() => setShowSources(!sourcesOpen)}>
          <Icon name="sliders" size={15}/> Manage sources{errorCount > 0 && <span className="n warn" aria-label={errorCount + ' source errors'}>{errorCount}</span>}
        </button>
      </div>}
      {sourcesOpen && <section className="inbox-directory" aria-label="Inbox sources">
        <header className="inbox-directory-head">
          <div><h2>Inbox sources</h2><p>Choose which conversations and tickets appear in {project.name}.</p></div>
          <button className="btn small" onClick={() => open({ page: 'connections' })}><Icon name="plug" size={15}/> Connect tools</button>
        </header>
        <section className="source-group" aria-label="Project sources">
          <header><h3>{project.id === EVERYWHERE ? 'Shared sources' : 'For this project'}</h3>
            {view.sources.length > 0 && <button className="btn small tonal" onClick={() => open({ page: 'source' })}><Icon name="plus" size={14}/> Add source</button>}
          </header>
          <div className="integration-list">
          {view.sources.length ? view.sources.map(s => <SavedSource key={s.id} source={s}
            edit={() => open({ page: 'source', start: s })} refresh={() => void act(() => api.followDo(project.id, 'check', { id: s.id }))}
            manage={<>
              <button className="btn small" onClick={() => act(() => api.followDo(project.id, 'source', { ...s, enabled: !s.enabled }))}>{s.enabled ? 'Pause' : 'Resume'}</button>
              {s.kind === 'slack' && view.slack.from === 'keychain' && <button className="btn small" onClick={() => act(() => api.followDo(project.id, 'slack-token', { token: '' }), 'Slack token removed. Paste a new one in Edit.')}>Replace token</button>}
              <button className="btn small ghost" onClick={() => window.confirm(`Stop following ${s.label}? Its items and done marks go too.`) && act(() => api.followDo(project.id, 'remove', { id: s.id }), `Stopped following ${s.label}`)}>Remove</button>
            </>}/>) : <>
            <IntegrationRow kind="channels" title="Slack channels" actions={<button className="btn small tonal" onClick={() => open({ page: 'source', kind: 'slack' })}>Choose channels</button>}>
              <p>Follow threads and mentions directly from your Slack workspace.</p>
            </IntegrationRow>
            <IntegrationRow kind="issues" title="Trackers and other sources" actions={<button className="btn small" onClick={() => open({ page: 'source', kind: 'claude' })}>Choose tools</button>}>
              <p>Follow Jira, Linear or another source through Claude Code’s read-only tools.</p>
            </IntegrationRow>
          </>}
          </div>
        </section>
        {project.id !== EVERYWHERE && <section className="source-group" aria-label="Shared sources">
          <header><div><h3>Shared across projects</h3><p>Only messages that match this project’s names, ticket keys or keywords appear here.</p></div></header>
          <div className="integration-list">
            {shared.map(s => <SavedSource key={s.id} source={s} edit={() => open({ page: 'shared', start: s })}
              refresh={() => void act(async () => { await api.followDo(EVERYWHERE, 'check', { id: s.id }); return api.follow(project.id); })}/>)}
            {!shared.some(isMailSource) && <IntegrationRow kind="mail" title="Shared email" actions={<button className="btn small" onClick={() => open({ page: 'shared' })}>Set up email</button>}>
              <p>Read Gmail or Outlook once for all your projects.</p>
            </IntegrationRow>}
            <Words project={project} view={view} act={act}/>
          </div>
        </section>}
      </section>}
      {!setupOnly && (shown.length ? <div className="needs">
        {shown.map(i => <NeedRow key={i.id} title={i.title} where={i.where || label.get(i.sourceId) || ''} from={i.from} snippet={i.snippet} at={i.at} ask={i.kind === 'ask'} why={i.why} url={i.url}
          match={i.match} onDone={() => done([i])}/>)}
      </div> : <div className="empty small">{all.length ? 'No messages match this filter.' : `No messages need your reply${view.done ? ` · ${view.done} marked done` : ''}.`}</div>)}
    </div>
  </div>;
}
