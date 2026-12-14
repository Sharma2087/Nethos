// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { ReviewPoint } from './ReviewPoint';
import { UsageBadge } from '../AccountUsage';
import { workingAt } from '../format';
import { StatusChip, useStatusClock } from '../StatusChip';
import { useMemo, useState } from 'react';
import { api, type CoordView, type Project, type ThreadView, type WorkView } from '../api';
import { AheadBehind, BranchName, Spinner, ToolTag, toolLabel } from '../bits';
import { ago, shortPath, since, STATE_LABEL } from '../format';
import { filterWorkstreams, matchCheckoutPanes, waitsForYou, workstreams, type Workstream, type WorkstreamBranch, type WorkstreamFocus } from '../workstreams';
import './workstreams.css';

type Actions = {
  openBranch: (branch: string) => void;
  openFeature: (id: string) => void;
  openThread: (id: string) => void;
};

const PAGE_SIZE = 12;

function ThreadLine({ thread, openThread, unassigned }: { thread: ThreadView; openThread: Actions['openThread']; unassigned?: boolean }) {
  return (
    <button className="workstream-thread" onClick={() => openThread(thread.id)}>
      <span className="workstream-thread-label">
        <strong>{thread.title}</strong>
        {unassigned && thread.cwd && <span className="muted" title={thread.cwd}>{shortPath(thread.cwd)}{thread.branch ? ` · Reported branch ${thread.branch}` : ''}</span>}
      </span>
      <span className="workstream-thread-meta">
        <ToolTag tool={thread.tool} />
        <StatusChip status={thread.status} />
        {!!thread.queued && <span className="tag">{thread.queued} queued</span>}
        <span className="muted num" title={new Date(thread.updatedAt).toLocaleString()}>{ago(thread.updatedAt)}</span>
      </span>
    </button>
  );
}

function BranchRow({ row, base, openBranch, openThread }: {
  row: WorkstreamBranch;
  base: string;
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
          {branch.needsYou ? <span className="tag warn" title={new Date(branch.needsYou.since).toLocaleString()}>Needs you</span> : review ? <span className={`tag ${review.tone}`}>{review.label}</span> : <span className="muted">{branch.isBase ? 'Base branch' : branch.state === 'working' && !threads.some(t => workingAt(t.status, Date.now())) ? 'Last seen working' : STATE_LABEL[branch.state]}</span>}
        </div>
      </div>
      {review?.detail && <p className="workstream-branch-detail muted" title={review.detail}>{review.detail}</p>}
      {branch.worktrees.length > 0 && <p className="workstream-branch-detail muted" title={branch.worktrees.join('\n')}>{branch.worktrees.length === 1 ? shortPath(branch.worktrees[0]) : `${branch.worktrees.length} checkouts`}</p>}
      {threads.length > 0 && <div className="workstream-thread-list">
        {threads.map((thread) => <ThreadLine key={thread.id} thread={thread} openThread={openThread} />)}
      </div>}
    </div>
  );
}

function WorkstreamCard({ group, project, actions,point }: { group: Workstream; project: Project; actions: Actions; point?:{coord:CoordView;setCoord:(v:CoordView)=>void} }) {
  const feature = group.feature;
  return (
    <section className="card workstream-card">
      <header className="workstream-card-head">
        <div>
          <h3>
            {feature ? <button className="link-title" onClick={() => actions.openFeature(feature.id)}>
              {feature.key && feature.key !== feature.title && <><span className="workstream-key">{feature.key}</span>{' '}</>}
              {feature.title}
            </button> : 'Unassigned work'}
          </h3>
          {feature && feature.hasStatus && <div className="muted">
            {feature.counts.done} complete · {feature.counts.remaining} left
            {feature.counts.blocked > 0 && ` · ${feature.counts.blocked} blocked`}
            {feature.counts.dropped > 0 && ` · ${feature.counts.dropped} dropped`}
            {feature.scopeComplete === false && ' · Partial scope'}
          </div>}
        </div>
        {feature && <span className="tag workstream-lane">{feature.lane}</span>}
      </header>
      {point && <ReviewPoint project={project.id} group={group} {...point}/>}
      {group.branches.map((row) => <BranchRow key={row.branch.name} row={row} base={project.baseBranch} openBranch={actions.openBranch} openThread={actions.openThread} />)}
      {group.threads.length > 0 && <div className="workstream-unassigned">
        <h4>Threads without a verified branch</h4>
        {group.threads.map((thread) => <ThreadLine key={thread.id} thread={thread} openThread={actions.openThread} unassigned />)}
      </div>}
      {!group.branches.length && !group.threads.length && <p className="workstream-empty muted">No linked branches yet.</p>}
    </section>
  );
}

