// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState } from 'react';
import { conflictFileLabel } from '../../../src/core/record/overlap-format';
import type { Project, RecordOverlap, Signal } from '../api';
import { BrandMark } from '../BrandMark';
import { BranchName, toolLabel } from '../bits';
import { amount, conflictDigest, peerOf } from '../branchReview';
import { ago } from '../format';
import { Icon } from '../icons';
import { ConflictFiles } from './ConflictFiles';
import { MergeReviewAction } from './MergeReview';
import './branch-comparison.css';

type Item = Signal | RecordOverlap;
type Actions = {
  repo: Project;
  open?: (branch: string) => void;
  current?: string;
  openThread?: (id: string) => void;
  openHealth?: () => void;
};
type Disclosure = { active?: string; toggle: (id: string) => void };

/** The preference only controls the local explanation. It never hides the underlying pairs. */
export function ConflictSummary({project,pairs}:{project:string; pairs:RecordOverlap[]}) {
  const key = 'nethos:conflict-summary:'+project;
  const [visible,setVisible] = useState(()=>{
    try { return localStorage.getItem(key)!=='off'; } catch { return true; }
  });
  const toggle = ()=>{
    try { localStorage.setItem(key,visible?'off':'on'); } catch { /* Use this view's preference. */ }
    setVisible(!visible);
  };
  if (pairs.length<2 || !pairs.some(o=>o.conflictFiles.length)) return null;
  const digest = visible && conflictDigest(pairs);
  return <div className="conflict-summary">
    {digest && digest.files>0 && <div>
      {digest.partial ? 'At least ' : ''}{amount(digest.files,'distinct file')} across {amount(digest.pairs,'pair')}.
      {!!digest.repeated.length && <details>
        <summary>{amount(digest.repeated.length,'file')} in multiple pairs<Icon name="chevronRight" size={13}/></summary>
        <ul>{digest.repeated.map(([file,n])=><li key={file}><code>{file}</code><span>{amount(n,'pair')}</span></li>)}</ul>
      </details>}
    </div>}
    <button type="button" aria-pressed={visible} onClick={toggle} title="Local conflict summaries for this project. No model calls.">
      {visible?'Hide summary':'Show summary'}
    </button>
  </div>;
}

export function comparisonSummary(o: RecordOverlap) {
  const conflict = o.merge === 'conflict';
  const label = conflict ? 'Merge conflict' : o.severity === 'both-editing' ? 'Overlapping edits'
    : o.severity === 'intent' ? 'Planned overlap' : 'Shared files';
  const count = conflict ? conflictFileLabel(o, 'conflicting file') : amount(o.fileCount, 'shared file');
  const evidence = conflict ? 'Git merge check' : o.merge === 'clean' ? 'Committed tips merge cleanly' : 'Merge unverified';
  return { label, count, evidence };
}

function Side({ side, open, current }: Pick<Actions, 'open' | 'current'> & { side: RecordOverlap['a'] }) {
  const content = <>
    {side.tools.length ? side.tools.map(tool => <span key={tool} title={toolLabel(tool)} aria-label={toolLabel(tool)} role="img">
      <BrandMark name={tool} size={15}/>
    </span>) : <Icon name="branch" size={15}/>}
    <BranchName name={side.branch}/>
  </>;
  return open && current !== side.branch
    ? <button type="button" className="risk-side" onClick={() => open(side.branch)}
        aria-label={'Open branch ' + side.branch} title={'Open ' + side.branch}>
        {content}<Icon name="arrowUpRight" size={14}/>
      </button>
    : <span className="risk-side" aria-current={current === side.branch ? 'true' : undefined}>{content}</span>;
}

