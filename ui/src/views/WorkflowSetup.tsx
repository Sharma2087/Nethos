// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {useState,useEffect} from 'react';
import {api,type Project} from '../api';
import {LoopConnections} from './LoopConnections';
import type {LoopDraft} from '../../../src/core/loops/preview';

export function WorkflowSetup({project,draft,apply,skip}:{project:Project;draft:LoopDraft;apply:(p:Partial<LoopDraft>)=>void;skip:()=>void}) {
  const [mode,setMode]=useState<'human'|'observe'|'separate'>(draft.reviewer?'separate':'human');
  const [tool,choose]=useState(draft.reviewer==='claude-cli'?'codex':'claude');
  const [facts,setFacts]=useState<Awaited<ReturnType<typeof api.setupFacts>>>();
  const [example,setExample]=useState('');
  const [command,setCommand]=useState('');
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void api.setupFacts(project.id).then(result=>{if(active)setFacts(result);},()=>{
      if(active)setError('Could not inspect the project markers. Enter a check manually.');
    });
    return ()=>{active=false;};
  },[project.id]);
  const peer=tool==='claude'?'Codex':'Claude Code';
  const reviewer=mode==='separate'?tool==='claude'?'codex-cli':'claude-cli':null;
  const check=[draft.check.trim(),example.trim() && 'Acceptance example — '+example.trim(),
    command.trim() && 'Proposed check — '+command.trim(),mode!=='observe' &&
    'Review independently. Try a counterexample on the baseline and candidate. Record the result or stop for a decision.']
    .filter((line,i,all)=>line && (i===0 || !draft.check.split('\n').includes(String(line)))).join('\n');
  return <section className="workflow-setup">
    <div className="loop-actions"><strong>Set up with me</strong><button className="btn small ghost" type="button" onClick={skip}>Use manual setup</button></div>
    <small>{project.root || project.name} · {project.commonDir && project.baseBranch?'Base '+project.baseBranch:'No verified base'}</small>
    <div className="loop-actions">{([['human','Code with review'],['observe','Observe only'],['separate','Separate agents']] as const).map(([id,label])=>
      <button key={id} type="button" className={'btn small '+(mode===id?'primary':'')} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div>
    <div className="loop-actions"><label>Coding tool <select className="field" value={tool} onChange={e=>choose(e.target.value)}>
      <option value="claude">Claude Code</option><option value="codex">Codex</option>
    </select></label><small>Reviewer · {mode==='human'?'You':mode==='observe'?'Off':peer+' in preview'}</small></div>
    <details><summary>First time with this tool?</summary>
      <p>Follow the official setup guide in your browser. Sign in inside the tool, open the selected folder and rescan Nethos. Confirm each thread below.</p>
      <code>{tool==='claude'?'https://code.claude.com/docs/en/quickstart':'https://developers.openai.com/codex/cli/'}</code>
      <LoopConnections project={project.id}/>
    </details>
    {facts && <p>{facts.guidance.length?'Read before coding · '+facts.guidance.join(', '):'No recognized guidance found at the project root.'} {facts.guidance.includes('AGENTS.md') && facts.guidance.includes('CLAUDE.md') && 'Compare both instruction files and settle any disagreement first.'}</p>}
    {error && <p role="alert">{error}</p>}
    <label>What must still work?<input className="field" maxLength={420} placeholder="A client using the old header can still sign in" value={example} onChange={e=>setExample(e.target.value)}/></label>
    <label>Baseline check · manual<input className="field" maxLength={250} placeholder="Enter a test or a repeatable manual check" value={command} onChange={e=>setCommand(e.target.value)}/></label>
    {!!facts?.candidates.length && <div className="loop-actions"><small>Suggested from project files</small>{facts.candidates.map(c=><button key={c} type="button" className="btn small" onClick={()=>setCommand(c)}>{c}</button>)}</div>}
    {draft.reviewer && draft.reviewer!==reviewer && <small role="status">Applying this preset changes the current decision reviewer. You can change it again before saving.</small>}
    <div className="setup-sequence">{(mode==='observe'?['Goal','Observe','Decide']:['Goal','Implement','Check','Review','Try to disprove']).map((s,i)=><span key={s}>{i+1} · {s}</span>)}</div>
    <small>{mode==='separate'?'Confirm the implementing threads below. Preview may use the selected review provider and its usage allowance. ':'No model calls. '}The preset edits this draft only. No tool installation, repository changes or test execution. Baseline unverified.</small>
    <div className="loop-actions"><button type="button" className="btn primary small" disabled={check.length>2000 || !example.trim()} onClick={()=>apply({check,reviewer})}>Apply to draft</button>
      <small>{check.length>2000?'Shorten the existing criterion first.':'Review the goal and select threads below, then save without starting.'}</small>
    </div>
  </section>;
}
