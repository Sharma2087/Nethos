// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { RunAction, RunEvent, RunLog, RunMember, RunView, SavedRunRule } from '../../../src/core/loops/run-types';
import { toolLabel } from '../bits';
import { Icon } from '../icons';
import { runTimeline, type TimelineRow } from '../runTimeline';
import { loopBranches } from '../threadLoop';
import './run-timeline.css';

type Props = {
  run: RunLog;
  historyOnly?: boolean;
  thread?: string;
  data: RunView;
  openThread?: (id: string) => void;
  change: (action: RunAction) => void;
  busy: boolean;
};

const clock = (at:number) => new Date(at).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'});
const day = (at:number) => new Date(at).toLocaleDateString(undefined, {month:'short', day:'numeric'});
const dateTime = (at:number) => new Date(at).toISOString();
const useDisplayEffect = typeof window==='undefined' ? useEffect : useLayoutEffect;
// Match the saved-rule library's identity check, independent of how a run matches questions.
const ruleKey = (question:string) => question.trim().toLowerCase().replace(/\s+/g,' ');
const threadLabel = (member:RunMember, showProject=false) =>
  [toolLabel(member.tool),showProject && member.projectName,member.title].filter(Boolean).join(' · ');

function RuleAction({run,data,change,busy,row,member,event}: Props & {
  row: TimelineRow; member:RunMember; event: RunEvent;
}) {
  const rules = (data.savedRules ?? []).filter(r=>r.project===member.project);
  const applied = row.reviewed?.ruleIndex !== undefined ? run.draft.rules[row.reviewed.ruleIndex] :
    run.draft.rules.find(r=>r.question===row.question);
  const question = event.suggestion?.question || applied?.question || event.question || '';
  const answer = event.suggestion?.answer || row.answer || applied?.answer || '';
  const previous = rules.find(r=>ruleKey(r.question)===ruleKey(question)) ??
    (applied && rules.find(r=>ruleKey(r.question)===ruleKey(applied.question)));
  const [editing,setEditing] = useState(false);
  const [draft,setDraft] = useState<{question:string; answer:string; replace?:SavedRunRule; test:boolean}>();
  const [submitted,setSubmitted] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const replace = draft?.replace;
  const test = !!(applied?.test || replace?.test || draft?.test);
  const saved = submitted && !!draft && rules.some(r=>r.question===draft.question.trim() &&
    r.answer===draft.answer.trim() && !!r.test===test && (!replace || r.id===replace.id));
  const stale = replace && !rules.some(r=>r.id===replace.id && r.updatedAt===replace.updatedAt);
  const duplicate = draft && rules.some(r=>r.id!==replace?.id && ruleKey(r.question)===ruleKey(draft.question));
  const unchanged = replace && draft.question.trim()===replace.question && draft.answer.trim()===replace.answer && !!replace.test===test;
  const stored = saved || (!editing && previous?.question===question && previous.answer===answer && (!applied?.test || previous.test));
  useDisplayEffect(()=>{
    if (!editing || saved) {
      if (draft) launcher.current?.focus({preventScroll:true});
      return;
    }
    form.current?.querySelector('textarea')?.focus({preventScroll:true});
    form.current?.scrollIntoView({block:'nearest'});
  },[editing,saved]);
  if (saved || !editing || !draft) return <>
    {stored && <small role="status">Rule saved for {member.projectName}</small>}
    <button ref={launcher} className="link-quiet" type="button" onClick={()=>{
      setEditing(true);
      setSubmitted(false);
      const target=saved ? rules.find(r=>r.question===draft?.question.trim()) : previous;
      setDraft(saved && target ? {question:target.question, answer:target.answer, replace:target, test:!!target.test}
        : {question,answer,replace:target,test:!!applied?.test});
    }}>{previous || saved ? 'Refine rule' : 'Add rule'}</button>
    {event.suggestion && !stored && <button className="btn small ghost" type="button" disabled={busy}
      onClick={()=>change({action:'dismiss-suggestion',id:run.id,event:event.id})}>Dismiss suggestion</button>}
  </>;
  const problem = stale ? 'This rule changed. Cancel and reopen to see the current version.' :
    duplicate ? 'Choose the existing rule to update it or change the question.' :
    [draft.question,draft.answer].some(text=>text.length>600) ? 'Shorten each field to 600 characters.' : '';
  return <form ref={form} className="rlt-rule" onKeyDown={e=>{
    if (e.key==='Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) setEditing(false); }
  }} onSubmit={e=>{
    e.preventDefault();
    if (busy || problem || unchanged || !draft.question.trim() || !draft.answer.trim()) return;
    setSubmitted(true);
    change({action:'save-rule', id:run.id, event:event.id, question:draft.question.trim(),
      answer:draft.answer.trim(), test, replace:replace?.id, updatedAt:replace?.updatedAt});
  }}>
    <div>
      <strong>{event.suggestion ? 'Suggested rule' : 'Rule for future loops'}</strong>
      <small>Save to {member.projectName}. You choose when to use it in a new loop.</small>
    </div>
    {!!rules.length && <label className="rl-label">Save as
      <select className="field" disabled={busy} value={replace?.id ?? ''}
        onChange={e=>setDraft({...draft,replace:rules.find(r=>r.id===e.target.value)})}>
        <option value="">New rule</option>
        {rules.map(r=><option key={r.id} value={r.id}>Update · {r.question}</option>)}
      </select>
    </label>}
    {replace && <details><summary>Current rule</summary><p>{replace.question}</p><p>{replace.answer}</p></details>}
    <label className="rl-label">When asked
      <textarea required disabled={busy} className="field" rows={2} maxLength={600} value={draft.question}
        onChange={e=>setDraft({...draft,question:e.target.value})}/>
    </label>
    <label className="rl-label">Reply
      <textarea required disabled={busy} className="field" rows={2} maxLength={600} value={draft.answer}
        onChange={e=>setDraft({...draft,answer:e.target.value})}/>
    </label>
    <label className="rl-option"><input type="checkbox" checked={test} disabled={busy || applied?.test || replace?.test}
      onChange={e=>setDraft({...draft,test:e.target.checked})}/>Require a passing Docker test</label>
    {problem && <small role="alert">{problem}</small>}
    <div className="rl-actions">
      <button type="submit" className="btn small primary"
        disabled={busy || !draft.question.trim() || !draft.answer.trim() || !!problem || unchanged}>
        {replace ? 'Update rule' : 'Save rule'}
      </button>
      <button className="btn small ghost" disabled={busy} type="button" onClick={()=>setEditing(false)}>Cancel</button>
    </div>
  </form>;
}

function Steps({steps,members}: {steps: RunEvent[]; members?:Map<string,RunMember>}) {
  return <ol className="rlt-steps">
    {steps.map(s=>{
      const member = s.thread && members?.get(s.thread);
      return <li key={s.id}>
        <time dateTime={dateTime(s.at)} title={new Date(s.at).toLocaleString()}>{day(s.at)}<br/>{clock(s.at)}</time>
        <div>
          <strong>{s.title}</strong>
          {member && <small>{threadLabel(member)}</small>}
          {s.detail && s.detail!==s.question && <p>{s.detail}</p>}
          {s.evidence && <small>{s.evidence}</small>}
        </div>
      </li>;
    })}
  </ol>;
}

// These examples never load a real thread or expose actions from a live run.
const exampleGoal='Keep local evidence of every retry and its result.';
function exampleRows(reviewer:RunLog['draft']['reviewer']) {
  const at=(hour:number,minute:number)=>new Date(2026,0,15,hour,minute).getTime();
  const options=['Keep a summary only','Save the full local audit report','Record the final pass count'];
  const events:RunEvent[]=[
    {id:'rule',thread:'Codex · Billing tests',at:at(14,8),kind:'review',title:'Written reply',basis:'rule',ruleIndex:0,
      question:'Which test data should I use for retries?',answer:'Use the local billing fixture.',
      detail:'The question asks for the same retry fixture in different words. The saved reply keeps the test local.',
      decision:{options:[],reviewer,outcome:'verified'}},
    {id:'goal',thread:'Claude · Audit report',at:at(14,19),kind:'review',title:'Both reviews agree',basis:'goal',
      question:'Which retry results should I keep?',answer:options[1],
      detail:'No rule covered this choice. Both reviews picked the full report because the suggested summary would lose individual failures.',
      decision:{options,selected:1,recommended:0,goalQuote:exampleGoal,reviewer,outcome:'verified'}},
    {id:'ask',thread:'Claude · Audit report',at:at(14,36),kind:'owner',title:'Your decision',basis:'none',
      question:'Can I change how long we keep retry logs?',
      detail:'“Changes to log retention periods” requires your input. This would change when retry logs expire. No reply sent.',
      decision:{options:[],reviewer,outcome:'held'}},
  ];
  return runTimeline({events:events.reverse(),state:'running'}).rows;
}

export function ExampleRun({reviewer,selected,select}:{
  reviewer:RunLog['draft']['reviewer'];selected?:string;select:(id?:string)=>void;
}) {
  const rows=exampleRows(reviewer);
  const choice=rows.find(row=>row.first.id===selected);
  const root=useRef<HTMLElement>(null);
  return <section className="rlt rl-example" ref={root} aria-label="Example run">
    {choice ? <RunDecision row={choice} back={()=>{
      select();
      requestAnimationFrame(()=>root.current?.querySelector<HTMLButtonElement>('[data-event="'+choice.first.id+'"]')?.focus());
    }}/> : <>
      <div className="rl-line"><h3>Example run</h3><small>Auto-answer · 2 threads</small></div>
      <p>Goal · {exampleGoal}</p>
      <ol className="rlt-events">{rows.map(row=><Entry key={row.first.id} row={row} example newDay={false}
        threadName={row.first.thread} open={()=>select(row.first.id)}/>)}</ol>
    </>}
  </section>;
}

// Keep one sheet and one focus scope when moving from a timeline row to its decision.
export function RunDecision({row,member,back,history}: {
  row:TimelineRow; member?:RunMember; back:()=>void; history?:Props;
}) {
  const example = !history;
  const busy=history?.busy;
  const {first,latest,steps,question,answer,reviewed,context,source,label,needs,confirmed,resolved,
    decision,requested,status,basis,reason} = row;
  const title = useId();
  const root = useRef<HTMLElement>(null);
  const [copy,setCopy] = useState('');
  const head = steps.findLast(s=>s.head)?.head;
  const rule = reviewed?.ruleIndex!==undefined ? history?.run.draft.rules[reviewed.ruleIndex] ??
    (example ? {question:'Which fixture covers billing retries?',answer} : undefined) : undefined;
  const assessment=decision?.assessment;
  const explainReview=assessment && !reason.includes(assessment);
  const options = decision?.options ?? [];
  const selected = decision?.outcome==='verified' && decision.selected!==undefined &&
    answer && options[decision.selected]===answer ? decision.selected : undefined;
  const otherChoices = options.map((option,i)=>({option,i})).filter(({i})=>i!==selected);
  const chosenDescription = selected===undefined ? undefined : decision?.descriptions?.[selected];
  const reviewer = (decision?.reviewer ?? history?.run.draft.reviewer)==='codex' ? 'Codex' : 'Claude';
  const quote = decision?.goalQuote;
  const checked = decision?.verification;
  const prior = decision?.previousTurn && history?.run.events.find(e=>
    e.thread===first.thread && e.turn===decision.previousTurn && e.kind==='confirmed');
  useDisplayEffect(()=>{
    const el = root.current;
    if (!el) return;
    const container = el.closest('.rl-main');
    if (example) el.scrollIntoView({block:'nearest'});
    else if (container) container.scrollTop=0;
    el.querySelector<HTMLButtonElement>('.rlt-back')?.focus({preventScroll:true});
  },[example]);
  useEffect(()=>{
    const dialog = root.current?.closest('dialog');
    if (!dialog) return;
    const escape = (e:KeyboardEvent) => {
      if (root.current?.closest('[hidden]') || e.key!=='Escape' || e.isComposing || e.defaultPrevented ||
          (e.target instanceof Element && e.target.closest('.rlt-rule'))) return;
      e.preventDefault();
      if (!busy) back();
    };
    dialog.addEventListener('keydown',escape);
    return ()=>dialog.removeEventListener('keydown',escape);
  },[back,busy]);

  return <section className="rlt-decision" ref={root} aria-labelledby={title} data-state={status}>
    <div className="rl-line rlt-nav">
      <button type="button" disabled={busy} className="btn small ghost rlt-back" onClick={back}>
        <Icon name="chevronLeft" size={14}/>{example ? 'Back' : 'Back to activity'}
      </button>
      {member && history?.openThread && <button type="button" className="btn small"
        disabled={busy} onClick={()=>history.openThread!(member.id)}>
        Open thread <Icon name="arrowUpRight" size={13}/>
      </button>}
    </div>
    <div>
      <div className="rlt-byline">
        {example ? 'Example · '+clock(first.at) : <time dateTime={dateTime(first.at)}>{day(first.at)} · {clock(first.at)}</time>}
        {example && first.thread && <span>{first.thread}</span>}
        {member && <span>{threadLabel(member)}</span>}
      </div>
      <h3 id={title}>{question || latest.title}</h3>
      {context && context!==question && context!==reason && (context.length>160 ?
        <details className="rlt-context"><summary>Context</summary><p>{context}</p></details> : <p>{context}</p>)}
    </div>
    <div className="rlt-result">
      <strong className="rlt-status" role="status">
        {answer && confirmed ? 'Reply in thread' : label}{selected!==undefined && ' · Option '+(selected+1)}
      </strong>
      {answer && <>
        <p className="rlt-answer">{answer}</p>
        {selected!==undefined && selected===decision?.recommended && !/\(recommended\)/i.test(answer) && <small>Recommended by the thread</small>}
        {chosenDescription && chosenDescription!==answer && <p>{chosenDescription}</p>}
      </>}
      {reason && reason!==question && reason!==answer && <p className="rlt-why">{reason}</p>}
    </div>
    {(quote || rule || checked || explainReview || basis==='Goal') && <div className="rlt-support">
      <strong>{basis || (quote ? 'Goal' : 'Review')}</strong>
      {rule && <p>{rule.question===question ? 'Matched the exact question.' : rule.question}</p>}
      {rule && rule.answer!==answer && decision?.outcome!=='held' && <p>{rule.answer}</p>}
      {quote && <p>{quote}</p>}
      {basis==='Goal' && !quote && <p>{history?.run.draft.goal}</p>}
      {explainReview && <p><span>{reviewer} review</span> · {assessment}</p>}
      {checked && checked!==reason && <p><span>{reviewer} recheck</span> · {checked}</p>}
    </div>}
    {!!otherChoices.length && <details className="rlt-options">
      <summary>{selected!==undefined ? 'Other options' : 'Options offered'} ({otherChoices.length})</summary>
      <ol>{otherChoices.map(({option,i})=>{
        const description=decision?.descriptions?.[i];
        return <li key={i} value={i+1}>
          <span>{i===decision?.recommended ? option.replace(/\s*\(recommended\)\s*$/i,'') || option : option}</span>
          {i===decision?.selected && decision.outcome==='held' && basis==='Goal' && <small>Proposed only · No reply sent</small>}
          {i===decision?.recommended && <small>Recommended by the thread</small>}
          {description && description!==option && <p>{description}</p>}
        </li>;
      })}</ol>
    </details>}
    {history && !history.historyOnly && source && member && <div className="rl-actions rlt-actions">
      {answer && !requested && !resolved && needs && latest.kind==='owner' && history.run.draft.mode==='assist' &&
        <button type="button" className="link-quiet" onClick={async()=>{
          try { await navigator.clipboard.writeText(answer); setCopy('Copied'); }
          catch { setCopy('Select the reply to copy it'); }
        }}>{copy || 'Copy reply'}</button>}
      <RuleAction row={row} member={member} event={source} {...history}/>
    </div>}
    {!example && <details className="rlt-audit">
      <summary>Review history</summary>
      {member && <p>{member.projectName} · {member.title}</p>}
      {(member?.branch || head) && <code>{[member?.branch,head].filter(Boolean).join(' · ')}</code>}
      {prior && <p>Previous question · {prior.question}<br/>Confirmed reply · {prior.answer}</p>}
      {decision?.firstConfidence!==undefined ?
        <small>{reviewer} · First review {decision.firstConfidence}%{decision.secondConfidence!==undefined && ' · Second review '+decision.secondConfidence+'%'}</small> :
        reviewed?.confidence!==undefined && <small>{reviewer} · {reviewed.confidence}% reviewer confidence</small>}
      <Steps steps={steps}/>
    </details>}
  </section>;
}

function Entry({row,threadName,newDay,open,example}: {
  row:TimelineRow; threadName?:string; newDay:boolean; open:(button:HTMLButtonElement)=>void; example?:boolean;
}) {
  const {first,latest,question,label,status,basis,answer} = row;
  const preview=example && answer;
  return <li data-state={preview ? 'example-reply' : status}>
    {newDay && <small className="rlt-day">{day(first.at)}</small>}
    <button type="button" data-event={first.id} className="rlt-open" onClick={e=>open(e.currentTarget)}>
      <time dateTime={dateTime(first.at)}>{clock(first.at)}</time>
      <span className="rlt-body">
        <span className="rlt-title">{question || latest.title}</span>
        {(preview || row.confirmed) && answer && <span className="rlt-answer-preview">{answer}</span>}
        <span className="rlt-meta">
          {preview ? <span className="rlt-status">{basis==='Goal' ? 'Goal reply' : 'Rule reply'}</span> : <>
            {(question || label!==latest.title) && <span className="rlt-status">{label}</span>}
            {basis && <span>{basis}</span>}
          </>}
          {threadName && <span title={threadName}>{threadName}</span>}
        </span>
      </span>
      <Icon name="chevronRight" size={14}/>
    </button>
  </li>;
}

export function RunTimeline(props:Props) {
  const {run,thread} = props;
  const [scope,setScope] = useState(thread ? 'thread:'+thread : 'all');
  const [focus,setFocus] = useState(false);
  const [limit,setLimit] = useState(24);
  const [selected,select] = useState<string>();
  const root = useRef<HTMLElement>(null);
  const resume = useRef<{id:string; scroll:number}>();
  const members = new Map(run.members.map(m=>[m.id,m]));
  const branches = loopBranches(run.members);
  const scoped = scope.startsWith('thread:') ? scope.slice(7) : undefined;
  const branch = branches.find(b=>b.key===scope);
  const {rows,background} = runTimeline(run,scope==='all' ? undefined :
    scoped ?? new Set(branch?.members.map(m=>m.id)));
  const multipleProjects = new Set(run.members.map(m=>m.project)).size>1;
  const threadName = (id?:string) => {
    const member = id && members.get(id);
    if (member) return threadLabel(member,!branch && multipleProjects) +
      (!branch && member.branch && (scoped || branches.length>1) ? ' · '+member.branch : '');
  };
  const switchScope = (next:string) => {
    setFocus(false);
    setLimit(24);
    setScope(next);
  };
  const current = rows.find(row=>row.first.id===selected);
  const pending = rows.filter(row=>row.needs);
  const visible = focus ? pending : rows;
  const questions = rows.filter(row=>row.question).length;
  const confirmed = rows.filter(row=>row.confirmed).length;
  const active = current?.first.id;
  useDisplayEffect(()=>{
    if (active || !resume.current || !root.current) return;
    const {id,scroll} = resume.current;
    resume.current=undefined;
    const main = root.current.closest('.rl-main');
    if (main) main.scrollTop=scroll;
    const button=Array.from(root.current.querySelectorAll<HTMLButtonElement>('.rlt-open')).find(el=>el.dataset.event===id);
    // Polling can resolve a decision while Needs you is filtered.
    const target = button ?? root.current.querySelector('h3');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  },[active]);
  return <section className="rlt" ref={root} aria-label="Loop activity">
    {current ? <RunDecision history={props} row={current} member={members.get(current.first.thread ?? '')} back={()=>select(undefined)}/> : <>
      <div className="rl-line rlt-toolbar">
        <h3 tabIndex={-1}>Activity</h3>
        {members.size>1 && <select className="field rlt-scope" aria-label="Show activity for"
          value={scope} title={branch?.branch} onChange={e=>switchScope(e.currentTarget.value)}>
          {thread && <option value={'thread:'+thread}>This thread</option>}
          <option value="all">All threads</option>
          {branches.some(b=>b.members.length<members.size) && <optgroup label="Branches">
            {branches.map(b=><option key={b.key} value={b.key}>{multipleProjects && b.project+' · '}{b.branch}</option>)}
          </optgroup>}
          {!thread && <optgroup label="Threads">
            {run.members.map(m=><option key={m.id} value={'thread:'+m.id}>{threadLabel(m,multipleProjects)}{m.branch && ' · '+m.branch}</option>)}
          </optgroup>}
        </select>}
        {(pending.length>0 || focus) && <label className="rl-option">
          <input type="checkbox" checked={focus} onChange={e=>setFocus(e.target.checked)}/>
          Needs you ({pending.length})
        </label>}
      </div>
      <div className="rlt-caption">
        {scoped && <span title={threadName(scoped)}>{threadName(scoped)}</span>}
        {questions>0 && <span>{questions} question{questions===1?'':'s'}{confirmed>0 && ' · '+confirmed+(confirmed===1?' reply':' replies')+' confirmed'}</span>}
      </div>
      {!visible.length && <p>{focus ? 'No decisions to review.' :
        'No questions recorded'+(scoped ? ' for this thread' : branch ? ' for this branch' : '')+(run.state==='running' ? ' yet.' : '.')}</p>}
      {visible.length>limit && <button type="button" className="link-quiet" onClick={()=>setLimit(n=>n+24)}>Show earlier activity</button>}
      <ol className="rlt-events">
        {visible.slice(-limit).map((row,i,shown)=>{
          const {first} = row;
          const newDay = !i || day(shown[i-1].first.at)!==day(first.at);
          return <Entry key={first.id} row={row} newDay={newDay} threadName={scoped ? undefined : threadName(first.thread)} open={button=>{
            resume.current={id:first.id,scroll:button.closest('.rl-main')?.scrollTop ?? 0};
            select(first.id);
          }}/>;
        })}
      </ol>
      {!!background.length && !focus && <details className="rlt-audit" key={scope} open={!rows.length}>
        <summary>Thread updates ({background.length})</summary>
        <Steps steps={background} members={scoped ? undefined : members}/>
      </details>}
    </>}
  </section>;
}
