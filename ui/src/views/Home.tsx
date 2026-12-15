// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { DesignJob } from '../../../src/core/widgets/drafts';
import { currentWorking, STATUS_LIMITS } from '../../../src/core/status';
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { api, type FollowSource, type FollowView, type HomeBranch, type HomeEvent, type HomeItem, type HomeLayout, type HomeProject, type HomeSection, type HomeSource, type HomeView, type Project, type WidgetResult } from '../api';
import { AskAll } from './AskAll';
import { WidgetCard } from './WidgetCard';
import { useWidgets } from './useWidgets';
import { WidgetMaker } from './WidgetMaker';
import { BranchName, Spinner, StateBadge, toolColor, toolLabel } from '../bits';
import { ago, isReady, since } from '../format';
import { ConnectPanel } from './Connect';
import { SharedMessage, readMessage } from './InboxReader';
import { NeedRow, SourceForm } from './Inbox';
import { GuideBot } from '../GuideBot';
import { Icon, type IconName } from '../icons';

type Notify = (m: string) => void;
/** Open a project at a tab, or one of its branches. */
type Open = (projectId: string, tab?: string, branch?: string, message?:string) => void;
type Only = 'all' | 'waiting' | 'unanswered';

/** Sources that belong to no one project: Slack mentions, Jira, Drive. */
export const EVERYWHERE = '~everywhere';
const EVERYWHERE_PROJECT = { id: EVERYWHERE, name: 'All projects', root: '' } as unknown as Project;

const FIRST = 6;

