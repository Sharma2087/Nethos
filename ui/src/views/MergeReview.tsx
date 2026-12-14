// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ConflictPair } from '../../../src/core/record/conflict-review';
import type { ChangeTarget, Finding, ReviewContext, ReviewProvider } from '../../../src/core/record/merge-review';
import { api, BranchReviewError } from '../api';
import { Icon } from '../icons';
import { Spinner } from '../bits';
import { ConflictResolution, SourceDraft, intentQuestion } from './ConflictResolution';
import './merge-review.css';
import { IntegrationDesk } from './IntegrationDesk';

const verdict = {
  combine:'Potentially complementary',
  adapt:'Implementation changes needed',
  decide:'Competing requirements',
  unknown:'Compatibility is unresolved',
  'verify-inputs':'Reconcile the inputs',
};
const pairKey=(p:ConflictPair)=>JSON.stringify([p.project,p.left.branch,p.left.head,p.right.branch,p.right.head,p.mergeFirst]);
type Result = Awaited<ReturnType<typeof api.reviewMerge>>;
function adjustment(target:ChangeTarget, pair:ConflictPair) {
  if (target==='left' || target==='right') return 'Adjust '+pair[target].branch;
  return {both:'Adjust both branches',integration:'Reconcile in the integration branch',undetermined:'Which branch should change is still open'}[target];
}

function Evidence({finding, facts}: {finding:Finding; facts:ReviewContext}) {
  return <><p>{finding.text}</p>{finding.citations.length>0 && <details className="mr-evidence"><summary>Evidence ({finding.citations.length})</summary>
    {finding.citations.map((c,i)=>{
      const source=facts.sources.find(s=>s.id===c.source);
      return source && <div key={i}><small>{source.kind==='ancestor' ? 'Base' : facts.pair[source.side].branch} · {source.label}</small><pre>{c.quote}</pre></div>;
    })}</details>}</>;
}

function ReviewIssue({error,facts,refresh,close}:{error:Error;facts?:ReviewContext;refresh:()=>void;close:()=>void}) {
  const [copy,setCopy]=useState('');
  const issueRef=useRef<HTMLElement>(null);
  useEffect(()=>{
    issueRef.current?.scrollIntoView({block:'nearest'});
  },[error]);
  const issue=error instanceof BranchReviewError ? error.review : undefined;
  const d=issue?.diagnostic;
  const scope=d?.section==='file' && d.fileIndex!==undefined ? facts?.files[d.fileIndex]?.path
    : d?.section==='left'||d?.section==='right' ? facts?.pair[d.section].branch
    : d?.section==='reasoning' ? 'Joint assessment' : undefined;
  const recovery=issue?.recovery ?? (facts?'retry':'refresh');
  const title=d?.phase==='validation' ? 'Review could not be verified' : d?.phase==='provider' ? 'Reviewer could not finish'
    : recovery==='reopen' ? 'Comparison out of date' : recovery==='refresh' ? 'Evidence needs a refresh' : 'Review interrupted';
  return <section className="mr-issue" ref={issueRef}>
    <div role="alert"><strong>{title}</strong>
      <p>{scope && <code>{scope} · </code>}{error.message}</p>
    </div>
    {recovery==='refresh' && <button className="btn small" onClick={refresh}>Refresh evidence</button>}
    {recovery==='reopen' && <button className="btn small" onClick={close}>Back to comparison</button>}
    {d && <details><summary>Diagnostics · <code>{d.code}</code></summary>
      <p>{d.provider==='codex-cli'?'Codex':d.provider==='claude-cli'?'Claude Code':'Local'} · {d.phase} · {(d.elapsedMs/1000).toFixed(1)} s · ID <code>{d.id}</code></p>
      <small>{issue.logged ? <>Saved in <code>diagnostics/branch-reviews.jsonl</code> under Nethos data.</> : 'Couldn’t write the local log.'} Diagnostics exclude code, names and messages.</small>
      <div><button className="btn small" onClick={async()=>{
        try {await navigator.clipboard.writeText(JSON.stringify(d,null,2));setCopy('Copied');}
        catch {setCopy('Clipboard unavailable');}
      }}>Copy diagnostics</button> <small role="status">{copy}</small></div>
    </details>}
  </section>;
}

