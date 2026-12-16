// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { Icon } from '../icons';
import { ReviewPoint } from './ReviewPoint';
import { UsageBadge } from '../AccountUsage';
import { threadsForReview } from '../coordinateThreads';
import { StatusChip, useStatusClock } from '../StatusChip';
import { useMemo, useState } from 'react';
import { api, type CoordView, type Project, type ThreadView, type WorkView } from '../api';
import { AheadBehind, BranchName, Spinner, ToolTag, toolLabel } from '../bits';
import { ago, shortPath, since, STATE_LABEL, workingAt } from '../format';
import { filterWorkstreams, matchCheckoutPanes, workstreams, type Workstream, type WorkstreamBranch, type WorkstreamFocus } from '../workstreams';
import './workstreams.css';

type Actions = {
  openBranch: (branch: string) => void;
  openFeature: (id: string) => void;
  openThread: (id: string) => void;
};

const PAGE_SIZE = 12;
const count = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many);

export function workstreamAttention(coord: Pick<CoordView, 'threads' | 'items'>, now: number) {
  const confirmed = new Set(threadsForReview(coord.threads, now, coord.items).map(t => t.id));
  const waiting = (thread: ThreadView) => confirmed.has(thread.id);
  // A branch-only signal is useful when we have no linked conversation to check.
  const needsYou = (row: WorkstreamBranch) => row.threads.length ? row.threads.some(waiting) : !!row.branch.needsYou;
  return { waiting, needsYou };
}

type Attention = ReturnType<typeof workstreamAttention>;

function ThreadLine({ thread, openThread, unassigned, waiting }: { thread: ThreadView; openThread: Actions['openThread']; unassigned?: boolean; waiting: boolean }) {
  return (
    <button className="workstream-thread" onClick={() => openThread(thread.id)}>
      <span className="workstream-thread-label">
        <strong>{thread.title}</strong>
        {unassigned && thread.cwd && <span className="muted" title={thread.cwd}>{shortPath(thread.cwd)}{thread.branch ? ` · Reported branch ${thread.branch}` : ''}</span>}
      </span>
      <span className="workstream-thread-meta">
        <ToolTag tool={thread.tool} />
        {thread.status?.status === 'needs-you' && !waiting
          ? <span className="muted">Unconfirmed</span>
          : <StatusChip status={thread.status} />}
        {!!thread.queued && <span className="tag">{thread.queued} queued</span>}
        <span className="muted num" title={new Date(thread.updatedAt).toLocaleString()}>{ago(thread.updatedAt)}</span>
      </span>
    </button>
  );
}

