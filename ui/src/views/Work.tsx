// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react';
import { useViewSection } from './ViewHelp';
import { inventoryRows, DEFAULT_FILTERS, type ViewModel } from '../model';
import { localTargetHead } from '../../../src/core/commit-status';
import { SHOWS, type Show } from '../format';
import { toolLabel } from '../bits';
import { Icon } from '../icons';
import { BranchesView } from './Branches';
import { BranchRiskList, ConflictSummary } from './BranchComparison';
import { currentProjectConflicts } from '../projectSessions';
import { CleanupList } from './Cleanup';

export type Track = (change: { sessions?: string[]; branches?: string[]; closed: boolean }) => void;

/** A repository inventory. Filters on the Overview thread list must never hide a branch here. */
export function WorkView({ v, open, track, notify, plan, health }: {
  v: ViewModel;
  open: (b: string) => void;
  track: Track;
  notify: (m: string) => void;
  plan: () => void;
  health: () => void;
}) {
  const [cleanup, setCleanup] = useState(false);
  const [pairsOnly, setPairsOnly] = useState(false);
  const [show, filter] = useState<Show | 'included'>('open');
  const [query, search] = useState('');
  const [tool, choose] = useState('');
  const [includeAgents, include] = useState(false);
  const [toClean, setToClean] = useState<number>();
  useViewSection(cleanup ? 'cleanup' : 'branches');
  const sessions = useMemo(() => Array.from(v.byId.values()), [v.byId]);
  const tools = useMemo(() => [...new Set(sessions.map(s => s.tool))], [sessions]);
  const provider = tools.includes(tool) ? tool : '';
  const target = localTargetHead(v.project);
  const visible = useMemo(() => inventoryRows(v.project, v.byId, {
    ...DEFAULT_FILTERS, show, q:query.trim(), everything:includeAgents,
    ...(provider && {tools:[provider], explicitTools:true}),
  }), [v.project, v.byId, provider, query, show, includeAgents]);
  const conflicts = useMemo(()=>currentProjectConflicts(v.project),[v.project]);
  const checking = pairsOnly && !!conflicts.length;
  return <section className="branch-inventory">
    <header className="project-switch">
      <button aria-pressed={!cleanup && !checking} onClick={()=>{setCleanup(false);setPairsOnly(false);}}>Branches</button>
      <button aria-pressed={cleanup} onClick={()=>{setCleanup(true);setPairsOnly(false);}}>Clean up{toClean ? ' (' + toClean + ')' : ''}</button>
      <span className="spacer" />
      {!!conflicts.length && <button className="branch-issues" aria-pressed={checking} onClick={()=>{setCleanup(false);setPairsOnly(!checking);}}>
        <Icon name="merge" size={14}/>{conflicts.length} conflicting {conflicts.length===1?'pair':'pairs'}
      </button>}
      <button onClick={plan}>Plan merge order<Icon name="chevronRight" size={14}/></button>
    </header>
    {cleanup ? <CleanupList project={v.project.id} notify={notify} loaded={setToClean} /> : checking ? <>
      <ConflictSummary project={v.project.id} pairs={conflicts.map(s=>s.overlap!)}/>
      <BranchRiskList repo={v.project} items={conflicts} open={open} label="Active branch conflicts"/>
      <button type="button" className="btn ghost small" onClick={health}>All branch risks<Icon name="chevronRight" size={14}/></button>
    </> : <>
      <div className="inventory-tools">
        <select className="field" aria-label="Branch state" value={show} onChange={e=>filter(e.target.value as typeof show)}>
          {SHOWS.filter(s=>s.id!=='done').map(s=><option key={s.id} value={s.id}>{s.id === 'ready' ? 'Idle candidates' : s.label}</option>)}
          <option value="included" disabled={!target}>In {v.project.baseBranch || 'target'}</option>
          <option value="done">Hidden or unavailable</option>
        </select>
        <input className="field" type="search" aria-label="Search branches" placeholder="Find a branch or thread…" value={query} onChange={e=>search(e.target.value)}/>
        {!!tools.length && <>
          <select className="field" aria-label="Branches by tool" value={provider} onChange={e=>choose(e.target.value)}>
            <option value="">All tools</option>
            {tools.map(t=><option key={t} value={t}>{toolLabel(t)}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={includeAgents} onChange={e=>include(e.target.checked)}/>Subagents</label>
        </>}
        {(query || show!=='open' || provider || includeAgents) && <button className="btn ghost small" onClick={()=>{filter('open');search('');choose('');include(false);}}>Reset</button>}
      </div>
      <p className="inventory-hint">{visible.length} {visible.length===1?'branch':'branches'} · {show==='done'
        ? 'Restore a hidden branch to follow it again.'
        : !target ? 'Local target unavailable. Rescan to compare branches.'
        : show==='included' ? <>All commits in <code>{v.project.baseBranch}</code>. Check for local edits.</>
        : <>Local target <code>{v.project.baseBranch}</code></>}</p>
      <BranchesView v={{...v, rows: visible}} open={open} track={track} />
    </>}
  </section>;
}