const DEFAULT_LAYOUT: HomeLayout = {
  sections: [
    { id: 'needs', type: 'needs', cols: 7 },
    { id: 'projects', type: 'projects', cols: 5 },
    { id: 'timeline', type: 'timeline', cols: 12, height: 360 },
    { id: 'numbers', type: 'numbers', cols: 12 },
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
    source: { kind: 'claude', label: 'Gmail', watch: 'Gmail: threads where someone wrote to me directly and is waiting on my reply; skip newsletters and automated mail', lookbackDays: 3, everyMin: 30 },
    only: 'all',
    needs: 'connector',
    fits: (x) => x.binding?.scope.service==='gmail' || (x.kind === 'claude' && /gmail/i.test(x.label+' '+x.tools?.join(' '))),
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
  { key: 'numbers', group: 'At a glance', label: 'Numbers', note: 'Waiting on you, recent items, agents working, ready to merge, base CI.', make: () => ({ type: 'numbers', cols: 12 }) },
  { key: 'needs', group: 'At a glance', label: 'Needs you', note: 'Agent questions and messages waiting on you, in one list.', make: () => ({ type: 'needs', cols: 7 }) },
  { key: 'projects', group: 'At a glance', label: 'Projects', note: 'A card per project with its numbers.', make: () => ({ type: 'projects', cols: 5 }) },
  { key: 'timeline', group: 'At a glance', label: 'Timeline', note: 'The last week by day: agents’ questions and answers, merges, features done, and messages that came in.', make: () => ({ type: 'timeline', cols: 12, height: 440 }) },
  { key: 'branches', group: 'Code', label: 'Code branches', note: 'Every open branch across your projects: ready to merge, working now, stalled. Handy if you lead a team.', make: () => ({ type: 'branches', cols: 6 }) },
  ...(['slack-waiting', 'slack-mentions', 'jira', 'drive', 'gmail', 'custom'] as const).map((k) => ({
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
    note: 'The numbers, what needs you next to every open branch, then the projects.',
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
  { key: 'default', label: 'The default', note: 'Needs you beside Projects, then Timeline and Numbers.', sections: DEFAULT_LAYOUT.sections },
];

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Enter and Space act like a click on something that isn't a button. */
const keys = (go: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  go();
};

function Tile({
  label,
  value,
  foot,
  tone,
  icon,
  onClick,
  hint,
}: {
  label: string;
  value: number | string;
  foot?: string;
  tone?: 'accent' | 'risk' | 'ok';
  icon: IconName;
  onClick?: () => void;
  hint?: string;
}) {
  const body = (
    <>
      <span className="ht-top">
        <span className="ht-icon">
          <Icon name={icon} size={16} />
        </span>
        <span className="ht-label">{label}</span>
        {onClick && (
          <span className="ht-go" aria-hidden="true">
            <Icon name="arrowUpRight" size={14} />
          </span>
        )}
      </span>
      <span className="ht-value num">{value}</span>
      {foot && <span className="ht-foot">{foot}</span>}
    </>
  );
  const cls = `home-tile${tone ? ` ${tone}` : ''}`;
  return onClick ? (
    <button className={`${cls} click`} onClick={onClick} title={hint}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

// ---- Sections ----

function Numbers({ home, show, open, follow }: { home: HomeView; show?: (o: Only) => void; open: Open; follow: () => void }) {
  const t = { ...home.totals, working: home.projects.reduce((sum,p) => sum + currentWorking(p, Date.now()), 0) };
  const waiting = home.needs.filter((x) => x.ask).length;
  const unanswered = home.needs.length - waiting;
  // The project to open from a tile: the one with the most of that thing.
  const readyTop = [...home.projects].sort((a, b) => b.counts.ready - a.counts.ready)[0];
  const failing = home.projects.find((p) => p.health === 'failing');
  // Nothing checked yet: the busiest project with branches is the one to look at.
  const checkTop = [...home.projects].filter((p) => p.counts.branches > 0).sort((a, b) => b.counts.branches - a.counts.branches)[0];
  return (
    <div className="home-tiles">
      <Tile
        icon="bell"
        label="Waiting on you"
        value={home.threadCoverage && !waiting && !t.following ? '—' : waiting}
        foot={home.threadCoverage ? `Agent count unavailable · ${n(t.asks, 'message')}` : `${n(t.waiting, 'agent')} · ${n(t.asks, 'message')}`}
        tone={waiting ? 'accent' : undefined}
        onClick={waiting && show ? () => show('waiting') : undefined}
        hint="Show only these"
      />
      <Tile
        icon="message"
        label="Recent"
        value={t.following ? unanswered : 'Set up'}
        foot={t.following ? 'recent items to review' : 'Slack, email or Jira'}
        onClick={!t.following ? follow : unanswered && show ? () => show('unanswered') : undefined}
        hint={t.following ? 'Show only these' : 'Add a Slack, email or Jira section'}
      />
      <Tile icon="bolt" label="Working" value={home.threadCoverage ? '—' : t.working} foot={home.threadCoverage ? 'No current observation' : `${t.needsYou} need you · ${t.openIdle} open, idle`} tone={t.working ? 'ok' : undefined} />
      <Tile
        icon="merge"
        label="Merge candidates"
        value={t.ready}
        foot={t.ready ? `in ${n(t.readyIn, 'project')}` : 'nothing yet'}
        onClick={t.ready && readyTop ? () => open(readyTop.id, 'merge') : undefined}
        hint={readyTop ? `Open ${readyTop.name}’s merge order` : undefined}
      />
      <Tile
        icon="check"
        label="Base CI"
        value={t.failing ? `${t.failing} failing` : t.checked ? 'Green' : 'Check'}
        foot={t.checked ? `${t.checked} of ${n(t.projects, 'project')} checked this hour` : checkTop ? `opens ${checkTop.name}’s Health` : 'no repository yet'}
        tone={t.failing ? 'risk' : t.checked ? 'ok' : undefined}
        onClick={failing ? () => open(failing.id, 'health') : !t.checked && checkTop ? () => open(checkTop.id, 'health') : undefined}
        hint={failing ? `Open ${failing.name}’s Health` : checkTop ? `Open ${checkTop.name}’s Health` : undefined}
      />
    </div>
  );
}

function openWaiting(x: HomeItem, open: Open, openThread: (id: string) => void) {
  if (x.threadId) openThread(x.threadId);
  else open(x.projectId, 'coord');
}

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
  const location = [toolLabel(x.where)];
  if (x.reportedBranch && x.reportedBranch !== x.checkoutBranch) location.push('reported ' + x.reportedBranch);
  if (x.checkoutBranch) location.push(x.checkoutBranch === x.reportedBranch ? x.checkoutBranch : 'checkout ' + x.checkoutBranch);
  if (!x.reportedBranch && !x.checkoutBranch && x.branch) location.push('last seen on ' + x.branch);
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

function Needs({ home, only, open, openThread, done, fixed }: { home: HomeView; only: Only; open: Open; openThread: (id: string) => void; done: (p: string, i: string) => void; fixed: boolean }) {
  const [all, setAll] = useState(false);
  const list = home.needs.filter((x) => only === 'all' || (only === 'waiting' ? x.ask : !x.ask));
  // A section with a height of its own scrolls instead.
  const shown = all || fixed ? list : list.slice(0, FIRST);
  return (
    <>
      {shown.length ? (
        <div className="needs">
          {shown.map((x) => (
            <Need key={`${x.projectId}:${x.id}`} x={x} open={open} openThread={openThread} done={done} />
          ))}
        </div>
      ) : (
        <div className="home-clear">
          {!home.threadCoverage && <span className="home-clear-mark">✓</span>}
          {only === 'unanswered' && !home.totals.following ? 'No conversations followed yet. A project’s Inbox follows Slack, email or a bug tracker.'
            : home.threadCoverage ? 'No requests in the available sources.' : 'All clear.'}
        </div>
      )}
      {!fixed && list.length > FIRST && (
        <button className="btn ghost small home-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </>
  );
}

function NeedsFilter({ home, only, setOnly }: { home: HomeView; only: Only; setOnly: (o: Only) => void }) {
  const waiting = home.needs.filter((x) => x.ask).length;
  if (only==='all' && (!waiting || waiting===home.needs.length)) return null;
  return (
    <div className="seg small" role="group" aria-label="Show">
      {(
        [
          ['all', 'All', home.needs.length],
          ['waiting', 'Waiting on you', waiting],
          ['unanswered', 'Recent', home.needs.length - waiting],
        ] as const
      ).map(([k, label, c]) => (
        <button key={k} className={only === k ? 'sel' : ''} aria-pressed={only === k} onClick={() => setOnly(k)}>
          {label} <span className="n">{c}</span>
        </button>
      ))}
    </div>
  );
}

function ProjectCard({ p, needs, open, openThread }: { p: HomeProject; needs: HomeItem[]; open: Open; openThread: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const stat = (count: number, label: string, tab?: string, tone?: string) =>
    count > 0 && (
      <button
        className={`pc-stat${tone ? ` ${tone}` : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          open(p.id, tab);
        }}
      >
        <b className="num">{count}</b> {label}
      </button>
    );
  const quiet = !p.counts.active && !p.waiting && !p.replies && !p.counts.ready;
  const more = needs.slice(4);
  return (
    <div className={`pcard${expanded ? ' open' : ''}`} onClick={() => open(p.id)} onKeyDown={keys(() => open(p.id))} role="button" tabIndex={0} aria-label={`Open ${p.name}`}>
      <div className="pc-head">
        <span className="dot" style={{ background: currentWorking(p, Date.now()) ? 'var(--live)' : p.counts.active ? 'var(--accent)' : 'var(--line-strong)' }} />
        <span className="pc-name">{p.name}</span>
        {p.health === 'failing' && <span className="tag risk">CI failing</span>}
        {p.followErrors > 0 && <span className="tag warn" title="A followed source failed its last check">source error</span>}
        <span className="spacer" />
        <span className="pc-tools">
          {Object.entries(p.counts.byTool).map(([t, c]) => (
            <span key={t} title={`${c} ${toolLabel(t)} active`} className="pc-tool">
              <span className="dot" style={{ background: toolColor(t) }} />
              {c}
            </span>
          ))}
        </span>
        {needs.length > 0 && (
          <button
            className="btn ghost small pc-exp"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            aria-expanded={expanded}
            aria-label={expanded ? `Hide what needs you in ${p.name}` : `Show what needs you in ${p.name}`}
          >
            {expanded ? '▾' : '▸'}
          </button>
        )}
      </div>
      <div className="pc-stats">
        {stat(p.waiting + p.asks, 'waiting on you', p.waiting ? 'coord' : 'inbox', 'accent')}
        {stat(p.replies - p.asks, 'recent', 'inbox')}
        {stat(currentWorking(p, Date.now()), 'working')}
        {stat(p.counts.open, 'open')}
        {!p.waiting && stat(p.counts.needsYou, 'need you', 'coord')}
        {stat(p.counts.ready, 'to review for merge', 'merge')}
        {quiet && <span className="muted">Quiet</span>}
      </div>
      {expanded && (
        <div className="pc-needs" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {needs.slice(0, 4).map((x) => {
            const go = () => (x.type === 'agent' ? openWaiting(x, open, openThread) : readMessage(p.id, x.url, () => open(p.id, 'inbox', undefined, x.id)));
            return (
              <div key={x.id} className="pc-need" onClick={go} onKeyDown={keys(go)} role="button" tabIndex={0}>
                <span className={`need-mark${x.ask ? ' on' : ''}`} />
                <span className="pc-need-title">{x.title}</span>
                <span className="muted">{x.type === 'agent' ? toolLabel(x.where) : x.where}</span>
              </div>
            );
          })}
          {more.length > 0 && (
            <button className="btn ghost small" onClick={() => open(p.id, more.some((x) => x.type === 'agent') ? 'coord' : 'inbox')}>
              +{more.length} more
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Projects({ home, open, openThread, wide }: { home: HomeView; open: Open; openThread: (id: string) => void; wide: boolean }) {
  const byProject = new Map<string, HomeItem[]>();
  for (const x of home.needs) byProject.set(x.projectId, [...(byProject.get(x.projectId) ?? []), x]);
  if (!home.projects.length) return <div className="home-clear">No projects with activity yet.</div>;
  return (
    <div className={`pcards${wide ? ' wide' : ''}`}>
      {home.projects.map((p) => (
        <ProjectCard key={p.id} p={p} needs={byProject.get(p.id) ?? []} open={open} openThread={openThread} />
      ))}
    </div>
  );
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
  approval: { label: 'wants approval', tone: 'accent' },
  answered: { label: 'answered', tone: 'ok' },
  sent: { label: 'reply sent', tone: 'ok' },
  'approval-handled': { label: 'approval handled', tone: '' },
  queued: { label: 'message queued', tone: '' },
  delivered: { label: 'message delivered', tone: 'ok' },
  resumed: { label: 'working again', tone: 'ok' },
  unblocked: { label: 'unblocked', tone: 'ok' },
  merged: { label: 'merged', tone: 'ok' },
  'feature-done': { label: 'feature done', tone: 'ok' },
  finished: { label: 'finished', tone: '' },
  stopped: { label: 'stopped', tone: 'warn' },
  message: { label: 'message', tone: '' },
};

type TimeOnly = 'all' | 'agents' | 'messages';
const timeFits = (e: HomeEvent, only: TimeOnly) => only === 'all' || (only === 'messages' ? e.kind === 'message' : e.kind !== 'message');

function TimelineFilter({ home, only, setOnly }: { home: HomeView; only: TimeOnly; setOnly: (o: TimeOnly) => void }) {
  return (
    <div className="seg small" role="group" aria-label="Show on the timeline">
      {(
        [
          ['all', 'All'],
          ['agents', 'Agents'],
          ['messages', 'Messages'],
        ] as const
      ).map(([k, label]) => (
        <button key={k} className={only === k ? 'sel' : ''} aria-pressed={only === k} onClick={() => setOnly(k)}>
          {label} <span className="n">{home.timeline.filter((e) => timeFits(e, k)).length}</span>
        </button>
      ))}
    </div>
  );
}

function dayLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/** The last week across projects and sources, by day: what agents asked and did, and what came in. */
function Timeline({ home, only, open, fixed }: { home: HomeView; only: TimeOnly; open: Open; fixed: boolean }) {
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
              const go = () => {
                if (e.kind !== 'message') return open(e.projectId, 'coord');
                if (e.projectId === EVERYWHERE) return setShared(e.messageId);
                readMessage(e.projectId, e.url, () => open(e.projectId, 'inbox', undefined, e.messageId));
              };
              return (
                <button key={`${e.at}:${i}`} className="tl-row" onClick={go} title={e.kind === 'message' ? 'Open the thread' : `Open ${e.project}’s Coordinate tab`}>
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
                    {e.branch && <BranchName name={e.branch} short />}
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
  const src = s.sourceId ? home.sources.find((x) => x.id === s.sourceId && (!s.projectId || x.projectId===s.projectId)) : undefined;
  if (!src) return <SourceSetup s={s} home={home} notify={notify} set={set} autoOpen={autoOpen} />;
  const list = home.needs.filter((x) => x.type === 'message' && x.sourceId === src.id && (s.only !== 'ask' || x.ask));
  const shown = all || fixed ? list : list.slice(0, FIRST);
  return (
    <>
      <div className={`muted hs-status${src.status.error ? ' bad' : ''}`}>
        {src.status.running
          ? 'Checking now…'
          : src.status.error
            ? src.status.error
            : src.status.checkedAt
              ? `Checked ${since(src.status.checkedAt)}`
              : src.enabled
                ? 'First check within a minute'
                : src.manual ? 'No reads yet' : 'Paused in its Inbox'}
        {' · '+(src.kind==='codex'?'Codex':src.kind==='slack'?'Direct Slack':'Claude')}{src.manual?' · On demand':''}
        {src.project ? ` · ${src.project}` : ''}
      </div>
      {shown.length ? (
        <div className="needs">
          {shown.map((x) => (
            <Need key={x.id} x={x} open={open} openThread={openThread} done={done} />
          ))}
        </div>
      ) : src.status.checkedAt && !src.status.error ? (
        <div className="home-clear">
          <span className="home-clear-mark">✓</span>
          {s.only === 'ask' ? 'Nobody is waiting on you here.' : 'Nothing open.'}
        </div>
      ) : null}
      {!fixed && list.length > FIRST && (
        <button className="btn ghost small home-more" onClick={() => setAll(!all)}>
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
          <button key={x.id} className="btn small" onClick={() => use(x)}>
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
  const shownSources = new Set(sections.map((s) => s.sourceId).filter(Boolean));
  const followed = home.sources.filter((x) => !shownSources.has(x.id));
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
              <button key={x.id} className="ha-item" onClick={() => add({ type: 'source', projectId: x.projectId, sourceId: x.id, only: 'all', cols: 6 })}>
                <span className="ha-name">{x.label}</span>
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
    ['slack-waiting', 'Slack replies'],
    ['gmail', 'Gmail'],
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
              <Icon name="plus" size={13} /> {label}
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


function sectionTitle(s: HomeSection, home: HomeView): string {
  if (s.type === 'widget') return s.title ?? 'Widget';
  if (s.title) return s.title;
  if (s.type === 'numbers') return 'Numbers';
  if (s.type === 'needs') return 'Needs you';
  if (s.type === 'projects') return 'Projects';
  if (s.type === 'branches') return 'Code branches';
  if (s.type === 'timeline') return 'Timeline';
  const src = s.sourceId ? home.sources.find((x) => x.id === s.sourceId && (!s.projectId || x.projectId===s.projectId)) : undefined;
  const preset = s.preset ? SOURCE_PRESETS[s.preset] : undefined;
  if (preset && preset.source.slackMode) return preset.title;
  return src ? `${src.label}${s.only === 'ask' ? ': waiting on you' : ''}` : (preset?.title ?? 'Source');
}

export function HomeView({
  home,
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
  const [only, setOnly] = useState<Only>('all');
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
      <h1>Home</h1>
      <span className="spacer" />
      <div className="home-hero-acts no-drag">
        {(editing||!home?.projects.length) && <button className="btn small ghost" onClick={explore}>Explore sample workspace</button>}
        {actions}
      </div>
    </div>
  );

  if (!home || !layout) {
    return <>{header()}<div className="content home-content">{error ? (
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
  // A thread two sources found shows once in the merged list; a source's own section still lists it.
  home = { ...full, needs: full.needs.filter((x) => !x.also) };
  const sections = layout.sections;
  const waiting = home.needs.filter((x) => x.ask).length;
  const unanswered = home.needs.length - waiting;
  const askProjects = new Set(home.needs.filter((x) => x.ask && x.projectId !== EVERYWHERE).map((x) => x.projectId)).size;
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const hasNeeds = sections.some((s) => s.type === 'needs');
  const show = (o: Only) => {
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
    const fixed = !!s.height;
    let head: ReactNode = null;
    let body: ReactNode;
    if (s.type === 'numbers') body = <Numbers home={home} show={hasNeeds ? show : undefined} open={open} follow={() => setAdding(true)} />;
    else if (s.type === 'needs') {
      head = <NeedsFilter home={home} only={only} setOnly={setOnly} />;
      body = <Needs home={home} only={only} open={open} openThread={openThread} done={done} fixed={fixed} />;
    } else if (s.type === 'projects') body = <Projects home={home} open={open} openThread={openThread} wide={s.cols >= 8} />;
    else if (s.type === 'branches') {
      head = home.branches.length > 0 && <BranchesFilter home={home} only={branchOnly} setOnly={setBranchOnly} />;
      body = <Branches home={home} only={branchOnly} open={open} fixed={fixed} />;
    } else if (s.type === 'timeline') {
      head = home.timeline.length > 0 && <TimelineFilter home={home} only={timeOnly} setOnly={setTimeOnly} />;
      body = <Timeline home={home} only={timeOnly} open={open} fixed={fixed} />;
    } else if (s.type === 'widget') {
      const r = s.widgetId ? shown[s.widgetId] : undefined;
      body = r ? (
        <WidgetCard onReveal={restoredId === r.spec.id ? () => setRestoredId(undefined) : undefined} nav={{project:open,thread:openThread}}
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
      const src = s.sourceId ? home.sources.find((x) => x.id === s.sourceId && (!s.projectId || x.projectId===s.projectId)) : undefined;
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
    const title = (s.type === 'widget' && s.widgetId && shown[s.widgetId]?.spec.title) || sectionTitle(s, home);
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
        style={{ gridColumn: `span ${s.cols}`, height: s.height }}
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
        {s.type !== 'numbers' && (s.type !== 'widget' || !shown[s.widgetId!]) && (!editing || head) && (
          <div className="home-sec">
            {/* In customize mode the bar above names it. */}
            <span className="home-sec-title">{editing ? '' : title}</span>
            {head}
          </div>
        )}
        <div className="hsec-body" data-snapshot-content={s.type === 'widget' ? '' : undefined}>{body}</div>
        {/* Shown on hover, and always while customizing. */}
        <div className="hsec-rx" onPointerDown={(e) => resize(e, s.id, 'x')} title="Drag to change the width" />
        <div className="hsec-ry" onPointerDown={(e) => resize(e, s.id, 'y')} onDoubleClick={() => change(s.id, { height: undefined })} title="Drag to change the height; double-click for auto" />
      </section>
    );
  };

  const summary = waiting
    ? `${n(waiting, 'item')} waiting on you${askProjects > 1 ? ` across ${askProjects} projects` : ''}`
    : home.threadCoverage
      ? (home.threadCoverage === 'off' ? 'Agent scanning is turned off.' : 'Agent activity is unavailable.')
      : unanswered ? n(unanswered, 'recent item') : 'Nothing is waiting on you.';
  const jump = hasNeeds && !editing && (waiting > 0 || (!home.threadCoverage && unanswered > 0));
  return <>
    {header(<>
      <button data-guide="widgets" className="btn small ask-widget" onClick={() => setMaker({})} title="Describe a number, chart, list or brief you want on Home, and it is made for you">
        <Icon name="layers" size={15} /> Ask for a widget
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
    <div className="content home-content">
      <div className={`home${editing ? ' customizing' : ''}`}>
        <div className="home-hero">
          <div className="home-welcome">
            <div className="home-date">{date}</div>
            <h2>{greeting()}.</h2>
            {jump ? <button className="home-sum" onClick={() => show(waiting ? 'waiting' : 'unanswered')}>
              {summary}<Icon name="chevronRight" size={15} />
            </button> : <span className="home-sum">{summary}</span>}
          </div>
          {home.threadCoverage && <button className="btn small ghost" onClick={openSettings}>Review agent sources</button>}
          {home.trouble?.map((t) => (
            <div key={t} className="home-trouble" role="status">
              <Icon name="info" size={14} />{t}
            </div>
          ))}
          {!editing && <AskAll openThread={openThread} projects={home.projects.map((p) => ({ id: p.id, name: p.name }))} pin={(question) => setMaker({ ask: question })} notify={notify} />}
          {editing && <div className="muted home-edit-help">Drag ⠿ to move a section. Drag its right edge to make it wider or narrower, and its bottom edge to set its height. Changes save as you go.</div>}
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
