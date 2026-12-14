// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../icons';

import { GuideHandbook } from './GuideHandbook';
import { HANDBOOK } from '../../../src/core/guide-handbook';
import type { GuideTopic } from '../../../src/core/guide-topics';
import { TourCoach } from './GuideRobot';

const scenes = [
  { name:'Welcome', page:'home', title:'Welcome to Nethos', question:'Where do I start?',
    copy:'Follow one decision in Harbor, a fictional project. Two agents are changing sign-in. What needs to stay true before both changes can ship?' },
  { name:'Projects', page:'projects', title:'Start with the right checkout',
    copy:'Choose Projects → + New and map the folders that belong together. Check the base branch in the project header before comparing changes.' },
  { name:'Chats', page:'chats', title:'Find the original question',
    copy:'Open Chats → Needs you. Check the latest message and the branch. In Harbor, the answer is “Keep older clients working.” Choose a delivery option only when you’re ready.' },
  { name:'Shared context', page:'coordinate', title:'Share one decision across threads', question:'How do I share a decision?',
    copy:'In Coordinate → Decisions, choose Share with project and review the wording. In Shared context, ask the API thread which test protects older clients. Review its reply before sharing.' },
  { name:'Project loop', page:'coordinate', title:'Make the goal testable', question:'How do I get guided setup?',
    copy:'Choose Coordinate → Project loop → Set up with me. Add a check for older clients, select both threads and choose Save without starting. Inspect the draft before enabling a preview.' },
  { name:'Branch review', page:'health', title:'Check both sides of a change', question:'How do I review both branches?',
    copy:'Open Health → Branch risks → Branch overlap. Pick a file and choose Review both branches. Check the excerpts before starting a review. A clean Git merge still needs behavior tests.' },
  { name:'Plan', page:'plan', title:'Decide what can land next', question:'How do I set a merge order?',
    copy:'In Plan → Merge order, put prerequisites first and choose Save and check. Inspect Evidence at the first unresolved step. GitLab handles approvals and merging.' },
  { name:'Widgets', page:'widgets', title:'Keep a useful view',
    copy:'On Overview, choose Ask for a widget → Browse templates → Monthly commit explorer. Select a month and check the branch and date range before saving.' },
  { name:'Tools hub', page:'tools', title:'Add an optional source', question:'How do I use Tools hub?',
    copy:'For external data, choose Connected tools → Tools hub → Add connection. Verify the project, account and permissions before Read now. Scheduled refresh is optional.' },
  { name:'Usage', page:'usage', title:'Check the last reported balance',
    copy:'Expand Sources and select a balance under Claude or Codex. Check when it was read. Practice another task in Guide → Tutorials, or get offline directions in Guide → Ask a question.' },
] as const;
const tasks = ['Search API','Release notes','Cache tests','Review queue','Client rollout'];

