// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { ViewModel } from '../model';
import { BranchRiskList, ConflictSummary } from './BranchComparison';

const RULE_LABEL: Record<string, string> = {
  overlap: 'Branch overlap',
  'shared-branch': 'Shared branch',
  'behind-base': 'Behind base',
  'branch-moved': 'Checkout moved',
  'stale-dirty': 'Idle uncommitted work',
  'missing-checkout': 'Deleted folder',
  unpushed: 'Unpushed',
  'merged-leftover': 'Cleanup',
};

export function SignalsView({
  v,
  open,
  openThread,
}: {
  v: ViewModel;
  open: (b: string) => void;
  openThread: (id: string) => void;
}) {
  const [rule, setRule] = useState<string>('');
  const [showInfo, setShowInfo] = useState(false);
  const all = v.project.signals.filter((s) => showInfo || s.severity !== 'info')
    .sort((a,b)=>Number(b.overlap?.merge==='conflict')-Number(a.overlap?.merge==='conflict'));
  const counts = new Map<string, number>();
  for (const s of all) counts.set(s.rule, (counts.get(s.rule) ?? 0) + 1);
  const conflicts = all.filter((s) => s.overlap?.merge === 'conflict');
  const activeRule = counts.has(rule) || (rule === 'conflicts' && conflicts.length) ? rule : '';
  const list = activeRule === 'conflicts' ? conflicts : all.filter((s) => !activeRule || s.rule === activeRule);

  return (
    <>
      <div className="risk-filters">
        <h2>Branch risks</h2>
        {conflicts.length > 0 && (
          <button
            className="btn small ghost"
            aria-pressed={activeRule === 'conflicts'}
            onClick={() => setRule(activeRule === 'conflicts' ? '' : 'conflicts')}
          >
            {conflicts.length} conflicting {conflicts.length === 1 ? 'pair' : 'pairs'}
          </button>
        )}
        <select
          className="field"
          aria-label="Filter branch risks"
          value={activeRule}
          onChange={(e) => setRule(e.target.value)}
        >
          <option value="">All risks ({all.length})</option>
          {conflicts.length > 0 && <option value="conflicts">Merge conflicts ({conflicts.length})</option>}
          {[...counts].map(([r, n]) => (
            <option key={r} value={r}>
              {RULE_LABEL[r] ?? r} ({n})
            </option>
          ))}
        </select>
        <label className="check">
          <input
            type="checkbox"
            checked={showInfo}
            onChange={(e) => {
              if (!e.target.checked && rule!=='conflicts' && !all.some((s) => s.rule === rule && s.severity !== 'info')) setRule('');
              setShowInfo(e.target.checked);
            }}
          />
          Include notes
        </label>
      </div>
      {!list.length && (
        <div className="empty">
          {!showInfo && v.project.signals.length
            ? 'No warnings or risks in this scan. Include notes to see other findings.'
            : 'No branch risks recorded in this scan.'}
        </div>
      )}
      {activeRule==='conflicts' && <ConflictSummary project={v.project.id} pairs={conflicts.map(s=>s.overlap!)}/>}
      <BranchRiskList key={v.project.id} items={list} repo={v.project} open={open} openThread={openThread} />
    </>
  );
}
