// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { homeActivity, requestFilter, type ActivityFilter as Filter } from '../homeActivity';
import { RunLoop } from './RunLoop';
import { ViewHelp } from './ViewHelp';
import { RecentConversation } from './RecentConversation';
import { BrandMark, sourceMark } from '../BrandMark';
import type { DesignJob } from '../../../src/core/widgets/drafts';
import { sourceFreshness } from '../../../src/core/follow/status';
import { currentWorking, STATUS_LIMITS } from '../../../src/core/status';
import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { api, type FollowSource, type FollowView, type HomeBranch, type HomeEvent, type HomeItem, type HomeLayout, type HomeProject, type HomeSection, type HomeSource, type HomeView, type Project, type WidgetResult } from '../api';
import { SinceStrip } from './Since';
import { Decision, branchLabels, openWaiting, requestCopy, requestKey, waitingBranches } from './HomeRequest';
import { AskAll } from './AskAll';
import { WidgetCard } from './WidgetCard';
import { useWidgets } from './useWidgets';
import { WidgetMaker } from './WidgetMaker';
import { BranchName, Spinner, StateBadge, toolColor, toolLabel } from '../bits';
import { ago, isReady, since, tildify } from '../format';
import { ConnectPanel } from './Connect';
import { IssueLine, groupedRows } from './JiraFollow';
import { SharedMessage, readMessage } from './InboxReader';
import { NeedRow, SourceForm } from './Inbox';
import { GuideBot } from '../GuideBot';
import { Icon } from '../icons';

type Notify = (m: string) => void;
/** Open a project at a tab, or one of its branches. */
type Open = (projectId: string, tab?: string, branch?: string, message?:string, sourceId?:string) => void;

/** Sources that belong to no one project: Slack mentions, Jira, Drive. */
export const EVERYWHERE = '~everywhere';
const EVERYWHERE_PROJECT = { id: EVERYWHERE, name: 'All projects', root: '' } as unknown as Project;

const FIRST = 6;

const DEFAULT_LAYOUT: HomeLayout = {
  sections: [
    { id: 'numbers', type: 'numbers', cols: 12 },
    { id: 'projects', type: 'projects', cols: 12 },
    { id: 'timeline', type: 'timeline', cols: 12, height: 360 },
  ],
};

const newId = (type: string) => `${type}-${Math.random().toString(36).slice(2, 8)}`;

/** What a source section was added as, and how to set it up. */
const SOURCE_PRESETS: Record<string, { title: string; blurb: string; source: Partial<FollowSource>; only: 'all' | 'ask'; needs?: 'atlassian' | 'connector'; fits: (x: HomeSource) => boolean }> = {
  'slack-waiting': {
    title: 'Direct Slack · Waiting on your reply',
    blurb: 'Threads from the last month that mention you, where you haven’t answered or someone asked again after your reply.',
    source: { kind: 'slack', slackMode: 'mentions', label: 'Slack mentions', lookbackDays: 30, everyMin: 10 },
    only: 'ask',
    fits: (x) => x.kind === 'slack' && x.slackMode === 'mentions',
  },
  'slack-mentions': {
    title: 'Direct Slack · Mentions',
    blurb: 'Every thread from the last month that mentions you and still has something you haven’t seen through.',
    source: { kind: 'slack', slackMode: 'mentions', label: 'Slack mentions', lookbackDays: 30, everyMin: 10 },
    only: 'all',
    fits: (x) => x.kind === 'slack' && x.slackMode === 'mentions',
  },
  jira: {
    title: 'Jira',
    blurb: 'Follow recent issues through an Atlassian connector in Codex or Claude Code.',
    source: { kind: 'claude', label: 'Jira', watch: 'Jira: issues assigned to me, and issues or comments that mention me, updated recently, where someone is waiting on my reply', lookbackDays: 7, everyMin: 30 },
    only: 'all',
    needs: 'atlassian',
    fits: (x) => x.binding?.scope.service==='jira' || (x.kind === 'claude' && /jira/i.test(x.label)),
  },
  drive: {
    title: 'Google Drive',
    blurb: 'Files shared with you, and comments that mention you or are assigned to you. Read through the claude.ai Google Drive connector.',
    source: { kind: 'claude', label: 'Google Drive', watch: 'Google Drive: files shared with me recently, and comments that mention me or are assigned to me that I have not answered', lookbackDays: 7, everyMin: 60 },
    only: 'all',
    needs: 'connector',
    fits: (x) => x.kind === 'claude' && /drive/i.test(x.label),
  },
  gmail: {
    title: 'Gmail',
    blurb: 'Filter recent messages through Codex or choose approved Gmail reads in Claude Code.',
    source: { kind: 'claude', label: 'Gmail', watch: 'Recent Gmail Inbox conversations and replies. Skip newsletters and automated mail.', lookbackDays: 3, everyMin: 30 },
    only: 'all',
    needs: 'connector',
    fits: (x) => x.binding?.scope.service==='gmail' || (x.kind === 'claude' && /gmail/i.test(x.label+' '+x.tools?.join(' '))),
  },
  outlook: {
    title: 'Outlook',
    blurb: 'Follow conversations and replies through an approved Outlook connector in Claude.',
    source: { kind: 'claude', label: 'Outlook', watch: 'Recent Outlook Inbox conversations and replies. Skip newsletters and automated mail.', lookbackDays: 3, everyMin: 30 },
    only: 'all',
    needs: 'connector',
    fits: x=>sourceMark(x)==='outlook',
  },
  custom: {
    title: 'Another source',
    blurb: 'Slack channels, or anything Claude Code can read: Outlook, Linear, your company’s own tools.',
    source: {},
    only: 'all',
    fits: () => false,
  },
};

type Entry = { key: string; group: string; label: string; note: string; make: () => Omit<HomeSection, 'id'> };
const CATALOG: Entry[] = [
  { key: 'numbers', group: 'At a glance', label: 'Activity', note: 'Questions, messages, active agents, merge candidates and checks.', make: () => ({ type: 'numbers', cols: 12 }) },
  { key: 'needs', group: 'At a glance', label: 'Needs you', note: 'Agent questions and messages waiting on you, in one list.', make: () => ({ type: 'needs', cols: 7 }) },
  { key: 'projects', group: 'At a glance', label: 'Projects', note: 'Jump to a project or its open questions.', make: () => ({ type: 'projects', cols: 5 }) },
  { key: 'timeline', group: 'At a glance', label: 'Timeline', note: 'The last week by day: agents’ questions and answers, merges, features done, and messages that came in.', make: () => ({ type: 'timeline', cols: 12, height: 440 }) },
  { key: 'branches', group: 'Code', label: 'Code branches', note: 'Every open branch across your projects: ready to merge, working now, stalled. Handy if you lead a team.', make: () => ({ type: 'branches', cols: 6 }) },
  ...(['slack-waiting', 'slack-mentions', 'jira', 'drive', 'gmail', 'outlook', 'custom'] as const).map((k) => ({
    key: k,
    group: 'Messages and tickets',
    label: SOURCE_PRESETS[k].title,
    note: SOURCE_PRESETS[k].blurb,
    make: () => ({ type: 'source' as const, preset: k, only: SOURCE_PRESETS[k].only, cols: 6 }),
  })),
];
const ONCE = new Set(['numbers', 'needs', 'projects', 'branches', 'timeline']);

const LAYOUTS: { key: string; label: string; note: string; sections: Omit<HomeSection, 'id'>[] }[] = [
  {
    key: 'lead',
    label: 'Engineering lead',
    note: 'Activity, requests, open branches and projects.',
    sections: [
      { type: 'numbers', cols: 12 },
      { type: 'needs', cols: 6 },
      { type: 'branches', cols: 6 },
      { type: 'timeline', cols: 7, height: 440 },
      { type: 'projects', cols: 5 },
    ],
  },
  {
    key: 'messages',
    label: 'Messages first',
    note: 'Slack threads waiting on your reply and the ones that mention you, then what else needs you.',
    sections: [
      { type: 'numbers', cols: 12 },
      { type: 'source', preset: 'slack-waiting', only: 'ask', cols: 6 },
      { type: 'source', preset: 'slack-mentions', only: 'all', cols: 6 },
      { type: 'needs', cols: 7 },
      { type: 'projects', cols: 5 },
      { type: 'timeline', cols: 12, height: 440 },
    ],
  },
  { key: 'default', label: 'The default', note: 'Questions and activity, then projects and recent history.', sections: DEFAULT_LAYOUT.sections },
];

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function SharedNeed({x,done}:{x:HomeItem;done:(projectId:string,itemId:string)=>void}) {
  const [reading,read]=useState(false);
  return <>
    {reading && <SharedMessage project={x.projectId} message={x.id} close={()=>read(false)}/>}
    <NeedRow title={x.title} where={x.where} from={x.from} snippet={x.snippet} at={x.at}
      ask={x.ask} why={x.why} url={x.url} project={x.project} actionLabel="Read"
      onGo={()=>read(true)} onDone={()=>done(x.projectId,x.id)}/>
  </>;
}

