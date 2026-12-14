// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { ViewModel, BranchRow } from '../model';
import { rowTime } from '../model';
import { AheadBehind, BranchName, StateBadge, ToolTags } from '../bits';
import type { Track } from './Work';
import { ago } from '../format';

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
  const sigByBranch = new Map<string, number>();
  for (const s of v.project.signals) if (s.branch && s.severity !== 'info') sigByBranch.set(s.branch, (sigByBranch.get(s.branch) ?? 0) + 1);
  const th = (k: SortKey, label: string, cls = '') => (
    <th className={`${cls}${sort === k ? ' sorted' : ''}`} onClick={() => setSort(k)}>
      {label}
      {sort === k ? ' ↓' : ''}
    </th>
  );

  if (!rows.length) return <div className="empty">No branches match these filters.</div>;
  return (
    <table className="table">
      <thead>
        <tr>
          {th('name', 'Branch')}
          {th('activity', 'State')}
          {th('sessions', 'Tools')}
          <th>Working on</th>
          {th('behind', `vs ${v.project.baseBranch}`, 'r')}
          {th('dirty', 'Uncommitted', 'r')}
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const titles = [...new Set(r.sessions.map((s) => s.title))];
          const sig = sigByBranch.get(r.b.name);
          return (
            <tr key={r.b.name} onClick={() => open(r.b.name)}>
              <td className="grow" style={{ width: '32%' }}>
                <BranchName name={r.b.name} block />
                <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>
                  {r.b.near && <span className="tag">near {r.b.near}</span>}
                  {!r.b.exists && <span className="tag">not a local branch</span>}
                  {sig ? <span className="tag warn">{sig} signal{sig > 1 ? 's' : ''}</span> : null}
                </div>
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>
                {r.b.needsYou && <span className="tag warn" title={new Date(r.b.needsYou.since).toLocaleString()}>{r.b.needsYou.count} need you</span>}
                {r.b.isBase ? <span className="tag base">base</span> : <StateBadge workingSeenAt={r.b.workingSeenAt} state={r.b.state} evidence={r.b.evidence} />}
                {r.b.openTools?.map(tool => <span className="tag" key={tool}>Open in {tool === 'claude' ? 'Claude Code' : tool === 'cursor' ? 'Cursor' : tool === 'codex' ? 'Codex' : tool}</span>)}
                {r.b.handedBack && !r.b.evidence && <span className="muted small">Says it's done · not checked</span>}
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {r.b.state === 'working' ? 'mid-turn now' : `${ago(rowTime(r))} ago`}
                </div>
              </td>
              <td>{r.sessions.length ? <ToolTags sessions={r.sessions} /> : <span className="muted">commits only</span>}</td>
              <td className="features grow" style={{ width: '40%' }}>
                {titles.slice(0, 3).map((t) => (
                  <div key={t} title={t}>
                    {t}
                  </div>
                ))}
                {titles.length > 3 && <div className="muted">+{titles.length - 3} more</div>}
                {!titles.length && r.b.lastCommitAt ? <div className="muted">last commit {ago(r.b.lastCommitAt)} ago</div> : null}
              </td>
              <td className="r">
                <AheadBehind b={r.b} base={v.project.baseBranch} />
              </td>
              <td className="r num">{r.dirty || <span className="muted">—</span>}</td>
              <td className="r row-action">
                {!r.b.isBase && r.b.state !== 'merged' && (
                  <button
                    className="btn ghost small"
                    title={r.b.state === 'closed' ? 'Track this branch again' : 'Stop tracking this branch here. Nothing changes in git or the tools.'}
                    onClick={(e) => {
                      e.stopPropagation();
                      track({ branches: [r.b.name], closed: r.b.state !== 'closed' });
                    }}
                  >
                    {r.b.state === 'closed' ? 'Reopen' : 'Close'}
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
