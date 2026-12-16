// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RunAction, RunDraft, RunEvent, RunLog, RunMember, RunRule, RunView } from '../../../src/core/loops/run-types';
import { api } from '../api';
import { ToolTag, toolLabel } from '../bits';
import { Icon } from '../icons';
import './run-loop.css';

type Props = { project?: string; openThread?: (id: string) => void };
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'});
const stamp = (ms: number) => new Date(ms).toLocaleDateString(undefined, {month:'short',day:'numeric'}) + ' · ' + time(ms);
const count = (n: number) => n + (n === 1 ? ' thread' : ' threads');
const duration = (min: number) => min % 60 ? min + ' minutes' : min === 60 ? '1 hour' : min/60 + ' hours';
const modes = { observe: 'Monitor', assist: 'Suggest answers', auto: 'Reply by rule' };
const eventIcons: Record<RunEvent['kind'],string> = {
  watch:'activity', review:'document', owner:'message', wait:'pause', test:'terminal',
  send:'arrowUpRight', confirmed:'check', error:'info', end:'pause',
};
const productionGoal = 'Preserve existing behavior and SOC 2 controls. Fix root causes with maintainable code and focused tests. Record audit evidence. Ask the owner about changes to security, data handling or production.';

function Members({ members }: { members: RunMember[] }) {
  return <ul className="rl-list">{members.map(m => <li key={m.id}>
    <ToolTag tool={m.tool}/><div>{m.title}<small>{m.projectName} · {m.branch || 'Branch unknown'} · {m.id.slice(-8)}</small></div>
  </li>)}</ul>;
}

function Scope({ draft, update, candidates, projectId }: {
  draft: RunDraft; update: (patch: Partial<RunDraft>) => void; candidates: RunMember[]; projectId?: string;
}) {
  const [search, setSearch] = useState('');
  const projects = new Map(candidates.map(m => [m.project, m.projectName]));
  const choices = candidates.filter(m => !draft.project || m.project === draft.project);
  const term = search.trim().toLowerCase();
  const visible = choices.filter(m => [m.title,m.branch,m.tool,m.projectName,m.id].some(x => x.toLowerCase().includes(term)));
  const selected = new Set(draft.ids);
  return <section>
    <label className="rl-label">Threads
      <select className="field" value={draft.scope === 'project' ? 'p:' + draft.project : draft.scope}
        onChange={e => {
          const value = e.currentTarget.value;
          const project = value.startsWith('p:') ? value.slice(2) : undefined;
          const scope = project ? 'project' : value === 'all' ? 'all' : 'selected';
          setSearch('');
          update({scope, project:project ?? projectId, ids: scope === 'selected' ? [] : candidates.filter(m => !project || m.project === project).map(m=>m.id)});
        }}>
        <option value="selected">Choose threads</option>
        {[...projects].map(([id,name]) => <option key={id} value={'p:'+id}>{name} · Whole project</option>)}
        {!projectId && <option value="all">All projects</option>}
      </select>
    </label>
    {draft.scope === 'selected' && <>
      {choices.length > 5 && <input className="field rl-search" type="search" aria-label="Find threads" placeholder="Search threads, projects or branches" value={search} onChange={e=>setSearch(e.target.value)}/>}
      <div className="rl-list" role="group" aria-label="Selected threads">
        {visible.map(m => <label className="rl-pick" key={m.id}>
          <input type="checkbox" checked={selected.has(m.id)} onChange={e=>update({ids:e.target.checked ? [...draft.ids,m.id] : draft.ids.filter(id=>id!==m.id)})}/>
          <ToolTag tool={m.tool}/><span>{m.title}<small>{m.projectName} · {m.branch || 'Branch unknown'} · {m.phase}</small></span>
        </label>)}
        {!visible.length && <p>{choices.length ? 'No matches' : 'No eligible threads in this scan.'}</p>}
      </div>
    </>}
    <small role="status">{count(draft.ids.length)} selected · New threads won’t join automatically.</small>
  </section>;
}

