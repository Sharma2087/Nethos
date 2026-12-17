// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { api } from '../api';
import { REVIEW_LIMIT } from '../../../src/core/loops/preview';
import type { DecisionRecord } from '../../../src/core/loops/decision-review';
import { MergeReviewAction } from './MergeReview';
import { Spinner } from '../bits';
import { Icon } from '../icons';

const states={reviewing:'Reviewing…',ready:'Reviewed',failed:'Review unavailable',superseded:'Evidence changed',interrupted:'Review interrupted'};
const relations={combine:'Potentially complementary',adapt:'Implementation changes needed',decide:'Competing requirements',unknown:'Compatibility unresolved'};
const outcomes={recommend:'Suggested answer',ask:'Question for you',verify:'Check needed'};
export function LoopDecisionReviews({view, stale, openThread, openBranch, pinAnswer, reload}:{
  view:Awaited<ReturnType<typeof api.projectLoop>>; stale:boolean; openThread:(id:string)=>void;
  openBranch:(branch:string)=>void; pinAnswer:(question:string,key:string)=>void; reload:()=>void;
}) {
  const [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const entries=[...(view.decisionReviews??[])].reverse();
  const keys=new Set(view.decisionKeys);
  const canRetry=(r:DecisionRecord)=>!busy && !stale && keys.has(r.key) && entries.length<REVIEW_LIMIT && !entries.some(e=>e.state==='reviewing') &&
    entries.find(e=>e.key===r.key)===r && (r.state==='failed'||r.state==='interrupted');
  async function retry(key:string) {
    setBusy(true);setError('');
    try {await api.retryDecision(view.policy.project,key);reload();} catch(e){setError((e as Error).message);} finally{setBusy(false);}
  }
  if (!view.policy.reviewer && !entries.length) return null;
  return <section className="loop-decisions" aria-label="Decision reviews">
    <header><h4>Decision reviews</h4><small>{view.policy.reviewer==='claude-cli'?'Claude Code':view.policy.reviewer==='codex-cli'?'Codex':'Off'} · {entries.length} of {REVIEW_LIMIT} reviews</small></header>
    {!!view.upcoming?.length && !stale && <details>
      <summary>{entries.length>=REVIEW_LIMIT?'Unreviewed':'Up next'} · {view.upcoming.length} · {view.upcoming[0].priority}</summary>
      <div className="ld-detail">{view.upcoming.map(c=><p key={c.key}>
        <button type="button" className="link-quiet" onClick={()=>openThread(c.thread)}>{c.title}</button> · {c.priority}</p>)}
        <small>In Threads, choose More actions → Review next to change the order. A check already in progress continues.</small>
      </div>
    </details>}
    {!entries.length && <p className="muted small">{view.policy.preview?'Watching for a question or branch conflict in the selected threads.':'Start preview to review questions and branch conflicts as they appear.'}</p>}
    {entries.length===REVIEW_LIMIT && <p className="small muted">This preview has used its review budget. Thread observation continues.</p>}
    {entries.map((r,i)=>{
      const current=!stale && keys.has(r.key), advice=r.advice;
      return <details key={r.key+r.startedAt} open={i===0 || undefined}>
        <summary><span className="ld-outcome">{r.state==='reviewing' && <Spinner/>}{advice?outcomes[advice.kind]:states[r.state]}</span><span>{r.title}</span></summary>
        <div className="ld-detail">
          {r.priority && <small>{r.priority}</small>}
          <small>{r.provider==='claude-cli'?'Claude Code':'Codex'}{r.model && ' · '+r.model} · {new Date(r.finishedAt??r.startedAt).toLocaleTimeString()}
            {!current && ' · Earlier observation'}</small>
          {!!r.branches?.length && <ul className="ld-branches" aria-label="Reviewed branch revisions">{r.branches.map(tip=><li key={tip.branch}>
            <Icon name="branch" size={14}/>{current
              ? <button className="link-quiet" type="button" onClick={()=>openBranch(tip.branch)}>{tip.branch}</button>
              : <span>{tip.branch}</span>}<code title={tip.head}>{tip.head.slice(0,8)}</code></li>)}</ul>}
          {advice && <>{advice.compatibility && <small className="mr-recap" data-kind={advice.compatibility}><Icon name="compare" size={14}/> {relations[advice.compatibility]}</small>}<strong>{advice.conclusion}</strong><p>{advice.rationale}</p><p><b>Next check</b> {advice.check}</p>
            {advice.counterexample && <section className="ld-example" aria-label="Proposed counterexample">
              <strong>Try to disprove this</strong><small>Proposed · untested</small>
              <dl>
                <dt>Input</dt><dd>{advice.counterexample.input}</dd>
                <dt>Prediction</dt><dd>{advice.counterexample.expected}</dd>
                <dt>Would refute it</dt><dd>{advice.counterexample.refutes}</dd>
              </dl>
              <small>{current?'Compare the base and candidate under Plan → Merge order → Combined checks.':'Recheck the current revision before using this example.'}</small>
            </section>}
            <details className="ld-citations"><summary>Supporting evidence ({advice.citations.length})</summary>
              {advice.citations.map((c,j)=><div key={j}><small>{c.label}</small><pre>{c.quote}</pre></div>)}</details>
            {current && <div className="loop-actions"><button type="button" className="btn small" onClick={()=>openThread(r.thread)}>Open thread</button>
              {advice.kind==='ask' && <button type="button" className="btn small primary" onClick={()=>pinAnswer(advice.conclusion,r.key)}>Pin your answer</button>}</div>}</>}
          {current && r.pair && <MergeReviewAction pair={r.pair} openThread={openThread}/>}
          {r.error && <p>{r.error}</p>}
          {canRetry(r) && <button type="button" className="btn small" onClick={()=>void retry(r.key)}>Retry review</button>}
        </div></details>;
    })}
    {error && <p role="alert" className="loop-error">{error}</p>}
  </section>;
}
