// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileTree, FileComparison } from './ConflictComparison';
import type { ConflictPair, FileExplanation } from '../../../src/core/record/conflict-review';
import type { ChangeTarget, Finding, ReviewContext, ReviewProvider } from '../../../src/core/record/merge-review';
import { api, BranchReviewError, type Project } from '../api';
import { Icon } from '../icons';
import { Spinner } from '../bits';
import { ConflictResolution, SourceDraft, intentQuestion } from './ConflictResolution';
import './merge-review.css';
import { IntegrationDesk } from './IntegrationDesk';
import { reviewAssessment } from './reviewAssessment';
import { coversPair } from '../../../src/core/record/review-scope';

export const ReviewProviderContext = createContext<ReviewProvider | undefined>(undefined);
const reviewerNames = {'claude-cli':'Claude Code','codex-cli':'Codex'};

// Resolve once for all rows. If there's no supported preference, open locally
// and let the user choose a reviewer after inspecting the evidence.
export function useReviewProvider(settingsOpen:boolean) {
  const [provider,setProvider]=useState<ReviewProvider>();
  useEffect(()=>{
    setProvider(undefined);
    if (settingsOpen) return;
    let active=true;
    api.settings().then(({settings:{agent}})=>{
      if (active && (agent.provider==='claude-cli' || agent.provider==='codex-cli')) setProvider(agent.provider);
    }).catch(()=>{ /* Keep local preview available. */ });
    return ()=>{active=false;};
  },[settingsOpen]);
  return provider;
}

export const MergePlanContext = createContext<{
  project: string;
  snapshot?: Project;
  target: string;
  plan?: (pair: ConflictPair) => void;
  incoming?: ConflictPair;
  consumed: () => void;
} | undefined>(undefined);

