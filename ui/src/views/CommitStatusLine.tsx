// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { CommitStatus } from '../../../src/core/commit-status';
import { Icon } from '../icons';

export function CommitLabel({ status:s }: {status:CommitStatus}) {
  return <span className="commit-label" data-kind={s.kind}>
    <Icon name={s.included ? s.kind === 'merged' ? 'merge' : 'check' : s.kind === 'ahead' ? 'branch' : 'info'} size={15}/>
    <span>{s.label}{s.via && <> via <code>{s.via}</code></>}</span>
  </span>;
}

export function CommitStatusLine({status:s}: {status:CommitStatus}) {
  return <details className="commit-status">
    <summary>
      <CommitLabel status={s}/>
      {!!s.dirty && <span className="warn-text">{s.dirty} uncommitted</span>}
      {s.inUse && s.included && <span className="muted">Still in use</span>}
      <Icon name="chevronRight" size={13}/>
    </summary>
    <div>{s.detail}</div>
    {s.head && s.targetHead && <div className="commit-ids">
      <span>Tip <code title={s.head}>{s.head.slice(0,8)}</code></span>
      {s.merge && <span>Merge <code title={s.merge}>{s.merge.slice(0,8)}</code></span>}
      <span>Local <code>{s.target}</code> <code title={s.targetHead}>{s.targetHead.slice(0,8)}</code></span>
    </div>}
  </details>;
}