export function Need({ x, open, openThread, done }: { x: HomeItem; open: Open; openThread: (id: string) => void; done: (projectId: string, itemId: string) => void }) {
  if(x.type==='message' && x.projectId===EVERYWHERE) return <SharedNeed x={x} done={done}/>;
  const location = [toolLabel(x.where), ...waitingBranches(x).map(({label,name}) => (label.toLowerCase()+' '+name).trim())];
  return (
    <NeedRow
      title={x.title}
      where={x.type === 'agent' ? location.join(' · ') : x.where}
      from={x.from}
      snippet={x.snippet}
      at={x.at}
      ask={x.ask}
      why={x.why}
      url={x.url}
      project={x.project}
      actionLabel={x.type==='message'?'Read':undefined}
      onGo={x.type === 'agent' ? () => openWaiting(x, open, openThread) : ()=>readMessage(x.projectId,x.url,()=>open(x.projectId,'inbox',undefined,x.id))}
      onDone={x.type === 'message' ? () => done(x.projectId, x.id) : undefined}
    />
  );
}

type HomeActions = {
  open: Open;
  openThread: (id:string) => void;
  done: (project:string,id:string) => void;
};

function HomeRow({ x, source, open, openThread, done, pinned, waiting }: HomeActions & {
  x: HomeItem; source?: HomeSource; pinned?: boolean; waiting?:boolean;
}) {
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const agent = x.type === 'agent';
  const service = agent ? x.where : sourceMark(source);
  const slack = service === 'slack';
  const sender = x.from?.replace(/\s*<[^>]*>$/,'').trim().replace(/^"|"$/g,'') || x.from;
  const request = agent ? requestCopy(x) : undefined;
  const branches = agent ? waitingBranches(x) : [];
  const scope = branchLabels(branches);
  const title = request ? request.subject : slack ? sender || x.where : x.title;
  const preview = request ? request.preview : slack && source?.kind==='codex'
    ? [x.title,x.snippet].filter(Boolean).join(' ') : slack ? x.snippet || x.title : x.snippet;
  const context = [!pinned && x.project, slack ? undefined : sender || x.where];
  const action = x.threadId ? 'Open thread' : 'Opens project Threads';
  const go = () => {
    if (agent) openWaiting(x,open,openThread);
    else if (x.projectId === EVERYWHERE) setReading(true);
    else readMessage(x.projectId,x.url,()=>open(x.projectId,'inbox',undefined,x.id,x.sourceId));
  };
  const age = ago(x.at);
  const time = <time title={new Date(x.at).toLocaleString()}>{age}</time>;
  const hint = !agent && !pinned && (source?.status.error || source?.status.refreshNeeded) ? 'Last saved' : x.newerReply ? 'New reply · Original post' : x.blocking ? x.why : !agent && x.ask ? 'Needs reply' : undefined;
  const label = request && [action,title,request.origin,x.project,...branches.map(b=>(b.label+' '+b.name).trim()),
    hint,preview!==title && preview,age].filter(Boolean).join(' · ');
  return <div className={'home-row'+(agent?' is-agent':'')+(slack?' is-slack':'')+(pinned?' is-pinned':'')}>
    {reading && <SharedMessage project={x.projectId} message={x.id} close={()=>setReading(false)}/>}
    <button type="button" className="home-read" onClick={go} title={agent ? undefined : title} aria-label={label}
      data-home-request={waiting ? requestKey(x) : undefined}>
      {pinned && slack ? <span className="home-initial">{(sender || '#').slice(0,1).toUpperCase()}</span>
        : !pinned && <BrandMark name={service} fallback="message"/>}
      <span className="home-lines">
        {pinned && !slack && <span className="home-row-top"><strong>{sender || x.where}</strong>{time}</span>}
        <span className="home-row-top">
          <span className="home-subject">{title}</span>
          {slack && <span className="home-channel">{x.where!==title && x.where}</span>}
          {agent && x.threadId ? <span className="home-request-action">{time}<span>{action}</span></span> : (!pinned || slack) && time}
        </span>
        {request ? <>
          <span className="home-request">
            <span>{request.origin}</span>
            {x.project && <span>{x.project}</span>}
            {branches.length===1 && scope}
            {preview && preview!==title && <span className="home-task">{preview}</span>}
          </span>
          {branches.length>1 && <span className="home-request">{scope}</span>}
          {hint && <span className="home-hint">{hint}</span>}
          {!x.threadId && <span className="home-fallback">{action}</span>}
        </> : <span className="home-row-sub">
          {!pinned && <span className="home-origin">{context.filter(Boolean).join(' · ')}</span>}
          {hint && <span className="home-hint">{hint}</span>}
          {preview && preview!==title && <span className="home-preview">{preview}</span>}
        </span>}
      </span>
      {agent && <Icon name="chevronRight" size={14}/>}
    </button>
    {!agent && <button className="home-done" title="Mark done until the next update" aria-label={'Mark done on Home · '+x.title}
      disabled={saving} aria-busy={saving} onClick={async () => {
        setSaving(true);
        try { await done(x.projectId,x.id); } finally { setSaving(false); }
      }}>{saving ? <Spinner /> : <Icon name="check" size={15}/>}</button>}
  </div>;
}