const verdict = {
  combine:'Both behaviors look compatible',
  adapt:'Preserving both behaviors requires a change',
  decide:'A decision is needed',
  unknown:'More evidence needed',
  'verify-inputs':'Check the inputs before choosing a value',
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

function BranchRevisions({pair,facts}:{pair:ConflictPair;facts?:ReviewContext}) {
  return <div className="mr-branches">{(['left','right'] as const).map(side=>{
    const subject=facts?.sources.find(s=>s.side===side && s.kind==='commits')?.text.split('\n')[0].replace(/^[a-f0-9]+\s+/i,'');
    return <div key={side}><Icon name="branch" size={15}/>
      <strong>{pair[side].branch}</strong>
      <small title={subject}>{subject}</small>
    </div>;
  })}</div>;
}

type Completed = {facts:ReviewContext;result:Result};
type Props = {pair:ConflictPair;focusFile?:string;againstBase?:boolean;openThread?:(id:string)=>void};
const rangeLabel=(facts:ReviewContext)=>{
  const start=(facts.batch?.start ?? 0)+1;
  return !facts.files.length?'changes':facts.files.length===1?'file '+start:'files '+start+'–'+(start+facts.files.length-1);
};

function ReviewProgress({scope,provider,cancel}:{scope:ReviewContext;provider:string;cancel:()=>void}) {
  const [start]=useState(Date.now);
  const [seconds,elapsed]=useState(0);
  useEffect(()=>{
    const timer=setInterval(()=>elapsed(Math.floor((Date.now()-start)/1000)),1000);
    return ()=>clearInterval(timer);
  },[start]);
  const threads=scope.sources.filter(s=>s.kind==='thread').length;
  return <section className="mr-running">
    <div>
      <strong role="status"><Spinner/>Checking whether both behaviors can coexist…</strong>
      <small>{provider} · {rangeLabel(scope)} · {threads ? threads+(threads===1?' thread':' threads') : 'Git evidence only'} · {seconds}s</small>
    </div>
    <button type="button" className="btn small" onClick={cancel}>Cancel review</button>
  </section>;
}
function FileNavigator({paths,active,choose,reviewed,group}:{
  paths:string[];active:string;choose:(path:string)=>void;reviewed:Map<number,Completed>;group:number
}) {
  const [filter,setFilter]=useState('');
  const query=filter.trim().toLowerCase();
  const groups=useMemo(()=>new Map(paths.map((p,i)=>[p,Math.floor(i/group)])),[paths,group]);
  const visible=useMemo(()=>query?paths.filter(p=>p.toLowerCase().includes(query)):paths,[query,paths]);
  useEffect(()=>{if (!visible.includes(active)) setFilter('');},[active]);
  return <nav aria-label="Conflicting files">
    {paths.length>6 && <div className="mr-search">
      <Icon name="search" size={15}/>
      <input type="search" className="field mr-filter" placeholder="Filter files" aria-label="Filter conflicting files"
        value={filter} onChange={e=>setFilter(e.target.value)}/>
    </div>}
    {!visible.length && <small>No matching files</small>}
    <FileTree paths={visible} active={active} select={choose} mark={path=>{
      const file=reviewed.get(groups.get(path)!)?.result.advice.files.find(f=>f.path===path);
      return file && <i className="mr-mark" data-kind={file.kind} role="img" aria-label={verdict[file.kind]} title={verdict[file.kind]}><Icon name={file.kind==='combine'?'compare':file.kind==='adapt'?'branch':'info'} size={14}/></i>;
    }}/>
  </nav>;
}

export function ReviewDialog({pair,focusFile,againstBase,openThread,close,onReviewed,previous,startWith}: Props & {previous?:Completed;startWith?:ReviewProvider;close:()=>void;onReviewed?:(value:Completed|undefined)=>void}) {
  const plan=useContext(MergePlanContext);
  const target=plan?.project===pair.project ? plan.target : undefined;
  const [selection,select]=useState<number|string>(focusFile ?? previous?.facts.batch?.index ?? 0);
  const [picked,pick]=useState(focusFile ?? '');
  const [nav,setNav]=useState<ReviewContext['navigation']>();
  const [history,remember]=useState(()=>new Map<number,Completed>(previous ? [[previous.facts.batch?.index ?? 0,previous]] : []));
  const [pending,setPending]=useState<ReviewContext>();
  const [failure,setFailure]=useState<{facts:ReviewContext;error:Error;stale?:boolean}>();
  const [loadError,setLoadError]=useState<Error>();
  const [facts,setFacts]=useState<ReviewContext>();
  const [provider,setProvider]=useState<ReviewProvider>(startWith ?? 'claude-cli');
  const [setupRequest,setupIntegration]=useState<{provider:ReviewProvider}>();
  const coverage=useRef<HTMLDetailsElement>(null);
  const [sharedId,includeShared]=useState<string>();
  const [revision,setRevision]=useState(0), title=useId();
  const ref=useRef<HTMLDialogElement>(null), request=useRef<AbortController>();
  const body=useRef<HTMLDivElement>(null);
  const cache=useRef(new Map<string,FileExplanation>());
  const busy=!!pending;
  const paths=nav?.paths ?? [];
  const position=paths.indexOf(picked);
  const index=facts?.batch?.index ?? 0;
  const cached=history.get(index);
  const result=facts && cached?.facts.fingerprint===facts.fingerprint &&
    (!cached.result.sharedId || cached.result.sharedId===facts.shared?.id) ? cached.result : undefined;
  const error=loadError ?? (failure && failure.facts.fingerprint===facts?.fingerprint ? failure.error : undefined);
  const blocked=facts?.git==='unknown' || (failure?.stale && error===failure.error) || (error instanceof BranchReviewError && error.review.recovery!=='retry');
  useEffect(()=>{
    const node=ref.current!, opener=document.activeElement;
    node.showModal();
    return ()=>{request.current?.abort();node.close();if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{body.current?.scrollTo({top:0});},[picked]);
  // Only crossing a review boundary needs new local excerpts. File navigation
  // never initiates, retargets or cancels a provider request.
  useEffect(()=>{
    const ctl=new AbortController();
    api.mergeReviewContext(pair,ctl.signal,selection).then(({facts,preferred})=>{
      if (ctl.signal.aborted) return;
      setFacts(facts);
      if (!revision) setProvider(startWith ?? preferred);
      setNav(facts.navigation);
      pick(path=>facts.files.some(f=>f.path===path)?path:facts.files[0]?.path ?? '');
      remember(old=>{
        const key=facts.batch?.index ?? 0, entry=old.get(key);
        if (!entry || (entry.facts.fingerprint===facts.fingerprint &&
            (!entry.result.sharedId || entry.result.sharedId===facts.shared?.id))) return old;
        const next=new Map(old); next.delete(key); return next;
      });
      // The named action covers the initial group only, never browsing or a refresh.
      if (!revision && startWith && !previous && facts.git!=='unknown') void run(facts,startWith);
    },e=>{if (!ctl.signal.aborted) setLoadError(e);});
    return ()=>ctl.abort();
  },[pair,revision,selection]);
  // Preserve the last completed range on the opener even if the user
  // browses away while its reviewer is running.
  useEffect(()=>{
    if (facts) onReviewed?.(result ? {facts,result} : Array.from(history.values()).at(-1));
  },[facts,result,history,onReviewed]);
  function loadGroup(group:number|string) {
    select(group);setLoadError(undefined);setFacts(undefined);includeShared(undefined);setRevision(r=>r+1);
  }
  function choose(path:string) {
    if (!nav || !path) return;
    const group=Math.floor(paths.indexOf(path)/nav.groupSize);
    if (group<0) return;
    pick(path);
    if (group!==(facts?.batch?.index ?? selection) || loadError) loadGroup(group);
  }
  function refresh() {
    remember(old=>{const next=new Map(old);next.delete(index);return next;});
    setFailure(undefined);onReviewed?.(undefined);loadGroup(selection);
  }
  function cancelReview() {
    request.current?.abort();request.current=undefined;setPending(undefined);
  }
  async function run(scope:ReviewContext, reviewer:ReviewProvider, brief?:string) {
    if (request.current || scope.git==='unknown') return;
    const ctl=new AbortController();
    request.current=ctl;setFailure(undefined);setPending(scope);
    try {
      const review=await api.reviewMerge(pair,reviewer,scope.fingerprint,ctl.signal,brief,scope.batch?.index);
      if (ctl.signal.aborted) return;
      if (scope.fingerprint!==review.fingerprint || review.sharedId!==brief || (review.providerId && review.providerId!==reviewer)) {
        setFailure({facts:scope,error:new Error('The review did not match this request. Refresh the comparison.'),stale:true});
        return;
      }
      remember(old=>{
        const next=new Map(old);
        next.set(scope.batch?.index ?? 0,{facts:scope,result:review});
        if(next.size>16) next.delete(next.keys().next().value!);
        return next;
      });
    } catch (e) {
      if (!ctl.signal.aborted) setFailure({facts:scope,error:e as Error});
    } finally {
      if (request.current===ctl && !ctl.signal.aborted) {
        request.current=undefined;setPending(undefined);
      }
    }
  }
  const advice=result?.advice;
  const file=advice?.files.find(f=>f.path===picked);
  const evidence=facts?.files.find(f=>f.path===picked);
  const assessment=facts && advice ? reviewAssessment(facts,advice,picked) : undefined;
  const limited=assessment?.limited ?? (facts && !coversPair(facts));
  const nextDecision=assessment?.nextDecision;
  const unreviewed=nav && (paths.find((_,i)=>i>position && !history.has(Math.floor(i/nav.groupSize)))
    ?? paths.find((_,i)=>!history.has(Math.floor(i/nav.groupSize))));
  const lastReview=Array.from(history.values()).at(-1);
  const name=reviewerNames[provider];
  function inspectInputs() {
    const panel=coverage.current;
    if (!panel) return;
    panel.open=true;
    panel.querySelector('summary')?.focus({preventScroll:true});
    panel.scrollIntoView({block:'start'});
  }
  const pathSplit=picked.lastIndexOf('/')+1;
  return <dialog ref={ref} className="cf-dialog mr-dialog" data-files={position<0 ? undefined : paths.length===1 ? 'one' : 'many'} aria-labelledby={title}
    onCancel={e=>{e.preventDefault();e.stopPropagation();close();}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}}}>
    <header className="cf-top">
      <button type="button" autoFocus className="btn ghost small" onClick={close}><Icon name="chevronLeft" size={16}/>Back</button>
      <h2 id={title}>Merge review</h2>
      {paths.length>0 && <span className="mr-count">{paths.length} conflicting {paths.length===1?'file':'files'}</span>}
      {target && <span className="mr-base">Target <code>{target}</code></span>}
    </header>
    <div className="mr-workspace">
      {nav && paths.length>1 && position>=0 && <FileNavigator paths={paths} active={picked} choose={choose} reviewed={history} group={nav.groupSize}/>}
      <div className="mr-body" ref={body}>
        {position>=0 && <div className="mr-file-bar">
          <h3 aria-live="polite" aria-atomic="true"><span>{picked.slice(0,pathSplit)}</span>{picked.slice(pathSplit)}</h3>
          {paths.length>1 && <><select className="field cf-chooser" aria-label="Conflicting file" title={picked} value={picked} onChange={e=>choose(e.target.value)}>
            {paths.map(path=>{
              const slash=path.lastIndexOf('/');
              return <option value={path} key={path}>{slash<0 ? path : path.slice(slash+1)+' · '+path.slice(0,slash)}</option>;
            })}
          </select>
          <div className="mr-step">
            <button type="button" className="btn ghost small" aria-label="Previous file" title="Previous file" disabled={!position} onClick={()=>choose(paths[position-1])}><Icon name="chevronLeft" size={15}/></button>
            <span>{position+1} of {paths.length}</span>
            <button type="button" className="btn ghost small" aria-label="Next file" title="Next file" disabled={position+1===paths.length} onClick={()=>choose(paths[position+1])}><Icon name="chevronRight" size={15}/></button>
          </div></>}
        </div>}
        {!facts && !loadError && <p role="status" className="mr-wait"><Spinner/>Reading both commits and linked threads…</p>}
        {facts && facts.git!=='conflict' && <section className="mr-git">
          <h3>{facts.git==='clean'?'No Git conflicts':'Git couldn’t compare these commits'}</h3>
          {facts.git==='unknown' && <p>Rescan the project and reopen this comparison.</p>}
          <BranchRevisions pair={pair} facts={facts}/>
        </section>}
        {pending && <ReviewProgress scope={pending} provider={name} cancel={cancelReview}/>}
        {failure && !error && facts && failure.facts.batch?.index!==facts.batch?.index && <button type="button" className="link-quiet" onClick={()=>choose(failure.facts.files[0]?.path)}>Review interrupted · Return to {rangeLabel(failure.facts)}</button>}
        {error && <ReviewIssue error={error} facts={failure?.stale ? undefined : facts} refresh={refresh} close={close}/>}
        {facts && !advice && !blocked && !busy && <section className="mr-request">
          <h3>Can both behaviors be preserved?</h3>
          <div className="mr-controls">
            <div>
              <select aria-label="Reviewer" className="field" value={provider} onChange={e=>setProvider(e.target.value as ReviewProvider)}>
                <option value="claude-cli">Claude Code</option><option value="codex-cli">Codex</option>
              </select>
              <button type="button" className="btn primary" onClick={()=>void run(facts,provider,sharedId)}>{error?'Retry review':facts.conflictCount===1?'Review file':'Review '+rangeLabel(facts)}</button>
            </div>
            {lastReview && <button className="link-quiet" onClick={()=>choose(lastReview.facts.files[0]?.path)}>See review of {rangeLabel(lastReview.facts)}</button>}
          </div>
          <small>Shares code and linked thread excerpts{sharedId?' and the project brief':''} with {name}. No edits or tests. <button className="link-quiet" onClick={inspectInputs}>Preview inputs</button></small>
        </section>}
        {facts && !!facts.dirty.length && <small className="mr-warning">Uncommitted changes excluded · {facts.dirty.join(', ')}</small>}
        {facts && result && advice && assessment && <section className="mr-verdict" data-kind={file?.kind ?? advice.kind} key={'advice:'+picked}>
          <div className="mr-byline">
            <small><strong>Nethos review</strong> · {result.provider}{file && ' · '+rangeLabel(facts)+(facts.conflictCount>facts.files.length?' of '+facts.conflictCount:'')} · No tests run</small>
            {nextDecision ? <button className="btn small" title={nextDecision.path} onClick={()=>choose(nextDecision.path)}>Next decision <Icon name="chevronRight" size={14}/></button>
              : unreviewed ? <button className="btn small" title={unreviewed} onClick={()=>choose(unreviewed)}>Next unreviewed file <Icon name="chevronRight" size={14}/></button>
              : assessment.canTest && !againstBase ? <button className="btn primary small" disabled={busy} onClick={()=>setupIntegration({provider:result.providerId ?? provider})}>Set up integration test…</button>
              : assessment.limited && <button className="btn small" onClick={inspectInputs}>Review gaps</button>}
          </div>
          <h3 role="status">{verdict[file?.kind ?? advice.kind]}{file && (assessment.limited || advice.files.length>1 || file.kind!==advice.kind) && ' in this file'}</h3>
          {file?.changeIn ? <strong className="mr-target">{adjustment(file.changeIn,pair)}</strong> :
            !file && advice.changeIn && <strong className="mr-target">{adjustment(advice.changeIn,pair)}</strong>}
          <Evidence finding={file?.finding ?? advice.reasoning} facts={facts}/>
          {!!advice.checks.length && <details className="mr-checks"><summary>Suggested checks ({advice.checks.length})</summary>
            <ol>{advice.checks.map((check,i)=><li key={i}>{check}</li>)}</ol>
          </details>}
          {file && <details className="mr-pair">
            <summary>Both branches</summary>
            <strong>{verdict[advice.kind]}</strong>
            {advice.changeIn && <strong className="mr-target">{adjustment(advice.changeIn,pair)}</strong>}
            <Evidence finding={advice.reasoning} facts={facts}/>
          </details>}
          {file && assessment.summary && <small className="mr-tally">{assessment.summary}</small>}
        </section>}
        {evidence && !evidence.complete && (!file || file.kind==='verify-inputs') && <small className="mr-warning"><Icon name="document" size={14}/>Partial evidence for this file. Check both full versions before resolving.</small>}
        {position>=0 && <FileComparison key={'comparison:'+picked} pair={pair} selected={picked} openThread={openThread} cache={cache.current}/>}
        {facts && <details ref={coverage} className="mr-coverage" key={'coverage:'+facts.fingerprint}>
          <summary>{advice?'Review details':'Preview review inputs'}{!advice && facts.files.length>0 && ' · '+rangeLabel(facts)}{limited && ' · limited coverage'}{sharedId && !advice && ' · brief included'}</summary>
          {facts.shared && !advice && !blocked && <div className="mr-guidance">
            <label><input type="checkbox" disabled={busy} checked={sharedId===facts.shared.id}
              onChange={e=>includeShared(e.target.checked?facts.shared?.id:undefined)}/> Include shared project context</label>
            <details><summary>Preview brief</summary><pre>{facts.shared.text}</pre></details>
          </div>}
          {result && advice && <>
            <small>{result.provider}{result.model && ' · '+result.model}{result.effort && ' · '+result.effort+' reasoning requested'} · {new Date(result.checkedAt).toLocaleTimeString()}</small>
            {result.sharedId && facts.shared?.id===result.sharedId && <details className="mr-source"><summary>Included project brief</summary><pre>{facts.shared.text}</pre></details>}
            {!!result.rejected?.length && <details><summary>File evidence · {result.repaired?.length ?? 0} corrected, {result.rejected.length-(result.repaired?.length ?? 0)} need review</summary>
              {result.rejected.map(path=><p key={path}><code>{path}</code> · {result.repaired?.includes(path)?'Both citations verified':'Inspect both versions'}</p>)}</details>}
            <details><summary>What each branch changes</summary><div className="mr-intents">{(['left','right'] as const).map(s=><section key={s}><h4><Icon name="branch" size={14}/>{pair[s].branch}</h4><code className="mr-commit">{pair[s].head.slice(0,8)}</code>
              <Evidence finding={advice[s]} facts={facts}/>
              {facts.sources.some(x=>x.kind==='thread' && x.side===s) ? facts.sources.filter(x=>x.kind==='thread' && x.side===s).map(x=><div key={x.id} className="mr-thread"><small>{x.label}</small>{openThread && x.threadId && x.replyEligible && <SourceDraft pair={pair} side={s} id={x.threadId} openThread={openThread} text={intentQuestion(pair,s,picked || undefined)} label="Ask original thread"/>}</div>) : <small>Git evidence only · thread intent unavailable</small>}</section>)}</div></details>
            <button className="btn small" disabled={busy} onClick={refresh}>Refresh review evidence</button>
          </>}
          {position>=0 && <BranchRevisions pair={pair} facts={facts}/>}
          <p>Checked {new Date(facts.checkedAt).toLocaleTimeString()} · <code>{pair.left.head.slice(0,8)}</code> and <code>{pair.right.head.slice(0,8)}</code>{facts.base && <> since <code>{facts.base.slice(0,8)}</code></>} · {facts.sampledPaths} of {facts.changedPaths} changed paths</p>
          {evidence && <EditCounts facts={facts} path={picked}/>}
          {facts.limits.length>0 && <ul>{facts.limits.map(l=><li key={l}>{l}</li>)}</ul>}
          {!againstBase && limited && advice && <p>Automatic integration needs complete evidence for both branches. You can still prepare a manual checkout below.</p>}
          {facts.sources.map(s=><details key={s.id} className="mr-source"><summary>{s.kind==='ancestor'?'Base':pair[s.side].branch} · {s.kind} · {s.label}</summary><pre>{s.text}</pre></details>)}
        </details>}
        {!againstBase && <div className="mr-followup" ref={node=>{if(node) node.inert=busy || !!blocked || !facts;}}>
          {facts && !blocked && <ConflictResolution facts={facts} advice={advice} openThread={openThread}/>}
          <IntegrationDesk fixed={pair} setupRequest={setupRequest} project={target ? plan?.snapshot : undefined} openThread={openThread}/>
          {target && plan?.plan && <button className="btn small" disabled={busy} onClick={()=>{close();plan.plan?.(pair);}}>Plan merge order <Icon name="arrowUpRight" size={14}/></button>}
        </div>}
      </div>
    </div></dialog>;
}

function EditCounts({facts,path}:{facts:ReviewContext;path:string}) {
  const edits=facts.files.find(f=>f.path===path)?.edits;
  if (!edits) return null;
  return <div className="mr-edits"><small>{edits.left.removed===0 && edits.right.removed===0?'Insertions on both sides':'Changes since common ancestor'}</small>
    {(['left','right'] as const).map(side=><span key={side}><Icon name="branch" size={12}/>{facts.pair[side].branch} <code><b>+{edits[side].added}</b> <i>−{edits[side].removed}</i></code></span>)}</div>;
}

export function MergeReviewAction({pair,focusFile,againstBase,openThread,compact}: Props & {compact?:boolean}) {
  const identity=pairKey(pair);
  const preference=useContext(ReviewProviderContext);
  const preferred=againstBase ? undefined : preference;
  const [selection,setSelection]=useState<{identity:string;pair:ConflictPair;startWith?:ReviewProvider}>();
  const [completed,setCompleted]=useState<Completed>();
  const snapshot=completed && pairKey(completed.facts.pair)===identity &&
    (!focusFile || completed.facts.files.some(f=>f.path===focusFile)) ? completed : undefined;
  const finding=snapshot?.result.advice.files.find(f=>f.path===focusFile);
  const outcome=finding?.kind ?? snapshot?.result.advice.kind;
  const reviewer=!snapshot && preferred ? reviewerNames[preferred] : undefined;
  const label=snapshot ? 'View review' : againstBase ? 'Review conflict' : reviewer ? 'Review with '+reviewer : compact ? 'Review' : 'Review both branches';
  const notice=reviewer ? 'Shares code and linked thread excerpts with '+reviewer+' for a read-only review of up to 10 conflicts. No edits or tests.' : undefined;
  const scope=snapshot && snapshot.facts.batch && snapshot.facts.batch.count>1
    ? 'Files '+(snapshot.facts.batch.start+1)+'–'+(snapshot.facts.batch.start+snapshot.facts.files.length)+' · ' : '';
  return <div className="mr-entry">
    {snapshot && outcome && <details className="mr-recap" data-kind={outcome}><summary><Icon name="compare" size={14}/>{scope}{verdict[outcome]}</summary>
      <p>{(finding?.finding ?? snapshot.result.advice.reasoning).text}</p><small>{new Date(snapshot.result.checkedAt).toLocaleTimeString()} · {finding?'File review':'Branch review'}{snapshot.result.sharedId && ' · Brief included. Reopen to check the current version.'}</small></details>}
    <button type="button" className={compact ? 'risk-open' : 'btn small mr-trigger'}
      aria-haspopup="dialog" title={notice}
      aria-label={(againstBase || reviewer || snapshot ? label : 'Review both branches')+' · '+pair.left.branch+' and '+pair.right.branch}
      onClick={()=>setSelection({identity,pair,startWith:snapshot?undefined:preferred})}>
      {label}{compact && <Icon name="arrowUpRight" size={14}/>}
    </button>
    {selection?.identity===identity && createPortal(<ReviewDialog key={identity} againstBase={againstBase} previous={snapshot} startWith={selection.startWith} pair={selection.pair} focusFile={focusFile}
      openThread={openThread ? id=>{setSelection(undefined);openThread(id);} : undefined} onReviewed={setCompleted} close={()=>setSelection(undefined)}/>,document.body)}</div>;
}
