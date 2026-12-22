// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { BrandMark } from '../BrandMark';
import { HARBOR_NIGHT, HARBOR_THREADS } from '../sampleWorkflow';
import { SAMPLE_TICKETS } from '../sampleWorkspace';
import { ViewHelp } from './ViewHelp';

const Practice = lazy(() => import('./SampleWorkspace').then(m => ({default:m.SampleWorkspace})));

// Every scene is a local example. It needs no live sessions, models or trackers.
const scenes = [
  { label:'Threads', title:'One of your three agents needs an answer', next:'See overnight rules',
    copy:'Codex is waiting for an API decision. You can answer here with the branch and Jira issue in view.' },
  { label:'Overnight loops', title:'Keep agents working while you’re away', next:'Review the morning log',
    copy:'Auto-answer can unblock a thread during a meeting or overnight. Here a rule answers Claude’s test question. You decide whether to change the API.' },
  { label:'Activity', title:'Review the decision left open', next:'Trace the Jira blocker',
    copy:'Claude got a reply after the test passed. Codex still needs an API decision. Open either question to see the evidence.' },
  { label:'Jira', title:'Trace the rollout delay to HARBOR-8', next:'Open sample sprint',
    copy:'HARBOR-7 has to wait for the compatibility fix. Preview a Jira comment based on the linked merge request.' },
] as const;

const statuses = ['Needs you','Working','Ready for review'];
type Selection = { index:number; select:(index:number)=>void };

function Threads({index, select}: Selection) {
  const thread = HARBOR_THREADS[index];
  return <>
    <div className="tour-list">
      {HARBOR_THREADS.map((row,i) =>
        <button type="button" key={row.id} aria-pressed={i===index} onClick={()=>select(i)} className="tour-thread">
          <span className="tour-tool"><BrandMark name={row.tool.toLowerCase()}/>{row.tool}</span>
          <span>{row.title}</span>
          <span className={i===0?'tour-amber':''}>{statuses[i]}</span>
        </button>)}
    </div>
    <div className="tour-detail" key={thread.id} aria-live="polite">
      <p>{thread.question}</p>
      <small><Icon name="branch"/><code>{thread.branch}</code> · {thread.ticket}</small>
    </div>
  </>;
}

function Overnight({index, select}: Selection) {
  const { reply } = HARBOR_NIGHT[index];
  return <>
    <div className="tour-line"><Icon name="moon"/>Auto-answer <span>2 threads · 8 hours</span></div>
    <div className="tour-list">
      {HARBOR_NIGHT.map((item,i)=><button type="button" key={item.thread.id} className="tour-choice"
        aria-pressed={index===i} onClick={()=>select(i)}>
        <BrandMark name={item.thread.tool.toLowerCase()}/>{item.question}<Icon name="chevronRight"/>
      </button>)}
    </div>
    <div className="tour-detail" key={index} aria-live="polite">
      <strong className={reply?'tour-green':'tour-amber'}><Icon name={reply?'check':'pause'}/>
        {reply?'Automatic reply to Claude':'Held for you'}</strong>
      <p>{reply?'“'+reply+'”':'Your rule covers test fixtures. It leaves API behavior up to you.'}</p>
      <small>{reply?'Matched by meaning · Docker check passed':'No reply sent to Codex'}</small>
    </div>
  </>;
}

function Activity({index, select}: Selection) {
  const event = HARBOR_NIGHT[index];
  return <>
    <div className="tour-list tour-log">
      {HARBOR_NIGHT.map((item,i)=><button type="button" key={item.thread.id} className="tour-event"
        aria-pressed={i===index} onClick={()=>select(i)}>
        <time>{item.at}</time>
        <Icon className={item.reply?'tour-green':'tour-amber'} name={item.reply?'check':'pause'}/>
        <span>{item.thread.tool} · {item.reply?'Reply visible':'Needs you'}</span><Icon name="chevronRight"/>
      </button>)}
    </div>
    <div className="tour-detail" key={event.at} aria-live="polite">
      <p>{event.question}</p>
      {event.reply && <p>“{event.reply}”</p>}
      <small>{event.evidence}</small>
    </div>
  </>;
}