function RiskRow({ item, expanded, toggle, ...actions }: Actions & { item: Item; expanded: boolean; toggle: () => void }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const signal = 'rule' in item ? item : undefined;
  const o = 'rule' in item ? item.overlap : item;
  const summary = o && comparisonSummary(o);
  const conflict = o?.merge === 'conflict';
  const label = summary?.label ?? (signal?.rule === 'shared-branch' ? 'Shared branch' :
    signal?.rule === 'behind-base' ? 'Compare changes' : signal?.rule === 'branch-moved' ? 'Check location' :
    signal?.rule === 'stale-dirty' ? 'Unsaved work' : signal?.rule === 'unpushed' ? 'Local commits' :
    signal?.severity === 'info' ? 'Note' : signal?.severity === 'warn' ? 'Warning' : 'Branch risk');
  const pair = o?.a.head && o.b.head ? { project: actions.repo.id, left: { branch: o.a.branch, head: o.a.head },
    right: { branch: o.b.branch, head: o.b.head }, mergeFirst: o.mergeFirst ?? o.a.branch } : undefined;
  const count = summary ? (conflict ? summary.count ?? summary.label : summary.count + (o?.merge === 'clean' ? ' · clean merge' : ' · unchecked')) : label;
  const peer = o && actions.current && peerOf(o,actions.current);
  const age = expanded && o?.firstSeenAt ? ago(o.firstSeenAt) : undefined;
  const branch = signal?.branch;
  const openBranch = !o && branch && actions.open && branch !== actions.current ? () => actions.open?.(branch) : undefined;
  useEffect(() => {
    if (expanded) trigger.current?.scrollIntoView({block: 'nearest'});
  }, [expanded]);
  return <li className="risk-row" data-risk={conflict ? 'conflict' : o?.severity ?? signal?.severity}
    onKeyDown={event => {
      if (!expanded || event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      trigger.current?.focus();
      toggle();
    }}>
    <div className={peer ? 'risk-head risk-peer' : 'risk-head'}>
      <button type="button" ref={trigger} className="risk-toggle" aria-expanded={expanded}
        aria-label={o ? o.a.branch + ' and ' + o.b.branch + ' · ' + count : undefined}
        aria-controls={expanded ? id : undefined} onClick={toggle}>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={16}/>
        {peer && <span className="risk-peer-name"><Side side={peer}/>
          {!peer.threads.length && <span className="risk-idle">No active thread</span>}
        </span>}
        {!o && <span className="risk-title">{signal?.title}</span>}
        <span className="risk-count" title={summary?.evidence}>
          {conflict && <Icon name="merge" size={14}/>}{count}
        </span>
      </button>
      {o && !peer && <div className="risk-pair">
        <Side side={o.a} open={actions.open} current={actions.current}/><Icon name="compare" size={15}/>
        <Side side={o.b} open={actions.open} current={actions.current}/>
      </div>}
      {pair && peer ? <div className="peer-action" hidden={!expanded}>
        <MergeReviewAction pair={pair} openThread={actions.openThread} compact/>
      </div> : pair ? <MergeReviewAction pair={pair} openThread={actions.openThread} compact/>
        : !o && (openBranch || actions.openHealth) ? <button className="risk-open" type="button" onClick={openBranch ?? actions.openHealth}>
            {openBranch ? 'Open' : 'Health'}<Icon name="arrowUpRight" size={15}/>
          </button> : null}
    </div>
    {expanded && <div className="risk-detail" id={id}>
      {o && summary ? <>
        {!peer && <div className="risk-evidence">
          {conflict ? 'Git confirmed the conflict' : summary.label + ' · ' + summary.evidence}
          {age && <> · First seen {age}{age !== 'now' && ' ago'}</>}
        </div>}
        {!pair && !o.conflictFiles.length && <p>Rescan to capture both commits for review.</p>}
        <ConflictFiles key={JSON.stringify([actions.repo.id, o.a.head, o.b.head])}
          repo={actions.repo} openThread={actions.openThread} pair={conflict ? pair : undefined} flat={conflict}
          paths={conflict ? o.conflictFiles : []} total={conflict ? o.conflictFileCount : undefined}
          shared={o.files.map(f => f.path)} sharedCount={o.fileCount}/>
      </> : <>
        {signal?.detail}
      </>}
    </div>}
  </li>;
}

/** Each list owns a single expanded row. */
export function BranchRiskList({ items, disclosure, label='Branch risks', ...actions }: Actions & { items: Item[]; disclosure?: Disclosure; label?:string }) {
  const [active, setActive] = useState<string>();
  const selection = disclosure ?? { active, toggle: (id: string) => setActive(prev => prev === id ? undefined : id) };
  if (!items.length) return null;
  return <ul className="risk-list" aria-label={label}>
    {items.map(item => {
      const key = 'risk:' + ('rule' in item ? item.id : JSON.stringify([item.a.branch, item.b.branch]));
      return <RiskRow {...actions} key={key} item={item} expanded={selection.active === key} toggle={() => selection.toggle(key)}/>;
    })}
  </ul>;
}
