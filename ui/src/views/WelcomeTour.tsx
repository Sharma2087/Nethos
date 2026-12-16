// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { BrandMark } from '../BrandMark';
import { HARBOR_THREADS } from '../sampleWorkflow';
import { ViewHelp } from './ViewHelp';

// Every scene is a local example. It needs no live sessions, models or trackers.
const scenes = [
  { label:'Threads', title:'See which agent needs you', next:'See overnight loops',
    copy:'Nethos groups your coding sessions by project. Select a thread to check the branch and see what the agent needs.' },
  { label:'Overnight loops', title:'Keep routine work moving overnight', next:'Review activity',
    copy:'Pick threads and an end time. Nethos can send your saved reply when the question matches and a reviewer agrees. Try both questions.' },
  { label:'Activity', title:'Review the overnight decisions', next:'See Jira updates',
    copy:'Select an event to see what passed, which reply reached a thread and what still needs your decision.' },
  { label:'Jira', title:'See what’s holding up your sprint', next:'Open workspace',
    copy:'Review Jira blockers in Plan. With write access, you can share progress automatically from a linked thread. You confirm the move to Done.' },
] as const;

const statuses = ['Needs you','Working','Ready for review'];
const fixture = 'Which fixture should I use for older clients?';
const answer = 'Use the legacy error fixture.';
const decision = 'Can we stop supporting older clients?';

function Threads() {
  const [index, select] = useState(0);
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
      <small><Icon name="branch"/><code>{thread.branch}</code> · {thread.ticket}</small>
      <p>{index===0?'Should older clients keep the original error format when we roll out API v2?':thread.question}</p>
    </div>
  </>;
}

function Overnight() {
  const [held, setHeld] = useState(false);
  return <>
    <div className="tour-line"><Icon name="moon"/>Home → Loops <span>2 threads · Until 7 AM</span></div>
    <div className="tour-list">
      {[fixture, decision].map((q,i)=><button type="button" key={q} className="tour-choice"
        aria-pressed={held===!!i} onClick={()=>setHeld(!!i)}>
        <BrandMark name={i?'codex':'claude'}/>{q}<Icon name="chevronRight"/>
      </button>)}
    </div>
    <div className="tour-detail" key={String(held)} aria-live="polite">
      <strong className={held?'tour-amber':'tour-green'}><Icon name={held?'pause':'check'}/>
        {held?'Needs your decision':'Automatic reply to Claude'}</strong>
      <p>{held?'Changing client support needs your decision. No reply goes out.':'“'+answer+'”'}</p>
      <small>{held?'Open the original Codex thread to decide.':'Exact rule match · Reviewer agreed · Docker check passed'}</small>
    </div>
  </>;
}

const events = [
  { at:'2:18 AM', icon:'pause', text:'Codex needs your decision', note:decision,
    why:'No rule covers a change in client support. Open the thread to decide.' },
  { at:'1:14 AM', icon:'check', text:'Reply visible in Claude', note:'“'+answer+'”',
    why:'A matching message appeared in the conversation. Check the next turn for results.' },
  { at:'1:13 AM', icon:'terminal', text:'Isolated test passed', note:'Legacy error response · Exit code 0',
    why:'The test used the committed files from test/legacy-contract in a temporary Docker container.' },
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
      <span>Try the info button</span>
      <ViewHelp tab="plan" selected="sprint" project="Harbor"/>
    </div>
    <div className="tour-issues">
      <div><Icon name="story"/><code>HARBOR-7</code><span>Roll out API v2</span><small className="tour-amber">Blocked by HARBOR-8</small></div>
      <div><Icon name="bug"/><code>HARBOR-8</code><span>Keep existing clients working</span><small>In progress</small></div>
    </div>
    <div className="tour-detail">
      <button type="button" className="tour-preview" aria-expanded={preview} onClick={()=>setPreview(!preview)}>
        <Icon name={preview?'chevronDown':'chevronRight'}/>Preview comment for HARBOR-8
      </button>
      {preview ? <p>GitLab pipeline passed for the latest commit on <code>feature/api-compat</code>.</p>
        : <small>In the linked thread, choose … → Jira updates. This preview stays local.</small>}
    </div>
  </>;
}

const examples = [Threads, Overnight, Activity, Jira];

export function WelcomeTour({ close, explore }: { close: () => void; explore: () => void }) {
  const [step, setStep] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => { dialog?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll:true }); };
  }, []);
  useEffect(() => {
    body.current?.scrollTo(0,0);
    title.current?.focus({preventScroll:true});
  }, [step]);
  const current = scenes[step];
  const Example = examples[step];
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
      <button type="button" className="btn ghost" onClick={close}>Skip tour <Icon name="close"/></button>
    </header>
    <nav aria-label="Walkthrough" className="tour-nav">
      {scenes.map((scene,i)=><button key={scene.label} type="button" aria-current={step===i?'step':undefined}
        onClick={()=>setStep(i)}>{scene.label}</button>)}
    </nav>
    <div className="tour-body" ref={body}>
      <div className="tour-story" key={step}>
        <h1 ref={title} tabIndex={-1} id="welcome-title">{current.title}</h1>
        <p id="welcome-copy">{current.copy}</p>
        <section className="tour-example" aria-label={'Harbor sample · '+current.label}><Example/></section>
      </div>
    </div>
    <footer className="tour-actions">
      <button type="button" className="btn ghost" onClick={explore}>Try sample workspace</button>
      {step>0 && <button type="button" className="btn ghost" onClick={()=>setStep(step-1)}>Back</button>}
      <button type="button" className="btn primary tour-next" onClick={()=>step===scenes.length-1?close():setStep(step+1)}>
        {current.next} <Icon name="chevronRight"/>
      </button>
    </footer>
  </dialog>;
}