export function Activity({ home, only, select, link, requestsOnly, fixed, incomplete, ...actions }: HomeActions & {
  home: HomeView; only?: Filter; select: (filter:Filter) => void;
  link?: (filter:Filter)=>void; requestsOnly?: boolean; fixed:boolean; incomplete?:boolean;
}) {
  const [all,setAll] = useState(false);
  const waiting = home.needs.filter(x=>x.ask);
  const recent = home.threadCoverage ? [] : home.recentSessions ?? [];
  const pending = new Map(waiting.filter(x=>x.type==='agent' && x.threadId).map(x=>[x.threadId,x]));
  const messages = home.needs.filter(x=>x.type==='message').sort((a,b)=>b.at-a.at);
  const now = Date.now();
  const working = (p:HomeProject) => home.threadCoverage ? 0 : currentWorking(p,now);
  const count = (p:HomeProject, k:Filter) => k==='working' ? working(p) : k==='merge' ? p.counts.ready
    : Number(!!p.health && p.health!=='unknown');
  const sum = (k:Filter) => home.projects.reduce((total,p)=>total+count(p,k),0);
  const {available, current, extra} = homeActivity({
    recent: recent.length, waiting: waiting.length, messages: messages.length,
    working: sum('working'), merge: sum('merge'), health: sum('health'),
  }, only, requestsOnly ? 'requests' : link ? 'activity' : 'combined');
  const rows = current==='waiting' ? waiting : current==='messages' ? messages : [];
  const projects = current && current!=='recent' && !rows.length ? home.projects.filter(p=>count(p,current))
    .sort((a,b)=>Number(b.health==='failing')-Number(a.health==='failing') || count(b,current)-count(a,current)) : [];
  // If a session ID is ambiguous, keep the project link as a safe fallback.
  const targets = projects.flatMap<{p:HomeProject;thread?:NonNullable<HomeProject['workingThreads']>[number]}>(p=>{
    const live = p.workingThreads?.filter(x=>now-x.seenAt < STATUS_LIMITS.unseenMs);
    return current==='working' && live?.length===working(p)
      ? live.map(thread=>({p,thread})) : [{p,thread:undefined}];
  });
  const size = current==='recent' ? recent.length : rows.length+targets.length;
  const limit = all || fixed ? size : 4;
  if (!available.length) return home.threadCoverage || incomplete ? null : <h2 className="home-quiet" tabIndex={-1}>
    {requestsOnly ? 'No pending requests.' : 'No recent activity.'}
  </h2>;
  return <>
    <div className="home-filters" role="group" aria-label="Project activity">
      {available.length === 1 && current ? <h2 tabIndex={-1}>{available[0][1]}{current !== 'recent' && ' ('+available[0][2]+')'}</h2> :
        available.filter(item=>!extra.includes(item)).map(([key,label,value])=><button key={key} aria-pressed={current===key}
        onClick={e=>{
          setAll(false);
          e.currentTarget.closest('.hsec-body')?.scrollTo(0,0);
          if (link && requestFilter(key)) link(key);
          else select(key);
        }}>{label}{key!=='recent' && <span>{value}</span>}</button>)}
      {!!extra.length && <select aria-label="More activity" value={extra.some(([k])=>k===current) ? current : ''}
        onChange={e=>{setAll(false); select(e.currentTarget.value as Filter);}}>
        <option disabled value="">More</option>
        {extra.map(([key,label,value])=><option value={key} key={key}>{label} ({value})</option>)}
      </select>}
    </div>
    {current==='recent' && recent.slice(0,limit).map(s=>
      <RecentConversation key={s.id} session={s} request={pending.get(s.id)} openThread={actions.openThread}/>
    )}
    {rows.slice(0,limit).map(x=><HomeRow key={requestKey(x)} x={x} waiting={current==='waiting'} {...actions}
      source={home.sources.find(s=>s.id===x.sourceId && s.projectId===x.projectId)}/>)}
    {current && targets.slice(0,limit).map(({p,thread})=>thread ?
      <button key={thread.id} className="home-project-link" onClick={()=>actions.openThread(thread.id)}>
        <BrandMark name={thread.tool}/><strong>{thread.title}</strong>
        <span>{p.name} · {toolLabel(thread.tool)}</span><Icon name="chevronRight" size={14}/>
      </button> : <button key={p.id} className="home-project-link"
      onClick={()=>actions.open(p.id,current==='working'?'chats':current)}>
      <strong>{p.name}</strong>
      <span>{current==='merge' ? n(p.counts.ready,'merge candidate') : current==='working' ? n(working(p),'agent')+' working'
        : p.health==='healthy' ? 'Checks passed' : p.health==='running' ? 'Checks running' : 'Checks failed'}</span>
      <Icon name="chevronRight" size={14}/>
    </button>)}
    {!fixed && size>4 && <button className="home-show" onClick={()=>setAll(!all)} aria-expanded={all}>
      {all?'Show fewer':'Show all '+size}
    </button>}
  </>;
}

function Projects({home,open,openThread,compact}: Pick<HomeActions,'open'|'openThread'> & {home:HomeView;compact:boolean}) {
  const [expanded,setExpanded] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  if (!home.projects.length) {
    const found = home.discoveredProjects ?? [];
    if (!found.length) return <div className="home-quiet">No project activity yet.</div>;
    const names = new Map<string, number>();
    for (const p of found) names.set(p.name, (names.get(p.name) ?? 0) + 1);
    return <div className="home-projects">
      {(showAll ? found : found.slice(0, 3)).map(p =>
        <button type="button" className="home-project-link" key={p.id} title={p.root} onClick={() => open(p.id)}>
          <strong>{names.get(p.name)! > 1 ? tildify(p.root) : p.name}</strong> <Icon name="chevronRight" size={14}/>
        </button>)}
      {found.length > 3 && <button type="button" className="home-show" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
        {showAll ? 'Show fewer' : `Show all ${found.length} projects`}
      </button>}
    </div>;
  }
  const pendingProjects = new Set(home.needs.filter(item=>item.ask).map(item=>item.projectId));
  const now = Date.now();
  const priority = compact ? home.projects.filter(p=>p.health==='failing' || p.followErrors || p.counts.ready ||
    pendingProjects.has(p.id) || (!home.threadCoverage && currentWorking(p,now))) : home.projects;
  // A first project is still useful before any agents have checked in.
  const visible = priority.length ? priority : home.projects.slice(0, 3);
  const quiet = home.projects.length - visible.length;
  return <div className="home-projects">{(showAll ? home.projects : visible).map(p=>{
    const pending = home.needs.filter(x=>x.projectId===p.id && x.ask);
    const working = home.threadCoverage ? 0 : currentWorking(p,Date.now());
    const active = expanded===p.id;
    return <div key={p.id}>
      <div className="home-project">
        <button className="home-project-name" onClick={()=>open(p.id)}>{p.name}</button>
        {p.health==='failing' && <button onClick={()=>open(p.id,'health')}>Checks failed</button>}
        {!!p.followErrors && <button onClick={()=>open(p.id,'inbox')}>Check Inbox</button>}
        {!!working && <button onClick={()=>open(p.id,'chats')}>{working} working</button>}
        {!!p.counts.ready && <button onClick={()=>open(p.id,'merge')}>{n(p.counts.ready,'merge candidate')}</button>}
        {!!pending.length && <button aria-expanded={active} onClick={()=>setExpanded(active?undefined:p.id)}>
          {pending.length} waiting <Icon name={active?'chevronDown':'chevronRight'} size={14}/>
        </button>}
        {!pending.length && <button aria-label={'Open '+p.name} onClick={()=>open(p.id)}><Icon name="chevronRight" size={14}/></button>}
      </div>
      {active && pending.map(x=>x.type==='agent'
        ? <Decision key={x.id} items={[x]} open={open} openThread={openThread}/>
        : <button className="home-project-question" key={x.id} data-home-request={requestKey(x)}
        onClick={()=>readMessage(p.id,x.url,()=>open(p.id,'inbox',undefined,x.id))}>
        {x.title}
      </button>)}
    </div>;
  })}
    {quiet > 0 && <button className="home-show" aria-expanded={showAll} onClick={()=>setShowAll(!showAll)}>
      <Icon name={showAll ? 'chevronDown' : 'chevronRight'} size={14}/>
      {showAll ? 'Show fewer' : 'Show ' + quiet + (quiet === 1 ? ' more project' : ' more projects')}
    </button>}
  </div>;
}

type BranchOnly = 'all' | 'ready' | 'working' | 'stalled';
const branchFits = (b: HomeBranch, only: BranchOnly) => only === 'all' || (only === 'working' ? b.state === 'working' && (b.workingSeenAt === undefined || Date.now() - b.workingSeenAt < STATUS_LIMITS.unseenMs) : only === 'ready' ? isReady(b) : b.state === only);

function BranchesFilter({ home, only, setOnly }: { home: HomeView; only: BranchOnly; setOnly: (o: BranchOnly) => void }) {
  return (
    <div className="seg small" role="group" aria-label="Show branches">
      {(
        [
          ['all', 'All'],
          ['ready', 'To merge'],
          ['working', 'Working'],
          ['stalled', 'Stalled'],
        ] as const
      ).map(([k, label]) => (
        <button key={k} className={only === k ? 'sel' : ''} aria-pressed={only === k} onClick={() => setOnly(k)}>
          {label} <span className="n">{home.branches.filter((b) => branchFits(b, k)).length}</span>
        </button>
      ))}
    </div>
  );
}

