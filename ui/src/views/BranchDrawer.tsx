// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { UsageBadge } from '../AccountUsage';
import { StatusChip } from '../StatusChip';
import { useEffect, useId, useRef, useState } from 'react';
import { api, type BranchDetail, type Project, type RecordPacket, type Session } from '../api';
import { packetMarkdown, withPipeline } from '../../../src/core/record/packet';
import { Spinner, StateBadge, ToolTag } from '../bits';
import { Icon } from '../icons';
import type { Track } from './Work';
import { ago, tildify } from '../format';
import { amount, matchesReview, peerOf } from '../branchReview';
import { BranchReview } from './BranchReview';
import { BranchRiskList } from './BranchComparison';
import { commitStatus } from '../../../src/core/commit-status';
import { CommitStatusLine } from './CommitStatusLine';
import { CleanupList } from './Cleanup';
import './branch-drawer.css';

function SessionCard({ s, openThread }: { s: Session; openThread?: (id: string) => void }) {
  const [excerpt, setExcerpt] = useState<string>();
  const [loading, setLoading] = useState(false);
  const toggle = async () => {
    if (excerpt !== undefined) return setExcerpt(undefined);
    setLoading(true);
    try { setExcerpt((await api.session(s.id)).excerpt || 'No readable messages.'); }
    catch (e) { setExcerpt((e as Error).message); }
    finally { setLoading(false); }
  };
  const detail = s.lastPrompt !== s.title && s.lastPrompt ? s.lastPrompt : s.note;
  return <article className="br-session">
    <div className="br-peer-meta"><ToolTag tool={s.tool} /><StatusChip status={s.status} /></div>
    {openThread ? <button className="br-thread-title link-title" onClick={() => openThread(s.id)}>{s.title}</button> : <strong>{s.title}</strong>}
    <details className="br-disclosure"><summary>Thread details</summary>
      {detail && <p>{detail}</p>}
      <div className="br-peer-meta">{s.kind !== 'main' && <span>{s.kind}</span>}{s.model && <span>{s.model}</span>}
        {(s.stats?.linesAdded !== undefined || s.stats?.linesRemoved !== undefined) && <span>+{s.stats?.linesAdded ?? 0} −{s.stats?.linesRemoved ?? 0} lines</span>}
        {s.meta?.cwdAccessDenied ? <span>Folder access blocked</span> : s.meta?.cwdMissing && <span>Folder missing</span>}{s.reportedBranch && s.reportedBranch !== s.branch && <span>Recorded on {s.reportedBranch}</span>}
        {s.createdAt && <span>Started {ago(s.createdAt)} ago</span>}</div>
      <button className="btn small" onClick={toggle} disabled={loading} aria-expanded={excerpt !== undefined}>{loading ? 'Reading…' : excerpt === undefined ? 'Recent messages' : 'Hide messages'}</button>
      {excerpt !== undefined && <div className="excerpt">{excerpt}</div>}
    </details>
  </article>;
}

function Threads({ detail, packet, openThread }: { detail: BranchDetail; packet?: RecordPacket; openThread?: (id: string) => void }) {
  const main = detail.sessions.filter(s => s.kind === 'main');
  const helpers = detail.sessions.filter(s => s.kind !== 'main');
  const report = packet?.says.report;
  return <>
    <section className="br-section"><h3>Agent threads</h3>
      {main.length ? main.map(s => <SessionCard key={s.id} s={s} openThread={openThread} />) : <p className="muted">No tracked conversation on this branch.</p>}
      {!!helpers.length && <details className="br-fold"><summary>Related sessions <span className="br-number">{helpers.length}</span></summary>
        {helpers.map(s => <SessionCard key={s.id} s={s} openThread={openThread} />)}</details>}
    </section>
    {(report || packet?.says.lastMessage) && <details className="br-fold"><summary>{report ? 'Agent report' : 'Last agent message'}</summary>
      {report && <small className="muted">{new Date(report.at).toLocaleString()}{report.head && ' · ' + report.head.slice(0, 8)}</small>}
      <p className="br-prose">{report?.summary ?? packet?.says.lastMessage}</p>
      {!!report?.checks.length && <ul className="br-notes">{report.checks.map((c,i) => <li key={i}><code>{c.command}</code> · {c.result}{c.detail && ' · ' + c.detail}</li>)}</ul>}
    </details>}
    {!!packet?.open.length && <details className="br-fold"><summary>Open questions <span className="br-number">{packet.open.length}</span></summary>
      <ul className="br-notes">{packet.open.map((q,i) => <li key={i}>{q}</li>)}</ul></details>}
    {!!packet?.decisions.length && <details className="br-fold"><summary>Decisions and notes <span className="br-number">{packet.decisions.length}</span></summary>
      <ul className="br-notes">{packet.decisions.map(d => <li key={d.id}><small>{d.source === 'you' ? 'Your decision' : 'Agent note'} · {new Date(d.at).toLocaleDateString()}</small>{d.question && <strong>{d.question}</strong>}{d.text}</li>)}</ul></details>}
  </>;
}

