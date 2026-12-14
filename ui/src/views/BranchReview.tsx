// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import { amount } from '../branchReview';
import type { RecordPacket } from '../api';
import { Icon } from '../icons';
import { ConflictFiles } from './ConflictFiles';
import { BranchComparison } from './BranchComparison';
import type { Project } from '../../../src/core/types';

type Check = RecordPacket['evidence']['readiness']['checks'][number];
const names: Record<Check['id'], string> = { thread: 'Agent thread', committed: 'Working tree', ci: 'CI', merges: 'Merge into base', collisions: 'Other branches' };

function Checks({ openThread, project, packet, checks, question, openQuestion, showOverlaps }: { openThread?: (id:string)=>void; project: Project; packet: RecordPacket; checks: Check[]; question?: string; openQuestion?: () => void; showOverlaps?: () => void }) {
  const [filesOpen, setFilesOpen] = useState(false);
  return <ul className="br-checks">{checks.map(c => <li key={c.id} className={'br-check ' + c.state}>
    <span className="br-mark" aria-label={{ pass: 'Passed', fail: 'Blocked', unknown: 'Unverified' }[c.state]}>{c.state === 'pass' ? '✓' : c.state === 'fail' ? '!' : '?'}</span>
    <div><strong>{c.id === 'thread' && question ? 'Waiting for your answer' : names[c.id]}</strong><p>{c.id === 'thread' && question ? question : c.reason}</p>
      {filesOpen && c.conflictingPaths && <ConflictFiles openThread={openThread} repo={project} paths={c.conflictingPaths.paths} total={c.conflictingPaths.total}
        pair={packet.head && packet.baseHead ? {project:project.id,left:{branch:packet.branch,head:packet.head},right:{branch:packet.base,head:packet.baseHead},mergeFirst:packet.base} : undefined}/>}

    </div>
    {c.conflictingPaths && <button className="btn ghost small" aria-expanded={filesOpen} onClick={() => setFilesOpen(open => !open)}>{filesOpen ? 'Hide files' : 'View files'}</button>}
    {c.id === 'thread' && openQuestion && <button className="btn ghost small" onClick={openQuestion}>Open thread</button>}
    {c.id === 'collisions' && showOverlaps && <button className="btn ghost small" onClick={showOverlaps}>View overlaps</button>}
  </li>)}</ul>;
}

export function BranchReview({ openThread, project, packet, at, openQuestion, copy, signals }: {
  openThread?: (id:string)=>void; project: Project; packet: RecordPacket; at: number; openQuestion?: () => void; copy: () => Promise<boolean>; signals: React.ReactNode;
}) {
  const [copied, setCopied] = useState<string>();
  const fold = useRef<HTMLDetailsElement>(null);
  const [peersOpen, setPeersOpen] = useState(false);
  const { readiness, overlaps } = packet.evidence;
  const failed = readiness.checks.filter(c => c.state === 'fail');
  const uncertain = readiness.checks.filter(c => c.state === 'unknown');
  const passed = readiness.checks.filter(c => c.state === 'pass');
  const outcome = { ready: 'Ready to merge', 'not-ready': 'Blocked', unverified: 'Unverified' }[readiness.verdict];
  const visible = failed.length ? failed : uncertain;
  const ask = packet.says.thread?.phase === 'asked' ? packet.says.thread.ask?.trim() : undefined;
  const question = ask && ask.length > 170 ? ask.slice(0, 169).trimEnd() + '…' : ask;
  const showOverlaps = overlaps.length ? () => {
    if (!fold.current) return;
    fold.current.open = true;
    fold.current.querySelector('summary')?.focus({preventScroll:true});
    fold.current.scrollIntoView({block:'start'});
  } : undefined;
  return <>
    <section className="br-section" aria-label="Merge readiness">
      <div className="br-section-heading"><h3>Merge readiness</h3><span className={'br-outcome ' + readiness.verdict}>{outcome}</span></div>
      <div className="br-counts">{[failed.length && amount(failed.length, 'blocker'), uncertain.length && `${uncertain.length} unverified`, passed.length && `${passed.length} passed`].filter(Boolean).join(' · ')}</div>
      {visible.length > 0 && <Checks openThread={openThread} project={project} packet={packet} checks={visible} question={question} openQuestion={openQuestion} showOverlaps={showOverlaps} />}
      {!!uncertain.length && !!failed.length && <details className="br-disclosure"><summary>{amount(uncertain.length, 'unverified check')} · {uncertain.map(c => names[c.id]).join(', ')}</summary><Checks openThread={openThread} project={project} packet={packet} checks={uncertain} showOverlaps={showOverlaps} /></details>}
      {!!passed.length && <details className="br-disclosure"><summary>{amount(passed.length, 'passed check')}</summary><Checks openThread={openThread} project={project} packet={packet} checks={passed} /></details>}
      <div className="br-receipt"><small>Reviewed <time title={new Date(at).toLocaleString()} dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString([], {month:'short', day:'numeric', hour:'numeric',minute:'2-digit'})}</time>{packet.head && <> · <code>{packet.head.slice(0,8)}</code></>}</small>
        <button className="btn ghost small" onClick={async () => setCopied(await copy() ? 'Copied' : 'Copy failed')}>{copied || 'Copy review'}</button></div>
    </section>
    {packet.mismatches.length > 0 && <section className="br-section"><h3>Report discrepancies</h3><ul className="br-notes">{packet.mismatches.map((m,i) => <li key={i}>{m}</li>)}</ul></section>}
    {overlaps.length > 0 && <details ref={fold} className="br-fold" onToggle={e => setPeersOpen(e.currentTarget.open)}><summary>Branch overlaps <span className="br-number">{overlaps.length}</span></summary>
      {peersOpen && overlaps.map(o => <BranchComparison openThread={openThread} key={o.b.branch} repo={project} current={packet.branch} overlap={o} />)}</details>}
    {!!packet.evidence.uncheckedPeers && <p className="muted">Comparison limit reached · {amount(packet.evidence.uncheckedPeers, 'active branch', 'active branches')} still to compare.</p>}
    {signals}
  </>;
}