function Branches({ home, only, open, fixed }: { home: HomeView; only: BranchOnly; open: Open; fixed: boolean }) {
  const [all, setAll] = useState(false);
  const list = home.branches.filter((b) => branchFits(b, only));
  const shown = all || fixed ? list : list.slice(0, 8);
  const many = new Set(home.branches.map((b) => b.project)).size > 1;
  if (!list.length) {
    return (
      <div className="home-clear">
        <span className="home-clear-mark">✓</span>
        {home.branches.length ? 'None in this state.' : 'No open branches in your projects.'}
      </div>
    );
  }
  return (
    <>
      <div className="hb-list">
        {shown.map((b) => (
          <button key={`${b.projectId}:${b.name}`} className="hb-row" onClick={() => open(b.projectId, 'work', b.name)} title={`Open ${b.name} in ${b.project}`}>
            <span className="hb-main">
              <span className="hb-top">
                <BranchName name={b.name} />
                {many && <span className="tag">{b.project}</span>}
              </span>
              {b.feature && <span className="hb-feature muted">{b.feature}</span>}
            </span>
            <span className="hb-side">
              <StateBadge workingSeenAt={b.workingSeenAt} state={b.state} evidence={b.evidence} />
              <span className="hb-meta muted">
                {b.tools.map((t) => (
                  <span key={t} className="dot" title={toolLabel(t)} style={{ background: toolColor(t) }} />
                ))}
                {b.ahead !== undefined && (
                  <span className="ab" title={`${b.ahead} commits not in base · ${b.behind ?? 0} on base not here`}>
                    <span className="a">+{b.ahead}</span> <span className="b">−{b.behind ?? 0}</span>
                  </span>
                )}
                {b.dirty > 0 && <span title="Uncommitted files">{b.dirty} uncommitted</span>}
                <span>{ago(b.lastActivityAt)}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
      {!fixed && list.length > 8 && (
        <button className="btn ghost small home-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </>
  );
}

const EVENT: Record<HomeEvent['kind'], { label: string; tone: string }> = {
  asked: { label: 'asked you', tone: 'accent' },
  possible: { label: 'possible question', tone: '' },
  approval: { label: 'approval requested', tone: 'accent' },
  answered: { label: 'reply recorded', tone: '' },
  sent: { label: 'reply sent', tone: 'ok' },
  'approval-handled': { label: 'prompt closed', tone: '' },
  queued: { label: 'message queued', tone: '' },
  delivered: { label: 'message delivered', tone: 'ok' },
  resumed: { label: 'working again', tone: 'ok' },
  unblocked: { label: 'unblocked', tone: 'ok' },
  merged: { label: 'merged', tone: 'ok' },
  'feature-done': { label: 'feature done', tone: 'ok' },
  finished: { label: 'turn finished', tone: '' },
  stopped: { label: 'stopped', tone: 'warn' },
  message: { label: 'message', tone: '' },
};

type TimeOnly = 'all' | 'agents' | 'messages';
const timeFits = (e: HomeEvent, only: TimeOnly) => only === 'all' || (only === 'messages' ? e.kind === 'message' : e.kind !== 'message');

function TimelineFilter({ home, only, setOnly }: { home: HomeView; only: TimeOnly; setOnly: (o: TimeOnly) => void }) {
  const options: [TimeOnly, string][] = [['all','All events'], ['agents','Agents'], ['messages','Messages']];
  const choices = options.filter(([key]) => key === only || home.timeline.some(e => timeFits(e,key)));
  return choices.length > 2 || only !== 'all' ? <select className="field small" aria-label="Show on the timeline" value={only}
    onChange={e => setOnly(e.target.value as TimeOnly)}>
    {choices.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select> : null;
}

function dayLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/** The last week across projects and sources, by day: what agents asked and did, and what came in. */
function Timeline({ home, only, open, openThread, fixed }: Pick<HomeActions,'open' | 'openThread'> & { home: HomeView; only: TimeOnly; fixed: boolean }) {
  const [all, setAll] = useState(false);
  const [shared, setShared] = useState<string>();
  const list = home.timeline.filter((e) => timeFits(e, only));
  const shown = all || fixed ? list : list.slice(0, 25);
  if (!list.length) {
    return (
      <div className="home-clear">
        {home.timeline.length
          ? 'Nothing of this kind in the last week.'
          : 'Nothing in the last week yet. Agents’ questions, answers and merges show here as they happen, and messages once you follow Slack, email or Jira.'}
      </div>
    );
  }
  const days: [string, HomeEvent[]][] = [];
  for (const e of shown) {
    const d = dayLabel(e.at);
    if (days[days.length - 1]?.[0] !== d) days.push([d, []]);
    days[days.length - 1][1].push(e);
  }
  const many = new Set(home.timeline.map((e) => e.projectId)).size > 1;
  return (
    <>
      {shared && <SharedMessage project={EVERYWHERE} message={shared} close={() => setShared(undefined)} />}
      <div className="tl">
        {days.map(([d, events]) => (
          <div key={d} className="tl-day">
            <div className="tl-date">{d}</div>
            {events.map((e, i) => {
              const k = EVENT[e.kind] ?? EVENT.finished;
              const destination = e.kind === 'merged' ? 'health' : e.kind === 'feature-done' ? 'plan' : 'chats';
              const go = () => {
                if (e.threadId) return openThread(e.threadId);
                if (e.kind !== 'message') return open(e.projectId, destination);
                if (e.projectId === EVERYWHERE) return setShared(e.messageId);
                readMessage(e.projectId, e.url, () => open(e.projectId, 'inbox', undefined, e.messageId));
              };
              return (
                <button key={`${e.at}:${i}`} className="tl-row" onClick={go} title={e.kind === 'message' || e.threadId ? 'Open the thread' : `Open ${e.project} · ${destination === 'health' ? 'Health' : destination === 'plan' ? 'Plan' : 'Threads'}`}>
                  <span className="tl-time num">{new Date(e.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                  <span className={`tl-kind ${e.kind === 'message' && e.ask ? 'accent' : k.tone}`}>
                    <span className="dot" />
                    {e.kind === 'message' ? (e.ask ? 'waiting on you' : 'message') : k.label}
                  </span>
                  <span className="tl-text">{e.text}</span>
                  <span className="tl-meta muted">
                    {e.tool && <span className="dot" title={toolLabel(e.tool)} style={{ background: toolColor(e.tool) }} />}
                    {e.where && <span>{e.where}</span>}
                    {e.from && <span>{e.from}</span>}
                    {e.branch && <BranchName name={e.branch} />}
                    {many && e.project && <span className="tag">{e.project}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {!fixed && list.length > 25 && (
        <button className="btn ghost small home-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </>
  );
}

/** A section fed by one followed source; before one is picked, it sets one up. */
function SourceBody({
  s,
  home,
  open,
  openThread,
  done,
  notify,
  set,
  fixed,
  autoOpen,
}: {
  s: HomeSection;
  home: HomeView;
  open: Open;
  openThread: (id: string) => void;
  done: (p: string, i: string) => void;
  notify: Notify;
  set: (patch: Partial<HomeSection>) => void;
  fixed: boolean;
  autoOpen: boolean;
}) {
  const [all, setAll] = useState(false);
  const [reading,read]=useState<string>();
  const [editor,edit] = useState<FollowView>();
  const src = sectionSource(s, home);
  if (!src) return <SourceSetup s={s} home={home} notify={notify} set={set} autoOpen={autoOpen} />;
  const start = editor?.sources.find(source=>source.id===src.id);
  if (editor && start) return <SourceForm project={EVERYWHERE_PROJECT} view={editor} setView={edit}
    start={start} close={()=>edit(undefined)} notify={notify}/>;
  const manage = src.projectId===EVERYWHERE
    ? <button className="home-show" onClick={()=>api.follow(EVERYWHERE).then(view=>{
        if (view.sources.some(source=>source.id===src.id)) edit(view);
        else notify('This view is no longer available.');
      },()=>notify('Couldn’t load this shared view. Try again.'))}>Edit view</button>
    : <button className="home-show" onClick={()=>open(src.projectId,'inbox',undefined,undefined,src.id)}>Open in Inbox</button>;
  const mark = sourceMark(src);
  const conversation = mark==='gmail'||mark==='outlook'||mark==='slack'||src.purpose==='email';
  const seen = new Set<string>();
  const list = home.needs.filter(x=>x.type==='message' && x.projectId===src.projectId && x.sourceId===src.id)
    .sort((a,b)=>b.at-a.at)
    .filter(x=>{if (seen.has(x.id)) return false; seen.add(x.id); return true;})
    .filter(x=>s.only!=='ask'||x.ask);
  const shown = all || fixed ? list : list.slice(0,FIRST);
  const {running,error,refreshNeeded,coverage} = src.status;
  const {state:freshness,lastSuccessAt:success} = sourceFreshness(src);
  const state = running ? 'Checking…' : error ? 'Check failed' : refreshNeeded ? 'Filters changed'
    : freshness==='stale' ? 'Refresh due' : !src.enabled && !src.manual ? 'Paused' : !success ? 'Awaiting first check' : '';
  const host = src.kind==='codex'?'Codex':src.kind==='slack'?'Direct':'Claude';
  const range = src.lookbackDays===1?'24 hours':n(src.lookbackDays,'day');
  const filtering = s.only==='ask'||(src.kind==='claude' && /waiting on my reply|need my reply/i.test(src.watch??''));
  const details = [src.watch,coverage,src.manual?'Updates on demand':src.enabled?'Checks every '+src.everyMin+' minutes':undefined,error].filter(Boolean);
  return (
    <>
      <div className="home-source-status">
        {state && <span role="status" className={error || refreshNeeded ? 'home-hint':''}>{state}</span>}
        <span>{[src.project,host,filtering?'Waiting only':conversation?range:undefined,
          success && (error||refreshNeeded?'Saved ':'Checked ')+since(success)].filter(Boolean).join(' · ')}</span>
        {!!details.length && <details>
          <summary>{error?'Why?':'Details'}</summary>
          {!!list.length && manage}
          {details.map((line,i)=><p key={i}>{line}</p>)}
        </details>}
      </div>
      {reading && <SharedMessage project={EVERYWHERE} message={reading} close={()=>read(undefined)}/>}
      {shown.length ? (src.binding?.scope.service==='jira' && shown.every(x=>x.jira) ?
        <div className="jira-home">
          {groupedRows(shown.map(x=>({...x,sourceId:src.id,kind:'new' as const})),item=>
            <button className="reader-select" key={item.id} onClick={()=>item.projectId===EVERYWHERE ? read(item.id) : open(item.projectId,'inbox',undefined,item.id)}>
              <IssueLine item={item}/>
            </button>
          )}
        </div> :
        conversation ? <div className="home-conversations">
          {shown.map(x=><HomeRow key={x.id} x={x} pinned source={src} open={open} openThread={openThread} done={done}/>)}
        </div> : <div className="needs">
          {shown.map(x=><Need key={x.id} x={x} open={open} openThread={openThread} done={done}/>)}
        </div>
      ) : !running && !error && !refreshNeeded && success ? (
        <div className="home-quiet">
          {filtering ? 'No open requests in this view.' : conversation ? 'No open conversations matched the last check.' : 'No open results in this view.'}
        </div>
      ) : null}
      {!list.length && !running && manage}
      {!fixed && list.length > FIRST && (
        <button className="home-show" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </>
  );
}

function SourceSetup({ s, home, notify, set, autoOpen }: { s: HomeSection; home: HomeView; notify: Notify; set: (patch: Partial<HomeSection>) => void; autoOpen: boolean }) {
  const preset = SOURCE_PRESETS[s.preset ?? 'custom'] ?? SOURCE_PRESETS.custom;
  const [view, setView] = useState<FollowView>();
  // Just added: straight to the form, unless a source you already follow fits.
  const [form, setForm] = useState(() => autoOpen && !home.sources.some((x) => preset.fits(x)) && !preset.needs);
  const [connect, setConnect] = useState(false);
  const [err, setErr] = useState<string>();
  useEffect(() => {
    api.follow(EVERYWHERE).then(setView, (e: Error) => setErr(e.message));
  }, []);
  const fits = home.sources.filter((x) => preset.fits(x));
  const others = s.preset === 'custom' ? home.sources : [];
  const use = (x: HomeSource) => set({ sourceId: x.id, projectId: x.projectId });
  if (!view) return err ? <div className="tracker-result bad">{err}</div> : <Spinner />;
  if (connect) {
    return (
      <ConnectPanel
        project={EVERYWHERE_PROJECT}
        view={view}
        setView={setView}
        notify={notify}
        close={() => setConnect(false)}
      />
    );
  }
  if (form) {
    return (
      <SourceForm
        project={EVERYWHERE_PROJECT}
        view={view}
        setView={setView}
        preset={preset.source.kind ? preset.source : undefined}
        heading={preset.title}
        close={() => setForm(false)}
        notify={notify}
        saved={(x) => set({ sourceId: x.id, projectId: EVERYWHERE, ...(x.kind!=='slack' || x.slackMode!=='mentions' ? {only:'all',preset:undefined} : {}) })}
      />
    );
  }
  return (
    <div className="hs-setup">
      <div className="muted">{preset.blurb}</div>
      {s.sourceId && <div className="tracker-result bad">The source this showed is no longer followed.</div>}
      {preset.needs && <div className="tf-help">Choose a compatible account and preview the read before saving.</div>}
      <div className="gs-act">
        {[...fits, ...others].slice(0, 4).map((x) => (
          <button key={x.projectId+":"+x.id} className="btn small" onClick={() => use(x)}>
            Show {x.label}
            {x.project ? ` · ${x.project}` : ''}
          </button>
        ))}
        <button className={`btn small${fits.length ? ' ghost' : ' primary'}`} onClick={() => setForm(true)}>
          {fits.length ? 'Set up another' : 'Set it up'}
        </button>
      </div>
    </div>
  );
}

// ---- Customizing: add, remove, move, resize ----

function AddPanel({ sections, home, add, apply, close }: { sections: HomeSection[]; home: HomeView; add: (s: Omit<HomeSection, 'id'>) => void; apply: (s: HomeSection[]) => void; close: () => void }) {
  const has = new Set(sections.map((s) => s.type));
  const followed = home.sources.filter(x=>!sections.some(s=>s.sourceId===x.id && (!s.projectId || s.projectId===x.projectId)));
  const groups = [...new Set(CATALOG.map((c) => c.group))];
  return (
    <div className="card home-add">
      <div className="ff-head">
        <div className="card-title" style={{ margin: 0 }}>
          Add a section
        </div>
        <span className="spacer" />
        <button className="btn ghost small" onClick={close} aria-label="Close">
          ✕
        </button>
      </div>
      {groups.map((g) => (
        <div key={g} className="ha-group">
          <div className="ha-label">{g}</div>
          <div className="ha-items">
            {CATALOG.filter((c) => c.group === g).map((c) => {
              const added = ONCE.has(c.key) && has.has(c.key as HomeSection['type']);
              return (
                <button key={c.key} className="ha-item" disabled={added} onClick={() => add(c.make())}>
                  <span className="ha-name">
                    {Object.hasOwn(SOURCE_PRESETS, c.key) && <BrandMark name={c.key.startsWith('slack-') ? 'slack' : c.key}/>}
                    {c.label}
                    {added && <span className="muted"> · on Home</span>}
                  </span>
                  <span className="muted">{c.note}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {followed.length > 0 && (
        <div className="ha-group">
          <div className="ha-label">Sources you already follow</div>
          <div className="ha-items">
            {followed.map((x) => (
              <button key={x.projectId+":"+x.id} className="ha-item" onClick={() => add({ type: 'source', projectId: x.projectId, sourceId: x.id, only: 'all', cols: 6 })}>
                <span className="ha-name"><BrandMark name={sourceMark(x)}/>{x.label}</span>
                <span className="muted">
                  {x.kind === 'codex' ? 'Codex' : x.kind === 'slack' ? 'Direct Slack' : 'Claude Code'} · {x.project || 'All projects'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="ha-group">
        <div className="ha-label">Or start from a layout</div>
        <div className="ha-items">
          {LAYOUTS.map((l) => (
            <button
              key={l.key}
              className="ha-item"
              onClick={() =>
                window.confirm(`Apply the “${l.label}” layout? Your saved widgets will follow its sections.`) &&
                apply(
                  l.sections.map((x) => {
                    // A Slack section links to the mentions source you already follow, if there is one.
                    const fit = x.type === 'source' && x.preset ? home.sources.find((y) => SOURCE_PRESETS[x.preset!]?.fits(y)) : undefined;
                    return { ...x, id: ONCE.has(x.type) ? x.type : newId(x.type), ...(fit ? { sourceId: fit.id, projectId: fit.projectId } : {}) };
                  }),
                )
              }
            >
              <span className="ha-name">{l.label}</span>
              <span className="muted">{l.note}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

/** Shown until you dismiss it: what Home can hold, with one-click adds. */
function Starter({ sections, add, more, dismiss }: { sections: HomeSection[]; add: (key: string) => void; more: () => void; dismiss: () => void }) {
  const has = (k: string) => sections.some((s) => s.type === k || s.preset === k);
  const picks: [string, string][] = [
    ['slack-waiting', 'Direct Slack replies'],
    ['gmail', 'Gmail'],
    ['outlook', 'Outlook'],
    ['jira', 'Jira'],
    ['drive', 'Google Drive'],
    ['branches', 'Code branches'],
    ['timeline', 'Timeline'],
  ];
  return (
    <div className="home-start">
      <div className="hst-text">
        <div className="hst-title">Add to Home</div>
        <div className="hst-picks">
          {picks.filter(([k]) => !has(k)).map(([k, label]) => (
            <button key={k} className="btn small" onClick={() => add(k)}>
              <BrandMark name={k.startsWith('slack-') ? 'slack' : k} fallback="plus" size={14}/> {label}
            </button>
          ))}
          <button className="btn small ghost" onClick={more}>
            All sections…
          </button>
        </div>
      </div>
      <button className="btn ghost small" onClick={dismiss} title="Hide suggestions" aria-label="Hide section suggestions">
        <Icon name="close" />
      </button>
    </div>
  );
}

const SETUP_KEY = 'nethos-setup';
const INTRO_KEY = 'nethos-home-intro';
const remembered = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

/** A saved view keeps its project and selected provider. */
export async function addToHome(sourceId:string,projectId:string):Promise<void> {
  const [layout,view] = await Promise.all([api.homeLayout(),api.follow(projectId)]);
  if (!view.sources.some(s=>s.id===sourceId)) throw new Error('That source was removed. Choose a saved view again.');
  const there = layout.sections.find(s=>s.type==='source' && s.sourceId===sourceId && s.projectId===projectId);
  const id = there?.id ?? newId('source');
  if (!there) await api.saveHomeLayout({sections:[...layout.sections,{id,type:'source',sourceId,projectId,only:'all',cols:6}]});
  try { sessionStorage.setItem(SETUP_KEY,id); } catch { /* optional scroll hint */ }
}

const WIDTHS: [number, string][] = [
  [4, '⅓'],
  [6, '½'],
  [8, '⅔'],
  [12, 'Full'],
];


function sectionSource(s: HomeSection, home: HomeView) {
  return s.sourceId ? home.sources.find(x => x.id === s.sourceId && (!s.projectId || x.projectId === s.projectId)) : undefined;
}

function sectionTitle(s: HomeSection, src?: HomeSource): string {
  if (s.type === 'widget') return s.title ?? 'Widget';
  if (s.title) return s.title;
  if (s.type === 'numbers') return 'Activity';
  if (s.type === 'needs') return 'Needs you';
  if (s.type === 'projects') return 'Projects';
  if (s.type === 'branches') return 'Code branches';
  if (s.type === 'timeline') return 'Timeline';
  const preset = s.preset ? SOURCE_PRESETS[s.preset] : undefined;
  if (preset && preset.source.slackMode) return preset.title;
  return src ? `${src.label}${s.only === 'ask' ? ': waiting on you' : ''}` : (preset?.title ?? 'Source');
}

export function HomeView({
  home,
  folderAccess,
  since,
  error,
  retry,
  open,
  done,
  notify,
  explore,
  openSettings,
  editRequest, previewJob, clearPreview,
  openThread,
}: {
  home?: HomeView;
  folderAccess?: ReactNode;
  since?: number;
  error?: string;
  retry: () => void;
  open: Open;
  done: (projectId: string, itemId: string) => void;
  notify: Notify;
  explore: () => void;
  openSettings: () => void;
  /** Bumped from Settings to start customizing. */
  editRequest?: number; previewJob?:DesignJob; clearPreview?:()=>void;
  openThread: (id: string) => void;
}) {
  const [layout, setLayout] = useState<HomeLayout>();
  const { wv, restoredId, setRestoredId, shown, setShown, asTable, setAsTable, refreshing, loadWidgets, refreshWidget } = useWidgets('', notify);
  const [maker, setMaker] = useState<{ result?: WidgetResult; ask?: string; job?:DesignJob }>();
  useEffect(() => {if (previewJob && wv) {setMaker({job:previewJob,result:wv.widgets.find(w => w.spec.id === previewJob.expected?.id)});clearPreview?.();}},[previewJob,wv]);
  const [editing, setEditing] = useState(false);
  const [intro, setIntro] = useState(() => remembered(INTRO_KEY) !== 'seen');
  const [historyOpen, showHistory] = useState(false);
  const [timeOnly, setTimeOnly] = useState<TimeOnly>('all');
  // A section just added that should open its setup form.
  const [setupId, setSetupId] = useState<string | undefined>(() => {
    try {
      const id = sessionStorage.getItem(SETUP_KEY) ?? undefined;
      sessionStorage.removeItem(SETUP_KEY);
      return id;
    } catch {
      return undefined;
    }
  });
  const [adding, setAdding] = useState(false);
  const [only, setOnly] = useState<Filter>();
  const [activity, setActivity] = useState<Filter>();
  const [ask, setAsk] = useState<boolean>();
  const [peek, setPeek] = useState(false);
  const askBox = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (ask && !editing) {
      askBox.current?.scrollIntoView({block:'nearest'});
      askBox.current?.querySelector('textarea')?.focus();
    }
  },[ask,editing]);
  const [branchOnly, setBranchOnly] = useState<BranchOnly>('all');
  const [drag, setDrag] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; before: boolean }>();
  const gridRef = useRef<HTMLDivElement>(null);
  const needsRef = useRef<HTMLElement | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const layoutRevision = useRef(0);

  const widgetMembership = wv?.widgets.map(w => w.spec.id).sort().join('|');
  useEffect(() => {
    let active = true;
    const revision = layoutRevision.current;
    api.homeLayout().then(next => {
      if (active && revision === layoutRevision.current) setLayout(next);
    }, () => { if (active) setLayout(prev => prev ?? DEFAULT_LAYOUT); });
    return () => { active = false; };
  }, [widgetMembership]);
  useEffect(() => {
    // A request from Settings just now, not one left over from earlier.
    if (editRequest && Date.now() - editRequest < 3000) setEditing(true);
  }, [editRequest]);
  useEffect(() => {
    if (layout && setupId) setTimeout(() => document.getElementById(`hsec-${setupId}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' }), 80);
  }, [!!layout]);

  const save = (next: HomeLayout) => {
    clearTimeout(saveTimer.current);
    const revision = ++layoutRevision.current;
    saveTimer.current = setTimeout(() => {
      api.saveHomeLayout(next).then(confirmed => {
        if (layoutRevision.current === revision) setLayout(confirmed);
      }, (e: Error) => notify(`Couldn’t save your layout: ${e.message}`));
    }, 350);
  };
  const apply = (fn: (list: HomeSection[]) => HomeSection[]) =>
    setLayout((prev) => {
      const next = { sections: fn(prev?.sections ?? DEFAULT_LAYOUT.sections) };
      save(next);
      return next;
    });
  const change = (id: string, patch: Partial<HomeSection>) => apply((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const remove = async (id: string) => {
    const section = layout?.sections.find(x => x.id === id);
    if (section?.type === 'widget' && section.widgetId) {
      try {
        await api.widgetRemove(section.widgetId, shown[section.widgetId]?.spec);
        notify('Moved to Removed widgets. You can restore it from Ask for a widget.');
      }
      catch (e) { notify((e as Error).message); return; }
    }
    apply(list => list.filter(x => x.id !== id));
  };
  /** A widget just made or changed: show it, and give a new one a section. */
  const widgetSaved = (r: WidgetResult, isNew: boolean) => {
    setShown((prev) => ({ ...prev, [r.spec.id]: r }));
    loadWidgets(r.spec.id);
    if (!isNew) return apply((list) => list.map((x) => (x.widgetId === r.spec.id ? { ...x, title: r.spec.title } : x)));
    const id = newId('widget');
    const cols = r.spec.kind === 'brief' ? 6 : (wv?.metrics.find((m) => m.id === r.spec.metric)?.defaults.cols ?? 6);
    const sec: HomeSection = { id, type: 'widget', widgetId: r.spec.id, title: r.spec.title, cols: r.data?.kind === 'stat' ? 3 : cols };
    apply((list) => {
      if (list.some((section) => section.widgetId === r.spec.id)) return list;
      return [...list, sec];
    });
    setAdding(false);
    setTimeout(() => gridRef.current?.querySelector(`[data-home-widget="${CSS.escape(r.spec.id)}"]`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' }), 80);
  };
  const add = (s: Omit<HomeSection, 'id'>) => {
    const fit = s.type === 'source' && s.preset && !s.sourceId ? home?.sources.find((y) => SOURCE_PRESETS[s.preset!]?.fits(y)) : undefined;
    const id = ONCE.has(s.type) ? s.type : newId(s.type);
    apply((list) => [...list, { ...s, id, ...(fit ? { sourceId: fit.id, projectId: fit.projectId } : {}) }]);
    if (s.type === 'source' && !fit) setSetupId(id);
    setAdding(false);
    setTimeout(() => document.getElementById(`hsec-${id}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' }), 50);
  };
  const addKey = (key: string) => {
    const c = CATALOG.find((x) => x.key === key);
    if (c) add(c.make());
  };
  const dismissIntro = () => {
    setIntro(false);
    try {
      localStorage.setItem(INTRO_KEY, 'seen');
    } catch {
      /* storage blocked */
    }
  };
  const move = (from: string, to: string, before: boolean) =>
    apply((list) => {
      const it = list.find((x) => x.id === from);
      if (!it || from === to) return list;
      const rest = list.filter((x) => x.id !== from);
      const at = rest.findIndex((x) => x.id === to);
      rest.splice(before ? at : at + 1, 0, it);
      return rest;
    });
  const step = (id: string, by: -1 | 1) =>
    apply((list) => {
      const i = list.findIndex((x) => x.id === id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  /** Drag a section's right edge to change its width (snapping to twelfths), or its bottom edge for its height. */
  const resize = (e: ReactPointerEvent, id: string, axis: 'x' | 'y') => {
    e.preventDefault();
    const sec = (e.currentTarget as HTMLElement).closest('section');
    const grid = gridRef.current;
    if (!sec || !grid) return;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 20;
    const col = (grid.getBoundingClientRect().width - gap * 11) / 12;
    const r = sec.getBoundingClientRect();
    let last: number | undefined;
    const onMove = (ev: PointerEvent) => {
      const v = axis === 'x' ? Math.min(12, Math.max(3, Math.round((ev.clientX - r.left + gap) / (col + gap)))) : Math.min(1400, Math.max(140, Math.round((ev.clientY - r.top) / 10) * 10));
      if (v === last) return;
      last = v;
      change(id, axis === 'x' ? { cols: v } : { height: v });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('home-resizing', 'rx', 'ry');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.classList.add('home-resizing', axis === 'x' ? 'rx' : 'ry');
  };

  const over = (e: DragEvent, id: string) => {
    if (!drag || drag === id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const wide = r.width > (gridRef.current?.getBoundingClientRect().width ?? 0) * 0.7;
    const before = wide ? e.clientY < r.top + r.height / 2 : e.clientX < r.left + r.width / 2;
    if (drop?.id !== id || drop.before !== before) setDrop({ id, before });
  };

  const header = (actions?: ReactNode) => (
    <div className="header drag home-toolbar">
      <h1 tabIndex={-1}>Home</h1>
      <span className="home-today">{new Date().toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}</span>
      <span className="spacer" />
      <div className="home-hero-acts no-drag">
        {(editing||!home?.projects.length) && <button className="btn small ghost" onClick={explore}>Explore sample workspace</button>}
        {actions}
        <ViewHelp tab="home" project="All projects" />
      </div>
    </div>
  );

  if (!home || !layout) {
    return <>{header()}{folderAccess}<div className="content home-content">{error ? (
      <div className="empty">
        Couldn’t gather your projects: {error}{' '}
        <button className="btn small" onClick={retry}>
          Try again
        </button>
      </div>
    ) : (
      <div className="empty">
        <span className="workspace-loading" role="status"><GuideBot working/> Gathering projects…</span>
      </div>
    )}</div></>;
  }

  const full = home;
  const incomplete = !!(error || full.threadCoverage || full.trouble?.length);
  const inboxGap = full.projects.some(p=>p.followErrors) ||
    full.sources.some(s=>s.status.error || s.status.refreshNeeded || sourceFreshness(s).state==='stale');
  // A thread two sources found shows once in the merged list; a source's own section still lists it.
  home = { ...full, needs: full.needs.filter((x) => !x.also) };
  const sections = layout.sections;
  const waiting = home.needs.filter((x) => x.ask).length;
  const hasNeeds = sections.some(s=>s.type==='needs');
  const hasActivity = sections.some(s=>s.type==='numbers');
  const show = (o:Filter) => {
    setOnly(o);
    const section = needsRef.current;
    if (!section) return;
    section.focus({preventScroll: true});
    section.querySelector('.hsec-body')?.scrollTo(0, 0);
    section.scrollIntoView({behavior: scrollBehavior(), block: 'start'});
  };

  const grip = (id: string) => ({
    draggable: true,
    'aria-hidden': true,
    onDragStart: (e: DragEvent) => {
      setDrag(id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
      const sec = (e.currentTarget as HTMLElement).closest('section');
      if (sec) e.dataTransfer.setDragImage(sec, 24, 14);
    },
    onDragEnd: () => {
      setDrag(undefined);
      setDrop(undefined);
    },
  });

  const render = (s: HomeSection, i: number) => {
    if(!editing && s.type==='timeline' && !home.timeline.length && sections.length>1)return null;
    const canFold = s.type === 'timeline' && i > 0 && hasActivity && !editing;
    const folded = canFold && !historyOpen;
    const fixed = !!s.height && !folded;
    let head: ReactNode = null;
    let body: ReactNode;
    const actions = {home,open,openThread,done,fixed};
    if (s.type === 'numbers') body = <Activity {...actions} incomplete={incomplete || inboxGap} only={activity} select={setActivity} link={hasNeeds ? show : undefined}/>;
    else if (s.type === 'needs') body = <Activity {...actions} incomplete={incomplete || inboxGap} only={only} select={setOnly} requestsOnly/>;
    else if (s.type === 'projects') body = <Projects home={home} open={open} openThread={openThread} compact={hasActivity && i>0 && !editing}/>;
    else if (s.type === 'branches') {
      head = home.branches.length > 0 && <BranchesFilter home={home} only={branchOnly} setOnly={setBranchOnly} />;
      body = <Branches home={home} only={branchOnly} open={open} fixed={fixed} />;
    } else if (s.type === 'timeline') {
      head = home.timeline.length > 0 && <TimelineFilter home={home} only={timeOnly} setOnly={setTimeOnly} />;
      body = <Timeline home={home} only={timeOnly} open={open} openThread={openThread} fixed={fixed} />;
    } else if (s.type === 'widget') {
      const r = s.widgetId ? shown[s.widgetId] : undefined;
      body = r ? (
        <WidgetCard home onReveal={restoredId === r.spec.id ? () => setRestoredId(undefined) : undefined} nav={{project:open,thread:openThread}}
          r={r}
          scope={r.spec.projects?.length ? r.spec.projects.map(id => full.projects.find(p => p.id === id)?.name ?? 'Unavailable project').join(', ') : 'All projects'}
          asTable={asTable[r.spec.id]}
          refreshing={refreshing === r.spec.id}
          toggleTable={() => setAsTable((p) => ({ ...p, [r.spec.id]: !p[r.spec.id] }))}
          refresh={() => refreshWidget(r)}
          edit={() => setMaker({ result: r })}
          notify={notify}
        />
      ) : wv ? (
        <div className="empty small">This widget is gone. Remove the section in Customize.</div>
      ) : (
        <div className="empty small">
          <Spinner />
        </div>
      );
    } else {
      const src = sectionSource(s, home);
      head = src && (
        <button
          className="btn ghost small"
          disabled={src.status.running}
          onClick={() => api.followDo(src.projectId, 'check', { id: src.id }).then(() => notify(`Checking ${src.label}`), (e: Error) => notify(e.message))}
        >
          {src.status.running ? <Spinner /> : 'Check now'}
        </button>
      );
      body = <SourceBody s={s} home={full} open={open} openThread={openThread} done={done} notify={notify} set={(patch) => change(s.id, patch)} fixed={fixed} autoOpen={setupId === s.id} />;
    }
    const source = s.type === 'source' ? sectionSource(s, home) : undefined;
    const title = (s.type === 'widget' && s.widgetId && shown[s.widgetId]?.spec.title) || sectionTitle(s, source);
    const dropCls = drop?.id === s.id ? (drop.before ? ' drop-before' : ' drop-after') : '';
    return (
      <section
        key={s.widgetId ? 'saved:'+s.widgetId : s.id}
        id={`hsec-${s.id}`}
        tabIndex={s.type === 'needs' ? -1 : undefined}
        data-home-widget={s.widgetId}
        data-snapshot-root={s.type === 'widget' ? '' : undefined}
        ref={
          s.type === 'needs'
            ? (el) => {
                needsRef.current = el;
              }
            : undefined
        }
        className={`hsec hsec-${s.type}${editing ? ' editing' : ''}${fixed ? ' fixed' : ''}${drag === s.id ? ' dragging' : ''}${dropCls}`}
        style={{ gridColumn: `span ${s.cols}`, height: folded ? undefined : s.height }}
        onDragOver={(e) => over(e, s.id)}
        onDrop={(e) => {
          if (!drag) return;
          e.preventDefault();
          if (drop) move(drag, drop.id, drop.before);
          setDrag(undefined);
          setDrop(undefined);
        }}
        aria-label={title}
      >
        {!editing && (
          <span className="hsec-grip hover" {...grip(s.id)} title="Drag to move this section">
            ⠿
          </span>
        )}
        {editing && (
          <div className="hsec-bar">
            <span className="hsec-grip" {...grip(s.id)} title="Drag to move">
              ⠿
            </span>
            <span className="hsec-name">{title}</span>
            <span className="spacer" />
            <div className="seg small" role="group" aria-label={`Width of ${title}`}>
              {WIDTHS.map(([c, label]) => (
                <button key={c} className={s.cols === c ? 'sel' : ''} aria-pressed={s.cols === c} onClick={() => change(s.id, { cols: c })} title={`${c} of 12 columns`}>
                  {label}
                </button>
              ))}
            </div>
            {s.height ? (
              <button className="btn ghost small" onClick={() => change(s.id, { height: undefined })} title="As tall as its content">
                Auto height
              </button>
            ) : null}
            <button className="btn ghost small" disabled={i === 0} onClick={() => step(s.id, -1)} aria-label={`Move ${title} earlier`}>
              ↑
            </button>
            <button className="btn ghost small" disabled={i === sections.length - 1} onClick={() => step(s.id, 1)} aria-label={`Move ${title} later`}>
              ↓
            </button>
            <button className="btn ghost small" onClick={() => remove(s.id)} aria-label={`Remove ${title}`} title="Remove from Home">
              ✕
            </button>
          </div>
        )}
        {s.type !== 'numbers' && s.type !== 'needs' && (s.type !== 'widget' || !shown[s.widgetId!]) && (!editing || head) && (
          <div className="home-sec">
            {/* In customize mode the bar above names it. */}
            {canFold ? <button className="link-quiet home-history" aria-expanded={historyOpen} onClick={() => showHistory(!historyOpen)}>
              <Icon name={historyOpen ? 'chevronDown' : 'chevronRight'} size={14}/>{title}
              <span className="muted">{home.timeline.length} {home.timeline.length === 1 ? 'event' : 'events'}</span>
            </button> : <span className="home-sec-title" tabIndex={s.type==='projects' ? -1 : undefined}>{!editing && <>{source && <BrandMark name={sourceMark(source)}/>}{title}</>}</span>}
            {!folded && head}
          </div>
        )}
        {!folded && <div className="hsec-body" data-snapshot-content={s.type === 'widget' ? '' : undefined}>{body}</div>}
        {/* Shown on hover, and always while customizing. */}
        <div className="hsec-rx" onPointerDown={(e) => resize(e, s.id, 'x')} title="Drag to change the width" />
        {!folded && <div className="hsec-ry" onPointerDown={(e) => resize(e, s.id, 'y')} onDoubleClick={() => change(s.id, { height: undefined })} title="Drag to change the height; double-click for auto" />}
      </section>
    );
  };

  return <>
    {header(<>
      {!editing && !!home.projects.length && <RunLoop openThread={openThread} />}
      {!editing && <button className="btn ghost small" aria-label="Ask across projects" title="Ask across projects" aria-expanded={!!ask} onClick={()=>setAsk(!ask)}>
        <Icon name="message" size={15}/> <span>Ask<span className="home-long"> across projects</span></span>
      </button>}
      <button data-guide="widgets" aria-label="Ask for a widget" className="btn ghost small" onClick={() => setMaker({})} title="Describe a number, chart, list or brief you want on Home, and it is made for you">
        <Icon name="layers" size={15} /><span className="home-long">Ask for a widget</span><span className="home-short">Widget</span>
      </button>
      {editing && <button className="btn small" onClick={() => setAdding(!adding)} aria-expanded={adding} title="Add Slack, email, Jira, Drive, code branches or a timeline">
        <Icon name="plus" size={15} /> Add section
      </button>}
      <button
        className={`btn small${editing ? ' primary' : ''}`}
        onClick={() => {
          setEditing(!editing);
          setAdding(false);
        }}
        aria-pressed={editing}
        title="Add, move, resize or remove sections"
      >
        <Icon name={editing ? 'check' : 'sliders'} size={15} /> {editing ? 'Done' : 'Customize'}
      </button>
    </>)}
    {folderAccess}
    <div className="content home-content">
      <div className={`home${editing ? ' customizing' : ''}`}>
        <div className="home-intro">
          {error ? <div role="status" className="home-notice">
            <span>Home couldn’t refresh. Showing results from {new Date(home.generatedAt).toLocaleString()}.</span>
            <button onClick={retry}>Retry</button>
          </div> : (home.threadCoverage || home.trouble?.length>0) && <div role="status" className="home-notice">
            <Icon name="activity" size={14}/>
            <span>{home.trouble?.join(' ') || (home.threadCoverage==='off' ? 'Agent scanning is off.' : 'Agent activity is unavailable.')}</span>
            <button onClick={openSettings}>Review sources</button>
          </div>}
          {!editing && !!home.projects.length && <SinceStrip home projects={home.projects.map(p=>p.id)} since={since}
            requests={error || home.threadCoverage ? undefined : home}
            incomplete={incomplete} inboxGap={inboxGap} retry={retry}
            stamp={String(home.generatedAt)} openThread={openThread} open={open} />}
          {!editing && !hasNeeds && !hasActivity && waiting>0 && <>
            <button className="home-show" aria-expanded={peek} onClick={()=>setPeek(!peek)}>
              {waiting} waiting on you <Icon name={peek?'chevronDown':'chevronRight'} size={14}/>
            </button>
            {peek && <Activity home={home} open={open} openThread={openThread} done={done} fixed={false} only={only} select={setOnly} requestsOnly/>}
          </>}
          <div ref={askBox} hidden={!ask || editing}>
            {ask!==undefined && <AskAll openThread={openThread} projects={home.projects.map((p) => ({ id: p.id, name: p.name }))} pin={(question) => setMaker({ ask: question })} notify={notify} />}
          </div>
          {editing && <div className="muted home-edit-help">Drag the handle to move a section or its edges to resize. Changes save automatically.</div>}
        </div>

        {intro && editing && !adding && <Starter sections={sections} add={addKey} more={() => setAdding(true)} dismiss={dismissIntro} />}

        {adding && (
          <AddPanel
            sections={sections}
            home={home}
            add={add}
            apply={(list) => {
              apply(previous => [...list, ...previous.filter(s => s.type === 'widget')]);
              setAdding(false);
            }}
            close={() => setAdding(false)}
          />
        )}

        {maker && wv && (
          <WidgetMaker key={maker.job?.id}
            start={maker}
            metrics={wv.metrics}
            refresh={wv.refresh}
            projects={home.projects.map((p) => ({ id: p.id, name: p.name }))}
            close={() => setMaker(undefined)}
            saved={widgetSaved}
            library={wv.removed}
            libraryChanged={id => { if (id) setRestoredId(id); void loadWidgets(id); }}
            notify={notify}
          />
        )}

        <div className="home-grid" ref={gridRef}>
          {sections.map(render)}
          {!sections.length && (
            <div className="home-clear" style={{ gridColumn: '1 / -1' }}>
              Your Home is empty.{' '}
              <button
                className="btn small"
                onClick={() => {
                  setEditing(true);
                  setAdding(true);
                }}
              >
                + Add section
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  </>;
}