function Changes({ d, openIn }: { d: BranchDetail; openIn: (p: string, app: 'cursor' | 'terminal' | 'reveal') => void }) {
  return <>
    <section className="br-section"><h3>{d.branch.isBase ? 'Base branch' : 'Compared with ' + d.baseBranch}</h3>
      {!d.branch.isBase && <div className="br-metrics">
        <div><small>Commits ahead</small><strong>{d.branch.ahead?.toLocaleString() ?? 'Unknown'}</strong></div>
        <div><small>Commits behind</small><strong>{d.branch.behind?.toLocaleString() ?? 'Unknown'}</strong></div>
        <div><small>Files changed</small><strong>{d.diff?.files.toLocaleString() ?? 'Unknown'}</strong></div>
      </div>}
      {d.diff && <p className="muted">{amount(d.diff.insertions,'line')} added · {amount(d.diff.deletions,'line')} removed</p>}
      {d.branch.upstream && <p className="muted">Upstream · <code>{d.branch.upstream}</code></p>}
      {d.branch.near && <p className="muted">Detached · near <code>{d.branch.near}</code></p>}
    </section>
    <section className="br-section"><h3>Checkouts</h3>
      {!d.worktrees.length && <p className="muted">No checkout for this branch.</p>}
      {d.worktrees.map(w => {
        const s = w.status;
        return <article key={w.path} className="br-checkout"><strong className="mono">{tildify(w.path)}</strong>
          <div className="br-peer-meta"><span>{w.isMain ? 'Main checkout' : w.owner}</span>
            <span>{!w.exists ? 'Folder missing' : !s ? 'Status unknown' : s.conflicted ? amount(s.conflicted, 'unresolved conflict') : s.staged + s.unstaged + s.untracked ? `${s.staged} staged · ${s.unstaged} modified · ${s.untracked} untracked` : 'Clean'}</span>
            {!!s?.aheadUpstream && <span>{s.aheadUpstream} unpushed</span>}</div>
          {w.exists && <div className="br-tools">{(['cursor','terminal','reveal'] as const).map((app,i) => <button key={app} className="btn small" onClick={() => openIn(w.path,app)}>{['Cursor','Terminal','Finder'][i]}</button>)}</div>}
          {!!w.files.length && <details className="br-disclosure"><summary>Uncommitted paths</summary><pre className="br-pre">{w.files.join('\n')}</pre></details>}
        </article>;
      })}
    </section>
    {!!d.commits.length && <details className="br-fold"><summary>{d.branch.isBase || !d.baseHead ? 'Latest commits' : 'Commits outside ' + d.baseBranch} <span className="br-number">{d.commits.length} shown</span></summary>
      <ul className="br-commits">{d.commits.map(c => <li key={c.sha}><code>{c.sha.slice(0,8)}</code><span>{c.subject}</span><small>{ago(c.at)}</small></li>)}</ul>
    </details>}
    {!!d.diff?.top.length && <details className="br-fold"><summary>Most-changed files</summary><pre className="br-pre">{d.diff.top.join('\n')}</pre></details>}
  </>;
}

interface Props {
  returnLabel?: string;
  covered?: boolean;
  notify?: (message:string)=>void;
  project: Project; branch: string; close: () => void; askAbout: (branch: string) => void;
  track: Track; openThread?: (id: string) => void; openBranch?: (branch: string) => void;
}

export function BranchDrawer(props: Props) {
  return <BranchPanel key={JSON.stringify([props.project.id, props.branch])} {...props} />;
}

