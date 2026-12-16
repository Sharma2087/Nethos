// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { ToolTag } from '../bits';
import { HARBOR_THREADS } from '../sampleWorkflow';
import { ViewHelp } from './ViewHelp';

const scenes = [
  { title:'Find the thread that needs you', action:'See the decision',
    copy:'Nethos groups local coding sessions by project. Open a question on Home to pick up the conversation in Threads.' },
  { title:'See what your answer unblocks', action:'Find help',
    copy:'Codex needs a decision before the rollout. Check the client tests in Claude’s thread, then return to the original question.' },
  { title:'Get help where you’re working', action:'Open workspace',
    copy:'Select the info icon beside the project tabs. Tutorial walks through an example. Reference explains what changes when you act.' },
];

function Example({ step }: { step: number }) {
  return <section className="tour-example" aria-label="Harbor sample project">
    <div className="tour-path"><Icon name="folder" size={16}/> Harbor <span>Sample project</span></div>
    {step === 0 ? HARBOR_THREADS.map((t,i) =>
      <div key={t.id} className="tour-thread"><ToolTag tool={t.tool.toLowerCase()}/><span>{t.title}</span>
        <span className={!i ? 'tour-wait' : ''}>{['Needs you','Working','Ready for review'][i]}</span></div>
    ) : step === 1 ? <>
      <div className="tour-thread"><ToolTag tool="codex"/><code>feature/api-compat</code></div>
      <p>Should older clients still receive the original error format?</p>
      <div className="tour-thread"><code>HARBOR-8</code><span className="tour-wait">Blocks API v2 rollout</span></div>
    </> : <>
      <div className="tour-example-tabs"><span>Threads</span><span>Coordinate</span><b>Plan</b>
        <ViewHelp tab="plan" selected="sprint" project="Harbor"/>
      </div>
      <p>Try the info icon here to follow a blocked story to the bug holding it up.</p>
    </>}
  </section>;
}

export function WelcomeTour({ close, explore }: { close: () => void; explore: () => void }) {
  const [step, setStep] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => { dialog?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll:true }); };
  }, []);
  useEffect(() => { title.current?.focus({preventScroll:true}); }, [step]);
  const current = scenes[step];
  return <dialog ref={ref} className="welcome-tour" aria-labelledby="welcome-title" aria-describedby="welcome-copy"
    onCancel={e => { if (e.target === ref.current) { e.preventDefault(); close(); } }}>
    <header className="tour-top">
      <strong>Nethos</strong><span>{step+1} of {scenes.length}</span>
      <button type="button" className="btn ghost" onClick={close}>Skip tour <Icon name="close" size={16}/></button>
    </header>
    <div className="tour-story" key={step}>
      <h1 ref={title} tabIndex={-1} id="welcome-title">{current.title}</h1>
      <p id="welcome-copy">{current.copy}</p>
      <Example step={step}/>
    </div>
    <footer className="tour-actions">
      <button type="button" className="btn" onClick={explore}>Try sample workspace</button>
      {step>0 && <button type="button" className="btn ghost" onClick={()=>setStep(step-1)}>Back</button>}
      <button type="button" className="btn primary tour-next" onClick={()=>step===scenes.length-1?close():setStep(step+1)}>
        {current.action} <Icon name="chevronRight" size={16}/>
      </button>
    </footer>
  </dialog>;
}
