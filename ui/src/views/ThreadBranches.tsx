// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MergePriority, ThreadComparison } from '../../../src/core/merge-priority';
import { api, subscribe } from '../api';
import { Icon } from '../icons';
import { ConflictFiles } from './ConflictFiles';
import { CommitStatusLine } from './CommitStatusLine';
import { MergeReviewAction } from './MergeReview';
import './thread-branches.css';

export function MergeOrder({ first, thread, branch, openThread, changed, canClear = true }: {
  first: MergePriority; thread?: string; branch?: string; openThread?: (id:string) => void; changed?: () => void; canClear?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clear = async () => {
    setBusy(true);
    try {
      await api.mergePriority({action:'clear', project:first.project, base:first.base, id:first.id});
      changed?.();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <div className="merge-order" role="status">
    <Icon name="merge" size={14}/>
    <strong>{branch && branch !== first.branch ? 'Merge on hold' : 'Merge first'}</strong>
    {thread !== first.thread && openThread
      ? <button type="button" className="link-quiet mono" title="Open priority thread" onClick={() => openThread(first.thread)}>{first.branch} ↗</button>
      : <code>{first.branch}</code>}
    <span className="muted">→ {first.base}</span>
    {canClear && <button type="button" className="link-quiet" disabled={busy} onClick={clear}>{busy ? 'Clearing…' : 'Clear priority'}</button>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

function BranchPair({ row, data, openThread }: {
  row: ThreadComparison['peers'][number]; data:ThreadComparison; openThread:(id:string)=>void;
}) {
  const mergeFirst = data.priority?.branch === row.branch ? row.branch : data.branch;
  const pair = { project:data.project, left:{branch:data.branch, head:data.head}, right:{branch:row.branch, head:row.head}, mergeFirst };
  const [show, setShow] = useState(false);
  if (!row.total) return <div className="peer-row">
    <code>{row.branch}</code><span className="muted">{row.total === 0 ? 'Clean' : 'Unchecked'}</span>
  </div>;
  return <div>
    <div className="peer-row">
      <button className="link-quiet" type="button" aria-expanded={show} onClick={() => setShow(!show)}>
        <Icon name={show ? 'chevronDown' : 'chevronRight'} size={14}/>
        <code>{row.branch}</code><span className="warn-text">{row.total} conflicting {row.total === 1 ? 'file' : 'files'}</span>
      </button>
      <MergeReviewAction pair={pair} openThread={openThread} compact/>
    </div>
    {show && <ConflictFiles repo={{root:data.root,id:data.project}} pair={pair} paths={row.paths ?? []} total={row.total} openThread={openThread}/>}
  </div>;
}

export function ThreadBranches({ project, thread, branch, openThread, openBranch, compact = false }: {
  project:string; thread:string; branch:string; openThread:(id:string)=>void; openBranch:(project:string, branch:string)=>void; compact?:boolean;
}) {
  const [data, setData] = useState<ThreadComparison | null>();
  const [error, setError] = useState('');
  const [refresh, check] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const panel = useRef<HTMLDialogElement>(null);
  const retry = () => check(n => n+1);
  useEffect(() => {
    let controller: AbortController | undefined;
    const read = () => {
      controller?.abort();
      controller = new AbortController();
      const {signal} = controller;
      api.threadBranches(project, thread, signal).then(next => {
        if (signal.aborted) return;
        setError('');
        setData(next?.branch === branch && next.project === project ? next : null);
      }, e => {
        if (signal.aborted) return;
        setData(undefined);
        setError(e.message);
      });
    };
    read();
    const stop = subscribe(e => {
      if (e.type === 'updated' || (e.type === 'project-git' && e.project === project)) read();
    },read);
    return () => { controller?.abort(); stop(); };
  }, [project,thread,branch,refresh]);
  const rescan = async () => {
    setBusy(true);
    try { await api.refresh(); retry(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  if (data === null) return null;
  if (!data && compact) {
    const label = error ? 'Rescan branches · ' + error : 'Checking branches…';
    if (!error) return <span className="thread-branch-loading" role="status" title={label} aria-label={label}><Icon name="branch"/></span>;
    return <button className="btn small ghost thread-branch-toggle" type="button" title={label} aria-label={label}
      aria-disabled={busy} onClick={() => { if (!busy) void rescan(); }}><Icon name="refresh"/></button>;
  }
  if (!data) return <div className="thread-branches muted" role="status">
    {error ? <>{error} <button type="button" className="link-quiet" disabled={busy} onClick={rescan}>{busy ? 'Rescanning…' : 'Rescan'}</button></> : 'Checking branches…'}
  </div>;
  const { peers, priority, head, base, commits } = data;
  const collisions = peers.filter(row => row.total);
  const unknown = peers.filter(row => row.total === undefined);
  const clean = peers.filter(row => row.total === 0);
  const version = JSON.stringify([head,base]);
  const mark = async () => {
    if (confirm !== version || busy) return;
    setBusy(true);
    setProblem('');
    try {
      const result = await api.mergePriority({action:'mark', project, base, branch, head, thread});
      setData(old => old && old.base === base ? {...old,priority:result.priority} : old);
      retry();
    } catch (e) { setProblem((e as Error).message); retry(); }
    finally { setBusy(false); setConfirm(undefined); }
  };
  const visitThread = (id:string) => { panel.current?.close(); openThread(id); };
  const details = <div className="thread-branches">
    <div className="branch-line">
      <button type="button" className="link-quiet branch-link" title={branch} onClick={()=>{panel.current?.close();openBranch(project,branch);}}>
        <Icon name="merge" size={14}/><code>{branch}</code>
      </button>
      {commits && commits.kind !== 'ahead' && <CommitStatusLine key={head+base} status={commits}/>}
      {!commits?.included && <button type="button" className="link-quiet peer-toggle" aria-expanded={expanded} onClick={()=>{setConfirm(undefined);setExpanded(!expanded);}}>
        {collisions.length > 0 ? <strong className="warn-text">{collisions.length === 1 ? 'Conflict with ' + collisions[0].branch : 'Conflicts with ' + collisions.length + ' branches'}</strong>
          : unknown.length ? 'Incomplete check' : peers.length ? 'No conflicts' : 'No active peers'}
        {!!unknown.length && <span>{unknown.length} unchecked</span>}
        <span>{peers.length ? peers.length + ' active · ' : ''}last 48h</span>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={13}/>
      </button>}
      {!priority && data.markable && confirm !== version &&
        <button type="button" className="btn small ghost mark-first" onClick={()=>{setProblem('');setExpanded(false);setConfirm(version);}}>Merge first…</button>}
    </div>
    {priority && <MergeOrder key={priority.id} first={priority} branch={branch} thread={thread} openThread={visitThread} canClear={priority.branch === branch} changed={retry}/>}
    {!priority && data.markable && confirm === version && <div className="priority-confirm">
      <div>Mark <code>{branch}</code> first for <code>{base}</code>? Other lanes can keep working. Nethos holds their merge readiness and tells connected agents at check-in. This won’t merge code or lock Git.</div>
      <button type="button" className="btn small" disabled={busy} onClick={mark}>Mark first</button>
      <button type="button" className="btn small ghost" disabled={busy} onClick={()=>setConfirm(undefined)}>Cancel</button>
    </div>}
    {problem && !priority && <div role="alert">{problem}</div>}
    {expanded && !commits?.included && <div className="peer-list">
      <p>Unmerged local branches active in the last 48 hours. Committed changes only. Checked {new Date(data.checkedAt).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}.
        {' '}<button type="button" className="link-quiet" onClick={retry}>Check again</button></p>
      {priority && <p>Keep working. Hold other merges into {base} until {priority.branch} lands or the priority is cleared. Agents see this on check-in. External merges are still possible.</p>}
      {[...collisions,...unknown,...clean].map(row=><BranchPair key={JSON.stringify([head,row.branch,row.head])} row={row} data={data} openThread={visitThread}/>)}
    </div>}
  </div>;
  if (!compact) return details;
  const count = commits?.included ? 0 : collisions.length;
  const incomplete = !commits?.included && unknown.length > 0;
  const held = priority && priority.branch !== branch;
  const warning = count || incomplete || held || commits?.dirty || commits?.kind === 'unknown' || commits?.kind === 'matching';
  const status = commits?.included ? commits.label
    : count ? 'Conflicts with ' + count + (count === 1 ? ' branch' : ' branches')
    : incomplete ? 'Incomplete check' : peers.length ? 'No conflicts with active branches' : 'No active peers';
  const label = ['Branch details', branch, status, count && incomplete && unknown.length + ' unchecked', !commits?.included && 'Last 48h',
    !commits?.included && commits?.kind !== 'ahead' && commits?.label,
    commits?.dirty && commits.dirty + ' uncommitted', held ? 'Merge on hold' : priority && 'Merge first'].filter(Boolean).join(' · ');
  return <>
    <button type="button" className="btn small ghost thread-branch-toggle" aria-haspopup="dialog"
      aria-label={label} title={label} data-warning={!!warning}
      onClick={() => {setExpanded(!!count || incomplete); panel.current?.showModal();}}>
      <Icon name={count || priority || commits?.included ? 'merge' : incomplete ? 'info' : 'branch'}/>
      {count > 0 && count}
    </button>
    {createPortal(<dialog ref={panel} className="cf-dialog thread-branch-panel" aria-label="Branch details"
      onClose={() => {setConfirm(undefined); setExpanded(false);}}
      onClick={e => {if (e.target === e.currentTarget) e.currentTarget.close();}}>
      <header className="cf-top">
        <h2>Branch details</h2>
        <button type="button" className="btn small ghost" aria-label="Close branch details" onClick={() => panel.current?.close()}><Icon name="close"/></button>
      </header>
      {details}
    </dialog>,document.body)}
  </>;
}
