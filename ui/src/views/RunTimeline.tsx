// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { RunAction, RunEvent, RunLog, RunMember, RunView, SavedRunRule } from '../../../src/core/loops/run-types';
import { Icon } from '../icons';
import { runTimeline, type TimelineRow } from '../runTimeline';
import './run-timeline.css';

type Props = {
  run: RunLog;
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
        <time dateTime={dateTime(s.at)} title={new Date(s.at).toLocaleString()}>{clock(s.at)}</time>
        <div>
          <strong>{s.title}</strong>
          {member && <small>{member.title}</small>}
          {s.detail && s.detail!==s.question && <p>{s.detail}</p>}
          {s.evidence && <small>{s.evidence}</small>}
        </div>
      </li>;
    })}
  </ol>;
}

/** Show the same decision view as Activity without a live run or any actions. */
export function GoalExample({reviewer,back}:{reviewer:RunLog['draft']['reviewer'];back:()=>void}) {
  const goalQuote='Keep local evidence of every retry and its result.';
  const options=['Keep a summary only','Save the full local audit report','Record the final pass count'];
  const example:RunEvent={id:'example',at:0,kind:'review',title:'Both reviews agree',basis:'goal',
    question:'Which retry results should I keep?',answer:options[1],
    detail:'Only the full report shows which attempts failed and why.',
    decision:{options,selected:1,recommended:0,goalQuote,reviewer,outcome:'verified'}};
  const [row]=runTimeline({events:[example],state:'running'}).rows;
  return <RunDecision row={row} back={back}/>;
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
  const rule = reviewed?.ruleIndex!==undefined ? history?.run.draft.rules[reviewed.ruleIndex] : undefined;
  const options = decision?.options ?? [];
  const selected = decision?.outcome==='verified' && decision.selected!==undefined &&
    answer && options[decision.selected]===answer ? decision.selected : undefined;
  const otherChoices = options.map((option,i)=>({option,i})).filter(({i})=>i!==selected);
  const chosenDescription = selected===undefined ? undefined : decision?.descriptions?.[selected];
  const reviewer = (decision?.reviewer ?? history?.run.draft.reviewer)==='codex' ? 'Codex' : 'Claude';
  const quote = decision?.goalQuote;
  const checked = decision?.verification;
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
      if (e.key!=='Escape' || e.isComposing || e.defaultPrevented ||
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
        {example ? 'Example' : <time dateTime={dateTime(first.at)}>{day(first.at)} · {clock(first.at)}</time>}
        {member && <span>{member.title}</span>}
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
    {(quote || rule || checked || basis==='Goal') && <div className="rlt-support">
      <strong>{basis || (quote ? 'Goal' : 'Review')}</strong>
      {rule && <p>{rule.question===question ? 'Matched the exact question.' : rule.question}</p>}
      {rule && rule.answer!==answer && decision?.outcome!=='held' && <p>{rule.answer}</p>}
      {quote && <p>{quote}</p>}
      {basis==='Goal' && !quote && <p>{history?.run.draft.goal}</p>}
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
    {history && source && member && <div className="rl-actions rlt-actions">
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
      {reviewed?.confidence!==undefined && <small>{reviewer} · {reviewed.confidence}% reviewer confidence</small>}
      <Steps steps={steps}/>
    </details>}
  </section>;
}

function Entry({row,member,newDay,open}: {
  row:TimelineRow; member?:RunMember; newDay:boolean; open:(button:HTMLButtonElement)=>void;
}) {
  const {first,latest,question,label,status,basis} = row;
  return <li data-state={status}>
    {newDay && <small className="rlt-day">{day(first.at)}</small>}
    <button type="button" data-event={first.id} className="rlt-open" onClick={e=>open(e.currentTarget)}>
      <time dateTime={dateTime(first.at)}>{clock(first.at)}</time>
      <span className="rlt-body">
        <span className="rlt-title">{question || latest.title}</span>
        <span className="rlt-meta">
          {(question || label!==latest.title) && <span className="rlt-status">{label}</span>}
          {basis && <span>{basis}</span>}
          {member && <span title={member.title}>{member.title}</span>}
        </span>
      </span>
      <Icon name="chevronRight" size={14}/>
    </button>
  </li>;
}

export function RunTimeline(props:Props) {
  const {run} = props;
  const [focus,setFocus] = useState(false);
  const [limit,setLimit] = useState(24);
  const [selected,select] = useState<string>();
  const root = useRef<HTMLElement>(null);
  const resume = useRef<{id:string; scroll:number}>();
  const members = new Map(run.members.map(m=>[m.id,m]));
  const {rows,background} = runTimeline(run);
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
      <div className="rl-line">
        <h3 tabIndex={-1}>Activity</h3>
        {(pending.length>0 || focus) && <label className="rl-option">
          <input type="checkbox" checked={focus} onChange={e=>setFocus(e.target.checked)}/>
          Needs you ({pending.length})
        </label>}
      </div>
      {questions>0 && <small>{questions} question{questions===1?'':'s'}{confirmed>0 && ' · '+confirmed+(confirmed===1?' reply':' replies')+' confirmed'}</small>}
      {!visible.length && <p>{focus ? 'No decisions to review.' : 'No questions recorded yet.'}</p>}
      {visible.length>limit && <button type="button" className="link-quiet" onClick={()=>setLimit(n=>n+24)}>Show earlier activity</button>}
      <ol className="rlt-events">
        {visible.slice(-limit).map((row,i,shown)=>{
          const {first} = row;
          const newDay = !i || day(shown[i-1].first.at)!==day(first.at);
          return <Entry key={first.id} row={row} newDay={newDay} member={members.get(first.thread ?? '')} open={button=>{
            resume.current={id:first.id,scroll:button.closest('.rl-main')?.scrollTop ?? 0};
            select(first.id);
          }}/>;
        })}
      </ol>
      {!!background.length && <details className="rlt-audit">
        <summary>Thread updates ({background.length})</summary>
        <Steps steps={background} members={members}/>
      </details>}
    </>}
  </section>;
}