function Rules({ draft, update, members }: {
  draft: RunDraft; update: (patch: Partial<RunDraft>) => void; members: RunMember[];
}) {
  const {rules} = draft;
  const test = draft.test ?? {image:'',argv:[]};
  const patch = (i: number, data: Partial<RunRule>) => update({rules:rules.map((rule,n)=>n===i ? {...rule,...data} : rule)});
  const questions = [...new Set(members.flatMap(m=>m.question && m.question.length<=600 && m.question.endsWith('?') ? [m.question] : []))];
  return <div className="rl-rules">
    <p>Only an exact question can trigger your written reply. A reviewer checks it against your goal first. Permissions and uncertain requests stay with you.</p>
    {rules.map((rule,i)=><section className="rl-rule" key={i}>
      <div className="rl-line">
        <strong>Rule {i+1}</strong>
        {rules.length>1 && <button className="link-quiet" onClick={()=>update({rules:rules.filter((_,n)=>i!==n)})}>Remove rule</button>}
      </div>
      {!!questions.length && <select className="field" aria-label="Use a question from these threads" value="" onChange={e=>patch(i,{question:e.target.value})}>
        <option value="" disabled>Use a current question…</option>
        {questions.map(q=><option key={q} value={q}>{q}</option>)}
      </select>}
      <label>Exact question<textarea rows={2} className="field" maxLength={600} value={rule.question} onChange={e=>patch(i,{question:e.target.value})}/></label>
      <label>Reply to send<textarea rows={2} className="field" maxLength={600} value={rule.answer} onChange={e=>patch(i,{answer:e.target.value})}/></label>
      <label className="rl-option"><input type="checkbox" checked={!!rule.test} onChange={e=>patch(i,{test:e.target.checked})}/>Require a passing Docker test</label>
    </section>)}
    {rules.length<6 && <button className="link-quiet" onClick={()=>update({rules:[...rules,{question:'',answer:''}]})}>+ Add rule</button>}
    {rules.some(r=>r.test) && <section className="rl-rule">
      <strong>Isolated branch test</strong>
      <p>All checked rules use the same local image and command. Each test runs on a committed snapshot without network access.</p>
      <label>Local image with digest<input className="field" placeholder="repository@sha256:…" value={test.image} onChange={e=>update({test:{...test,image:e.target.value}})}/></label>
      <label>Executable and arguments, one per line<textarea rows={3} className="field" placeholder={'/usr/bin/npm\ntest'} value={test.argv.join('\n')} onChange={e=>update({test:{...test,argv:e.target.value.split('\n')}})}/></label>
    </section>}
  </div>;
}

function Summary({draft, members, review=false}: {draft:RunDraft; members: RunMember[]; review?:boolean}) {
  const projects = new Set(members.map(m=>m.project)).size;
  return <div className="rl-summary">
    {review && <p className="rl-goal">{draft.goal}</p>}
    <p>{modes[draft.mode]} · {duration(draft.minutes)}{draft.keepAwake && ' · Keep Mac awake'}</p>
    <details open={review}><summary>{count(members.length)} across {projects} project{projects === 1 ? '' : 's'}</summary><Members members={members}/></details>
    {draft.mode!=='observe' && <p>{toolLabel(draft.reviewer)} receives your goal, branch and latest exchange for up to 12 reviews on your account.</p>}
    {draft.mode==='auto' && <>
      <p>Up to 6 replies can resume work with each agent’s permissions. Rules apply to all selected threads, including open questions.</p>
      {review && <small>Pausing stops new replies. Codex can still pick up a reply already in its queue.</small>}
      {draft.rules.map((r,i)=><div className="rl-rule" key={i}>
        <small>When asked</small><p>{r.question}</p>
        <small>{r.test ? 'Send after the test passes' : 'Send after review'}</small><p>{r.answer}</p>
      </div>)}
      {draft.test && <div><small>Isolated Docker test</small><code>{draft.test.image}{'\n'}{JSON.stringify(draft.test.argv)}</code></div>}
    </>}
    {draft.share && <p>Enrolled threads can share short updates within their own project via Nethos MCP.</p>}
  </div>;
}