const tabs = ['Review','Changes','Threads'] as const;
function BranchPanel({ project, branch, close, returnLabel, covered, askAbout, track, openThread, openBranch, notify }: Props) {
  const live = project.branches.find(b => b.name === branch);
  const [tab, setTab] = useState<typeof tabs[number]>('Review');
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<BranchDetail>();
  const [error, setError] = useState('');
  const [response, setResponse] = useState<Awaited<ReturnType<typeof api.packet>>>();
  const [packetError, setPacketError] = useState('');
  const [openError, setOpenError] = useState('');
  const root = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  const baseHead = project.branches.find(b => b.isBase)?.head;
  const currentHead = live?.head;
  const base = project.baseBranch;
  const commits = live && !live.isBase ? commitStatus(project,live) : undefined;
  const eligible = commits?.kind === 'ahead' || commits?.kind === 'matching';
  const [checkCleanup, setCheckCleanup] = useState(false);
  const reviewCleanup = commits?.included && !commits.dirty && !commits.inUse && notify &&
    project.worktrees.some(w=>w.exists && !w.isMain && w.branch === branch && w.head === currentHead);
  useEffect(() => {
    const node = root.current, opener = document.activeElement;
    node?.showModal(); heading.current?.focus({ preventScroll:true });
    return () => { node?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll:true }); };
  }, []);
  useEffect(() => {
    let current = true;
    setDetail(undefined); setError(''); setResponse(undefined); setPacketError('');
    api.branch(project.id, branch).then(d => { if (current) setDetail(d); }, e => { if (current) setError(e.message); });
    if (eligible) api.packet(project.id, branch).then(r => {
      if (!current) return;
      if (r.project?.id !== project.id || r.packet.branch !== branch) setPacketError('This review belongs to a different branch.');
      else setResponse(r);
    }, e => { if (current) setPacketError(e.message); });
    return () => { current = false; };
  }, [project.id, branch, base, currentHead, baseHead, live?.dirty, live?.lastActivityAt, eligible, attempt]);
  useEffect(() => { body.current?.scrollTo(0,0); }, [tab]);
  const stale = detail && (detail.branch.name !== branch || detail.branch.head !== currentHead || detail.baseHead !== baseHead || detail.baseBranch !== base || (response && !matchesReview(detail,response.packet)));
  const tips = new Map(project.branches.map(b=>[b.name,b.head]));
  const peerChanged = response?.packet.evidence.overlaps.some(o=>{
    const peer = peerOf(o,branch);
    return peer?.head && peer.threads.length && tips.get(peer.branch)!==peer.head;
  });
  const packet = !stale && !peerChanged && response ? response.packet : undefined;
  const threadId = packet?.says.thread?.id;
  const openQuestion = openThread && threadId && detail?.sessions.some(s => s.kind === 'main' && s.id === threadId) ? () => openThread(threadId) : undefined;
  const reviewed = new Set(packet?.evidence.overlaps.map(o=>peerOf(o,branch)?.branch));
  const remaining = detail?.signals.filter(s=>!s.overlap || !reviewed.has(peerOf(s.overlap,branch)?.branch)) ?? [];
  const signals = !!remaining.length && <details className="br-fold"><summary>Other branch signals <span className="br-number">{remaining.length}</span></summary>
    <BranchRiskList items={remaining} repo={project} open={openBranch} current={branch} openThread={openThread}/></details>;
  const retry = <button className="btn small" onClick={() => setAttempt(n => n+1)}>Retry</button>;
  const openIn = async (path: string, app: 'cursor' | 'terminal' | 'reveal') => {
    setOpenError('');
    try { await api.open(path,app); } catch (e) { setOpenError((e as Error).message); }
  };
  const refresh = async () => {
    if (!packet) return;
    const result = await api.refreshPipeline(project.id,packet);
    const updated = withPipeline(packet,result);
    if (project.id !== result.project || updated === packet) throw new Error('The review changed. Reopen the branch.');
    setResponse(prev => prev?.packet === packet ? {...prev,packet:updated} : prev);
  };
  const copy = async () => {
    if (!packet) return false;
    try { await navigator.clipboard.writeText(packetMarkdown(packet,project.name)); return true; } catch { return false; }
  };
  return <dialog ref={root} data-covered={covered || undefined} className="drawer branch-review" aria-labelledby={id+'-title'}
    onKeyDown={e => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing ||
          !(e.target instanceof Element) || e.target.closest('dialog') !== e.currentTarget) return;
      // One Escape must never dismiss the feature or conversation underneath.
      e.stopPropagation();
      e.preventDefault();
      const disclosure = e.target.closest('details[open]');
      if (disclosure instanceof HTMLDetailsElement) {
        disclosure.open = false;
        disclosure.querySelector('summary')?.focus();
      } else close();
    }}
    onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }}
    onClick={e => { if (e.target !== root.current) return; const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); }}>
    <header className="br-head">
      <div className="br-heading"><div><div className="br-where"><Icon name="branch" size={15} />{project.name} <span>/</span> Branch</div>
        <h2 id={id+'-title'} ref={heading} tabIndex={-1}>{branch}</h2></div>
        <button className="btn small" onClick={() => askAbout(branch)}>Ask about branch</button>
        <button type="button" className="btn small ghost br-close" onClick={close}><Icon name="chevronLeft" size={16}/>Back{returnLabel && ' to ' + returnLabel}</button>
      </div>
      <div className="br-context">{live && live.state !== 'merged' && live.state !== 'unavailable' && (live.state === 'ready' ? <span>Idle</span> : <StateBadge workingSeenAt={live.workingSeenAt} state={live.state} />)}
        {tab==='Threads' && detail && !stale && [...new Set([...detail.sessions.map(s => s.tool), ...(live?.openTools ?? [])])].map(tool =>
          <UsageBadge key={tool} tool={tool} named />)}
        {commits && !stale ? <CommitStatusLine status={commits}/> : <span>{live?.isBase ? 'Base branch' : <>Base <code>{base}</code></>}</span>}
        {detail && !stale && eligible && !!live?.behind && <span>{amount(live.behind,'commit')} behind</span>}
      </div>
    </header>
    <div className="br-tabs" role="tablist" aria-label="Branch details">{tabs.map((name,i) =>
      <button key={name} id={id+name} type="button" role="tab" aria-selected={tab === name} aria-controls={id+'-panel-'+name} tabIndex={tab === name ? 0 : -1}
        onClick={() => setTab(name)} onKeyDown={e => {
          const next = e.key === 'ArrowRight' ? (i+1)%3 : e.key === 'ArrowLeft' ? (i+2)%3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : undefined;
          if (next === undefined) return;
          e.preventDefault(); setTab(tabs[next]); document.getElementById(id+tabs[next])?.focus();
        }}>{name}{name === 'Threads' && detail && !stale && <span className="br-number">{detail.sessions.filter(s => s.kind === 'main').length}</span>}</button>)}</div>
    <div className="br-body" ref={body}>{tabs.map(name => <div key={name} role="tabpanel" tabIndex={0} id={id+'-panel-'+name} aria-labelledby={id+name} hidden={name !== tab}>
      {name === tab && (error || stale ? <p role="alert">{error || 'The branch or base changed during review.'} {retry}</p> : !detail ? <p role="status"><Spinner /> Reading branch…</p> :
        name === 'Changes' ? <>{openError && <p role="alert">{openError}</p>}<Changes d={detail} openIn={openIn} /></> : name === 'Threads' ? <><Threads detail={detail} packet={packet} openThread={openThread} />{packetError && <p role="alert">Review notes unavailable. {packetError} {retry}</p>}</> :
        !eligible ? <><section className="br-section">
          <h3>{live?.isBase ? 'Base branch' : commits?.included ? commits.dirty ? 'Local edits remain' : 'No commits left to merge' : 'Merge status unknown'}</h3>
          <p className="muted">{live?.isBase ? 'Other branches are compared with this branch.' : !commits?.included ? 'Refresh the project to check its current branches.'
            : commits.dirty ? 'Review uncommitted work in Changes before cleanup.' : commits.inUse ? 'A thread still uses this branch. Keep its checkout.' : reviewCleanup ? !checkCleanup && 'Check for local changes and recent activity before removing a checkout.' : 'No separate checkout to review.'}</p>
          {reviewCleanup && notify && (checkCleanup ? <CleanupList key={branch+currentHead+baseHead} branch={branch} project={project.id} notify={notify}/>
            : <button type="button" className="btn small" onClick={()=>setCheckCleanup(true)}>Review cleanup</button>)}
        </section>{signals}</> :
        peerChanged ? <p role="alert">A compared branch changed. Check merge readiness again. {retry}</p> :
        packet && response ? <BranchReview refresh={refresh} notify={notify} openThread={openThread} project={project} packet={packet} at={response.at} openQuestion={openQuestion} signals={signals} copy={copy} /> :
        <>{packetError ? <p role="alert">Review unavailable. {packetError} {retry}</p> : <p role="status"><Spinner /> Checking merge readiness…</p>}{signals}</>)}
    </div>)}</div>
    {(eligible || live?.state === 'closed') && live && <footer className="br-footer"><span>Nethos tracking</span><button className="btn ghost small" title="Change tracking for this branch and its threads in Nethos" onClick={() => track({ branches:[branch], closed:live.state !== 'closed' })}>{live.state === 'closed' ? 'Resume tracking' : 'Stop tracking'}</button></footer>}
  </dialog>;
}