function BranchRow({ row, base, openBranch, openThread, attention }: {
  row: WorkstreamBranch;
  base: string;
  attention: Attention;
  openBranch: Actions['openBranch'];
  openThread: Actions['openThread'];
}) {
  const { branch, threads, review, mergeRank } = row;
  return (
    <div className="workstream-branch">
      <div className="workstream-branch-head">
        <button className="link-title workstream-branch-name" onClick={() => openBranch(branch.name)}><BranchName name={branch.name} /></button>
        <div className="workstream-branch-meta">
          {!branch.isBase && branch.ahead !== undefined && <AheadBehind b={branch} base={base} />}
          {mergeRank !== undefined && <span className="tag" title="Suggested position from local Git and dependencies">Suggested #{mergeRank}</span>}
          {attention.needsYou(row) ? <span className="tag warn" title={!threads.length && branch.needsYou ? new Date(branch.needsYou.since).toLocaleString() : undefined}>Needs you</span> : review ? <span className={`tag ${review.tone}`}>{review.label}</span> : <span className="muted">{branch.isBase ? 'Base branch' : branch.state === 'working' && !threads.some(t => workingAt(t.status, Date.now())) ? 'Last seen working' : STATE_LABEL[branch.state]}</span>}
        </div>
      </div>
      {review?.detail && <p className="workstream-branch-detail muted" title={review.detail}>{review.detail}</p>}
      {branch.worktrees.length > 0 && <p className="workstream-branch-detail muted" title={branch.worktrees.join('\n')}>{branch.worktrees.length === 1 ? shortPath(branch.worktrees[0]) : `${branch.worktrees.length} checkouts`}</p>}
      {threads.length > 0 && <div className="workstream-thread-list">
        {threads.map((thread) => <ThreadLine key={thread.id} thread={thread} openThread={openThread} waiting={attention.waiting(thread)} />)}
      </div>}
    </div>
  );
}

function WorkstreamCard({ group, project, actions, point, attention }: { group: Workstream; project: Project; actions: Actions; point?:{coord:CoordView;setCoord:(v:CoordView)=>void}; attention: Attention }) {
  const feature = group.feature;
  const [expanded, setExpanded] = useState(false);
  const members = [...group.threads, ...group.branches.flatMap(row => row.threads)];
  const waiting = members.filter(attention.waiting).length;
  const check = group.branches.find(row => row.review?.tone === 'risk')?.review
    ?? group.branches.find(row => row.review?.tone === 'warn')?.review;
  return (
    <details className="workstream-card" name="workstream" onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>
        <Icon name="chevronRight" size={14}/>
        <span className="request-copy">
          <strong>{feature ? [!feature.custom && feature.key !== feature.title && feature.key, feature.title].filter(Boolean).join(' · ') : 'Outside planned features'}</strong>
          <span>{[
            group.branches.length && count(group.branches.length, 'branch', 'branches'),
            members.length && count(members.length, 'thread'),
            feature?.counts.blocked && count(feature.counts.blocked, 'blocked ticket'),
          ].filter(Boolean).join(' · ') || 'No linked work yet'}</span>
        </span>
        <span className="stream-next">{waiting ? count(waiting, 'waiting', 'waiting') : check?.label || (feature ? 'Review feature' : 'Inspect linked work')}</span>
      </summary>
      {expanded && <div className="workstream-content">
      {feature && <header className="workstream-card-head">
        <div>
          <button className="link-title" onClick={() => actions.openFeature(feature.id)}>Open feature <Icon name="arrowUpRight" size={14}/></button>
          {feature.hasStatus && feature.counts.total > 0 && <div className="muted">
            {feature.counts.done} complete · {feature.counts.remaining} left
            {feature.counts.blocked > 0 && ` · ${feature.counts.blocked} blocked`}
            {feature.counts.dropped > 0 && ` · ${feature.counts.dropped} dropped`}
            {feature.scopeComplete === false && ' · Partial scope'}
          </div>}
        </div>
        <span className="tag workstream-lane">{feature.lane}</span>
      </header>}
      {!feature && <p className="workstreams-hint muted">These branches and conversations have no single feature match in Plan.</p>}
      {point && <ReviewPoint project={project.id} group={group} {...point}/>}
      {group.branches.map((row) => <BranchRow key={row.branch.name} row={row} base={project.baseBranch} openBranch={actions.openBranch} openThread={actions.openThread} attention={attention} />)}
      {group.threads.length > 0 && <div className="workstream-unassigned">
        <h4>Threads without a verified branch</h4>
        {group.threads.map((thread) => <ThreadLine key={thread.id} thread={thread} openThread={actions.openThread} waiting={attention.waiting(thread)} unassigned />)}
      </div>}
      {!group.branches.length && !group.threads.length && <p className="workstream-empty muted">No linked branches yet.</p>}
      </div>}
    </details>
  );
}

export function WorkstreamsView({ project, coord, setCoord, work, openBranch, openFeature, openThread, openMergeOrder, openFeatures }: {
  openMergeOrder?:()=>void;
  openFeatures?:()=>void;
  project: Project;
  coord: CoordView;
  setCoord:(v:CoordView)=>void;
  work?: WorkView;
} & Actions) {
  const clock = useStatusClock();
  const attention = useMemo(() => workstreamAttention(coord, clock), [coord, clock]);
  const groups = useMemo(() => workstreams(project, coord, work), [project, coord, work]);
  const [query, setQuery] = useState('');
  const [tool, setTool] = useState('');
  const [focus, setFocus] = useState<WorkstreamFocus>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [checking, setChecking] = useState(false);
  const [tmux, setTmux] = useState<{ result: Awaited<ReturnType<typeof api.tmuxPanes>>; at: number }>();
  const threads = groups.flatMap((group) => [...group.threads, ...group.branches.flatMap((row) => row.threads)]);
  const providers = [...new Set(threads.map((thread) => thread.tool))].sort((a, b) => toolLabel(a).localeCompare(toolLabel(b)));
  const shown = useMemo(() => {
    // Use the same waiting definition as the project badge and Review queue.
    const current = focus === 'attention' ? groups.map(group => ({
      ...group,
      threads: group.threads.filter(attention.waiting),
      branches: group.branches.map(row => ({ ...row, threads: row.threads.filter(attention.waiting) })),
    })) : groups;
    return filterWorkstreams(current, focus, tool, query);
  }, [groups, focus, tool, query, attention]);
  const planned = shown.filter((group) => group.feature);
  const unassigned = shown.find((group) => !group.feature);
  const point=!query.trim() && !tool && focus==='all'?{coord,setCoord}:undefined;
  const actions = { openBranch, openFeature, openThread };
  const matches = useMemo(() => matchCheckoutPanes(project, tmux?.result.panes ?? []), [project, tmux]);

  async function readTmux() {
    setChecking(true);
    try {
      const result = await api.tmuxPanes(project.id);
      setTmux({ result, at: Date.now() });
    } catch (error) {
      setTmux({ result: { state: 'unavailable', panes: [], reason: (error as Error).message }, at: Date.now() });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="workstreams" aria-label="Workstreams">
      <header className="workstreams-heading">
        <div>
          <h2>{groups.some(group => group.feature) ? 'Work by feature' : 'Branches and threads'}</h2>
          <p className="muted">{groups.some(group => group.feature)
            ? 'Compare branches and threads for each feature. Mark it reviewed to spot changes next time.'
            : 'Review related threads by branch. Link branches to features in Plan to group them here.'}</p>
        </div>
        {!groups.some(g=>g.feature) && openFeatures && <button className="btn small" onClick={openFeatures}>Group by feature</button>}
        {project.commonDir && openMergeOrder && <button className="btn small" onClick={openMergeOrder}>Review merge order</button>}
      </header>
      <div className="workstreams-filters">
        <input type="search" className="field" aria-label="Find work" placeholder="Find a feature, ticket, branch, or thread" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }} />
        <select className="field" aria-label="Workstream status" value={focus} onChange={(event) => { setFocus(event.target.value as WorkstreamFocus); setLimit(PAGE_SIZE); }}>
          <option value="all">All work</option>
          <option value="attention">Waiting for you</option>
          <option value="working">Working</option>
          <option value="merge">Merge candidates</option>
        </select>
        <select className="field" aria-label="Agent tool" value={tool} onChange={(event) => { setTool(event.target.value); setLimit(PAGE_SIZE); }}>
          <option value="">All tools</option>
          {providers.map((provider) => <option key={provider} value={provider}>{toolLabel(provider)}</option>)}
        </select>
        <UsageBadge tool={tool} />
      </div>
      {focus === 'merge' && <p className="workstreams-hint muted">Suggested positions use local Git and dependencies. Select Review merge order for your saved sequence and remote checks.</p>}
      {!point && shown.length > 0 && <div className="workstreams-hint muted">Mark reviewed applies to the whole feature. <button className="link-quiet" onClick={() => { setTool(''); setQuery(''); setFocus('all'); }}>Clear filters</button></div>}
      {planned.slice(0, limit).map((group) => <WorkstreamCard key={group.feature!.id} group={group} project={project} actions={actions} point={point} attention={attention} />)}
      {planned.length > limit && <button className="btn ghost workstreams-more" onClick={() => setLimit(limit + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, planned.length - limit)} more</button>}
      {unassigned && <WorkstreamCard group={unassigned} project={project} actions={actions} point={point} attention={attention} />}
      {!shown.length && <p className="empty">{groups.length ? 'No workstreams match these filters.' : 'No open branches or recent threads for this project.'}</p>}
        <button className="link-quiet small workstream-aux" disabled={checking} onClick={() => void readTmux()}>{checking ? <><Spinner /> Checking tmux</> : tmux ? 'Refresh tmux panes' : 'Check tmux panes'}</button>
      {tmux && <section className="card workstream-tmux" aria-label="tmux panes">
        <div className="workstream-tmux-heading">
          <strong>tmux checkout matches</strong>
          <span className="muted" title={new Date(tmux.at).toLocaleString()}>Checked {since(tmux.at)}</span>
          <button className="link-quiet" onClick={() => setTmux(undefined)} disabled={checking}>Hide</button>
        </div>
        {tmux.result.state === 'unavailable' ? <p role="status" className="muted">{tmux.result.reason || 'Could not read tmux panes.'}</p> : matches.length ? (
          <>
            <p className="muted">Current directories match observed checkouts. Pane and agent identities are separate.</p>
            <ul>
              {matches.flatMap(({ path, branch, panes }) => panes.map((pane) => (
                <li key={pane.id}>
                  <strong>{pane.session} / {pane.window} <code>{pane.id}</code></strong>
                  {branch ? <button className="link-quiet" onClick={() => openBranch(branch.name)}><BranchName name={branch.name} /></button> : <span className="muted" title={path}>{shortPath(path)}</span>}
                </li>
              )))}
            </ul>
            {tmux.result.reason && <p className="muted">{tmux.result.reason}</p>}
          </>
        ) : <p role="status" className="muted">No panes are currently in this project’s checkout directories.</p>}
      </section>}
    </section>
  );
}