function BranchCards({pair,facts}:{pair:ConflictPair;facts?:ReviewContext}) {
  return <div className="mr-branches">{(['left','right'] as const).map(side=>{
    const threads=facts?.sources.filter(s=>s.kind==='thread' && s.side===side).length;
    return <div key={side}><Icon name="branch" size={15}/>
      <strong>{pair[side].branch}</strong>
      <small><code>{pair[side].head.slice(0,8)}</code>{threads!==undefined && <> · {threads ? threads+' thread excerpt'+(threads===1?'':'s') : 'Git only'}</>}</small>
    </div>;
  })}</div>;
}

type Completed = {facts:ReviewContext;result:Result};
type Props = {pair:ConflictPair;focusFile?:string;openThread?:(id:string)=>void};
function ReviewDialog({pair,focusFile,openThread,close,onReviewed,previous}: Props & {previous?:Completed;close:()=>void;onReviewed:(value:Completed|undefined)=>void}) {
  const ref=useRef<HTMLDialogElement>(null), request=useRef<AbortController>();
  const [facts,setFacts]=useState<ReviewContext>(), [provider,setProvider]=useState<ReviewProvider>('claude-cli');
  const [sharedId,includeShared]=useState<string>();
  const [result,setResult]=useState<Result>(), [busy,setBusy]=useState(false), [error,setError]=useState<Error>();
  const [revision,setRevision]=useState(0), title=useId();
  const reviewButton=useRef<HTMLButtonElement>(null);
  const verdictHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    if (result) verdictHeading.current?.focus();
  },[result]);
  useEffect(()=>{
    const node=ref.current!, opener=document.activeElement;
    node.showModal();
    return ()=>{request.current?.abort();node.close();if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});};
  },[]);
  // The opener keys this dialog by the exact branch pair and both revisions.
  useEffect(()=>{
    const ctl=new AbortController();
    api.mergeReviewContext(pair,ctl.signal).then(({facts,preferred})=>{
      if (!ctl.signal.aborted) {setFacts(facts);if (!revision) setProvider(preferred);if (!revision && previous?.facts.fingerprint===facts.fingerprint && (!previous.result.sharedId || previous.result.sharedId===facts.shared?.id)) setResult(previous.result);else onReviewed(undefined);}
    },e=>{if (!ctl.signal.aborted) setError(e);});
    return ()=>ctl.abort();
  },[pair,revision]);
  function cancelReview() {
    request.current?.abort();
    request.current=undefined;
    setBusy(false);
    reviewButton.current?.focus({preventScroll:true});
  }
  function refresh() {
    cancelReview();includeShared(undefined);onReviewed(undefined);setFacts(undefined);setResult(undefined);setError(undefined);setRevision(r=>r+1);
  }
  async function run() {
    if (!facts || request.current) return;
    const ctl=new AbortController();
    request.current=ctl;setError(undefined);setBusy(true);
    try {
      const review=await api.reviewMerge(pair,provider,facts.fingerprint,ctl.signal,sharedId);
      if (ctl.signal.aborted) return;
      if (facts.fingerprint!==review.fingerprint || review.sharedId!==sharedId) {
        setFacts(undefined);
        setError(new Error('The review used different evidence. Refresh the comparison.'));
        return;
      }
      setResult(review);onReviewed({facts,result:review});
    } catch (e) {
      if (!ctl.signal.aborted) setError(e as Error);
    } finally {
      if (request.current===ctl && !ctl.signal.aborted) {
        request.current=undefined;
        setBusy(false);
      }
    }
  }
  const advice=result?.advice;
  const limited=facts && !!(facts.limits.length || facts.dirty.length || !facts.base || facts.sampledPaths<facts.changedPaths);
  const blocked=facts?.git==='unknown' || (error instanceof BranchReviewError && error.review.recovery!=='retry');
  return <dialog ref={ref} className="cf-dialog mr-dialog" aria-labelledby={title}
    onCancel={e=>{e.preventDefault();e.stopPropagation();close();}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}}}>
    <header className="cf-top"><div><h2 id={title}>Branch compatibility</h2></div><button autoFocus className="btn ghost" aria-label="Close branch review" onClick={close}><Icon name="close"/></button></header>
    <div className="mr-body">
      {!advice && <BranchCards pair={pair} facts={facts}/>}
      {!facts && !error && <p role="status" className="mr-wait"><Spinner/>Checking the committed revisions and their linked threads…</p>}
      {facts && <><div className="mr-git" data-state={facts.git}><Icon name="merge" size={17}/>
        <div>
          <strong>{facts.git==='conflict' ? 'Git found conflicts in '+facts.conflictCount+(facts.conflictCount===1?' file':' files')
            : facts.git==='clean' ? 'Git found no merge conflicts' : 'Git could not verify this merge'}</strong>
          <small>{facts.sampledPaths} of {facts.changedPaths} changed paths sampled{facts.conflictCount>0 && <> · {facts.files.length} of {facts.conflictCount} conflicting files included</>}</small>
          {limited && !advice && facts.git!=='unknown' && <p className="mr-limit">Partial coverage. The review can assess individual changes. Overall compatibility remains unresolved.</p>}
        </div></div>
        <details className="mr-coverage"><summary>{limited ? 'Evidence and coverage gaps' : 'Evidence included'}</summary>
          <p>Committed changes{facts.base && <> since <code>{facts.base.slice(0,8)}</code></>}. Checked {new Date(facts.checkedAt).toLocaleTimeString()}.</p>
          {facts.dirty.length>0 && <p>Uncommitted edits outside this review in {facts.dirty.join(', ')}.</p>}
          {facts.limits.length>0 && <ul>{facts.limits.map(l=><li key={l}>{l}</li>)}</ul>}
          {facts.sources.map(s=><details key={s.id} className="mr-source"><summary>{s.kind==='ancestor'?'Base':pair[s.side].branch} · {s.kind} · {s.label}</summary><pre>{s.text}</pre></details>)}
        </details></>}
      {facts && !advice && !blocked && <section className="mr-request" aria-busy={busy}>
        {facts.shared && <div className="mr-guidance">
          <label><input type="checkbox" disabled={busy} checked={sharedId===facts.shared.id}
            onChange={e=>includeShared(e.target.checked?facts.shared?.id:undefined)}/> Include shared project context</label>
          <details><summary>Preview brief</summary><pre>{facts.shared.text}</pre></details>
        </div>}
        <div className="mr-controls">
          <label htmlFor={title+'-provider'}>Reviewer</label>
          <select id={title+'-provider'} className="field" disabled={busy} value={provider} onChange={e=>setProvider(e.target.value as ReviewProvider)}>
            <option value="claude-cli">Claude Code</option><option value="codex-cli">Codex</option></select>
          <div className="mr-submit">
            <button className="btn ghost mr-cancel" disabled={!busy} onClick={cancelReview}>Cancel</button>
            <button ref={reviewButton} className="btn primary" aria-disabled={busy} onClick={run}>
              {busy && <Spinner/>}{busy?'Reviewing…':error?'Retry review':'Start review'}
            </button>
          </div>
        </div>
        <p>{provider==='codex-cli'?'Codex':'Claude Code'} reviews the listed excerpts{sharedId ? ' and the project brief' : ''} in a new session. Both threads stay untouched.</p>
      </section>}
      {error && <ReviewIssue error={error} facts={facts} refresh={refresh} close={close}/>}
      {facts && facts.git==='unknown' && !error && <p role="status">Rescan the project and reopen this comparison to verify the commits.</p>}
      {facts && result && advice && <><section className="mr-verdict" data-kind={advice.kind}>
        <small>{result.sharedId && 'Shared context included · '}{result.provider}{result.model && ' · '+result.model} · {new Date(result.checkedAt).toLocaleTimeString()}</small>
        {result.sharedId && facts.shared?.id===result.sharedId && <details className="mr-source"><summary>Brief used for this review</summary><pre>{facts.shared.text}</pre></details>}
        <h3 tabIndex={-1} ref={verdictHeading}><Icon name={advice.kind==='combine'?'merge':advice.kind==='decide'?'branch':'compare'} size={21}/>{verdict[advice.kind]}</h3>{advice.changeIn && <strong className="mr-target">{adjustment(advice.changeIn,pair)}</strong>}<Evidence finding={advice.reasoning} facts={facts}/></section>
        <div className="mr-intents">{(['left','right'] as const).map(s=><section key={s}><h4><Icon name="branch" size={14}/>{pair[s].branch}</h4><code className="mr-commit">{pair[s].head.slice(0,8)}</code>
          <Evidence finding={advice[s]} facts={facts}/>
          {facts.sources.some(x=>x.kind==='thread' && x.side===s) ? facts.sources.filter(x=>x.kind==='thread' && x.side===s).map(x=><div key={x.id} className="mr-thread"><small>{x.label}</small>{openThread && x.threadId && x.replyEligible && <SourceDraft pair={pair} side={s} id={x.threadId} openThread={openThread} text={intentQuestion(pair,s,focusFile)} label="Ask original thread"/>}</div>) : <small>Git evidence only · thread intent unavailable</small>}</section>)}</div>
        {advice.files.length>0 && <section className="mr-files"><h3>Conflicting files</h3>{[...advice.files].sort((a,b)=>Number(b.path===focusFile)-Number(a.path===focusFile)).map(f=><details key={f.path} open={f.path===focusFile || undefined}>
          <summary><code>{f.path}</code><span>{verdict[f.kind]}</span></summary>{f.changeIn && <strong className="mr-target">{adjustment(f.changeIn,pair)}</strong>}<EditCounts facts={facts} path={f.path}/><Evidence finding={f.finding} facts={facts}/></details>)}</section>}
        <section><h3>Validate before landing</h3><ol>{advice.checks.map((check,i)=><li key={i}>{check}</li>)}</ol></section>
        <button className="btn small" onClick={refresh}>Refresh review evidence</button></>}
      <details className="mr-help"><summary><Icon name="info" size={14}/> How compatibility is assessed</summary>
        <p>Git checks whether the commits merge. The reviewer compares the sampled changes and linked thread excerpts. Nethos verifies each citation against its source. Only CI on the combined commit can establish a passing CI result.</p>
      </details>
      {/* Keep the integration draft mounted and disable actions while evidence is being reviewed. */}
      {facts && <div className="mr-followup" ref={node=>{if(node) node.inert=busy;}}>
        <IntegrationDesk fixed={pair}/>
        {!blocked && <ConflictResolution facts={facts} advice={advice} openThread={openThread}/>}
      </div>}
    </div></dialog>;
}

