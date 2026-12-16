// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { BrandMark } from '../BrandMark';
import { HARBOR_THREADS } from '../sampleWorkflow';
import { SAMPLE_TICKETS } from '../sampleWorkspace';
import { ViewHelp } from './ViewHelp';

const Practice = lazy(() => import('./SampleWorkspace').then(m => ({default:m.SampleWorkspace})));

// Every scene is a local example. It needs no live sessions, models or trackers.
const scenes = [
  { label:'Threads', title:'One of your three agents needs an answer', next:'See overnight rules',
    copy:'Codex is waiting on an API decision. You can answer here with the branch and Jira issue in view.' },
  { label:'Overnight loops', title:'Answer routine questions overnight', next:'Review the morning log',
    copy:'Give Claude a standing answer for the test fixture. A model checks each exact match. Other questions wait for you.' },
  { label:'Activity', title:'Which decision is still yours?', next:'Trace the Jira blocker',
    copy:'Claude got the fixture after the test passed. Codex needs a decision on the API. Select an event to see the evidence.' },
  { label:'Jira', title:'See what’s blocking the API rollout', next:'Open sample sprint',
    copy:'The rollout needs HARBOR-8. Preview the update from its linked thread. Posting requires Jira write access and closing the issue is a separate decision.' },
] as const;

const statuses = ['Needs you','Working','Ready for review'];
const fixture = 'Which fixture should I use for older clients?';
const answer = 'Use the legacy error fixture.';
const decision = HARBOR_THREADS[0].question;

function Threads({index, select}: {index:number; select:(index:number)=>void}) {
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

function Overnight() {
  const [held, setHeld] = useState(false);
  return <>
    <div className="tour-line"><Icon name="moon"/>Reply by rule <span>2 threads · 8 hours</span></div>
    <div className="tour-list">
      {[fixture, decision].map((q,i)=><button type="button" key={q} className="tour-choice"
        aria-pressed={held===!!i} onClick={()=>setHeld(!!i)}>
        <BrandMark name={i?'codex':'claude'}/>{q}<Icon name="chevronRight"/>
      </button>)}
    </div>
    <div className="tour-detail" key={String(held)} aria-live="polite">
      <strong className={held?'tour-amber':'tour-green'}><Icon name={held?'pause':'check'}/>
        {held?'Held for you':'Automatic reply to Claude'}</strong>
      <p>{held?'Your rule covers test fixtures. It leaves API behavior up to you.':'“'+answer+'”'}</p>
      <small>{held?'No reply sent to Codex':'Exact match · Reviewer approved · Docker check passed'}</small>
    </div>
  </>;
}

const events = [
  { at:'2:18 AM', icon:'pause', text:'Codex asked about API compatibility', note:decision,
    why:'No matching rule. Review HARBOR-8 before replying.' },
  { at:'1:14 AM', icon:'check', text:'Reply visible in Claude', note:'“'+answer+'”',
    why:'A matching message appeared in the thread. Check the next turn for results.' },
  { at:'1:13 AM', icon:'terminal', text:'Contract test passed', note:'Legacy error response · Exit code 0',
    why:'Docker ran the test on the committed files from test/legacy-contract.' },
];

function Activity() {
  const [index, select] = useState(0);
  const event = events[index];
  return <>
    <div className="tour-list tour-log">
      {events.map((item,i)=><button type="button" key={item.at} className="tour-event"
        aria-pressed={i===index} onClick={()=>select(i)}>
        <time>{item.at}</time>
        <Icon className={i===0?'tour-amber':i===1?'tour-green':''} name={item.icon}/>
        <span>{item.text}</span><Icon name="chevronRight"/>
      </button>)}
    </div>
    <div className="tour-detail" key={event.at} aria-live="polite">
      <p>{event.note}</p><small>{event.why}</small>
    </div>
  </>;
}

function Jira() {
  const [preview, setPreview] = useState(false);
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
      {preview ? <p>GitLab MR !42 is open at commit <code>8ec05a3f9b10</code>. The pipeline passed for this commit.</p>
        : <small>Sample only. Nothing will be posted to Jira.</small>}
    </div>
  </>;
}

export function WelcomeTour({ close }: { close: () => void }) {
  const [step, setStep] = useState(0);
  const [selected, select] = useState(0);
  const [practice, setPractice] = useState(false);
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
    body.current?.scrollTo(0,0);
    title.current?.focus({preventScroll:true});
  }, [step, practice]);
  const current = scenes[step];
  const last = step===scenes.length-1;
  // Replace the dialog while practicing so the sample has one focus trap and no live destinations.
  if (practice) return <Suspense fallback={<div className="sample-overlay" role="status">Opening sample…</div>}>
    <Practice initialStep={last?'plan':'coordinate'} initialThread={last?'compat':HARBOR_THREADS[selected].id}
      close={()=>setPractice(false)}/>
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
          {step===0 ? <Threads index={selected} select={select}/> : step===1 ? <Overnight/> : step===2 ? <Activity/> : <Jira/>}
        </section>
      </div>
    </div>
    <footer className="tour-actions">
      {step>0 && <button type="button" className="btn ghost" onClick={()=>setStep(step-1)}><Icon name="chevronLeft"/> Back</button>}
      <button type="button" className={'btn tour-next '+(step===0?'ghost':'primary')} onClick={()=>last?setPractice(true):setStep(step+1)}>
        {current.next} <Icon name="chevronRight"/>
      </button>
      {step===0 && <button type="button" className="btn primary tour-practice" onClick={()=>setPractice(true)}>
        {selected===0?'Try a sample reply':'Open sample thread'}
      </button>}
    </footer>
  </dialog>;
}