function Jira({preview, setPreview}: {preview:boolean; setPreview:(show:boolean)=>void}) {
  return <>
    <div className="tour-line tour-example-tabs">
      <BrandMark name="jira"/>Plan → Sprint
      <span>Sprint help</span>
      <ViewHelp tab="plan" selected="sprint" project="Harbor"/>
    </div>
    <div className="tour-issues">
      {SAMPLE_TICKETS.filter(issue=>issue.id==='HARBOR-7'||issue.id==='HARBOR-8').map(issue=>
        <div key={issue.id}><Icon name={issue.id==='HARBOR-7'?'story':'bug'}/><code>{issue.id}</code><span>{issue.title}</span>
          <small className={issue.depends.length?'tour-amber':''}>{issue.depends.length?'Blocked by '+issue.depends[0]:issue.rawStatus}</small>
        </div>)}
    </div>
    <div className="tour-detail">
      <button type="button" className="tour-preview" aria-expanded={preview} onClick={()=>setPreview(!preview)}>
        <Icon name={preview?'chevronDown':'chevronRight'}/>Preview comment for HARBOR-8
      </button>
      {preview ? <>
        <p>GitLab MR !42 is open at commit <code>8ec05a3f9b10</code>. The pipeline passed for this commit.</p>
        <small>Posting requires Jira write access. Closing the issue is a separate choice.</small>
      </>
        : <small>Sample only. Nothing will be posted to Jira.</small>}
    </div>
  </>;
}

export function WelcomeTour({ close }: { close: () => void }) {
  const [step, setStep] = useState(0);
  const [selected, select] = useState(0);
  const [question, selectQuestion] = useState(0);
  const [activity, selectActivity] = useState(() => Math.max(0, HARBOR_NIGHT.findIndex(item => !item.reply)));
  const [preview, setPreview] = useState(false);
  const [practice, setPractice] = useState(false);
  const practiceAction = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (practice) return;
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => { dialog?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll:true }); };
  }, [practice]);
  useEffect(() => {
    if (practice) return;
    body.current?.scrollTo(0,0);
    (returning.current ? practiceAction.current : title.current)?.focus({preventScroll:true});
    returning.current = false;
  }, [step, practice]);
  const current = scenes[step];
  const last = step===scenes.length-1;
  // Replace the dialog while practicing so the sample has one focus trap and no live destinations.
  if (practice) return <Suspense fallback={<div className="sample-overlay" role="status">Opening sample…</div>}>
    <Practice initialStep={last?'plan':'coordinate'} initialThread={last?'compat':HARBOR_THREADS[selected].id}
      close={()=>{ returning.current = true; setPractice(false); }}/>
  </Suspense>;
  return <dialog ref={ref} className="welcome-tour" aria-labelledby="welcome-title" aria-describedby="welcome-copy"
    onKeyDown={e=>{
      if ((e.target as Element).closest('dialog')!==ref.current || e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key!=='ArrowLeft' && e.key!=='ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      setStep(s=>Math.max(0,Math.min(scenes.length-1,s+(e.key==='ArrowLeft'?-1:1))));
    }}
    onCancel={e => { if (e.target === ref.current) { e.preventDefault(); close(); } }}>
    <header className="tour-top">
      <span aria-hidden="true" className="logo"/><strong>Nethos</strong>
      <span className="tour-sample">Harbor · Sample</span>
      <button type="button" className="btn ghost" onClick={close}>{last?'Finish tour':'Skip tour'} <Icon name="close"/></button>
    </header>
    <nav aria-label="Walkthrough" className="tour-nav">
      {scenes.map((scene,i)=><button key={scene.label} type="button" aria-current={step===i?'step':undefined}
        onClick={()=>setStep(i)}>{scene.label}</button>)}
    </nav>
    <div className="tour-body" ref={body}>
      <div className="tour-story" key={step}>
        <h1 ref={title} tabIndex={-1} id="welcome-title">{current.title}</h1>
        <p id="welcome-copy">{current.copy}</p>
        <section className="tour-example" aria-label={'Harbor sample · '+current.label}>
          {step===0 && <Threads index={selected} select={select}/>}
          {step===1 && <Overnight index={question} select={selectQuestion}/>}
          {step===2 && <Activity index={activity} select={selectActivity}/>}
          {step===3 && <Jira preview={preview} setPreview={setPreview}/>}
        </section>
      </div>
    </div>
    <footer className="tour-actions">
      {step>0 && <button type="button" className="btn ghost" onClick={()=>setStep(step-1)}><Icon name="chevronLeft"/> Back</button>}
      <button type="button" ref={last?practiceAction:undefined} className={'btn tour-next '+(step===0?'ghost':'primary')} onClick={()=>last?setPractice(true):setStep(step+1)}>
        {current.next} <Icon name="chevronRight"/>
      </button>
      {step===0 && <button type="button" ref={practiceAction} className="btn primary tour-practice" onClick={()=>setPractice(true)}>
        {selected===0?'Try a sample reply':'Open sample thread'}
      </button>}
    </footer>
  </dialog>;
}