function Scene({ step }: { step: number }) {
  const scene = scenes[step];
  const source = step === 0 ? tasks : ['harbor/api','harbor/web','harbor/infra'];
  return <div className={'tour-scene scene-' + step} aria-hidden="true">
    <div key={step} style={{display:'contents'}}>{step < 2 ? <div className="tour-merge">
      <div className="tour-sources">{source.map((label,i) => <div key={label} className="tour-source" style={{ '--i': i } as CSSProperties}>
        {step === 0 ? <><span className={'tour-terminal t' + i}><i /><i /><i /></span><span><small>{i === 3 ? 'Cursor' : i === 1 ? 'Codex' : 'Claude Code'}</small>{label}</span></> : <><Icon name="folder" /><span>{label}</span></>}
      </div>)}</div>
      <span className="tour-flow-arrow">→</span>
      <div className="tour-project"><div className="tour-app-chrome"><i /><i /><i /></div>
        <small>Projects</small><strong><Icon name="folder" /> Harbor</strong>
        <div className="tour-project-rows">{(step === 0 ? ['Needs you','Working','Recent'] : ['api','web','infra']).map((s,i)=><div key={s}><i />{s}{step === 0 && <b>{[1,2,2][i]}</b>}</div>)}</div>
      </div>
    </div> : step === 2 ? <div className="tour-mock-window"><div className="tour-app-chrome"><i /><i /><i /><span>Harbor / Chats</span></div>
      <div className="tour-chat"><div><small>Needs you</small><strong>Search API</strong><small>Working</small><span>Cache tests</span></div><section><small>Claude Code</small><b>Should we keep sign-in working for older clients?</b><span className="tour-compose">Reply in this chat…</span></section></div>
    </div> : scene.name === 'Shared context' ? <div className="tour-mock-window">
      <div className="tour-app-chrome"><i/><i/><i/><span>Harbor / Shared context</span></div>
      <div className="tour-pipeline"><div><Icon name="message"/><b>Claude</b></div><span>→</span>
        <div><Icon name="layers"/><b>Project brief</b></div><span>→</span><div><Icon name="message"/><b>Codex</b></div></div>
      <div className="tour-evidence">Keep older clients working <span>Review reply</span></div>
    </div> : scene.page === 'coordinate' ? <div className="tour-mock-window"><div className="tour-app-chrome"><i /><i /><i /><span>Harbor / Coordinate</span></div>
      <div className="tour-pipeline"><div><Icon name="folder"/><b>API release</b></div><span>→</span><div><Icon name="branch"/><b>Compatibility</b></div><span>→</span><div><Icon name="message"/><b>Review</b></div></div>
    </div> : scene.page === 'widgets' ? <div className="tour-mock-window"><div className="tour-app-chrome"><i /><i /><i /><span>Harbor / Widget preview</span></div>
      <div className="tour-chart"><small>Monthly commits on main</small><div>{[16,0,8,88,32].map((n,i)=><span key={i}><i style={{height:n?n+'%':'3px',background:'linear-gradient(#5fcca3,#008a83)', '--i':i} as CSSProperties}/><b>{['Jul','Aug · 0','Sep','Oct','Nov'][i]}</b></span>)}</div><strong>Add to Overview <span>↗</span></strong></div>
    </div> : scenes[step].page === 'tools' ? <div className="tour-mock-window"><div className="tour-app-chrome"><i/><i/><i/><span>Harbor / Tools hub</span></div>
      <div className="tour-pipeline"><div><Icon name="mail"/><b>Work inbox</b></div><span>→</span><div><Icon name="check"/><b>Read now</b></div></div>
      <div className="tour-evidence">Scheduled refresh off <span>Permissions</span></div>
    </div> : scenes[step].page === 'plan' ? <div className="tour-mock-window"><div className="tour-app-chrome"><i/><i/><i/><span>Harbor / Merge order</span></div>
      <div className="tour-pipeline"><div><Icon name="layers"/><b>Schema</b></div><span>→</span><div><Icon name="branch"/><b>API v2</b></div></div>
      <div className="tour-evidence">Waiting for base CI <span>Evidence</span></div>
    </div> : scenes[step].page === 'health' ? <div className="tour-mock-window"><div className="tour-app-chrome"><i/><i/><i/><span>Harbor / Branch overlap</span></div>
      <div className="tour-pipeline"><div><Icon name="branch"/><b>feature/legacy</b></div><span>↔</span><div><Icon name="branch"/><b>feature/api-v2</b></div></div>
      <div className="tour-evidence">client.ts <span>Review both branches</span></div>
    </div> : <div className="tour-mock-window"><div className="tour-app-chrome"><i/><i/><i/><span>Sources / Sample account</span></div>
      <div className="tour-allowance"><b>Claude Code</b><strong>72% left this week</strong><meter value={72} max={100}/><small>Weekly allowance · Last known</small></div>
    </div>}
    </div><TourCoach step={step}/>
  </div>;
}

export function WelcomeTour({ close, explore, point, ask }: { close: () => void; explore: () => void; point:(page:GuideTopic)=>void; ask:(page:GuideTopic)=>void }) {
  const [step, setStep] = useState(0);
  const [reference,setReference] = useState<GuideTopic>();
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
  return <><dialog ref={ref} className="welcome-tour" aria-labelledby="welcome-title" aria-describedby="welcome-copy" onCancel={e => { e.preventDefault(); close(); }}>
    <div className="tour-top"><span><span className="tour-brand-dots" aria-hidden="true"><i/><i/><i/></span> Nethos</span><button type="button" onClick={close} aria-label="Close welcome tour">Skip tour <span aria-hidden="true">×</span></button></div>
    <Scene step={step}/>
    <div className="tour-story"><nav aria-label="Tour chapters">{scenes.map((scene,i)=><button key={scene.name} title={scene.name} aria-label={'Step ' + (i+1) + ', ' + scene.name} aria-current={step===i?'step':undefined} onClick={()=>setStep(i)}><span /></button>)}</nav>
      <h1 ref={title} tabIndex={-1} id="welcome-title">{current.title}</h1><p id="welcome-copy">{current.copy}</p>
      <button className="tour-reference" onClick={()=>setReference(current.page)}>Read the {HANDBOOK[current.page].name} guide <span aria-hidden="true">↗</span></button>
      <footer><span className="tour-counter">{step+1} / {scenes.length}</span><div>
        {step>0 && <button className="tour-back" onClick={()=>setStep(step-1)}>Back</button>}
        {step===scenes.length-1 && <button className="tour-back" onClick={explore}>Try sample workspace</button>}
        <button className="tour-next" onClick={()=>step===scenes.length-1?close():setStep(step+1)}>{step===0?'Take the tour':step===scenes.length-1?'Open workspace':'Next'} <span aria-hidden="true">→</span></button>
      </div></footer>
    </div>
  </dialog>{reference && <GuideHandbook selected={reference} question={'question' in current && reference===current.page ? current.question : undefined} select={setReference} close={()=>setReference(undefined)} point={point} ask={ask}/>}</>;
}
