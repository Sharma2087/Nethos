// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { Fragment, useId, useMemo, useState } from 'react';
import type { RecordOverlap } from '../api';
import { currentProjectConflicts } from '../projectSessions';
import { BranchRiskList, ConflictSummary } from './BranchComparison';
import { Icon } from '../icons';
import type { ViewModel, BranchRow } from '../model';
import { rowTime } from '../model';
import { commitStatus } from '../../../src/core/commit-status';
import { CommitLabel } from './CommitStatusLine';
import { BranchName, StateBadge, toolLabel } from '../bits';
import { BrandMark } from '../BrandMark';
import type { Track } from './Work';
import { since } from '../format';

type SortKey = 'activity' | 'name' | 'sessions' | 'behind' | 'dirty';

const SORTS: Record<SortKey, (a: BranchRow, b: BranchRow) => number> = {
  activity: (a, b) => rowTime(b) - rowTime(a),
  name: (a, b) => a.b.name.localeCompare(b.b.name),
  sessions: (a, b) => b.sessions.length - a.sessions.length,
  behind: (a, b) => (b.b.behind ?? -1) - (a.b.behind ?? -1),
  dirty: (a, b) => b.dirty - a.dirty,
};

export function BranchesView({ v, open, track }: { v: ViewModel; open: (b: string) => void; track: Track }) {
  const [sort, setSort] = useState<SortKey>('activity');
  const rows = [...v.rows].sort((a, b) => Number(b.b.isBase) - Number(a.b.isBase) || SORTS[sort](a, b));
  const detailId = useId();
  const [expanded,setExpanded] = useState<string>();
  const conflicts = useMemo(()=>{
    const byBranch = new Map<string,RecordOverlap[]>();
    for (const {overlap} of currentProjectConflicts(v.project)) {
      if (!overlap) continue;
      for (const {branch} of [overlap.a,overlap.b]) {
        const list = byBranch.get(branch) ?? [];
        list.push(overlap);
        byBranch.set(branch,list);
      }
    }
    return byBranch;
  },[v.project]);
  const [reverse, flip] = useState(false);
  if (reverse) rows.reverse();
  const th = (k: SortKey, label: string, cls = '') => (
    <th className={cls} aria-sort={sort === k ? (reverse !== (k === 'name') ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => { flip(k === sort && !reverse); setSort(k); }}>
        {label}{sort === k ? (reverse !== (k === 'name') ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );

  if (!rows.length) return <div className="empty">No branches match these filters.</div>;
  return (
    <table className="table inventory-table">
      <thead><tr>
        {th('name', 'Branch')}
        {th('activity', 'Last change')}
        {th('sessions', 'Threads')}
        {th('behind', 'Ahead / behind', 'r')}
        {th('dirty', 'Uncommitted', 'r')}
        <th aria-label="Tracking"/>
      </tr></thead>
      <tbody>
        {rows.map(({ b, sessions, dirty }) => {
          const commits = commitStatus(v.project,b);
          const pairs = !commits.included && b.exists ? conflicts.get(b.name) : undefined;
          const showing = !!pairs && expanded===b.name;
          const tools = [...new Set(sessions.map(s=>s.tool))];
          const time = Math.max(b.lastCommitAt ?? 0, sessions[0]?.updatedAt ?? 0);
          return <Fragment key={b.name}><tr onClick={() => open(b.name)}>
            <td>
              <button className="inventory-name" title={b.name} onClick={e=>{e.stopPropagation();open(b.name);}}>
                <BranchName name={b.name} block/>
              </button>
              {commits.kind !== 'ahead' ? <small title={commits.detail}><CommitLabel status={commits}/></small>
                : !pairs && <small>{b.near ? 'Near ' + b.near : sessions[0]?.title}</small>}
              {pairs && <button className="branch-issues inventory-conflicts" type="button"
                aria-expanded={showing} aria-controls={showing ? detailId : undefined}
                onClick={event=>{event.stopPropagation();setExpanded(showing ? undefined : b.name);}}>
                Conflicts with {pairs.length} {pairs.length===1?'branch':'branches'}
                <Icon name={showing?'chevronDown':'chevronRight'} size={13}/>
              </button>}
            </td>
            <td>
              {b.state==='unavailable' ? null :
                b.state==='merged' ? commits.inUse ? 'In use' : 'Idle' :
                b.state==='active' ? 'Recent activity' : <StateBadge workingSeenAt={b.workingSeenAt} state={b.state} evidence={b.evidence}/>}
              {time>0 && <small>{since(time)}</small>}
            </td>
            <td><div className="inventory-tools-used">
              {tools.map(t=><span title={toolLabel(t)} key={t}><BrandMark name={t} size={14}/></span>)}
              {sessions.length || '—'}
            </div></td>
            <td className="r num" title={'Commit difference from ' + v.project.baseBranch}>
              {commits.kind === 'unknown' ? '—' : <>{b.ahead} / {b.behind ?? '—'}</>}
            </td>
            <td className="r num">{dirty || '—'}</td>
            <td className="r">
              {!b.isBase && b.state !== 'merged' && b.state !== 'unavailable' && <button className="btn ghost small"
                title={b.state === 'closed' ? 'Track this branch again' : 'Stop tracking here until new activity. Git stays unchanged.'}
                aria-label={(b.state === 'closed' ? 'Restore ' : 'Hide ') + b.name}
                onClick={(e) => { e.stopPropagation(); track({ branches:[b.name], closed:b.state !== 'closed' }); }}>
                {b.state === 'closed' ? 'Restore' : 'Hide'}
              </button>}
            </td>
          </tr>
          {showing && <tr className="inventory-peers"><td colSpan={6} id={detailId}>
            <ConflictSummary project={v.project.id} pairs={pairs}/>
            <BranchRiskList repo={v.project} current={b.name} items={pairs} label={'Active conflicts with '+b.name}/>
          </td></tr>}
          </Fragment>;
        })}
      </tbody>
    </table>
  );
}