function EditCounts({facts,path}:{facts:ReviewContext;path:string}) {
  const edits=facts.files.find(f=>f.path===path)?.edits;
  if (!edits) return null;
  return <div className="mr-edits"><small>{edits.left.removed===0 && edits.right.removed===0?'Insertions on both sides':'Changes since common ancestor'}</small>
    {(['left','right'] as const).map(side=><span key={side}><Icon name="branch" size={12}/>{facts.pair[side].branch} <code><b>+{edits[side].added}</b> <i>−{edits[side].removed}</i></code></span>)}</div>;
}

export function MergeReviewAction({pair,focusFile,openThread}: Props) {
  const identity=pairKey(pair);
  const [selection,setSelection]=useState<{identity:string;pair:ConflictPair}>();
  const [completed,setCompleted]=useState<Completed>();
  const snapshot=completed && pairKey(completed.facts.pair)===identity ? completed : undefined;
  const finding=snapshot?.result.advice.files.find(f=>f.path===focusFile);
  const outcome=finding?.kind ?? snapshot?.result.advice.kind;
  return <div className="mr-entry">
    {snapshot && outcome && <details className="mr-recap" data-kind={outcome}><summary><Icon name="compare" size={14}/>{verdict[outcome]}</summary>
      <p>{(finding?.finding ?? snapshot.result.advice.reasoning).text}</p><small>{new Date(snapshot.result.checkedAt).toLocaleTimeString()} · {finding?'File review':'Branch review'}{snapshot.result.sharedId && ' · Brief included. Reopen to check the current version.'}</small></details>}
    <button type="button" className="btn small mr-trigger" onClick={()=>setSelection({identity,pair})}>Review both branches</button>
    {selection?.identity===identity && createPortal(<ReviewDialog key={identity} previous={snapshot} pair={selection.pair} focusFile={focusFile}
      openThread={openThread ? id=>{setSelection(undefined);openThread(id);} : undefined} onReviewed={setCompleted} close={()=>setSelection(undefined)}/>,document.body)}</div>;
}
