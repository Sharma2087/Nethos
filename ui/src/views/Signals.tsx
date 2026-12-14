// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { ViewModel } from '../model';
import { SignalRow } from '../bits';
import { BranchComparison } from './BranchComparison';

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

export function SignalsView({ v, open, openThread }: { v: ViewModel; open: (b: string) => void; openThread:(id:string)=>void }) {
  const [rule, setRule] = useState<string>('');
  const [showInfo, setShowInfo] = useState(false);
  const all = v.project.signals.filter((s) => showInfo || s.severity !== 'info');
  const counts = new Map<string, number>();
  for (const s of all) counts.set(s.rule, (counts.get(s.rule) ?? 0) + 1);
  const activeRule = counts.has(rule) ? rule : '';
  const list = all.filter((s) => !activeRule || s.rule === activeRule);

  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="seg">
          <button className={!activeRule ? 'sel' : ''} onClick={() => setRule('')}>
            All {all.length}
          </button>
          {[...counts].map(([r, n]) => (
            <button key={r} className={activeRule === r ? 'sel' : ''} onClick={() => setRule(r)}>
              {RULE_LABEL[r] ?? r} {n}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={showInfo} onChange={(e) => {
            if (!e.target.checked && !all.some(s => s.rule === rule && s.severity !== 'info')) setRule('');
            setShowInfo(e.target.checked);
          }} />
          Include notes (unpushed, cleanup)
        </label>
      </div>
      {!list.length && <div className="empty">{!showInfo && v.project.signals.length ? 'No warnings or risks in this scan. Include notes to see other findings.' : 'No branch risks recorded in this scan.'}</div>}
      {list.map(s => s.overlap
        ? <BranchComparison openThread={openThread} repo={v.project} key={s.id} overlap={s.overlap} open={open} />
        : <SignalRow key={s.id} s={s} onClick={() => s.branch && open(s.branch)} />)}
    </>
  );
}
