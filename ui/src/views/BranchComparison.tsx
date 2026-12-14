// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { conflictFileLabel } from '../../../src/core/record/overlap-format';
import type { RecordOverlap } from '../api';
import { BranchName, ToolTag } from '../bits';
import { Icon } from '../icons';
import { amount } from '../branchReview';
import { ConflictFiles } from './ConflictFiles';
import { MergeReviewAction } from './MergeReview';
import type { Project } from '../../../src/core/types';
import './branch-comparison.css';

type SideProps = { side: RecordOverlap['a']; open?: (branch: string) => void; current?: string };

function BranchSide({ side, open, current }: SideProps) {
  const selected = side.branch === current;
  const contents = <>
    <span className="comparison-branch-label">{selected ? 'Current branch' : !side.tools.length && 'Branch'}
      {side.tools.map(tool => <ToolTag key={tool} tool={tool} />)}
    </span>
    <span className="comparison-name"><Icon name="branch" size={15} /><BranchName name={side.branch} />
      {open && !selected && <Icon name="chevronRight" size={14} />}
    </span>
  </>;
  return open && !selected
    ? <button className="comparison-side" aria-label={'Open branch ' + side.branch} onClick={() => open(side.branch)}>{contents}</button>
    : <div className="comparison-side">{contents}</div>;
}

export function BranchComparison({ openThread, repo, overlap: o, open, current }: { openThread?:(id:string)=>void; repo:Project; overlap: RecordOverlap; open?: SideProps['open']; current?: string }) {
  const [expanded, setExpanded] = useState(false);
  const conflict = o.merge === 'conflict';
  const shared = o.files.map(f => f.path);
  const leadPath = conflict ? o.conflictFiles[0] : shared[0];
  const count = conflict ? conflictFileLabel(o, 'conflicting file') : amount(o.fileCount, 'shared file');
  const label = conflict ? 'Merge conflict' : o.severity === 'both-editing' ? 'Overlapping edits' : o.severity === 'intent' ? 'Planned overlap' : 'Shared files';
  const evidence = conflict ? 'Git merge check' : o.merge === 'clean' ? 'Committed tips merge cleanly' : 'Merge unverified';
  const pair = o.a.head && o.b.head ? {project:repo.id,left:{branch:o.a.branch,head:o.a.head},
    right:{branch:o.b.branch,head:o.b.head},mergeFirst:o.mergeFirst ?? o.a.branch} : undefined;
  return <article className="branch-comparison" data-risk={conflict ? 'conflict' : o.severity} aria-label={label + ' between ' + o.a.branch + ' and ' + o.b.branch}>
    <div className="comparison-heading"><h4><Icon name={conflict ? 'merge' : 'compare'} size={16} />{label}</h4><span>{evidence}</span></div>
    <div className="comparison-pair">
      <BranchSide side={o.a} open={open} current={current} /><span className="comparison-joint" aria-hidden="true"><Icon name="compare" size={16} /></span><BranchSide side={o.b} open={open} current={current} />
    </div>
    <details className="comparison-evidence" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary><Icon name="chevronRight" size={13} /><strong>{count ?? 'File evidence'}</strong>{leadPath && <code title={leadPath}>{leadPath}</code>}</summary>
      {expanded && <ConflictFiles openThread={openThread} key={JSON.stringify([repo.id,o.a.head,o.b.head])} repo={repo}
        pair={conflict ? pair : undefined}
        paths={conflict ? o.conflictFiles : []} total={o.conflictFileCount} shared={shared} sharedCount={o.fileCount}/>}

    </details>
    {pair && <MergeReviewAction key={JSON.stringify(pair)} pair={pair} openThread={openThread}/>}
  </article>;
}
