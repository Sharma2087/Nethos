// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { amount, reviewGroups } from '../branchReview';
import type { RecordPacket } from '../api';
import { PipelineCheck } from './PipelineCheck';
import { ConflictFiles } from './ConflictFiles';
import { BranchRiskList, ConflictSummary } from './BranchComparison';
import type { Project } from '../../../src/core/types';

type Check = RecordPacket['evidence']['readiness']['checks'][number];
const names: Record<Check['id'], string> = { thread: 'Agent thread', committed: 'Working tree', ci: 'Automated checks', merges: 'Merge into base', collisions: 'Other branches', order: 'Merge order' };

function Checks({ openThread, project, packet, checks, question, openQuestion, peers, pipeline }: { pipeline?: React.ReactNode; openThread?: (id:string)=>void; project: Project; packet: RecordPacket; checks: Check[]; question?: string; openQuestion?: () => void; peers?: React.ReactNode }) {
  const [filesOpen, setFilesOpen] = useState(false);
  return <ul className="br-checks">{checks.map(c => <li key={c.id} className={'br-check ' + c.state}>
    <span className="br-mark" aria-label={{ pass: 'Passed', fail: 'Blocked', unknown: 'Unverified' }[c.state]}>{c.state === 'pass' ? '✓' : c.state === 'fail' ? '!' : '?'}</span>
    <div>{c.id==='ci' && pipeline ? pipeline : c.id==='collisions' && peers ? peers : <>
      <strong>{c.id==='merges' ? 'Merge into '+packet.base : c.id === 'thread' && question ? 'Waiting for your answer' : names[c.id]}</strong>
      <p>{c.conflictingPaths ? amount(c.conflictingPaths.total,'conflicting file') : c.id === 'thread' && question ? question : c.reason}</p>
    </>}
      {filesOpen && c.conflictingPaths && <ConflictFiles flat openThread={openThread} repo={project} paths={c.conflictingPaths.paths} total={c.conflictingPaths.total}
        pair={packet.head && packet.baseHead ? {project:project.id,left:{branch:packet.branch,head:packet.head},right:{branch:packet.base,head:packet.baseHead},mergeFirst:packet.base} : undefined}/>}

    </div>
    {c.conflictingPaths && <button className="btn ghost small" aria-expanded={filesOpen} onClick={() => setFilesOpen(open => !open)}>{filesOpen ? 'Hide files' : 'View files'}</button>}
    {c.id === 'thread' && openQuestion && <button className="btn ghost small" onClick={openQuestion}>Open thread</button>}
  </li>)}</ul>;
}

export function BranchReview({ openThread, project, packet, at, openQuestion, copy, signals, refresh, notify }: {
  refresh?: () => Promise<void>; notify?: (message:string)=>void;
  openThread?: (id:string)=>void; project: Project; packet: RecordPacket; at: number; openQuestion?: () => void; copy: () => Promise<boolean>; signals: React.ReactNode;
}) {
  const [copied, setCopied] = useState<string>();
  useEffect(() => setCopied(undefined), [packet]);
  const [peersOpen, setPeersOpen] = useState(false);
  const { readiness, overlaps } = packet.evidence;
  const failed = readiness.checks.filter(c => c.state === 'fail');
  const uncertain = readiness.checks.filter(c => c.state === 'unknown');
  const passed = readiness.checks.filter(c => c.state === 'pass');
  const outcome = { ready: 'Ready to merge', 'not-ready': 'Blocked', unverified: 'Unverified' }[readiness.verdict];
  const automation = readiness.checks.find(c => c.id === 'ci');
  const nonPipeline = (c:Check) => c.id !== 'ci';
  // Keep the checks in place when a refresh changes their outcome.
  const visible = (failed.length ? failed : uncertain).filter(nonPipeline);
  if (automation) visible.push(automation);
  const folded = failed.length ? uncertain.filter(nonPipeline) : [];
  const passedOther = passed.filter(nonPipeline);
  const pipeline = !!packet.evidence.ci?.sources?.length &&
    <PipelineCheck project={project} packet={packet} refresh={refresh} notify={notify}/>;
  const ask = packet.says.thread?.phase === 'asked' ? packet.says.thread.ask?.trim() : undefined;
  const question = ask && ask.length > 170 ? ask.slice(0, 169).trimEnd() + '…' : ask;
  const {conflicts,editing,other} = reviewGroups(overlaps,packet.branch);
  const peers = (conflicts.length || editing.length) ? <>
    {!!conflicts.length && <>
      <strong>Conflicts with {amount(conflicts.length,'active branch','active branches')}</strong>
      <ConflictSummary project={project.id} pairs={conflicts}/>
      <BranchRiskList items={conflicts} repo={project} current={packet.branch} openThread={openThread} label="Active branch conflicts"/>
    </>}
    {!!editing.length && <>
      <strong>Uncommitted edits on both sides</strong>
      <BranchRiskList items={editing} repo={project} current={packet.branch} openThread={openThread} label="Concurrent edits"/>
    </>}
  </> : undefined;
  return <>
    <section className="br-section" aria-label="Merge readiness">
      <div className="br-section-heading"><h3>Merge readiness</h3><span className={'br-outcome ' + readiness.verdict}>{outcome}</span></div>
      <div className="br-counts">{[failed.length && amount(failed.length, 'blocker'), uncertain.length && `${uncertain.length} unverified`, passed.length && `${passed.length} passed`].filter(Boolean).join(' · ')}</div>
      {visible.length > 0 && <Checks openThread={openThread} project={project} packet={packet} checks={visible} pipeline={pipeline} question={question} openQuestion={openQuestion} peers={peers} />}
      {!!folded.length && <details className="br-disclosure"><summary>{amount(folded.length, 'unverified check')} · {folded.map(c => names[c.id]).join(', ')}</summary><Checks openThread={openThread} project={project} packet={packet} checks={folded} /></details>}
      {!!passedOther.length && <details className="br-disclosure"><summary>{amount(passedOther.length, automation?.state === 'pass' ? 'other passed check' : 'passed check')}</summary><Checks openThread={openThread} project={project} packet={packet} checks={passedOther} /></details>}
      <div className="br-receipt"><small>Reviewed <time title={new Date(at).toLocaleString()} dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString([], {month:'short', day:'numeric', hour:'numeric',minute:'2-digit'})}</time>{packet.head && <> · <code>{packet.head.slice(0,8)}</code></>}</small>
        <button className="btn ghost small" onClick={async () => setCopied(await copy() ? 'Copied' : 'Copy failed')}>{copied || 'Copy review'}</button></div>
    </section>
    {packet.mismatches.length > 0 && <section className="br-section"><h3>Report discrepancies</h3><ul className="br-notes">{packet.mismatches.map((m,i) => <li key={i}>{m}</li>)}</ul></section>}
    {other.length > 0 && <details className="br-fold" onToggle={e => setPeersOpen(e.currentTarget.open)}><summary>Other branch comparisons <span className="br-number">{other.length}</span></summary>
      {peersOpen && <BranchRiskList items={other} repo={project} current={packet.branch} openThread={openThread}/>}</details>}
    {!!packet.evidence.uncheckedPeers && <p className="muted">{amount(packet.evidence.uncheckedPeers, 'active branch', 'active branches')} still to compare.</p>}
    {signals}
  </>;
}