export function WorkstreamsView({ project, coord, setCoord, work, openBranch, openFeature, openThread, openMergeOrder }: {
  openMergeOrder?:()=>void;
  project: Project;
  coord: CoordView;
  setCoord:(v:CoordView)=>void;
  work?: WorkView;
} & Actions) {
  const clock = useStatusClock();
  const groups = useMemo(() => workstreams(project, coord, work), [project, coord, work]);
  const [query, setQuery] = useState('');
  const [tool, setTool] = useState('');
  const [focus, setFocus] = useState<WorkstreamFocus>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [checking, setChecking] = useState(false);
  const [tmux, setTmux] = useState<{ result: Awaited<ReturnType<typeof api.tmuxPanes>>; at: number }>();
  const threads = groups.flatMap((group) => [...group.threads, ...group.branches.flatMap((row) => row.threads)]);
  const providers = [...new Set(threads.map((thread) => thread.tool))].sort((a, b) => toolLabel(a).localeCompare(toolLabel(b)));
  const shown = useMemo(() => filterWorkstreams(groups, focus, tool, query), [groups, focus, tool, query, clock]);
  const planned = shown.filter((group) => group.feature);
  const unassigned = shown.find((group) => !group.feature);
  const point=!query && !tool && focus==='all'?{coord,setCoord}:undefined;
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
          <h2>Workstreams</h2>
          <p className="muted">{threads.filter((thread) => workingAt(thread.status, clock)).length} working · {threads.filter(waitsForYou).length} waiting for you</p>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        {project.commonDir&&openMergeOrder&&<button className="btn" onClick={openMergeOrder}>Review merge order</button>}
        <button className="btn" disabled={checking} onClick={() => void readTmux()}>{checking ? <><Spinner /> Checking tmux</> : tmux ? 'Refresh tmux panes' : 'Check tmux panes'}</button>
        </div>
      </header>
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
      <div className="workstreams-filters">
        <input type="search" className="field" aria-label="Find work" placeholder="Find a feature, ticket, branch, or thread" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }} />
        <select className="field" aria-label="Workstream status" value={focus} onChange={(event) => { setFocus(event.target.value as WorkstreamFocus); setLimit(PAGE_SIZE); }}>
          <option value="all">All work</option>
          <option value="attention">Needs attention</option>
          <option value="working">Working</option>
          <option value="merge">Merge candidates</option>
        </select>
        <select className="field" aria-label="Agent tool" value={tool} onChange={(event) => { setTool(event.target.value); setLimit(PAGE_SIZE); }}>
          <option value="">All tools</option>
          {providers.map((provider) => <option key={provider} value={provider}>{toolLabel(provider)}</option>)}
        </select>
        <UsageBadge tool={tool} />
      </div>
      {focus === 'merge' && <p className="workstreams-hint muted">Suggested positions use local Git and dependencies. Select Review merge order for your saved sequence and GitLab checks.</p>}
      {planned.slice(0, limit).map((group) => <WorkstreamCard key={group.feature!.id} group={group} project={project} actions={actions} point={point} />)}
      {planned.length > limit && <button className="btn ghost workstreams-more" onClick={() => setLimit(limit + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, planned.length - limit)} more</button>}
      {unassigned && <WorkstreamCard group={unassigned} project={project} actions={actions} point={point} />}
      {!shown.length && <p className="empty">{groups.length ? 'No workstreams match these filters.' : 'No open branches or recent threads for this project.'}</p>}
    </section>
  );
}