type Template = { run: RunLog; question?: string };
function Editor({project, initial, template, busy, stale, back, start, review, setReview}: {
  project?:string; initial:RunView; template?:Template; busy:boolean; stale:boolean; back:()=>void; start:(request:RunAction)=>void;
  review:boolean; setReview:(review:boolean)=>void;
}) {
  // The editor freezes the exact recipients. A later scan must never expand a broad selection.
  const candidates = initial.candidates.filter(m=>!project || m.project===project);
  const [draft, setDraft] = useState<RunDraft>(() => {
    const existing = template?.run.draft;
    const members = candidates.filter(m => !existing || existing.ids.includes(m.id));
    const question = template?.question;
    if (existing) return {...existing, scope:'selected', project, ids:members.map(m=>m.id),
      rules:question ? [{question,answer:''}, ...existing.rules.filter(r=>r.question!==question)] : existing.rules, mode:question ? 'auto' : existing.mode};
    const current = !!project && !!members.length;
    return {scope: current ? 'project' : 'selected', project:current ? project : undefined, ids:current ? members.map(m=>m.id) : [],
      goal:'', mode:'observe', reviewer:'codex', minutes:60, rules:[], share:false};
  });
  const snapshot = useRef(initial);
  useEffect(()=>{
    if (snapshot.current === initial) return;
    // Refreshing after an error must not silently enroll new or moved threads.
    const prior = new Set(snapshot.current.candidates.map(m=>m.identity));
    const retained = new Set(initial.candidates.filter(m=>prior.has(m.identity)).map(m=>m.id));
    setDraft(current=>({...current, scope:'selected', project, ids:current.ids.filter(id=>retained.has(id))}));
    setReview(false);
    snapshot.current = initial;
  },[initial, project, setReview]);
  const update = (patch:Partial<RunDraft>) => setDraft(current=>({...current,...patch}));
  const selected = new Set(draft.ids);
  const members = candidates.filter(m=>selected.has(m.id));
  const auto = draft.mode==='auto';
  const rules = auto ? draft.rules.map(r=>({...r,question:r.question.trim(),answer:r.answer.trim()})) : [];
  const test = rules.some(r=>r.test) ? draft.test : undefined;
  const overlap = initial.runs.some(run=>run.state==='running' && run.draft.ids.some(id=>selected.has(id)));
  const problem = stale ? 'Refresh and check the recipients again.' :
    !members.length ? 'Choose at least one thread.' : overlap ? 'Choose threads outside running loops, or pause the current loop first.' :
    !draft.goal.trim() ? 'Enter a goal.' :
    auto && !initial.sending ? 'Enable Send replies from Nethos in Coordinate → Rules.' :
    auto && (!rules.length || rules.some(r=>!r.question || !r.answer)) ? 'Complete each question and reply.' :
    rules.some(r=>!r.question.endsWith('?')) ? 'The exact question must end with a question mark.' :
    new Set(rules.map(r=>r.question)).size !== rules.length ? 'Use one reply per question.' :
    rules.some(r=>r.test) && (!test?.image.match(/@sha256:[\da-f]{64}$/) || !test.argv[0]?.startsWith('/')) ? 'Enter an image digest and an absolute executable path.' : '';
  const ready = {...draft, goal:draft.goal.trim(), rules, test, ids:members.map(m=>m.id)};
  const area = useRef<HTMLDivElement>(null);
  useEffect(()=>{area.current?.scrollTo(0,0); area.current?.focus();},[review]);
  return <>
    <div className="rl-main" tabIndex={-1} ref={area}>
      {review ? <Summary draft={ready} members={members} review/> : <fieldset disabled={busy} className="rl-setup">
        <div>
          <label className="rl-label">Goal<textarea className="field" rows={2} maxLength={1600} value={draft.goal}
            placeholder="What should these threads achieve?" onChange={e=>update({goal:e.target.value})}/></label>
          {!draft.goal && <button className="link-quiet" onClick={()=>update({goal:productionGoal})}>Use production guidelines</button>}
        </div>
        <Scope draft={draft} candidates={candidates} projectId={project} update={update}/>
        <div className="rl-pair">
          <label className="rl-label">When a thread asks
            <select className="field" value={draft.mode} onChange={e=>update({mode:e.target.value as RunDraft['mode'],rules:draft.rules.length ? draft.rules : [{question:'',answer:''}]})}>
              {Object.entries(modes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="rl-label">Duration
            <select className="field" value={draft.minutes} onChange={e=>update({minutes:Number(e.target.value)})}>
              {[5,15,30,60,120,240,480,720].map(n=><option value={n} key={n}>{duration(n)}</option>)}
            </select>
          </label>
        </div>
        {draft.mode==='observe' ? <p>Record questions for you to review. No model calls or replies.</p> :
          <label className="rl-label">Reviewer
            <select className="field" value={draft.reviewer} onChange={e=>update({reviewer:e.target.value as RunDraft['reviewer']})}>
              <option value="codex">Codex</option><option value="claude">Claude Code</option>
            </select>
            <small>{auto ? 'Reviews use your account.' : 'Uses your account to suggest answers. You decide what to send.'}</small>
          </label>}
        {auto && <Rules draft={draft} members={members} update={update}/>}
        <label className="rl-option"><input type="checkbox" checked={!!draft.keepAwake} onChange={e=>update({keepAwake:e.target.checked})}/>Keep this Mac awake during the run</label>
        <label className="rl-option"><input type="checkbox" checked={draft.share} onChange={e=>update({share:e.target.checked})}/>Share temporary status updates within each project via Nethos MCP</label>
      </fieldset>}
    </div>
    <footer>
      <small>{problem || (review ? (draft.keepAwake ? 'Keep Nethos open and the lid raised.' : 'Keep Nethos open and your Mac awake.') : 'Ends at ' + time(Date.now()+draft.minutes*60000))}</small>
      <button className="btn ghost" disabled={busy} onClick={review ? ()=>setReview(false) : back}>{review?'Edit':'Cancel'}</button>
      <button className="btn primary" disabled={busy || !!problem} onClick={()=>review ? start({action:'start',draft:ready,identities:members.map(m=>m.identity)}) : setReview(true)}>
        {busy ? 'Starting…' : !review ? 'Review loop' : auto ? 'Start automatic replies' : 'Start loop'}
      </button>
    </footer>
  </>;
}

function Timeline({run, openThread, edit}: {run:RunLog; openThread?:Props['openThread']; edit:(t:Template)=>void}) {
  const [focus,setFocus] = useState(false);
  const [limit,setLimit] = useState(24);
  const members = new Map(run.members.map(m=>[m.id,m]));
  const needsReview = run.events.filter(e=>e.kind==='owner' || e.kind==='error');
  const events = focus ? needsReview : run.events;
  return <section>
    <div className="rl-line">
      <h3>Activity</h3>
      {!!needsReview.length && <label className="rl-option"><input type="checkbox" checked={focus} onChange={e=>setFocus(e.target.checked)}/>Only decisions and errors ({needsReview.length})</label>}
    </div>
    {!events.length && <p>No events recorded yet.</p>}
    <ol className="rl-rail">
      {events.slice(0,limit).map((event,i)=>{
        const member = event.thread ? members.get(event.thread) : undefined;
        const day = new Date(event.at).toDateString();
        const decision = event.kind==='owner' && event.question && ['Your decision','No exact rule','Question received'].includes(event.title);
        const canAdd = decision && event.question?.endsWith('?') && event.question.length<=600 &&
          run.draft.rules.length<6 && !run.draft.rules.some(r=>r.question===event.question);
        const evidence = event.evidence?.endsWith(' · '+event.detail) ?
          event.evidence.slice(0,-event.detail.length-3) : event.evidence;
        return <li key={event.id} data-kind={event.kind}>
          {(!i || new Date(events[i-1].at).toDateString()!==day) && <div className="rl-day">{new Date(event.at).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</div>}
          <details>
            <summary>
              <time dateTime={new Date(event.at).toISOString()}>{time(event.at)}</time>
              <Icon className="rl-mark" size={16} name={eventIcons[event.kind]}/>
              <span>
                {decision && <span className="rl-question">{event.question}</span>}
                <span className={decision?'rl-decision':undefined}>{event.title}</span>
                {member && <small>{member.title} · {member.projectName}</small>}
              </span>
              <Icon className="rl-arrow" name="chevronRight" size={14}/>
            </summary>
            <div className="rl-detail">
              {event.detail!==event.question && <p>{event.detail}</p>}
              {event.question && <div><small>Question</small><p>{event.question}</p></div>}
              {event.answer && <div><small>{event.kind==='owner'?'Suggested reply':'Reply'}</small><p>{event.answer}</p></div>}
              {evidence && <div><small>Evidence</small><p>{evidence}</p></div>}
              {(member || event.head) && <code>{[member?.branch, event.head].filter(Boolean).join(' · ')}</code>}
              <div className="rl-actions">
                {member && openThread && <button className="btn small" onClick={()=>openThread(member.id)}>Open thread <Icon name="arrowUpRight" size={13}/></button>}
                {canAdd && <button className="link-quiet" onClick={()=>edit({run,question:event.question})}>Draft a rule for next time</button>}
              </div>
            </div>
          </details>
        </li>;
      })}
    </ol>
    {events.length>limit && <button className="btn small" onClick={()=>setLimit(n=>n+24)}>Show earlier events</button>}
  </section>;
}

function Log({run, data, edit, busy, change, openThread}: {
  run:RunLog; data:RunView; edit:(t?:Template)=>void; busy:boolean; change:(a:RunAction)=>void; openThread?:Props['openThread'];
}) {
  const members = new Set(run.members.map(m=>m.id));
  const projectCount = new Set(run.members.map(m=>m.project)).size;
  const active = run.state==='running';
  const statuses = active ? data.statuses.filter(s=>members.has(s.id)) : [];
  return <>
    <div className="rl-main">
      <div className="rl-line">
        <strong>{active ? 'Running until ' + stamp(run.until) : run.state==='paused' ? 'Paused' : 'Ended ' + stamp(run.until)}</strong>
        {active && <button className="btn small" disabled={busy} onClick={()=>change({action:'pause',id:run.id})}><Icon name="pause" size={14}/>{projectCount>1 ? 'Pause across '+projectCount+' projects' : 'Pause loop'}</button>}
      </div>
      {active && run.draft.keepAwake && <small role="status">{run.awake ? 'Keeping this Mac awake' : 'Keep-awake unavailable. Keep your Mac awake manually.'}</small>}
      <p className="rl-goal">{run.draft.goal}</p>
      <details className="rl-fold"><summary>{modes[run.draft.mode]} · {count(run.members.length)}{run.draft.mode!=='observe' && ' · ' + run.reviews + '/12 reviews'}{run.draft.mode==='auto' && ' · ' + run.sends + '/6 sends'}</summary>
        <Summary draft={run.draft} members={run.members}/>
      </details>
      {active && run.draft.share && <details className="rl-fold">
        <summary>Shared updates · {statuses.length}</summary>
        {!statuses.length && <p>No temporary updates from connected agents.</p>}
        {statuses.map(s=><div className="rl-post" key={s.id}><small>{s.title} · {stamp(s.at)}{s.finished && ' · Finished'}</small><p>{s.text}</p></div>)}
        {statuses.some(s=>s.finished) && <button className="btn small" disabled={busy} onClick={()=>change({action:'clean',id:run.id})}>Clear finished updates</button>}
      </details>}
      <Timeline run={run} edit={edit} openThread={openThread}/>
    </div>
    <footer>
      <small>Started {stamp(run.started)}</small>
      <button className="btn small" disabled={busy} onClick={()=>edit({run})}>Use as template</button>
      <button className="btn primary" disabled={busy} onClick={()=>edit()}>New loop</button>
    </footer>
  </>;
}

function RunWindow({project, openThread, close}:Props & {close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [data,setData] = useState<RunView>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [active,setActive] = useState<string>();
  const [editing,setEditing] = useState(false);
  const [review,setReview] = useState(false);
  const [template,setTemplate] = useState<Template>();
  const request = useRef(0);
  const pending = useRef(false);
  const relevant = (v:RunView) => v.runs.filter(r=>!project || r.members.some(m=>m.project===project));
  const logs = data ? relevant(data) : [];
  const run = logs.find(r=>r.id===active) ?? logs.find(r=>r.state==='running') ?? logs[0];
  const edit = (t?:Template) => {if (pending.current) return; request.current++;setTemplate(t);setReview(false);setEditing(true);setError('');};
  const load = async (action?:RunAction) => {
    if (pending.current) return;
    const seq = ++request.current;
    if (action) { pending.current = true;setBusy(true); }
    try {
      const next = await api.runLoops(action);
      if (request.current!==seq) return;
      setData(next); setError('');
      if (action?.action==='start') {setActive(next.runs[0]?.id);setEditing(false);}
      else if (action) setActive(action.id);
      else if (!relevant(next).length) setEditing(true);
      else if (!active) setActive((relevant(next).find(r=>r.state==='running') ?? relevant(next)[0])?.id);
    } catch(e) {
      if (request.current===seq) setError((e as Error).message);
    } finally {
      if (action) {pending.current=false;setBusy(false);}
    }
  };
  useEffect(()=>{
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    void load();
    return ()=>{
      request.current++; dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  },[]);
  useEffect(()=>{
    if (editing || !data || error) return;
    const timer = setTimeout(()=>void load(),5000);
    return ()=>clearTimeout(timer);
  },[editing,data,error]);
  return createPortal(<dialog ref={ref} className="rl-window" aria-labelledby={title}
    onKeyDown={e=>{if (e.key==='Escape') e.stopPropagation();}}
    onCancel={e=>{e.preventDefault();if (!busy) close();}}>
    <header>
      <h2 id={title}>{editing ? review ? 'Review loop' : 'New loop' : 'Thread loops'}</h2>
      {!editing && logs.length>1 && <select aria-label="View another run" className="field" value={run?.id} onChange={e=>setActive(e.target.value)}>
        {logs.map(r=><option key={r.id} value={r.id}>{stamp(r.started)} · {r.state} · {r.draft.goal.slice(0,42)}</option>)}
      </select>}
      <button aria-label="Close loops" className="btn ghost" disabled={busy} onClick={close}><Icon name="close"/></button>
    </header>
    {error && <div className="rl-error" role="alert">{error} <button className="link-quiet" onClick={()=>void load()}>Refresh</button></div>}
    {!data && !error && <div className="rl-main" role="status">Checking available threads…</div>}
    {data && editing ? <Editor initial={data} project={project} template={template} busy={busy} stale={!!error} review={review} setReview={setReview}
      back={()=>{if (run) {setEditing(false);setError('');} else close();}} start={a=>void load(a)}/> :
      data && run && <Log key={run.id} run={run} data={data} edit={edit} change={a=>void load(a)} busy={busy}
        openThread={openThread && (id=>{close();openThread(id);})}/>}
  </dialog>,document.body);
}

export function RunLoop({project,openThread}:Props) {
  const [show,setShow] = useState(false);
  const button = <button type="button" aria-haspopup="dialog" className={'btn small' + (project?' primary':' ghost')} onClick={()=>setShow(true)}>
    <Icon name="activity" size={15}/>{project ? 'Open loops' : 'Loops'}
  </button>;
  return <>
    {project ? <section className="rl-entry">
      <div><h3>Thread loops</h3><p>Monitor questions, suggest answers or send replies you’ve written.</p></div>
      {button}
    </section> : button}
    {show && <RunWindow key={project} project={project} openThread={openThread} close={()=>setShow(false)}/>}
  </>;
}
