// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RunAction, RunDraft, RunLog, RunMember, RunRule, RunView, SavedRunRule } from '../../../src/core/loops/run-types';
import { GOAL_CONFIDENCE } from '../../../src/core/loops/run-types';
import { ExampleRun, RunTimeline } from './RunTimeline';
import { api } from '../api';
import { ToolTag, toolLabel } from '../bits';
import { Icon } from '../icons';
import { loopBranches, loopRecipients, type LoopPicker, type LoopTarget } from '../threadLoop';
import './run-loop.css';

type Props = { project?: string; openThread?: (id: string) => void };
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'});
const stamp = (ms: number) => new Date(ms).toLocaleDateString(undefined, {month:'short',day:'numeric'}) + ' · ' + time(ms);
const count = (n: number) => n + (n === 1 ? ' thread' : ' threads');
const duration = (min: number) => min % 60 ? min + ' minutes' : min === 60 ? '1 hour' : min/60 + ' hours';
const modes = { observe: 'Monitor', assist: 'Collect answers', auto: 'Auto-answer' };
const runStates = { running:'Running', paused:'Paused', expired:'Ended' };
const productionGuidance = 'Preserve existing behavior and SOC 2 controls. Fix root causes with maintainable code and focused tests. Record audit evidence. Ask the owner about changes to security, data handling or production.';

function Members({ members, review }: { members: RunMember[]; review?:RunDraft['mode'] }) {
  return <ul className="rl-list">{members.map(m => <li key={m.id}>
    <ToolTag tool={m.tool}/><div>{m.title}<small title={m.id}>{m.projectName} · {m.branch || 'Branch unknown'}</small>
      {review==='auto' && m.hold ? <small className="rl-held">{m.hold}</small> :
        review && m.question && <small className="rl-waiting">{m.question}</small>}
    </div>
  </li>)}</ul>;
}

function Scope({ draft, update, candidates, projectId, target, picker, setPicker }: {
  draft: RunDraft; update: (patch: Partial<RunDraft>) => void; candidates: RunMember[]; projectId?: string;
  target?:LoopTarget; picker:LoopPicker; setPicker:(value:LoopPicker)=>void;
}) {
  const [search, setSearch] = useState('');
  const projects = new Map(candidates.map(m => [m.project, m.projectName]));
  const choices = candidates.filter(m => !draft.project || m.project === draft.project);
  const term = search.trim().toLowerCase();
  const visible = choices.filter(m => [m.title,m.branch,m.tool,m.projectName,m.id].some(x => x.toLowerCase().includes(term)));
  const selected = new Set(draft.ids);
  const current = target && loopRecipients(choices,target)[0];
  const shortcut = picker==='thread' || picker==='branch';
  const branches = loopBranches(choices);
  const found = branches.filter(b=>[b.project,b.branch].some(x=>x.toLowerCase().includes(term)));
  return <section>
    <label className="rl-label">Threads
      <select className="field" value={draft.scope === 'project' ? 'p:' + draft.project : draft.scope==='selected' ? picker : 'all'}
        onChange={e => {
          const value = e.currentTarget.value;
          const project = value.startsWith('p:') ? value.slice(2) : undefined;
          const scope = project ? 'project' : value === 'all' ? 'all' : 'selected';
          const pick = value==='thread' || value==='branch' || value==='branches' ? value : 'selected';
          const recipients = target && (pick==='thread' || pick==='branch') ? loopRecipients(candidates,target,pick==='branch') :
            scope==='selected' ? [] : candidates.filter(m=>!project || m.project===project);
          setPicker(pick);
          setSearch('');
          update({scope, project:project ?? projectId, ids:recipients.map(m=>m.id)});
        }}>
        {target && <option value="thread" disabled={!current}>This thread</option>}
        {target?.branch && <option value="branch" disabled={!current}>This branch · {target.branch}</option>}
        <option value="selected">Choose threads</option>
        {!!branches.length && <option value="branches">Choose branches</option>}
        {[...projects].map(([id,name]) => <option key={id} value={'p:'+id}>{name} · Whole project</option>)}
        {!projectId && <option value="all">All projects</option>}
      </select>
    </label>
    {draft.scope === 'selected' && shortcut && (current ?
      <Members members={choices.filter(m=>selected.has(m.id))}/> :
      <p role="status">This thread or its checkout changed. Reopen it to confirm the branch.</p>)}
    {draft.scope === 'selected' && picker==='branches' && <>
      {branches.length>5 && <input className="field rl-search" type="search" aria-label="Find branches" placeholder="Find a branch" value={search} onChange={e=>setSearch(e.target.value)}/>}
      <div className="rl-list" role="group" aria-label="Selected branches">
        {found.map(({key,branch,members,project}) => <label className="rl-pick" key={key}>
          <input type="checkbox" checked={members.every(m=>selected.has(m.id))} onChange={e=>{
            const ids = new Set(draft.ids);
            for (const m of members) e.target.checked ? ids.add(m.id) : ids.delete(m.id);
            update({ids:[...ids]});
          }}/>
          <Icon name="branch" size={15}/><span>{branch}<small>{!projectId && project+' · '}{count(members.length)}</small></span>
        </label>)}
        {!found.length && <p>No matching branches.</p>}
      </div>
    </>}
    {draft.scope === 'selected' && picker==='selected' && <>
      {choices.length > 5 && <input className="field rl-search" type="search" aria-label="Find threads" placeholder="Search threads, projects or branches" value={search} onChange={e=>setSearch(e.target.value)}/>}
      <div className="rl-list" role="group" aria-label="Selected threads">
        {visible.map(m => <label className="rl-pick" key={m.id}>
          <input type="checkbox" checked={selected.has(m.id)} onChange={e=>update({ids:e.target.checked ? [...draft.ids,m.id] : draft.ids.filter(id=>id!==m.id)})}/>
          <ToolTag tool={m.tool}/><span>{m.title}<small>{m.projectName} · {m.branch || 'Branch unknown'} · {m.phase}</small></span>
        </label>)}
        {!visible.length && !!choices.length && <p>No matches</p>}
      </div>
    </>}
    <small role="status">{draft.ids.length ? count(draft.ids.length)+' selected · New threads won’t join automatically.' :
      choices.length ? 'Choose the threads to include in this run.' : 'No eligible threads in this scan.'}</small>
  </section>;
}

function SavedRules({saved, rules, add, onForget}: {
  saved:SavedRunRule[]; rules:RunRule[]; add:(rule:RunRule)=>void; onForget?:(rule:SavedRunRule)=>void;
}) {
  const [forget,setForget] = useState<string>();
  const list = useRef<HTMLDetailsElement>(null);
  if (!saved.length) return null;
  return <details className="rl-library" ref={list} onToggle={e=>{if (!e.currentTarget.open) setForget(undefined);}}>
    <summary>Saved rules ({saved.length})</summary>
    {saved.map(item=>{
      const used = rules.some(r=>r.question.trim()===item.question);
      return <section key={item.id}>
        <strong>{item.question}</strong>
        <p>{item.answer}</p>
        {item.test && <small>Requires a Docker check. Confirm the test for this run.</small>}
        {forget===item.id ? <>
          <p>Forget this saved rule? Existing loops and drafts keep their copies.</p>
          <div className="rl-actions">
            <button className="btn small" onClick={()=>setForget(undefined)}>Cancel</button>
            <button className="btn small" onClick={()=>{onForget?.(item);setForget(undefined);}}>Forget rule</button>
          </div>
        </> : <div className="rl-actions">
          <button className="btn small" disabled={used || rules.length>=6} onClick={()=>{
            add({question:item.question,answer:item.answer,test:item.test,sourceProject:item.project});
            if (list.current) list.current.open = false;
          }}>{used ? 'In this loop' : 'Use rule'}</button>
          {onForget && <button className="link-quiet" onClick={()=>setForget(item.id)}>Forget</button>}
        </div>}
      </section>;
    })}
  </details>;
}

function Rules({ draft, update, members, saved, onForget }: {
  draft:RunDraft; update:(patch:Partial<RunDraft>)=>void; members:RunMember[];
  saved:SavedRunRule[]; onForget?:(rule:SavedRunRule)=>void;
}) {
  const {rules} = draft;
  const test = draft.test ?? {image:'',argv:[]};
  const meaning = draft.match==='meaning';
  const tested = rules.some(r=>r.test);
  const topicCount = draft.alwaysAsk?.filter(s=>s.trim()).length;
  const addButton = useRef<HTMLButtonElement>(null);
  const lastRule = useRef<HTMLTextAreaElement>(null);
  const priorCount = useRef(rules.length);
  useEffect(()=>{
    if (rules.length>priorCount.current) lastRule.current?.focus();
    if (rules.length<priorCount.current) addButton.current?.focus();
    priorCount.current=rules.length;
  },[rules.length]);
  const append = (rule:RunRule) => update({rules:[...rules,rule],allowGoal:rule.test ? false : draft.allowGoal});
  const patch = (i:number, data:Partial<RunRule>) => update({
    rules:rules.map((rule,n)=>n===i ? {...rule,...data} : rule),
    allowGoal:data.test ? false : draft.allowGoal,
  });
  const questions = [...new Set(members.flatMap(m=>m.question && m.question.length<=600 && m.question.endsWith('?') ? [m.question] : []))];
  return <section className="rl-rules">
    <div className="rl-line">
      <strong>Reply rules</strong>
      {rules.length<6 && <button ref={addButton} className="btn small" onClick={()=>append({question:'',answer:''})}><Icon name="plus" size={14}/>Add rule</button>}
    </div>
    <SavedRules saved={saved} rules={rules} add={append} onForget={onForget}/>
    {rules.map((rule,i)=><section className="rl-rule" key={i}>
      <div className="rl-line">
        <strong>Rule {i+1}</strong>
        <button className="link-quiet" onClick={()=>update({rules:rules.filter((_,n)=>i!==n)})}>Remove rule</button>
      </div>
      {!!questions.length && <select className="field" aria-label="Use a question from these threads" value="" onChange={e=>patch(i,{question:e.target.value})}>
        <option value="" disabled>Use a current question…</option>
        {questions.map(q=><option key={q} value={q}>{q}</option>)}
      </select>}
      <label>{meaning ? 'Example question' : 'Exact question'}
        <textarea rows={2} className="field" maxLength={600} value={rule.question} ref={i===rules.length-1 ? lastRule : undefined} placeholder="Which fixture should I use?"
          onChange={e=>patch(i,{question:e.target.value})}/>
      </label>
      <label>Reply to send
        <textarea rows={2} className="field" maxLength={600} value={rule.answer} placeholder="Use the local billing fixture and run the focused tests."
          onChange={e=>patch(i,{answer:e.target.value})}/>
      </label>
      <label className="rl-option"><input type="checkbox" checked={!!rule.test} onChange={e=>patch(i,{test:e.target.checked})}/>Require a passing Docker test</label>
    </section>)}
    {tested && <section className="rl-rule">
      <strong>Isolated branch test</strong>
      {meaning && <small>Requiring a test turns off goal replies for this loop.</small>}
      <p>All checked rules use the same local image and command. Each test runs on a committed snapshot without network access.</p>
      <label>Local image with digest<input className="field" placeholder="repository@sha256:…" value={test.image} onChange={e=>update({test:{...test,image:e.target.value}})}/></label>
      <label>Executable and arguments, one per line<textarea rows={3} className="field rl-command" placeholder={'/usr/bin/npm\ntest'} value={test.argv.join('\n')} onChange={e=>update({test:{...test,argv:e.target.value.split('\n')}})}/></label>
    </section>}
    {meaning && !tested && <label className="rl-option">
      <input type="checkbox" checked={!!draft.allowGoal} onChange={e=>update({allowGoal:e.target.checked})}/>
      <span>Allow replies based on the goal
        <small>If no rule applies, {toolLabel(draft.reviewer)} can choose a local step your goal clearly supports. Two reviews must agree at {GOAL_CONFIDENCE}% or higher.</small>
      </span>
    </label>}
    <details className="rl-limits">
      <summary>Always ask me{topicCount ? ' · '+topicCount : ''}</summary>
      <label className="rl-label">Topics to leave with you
        <textarea rows={2} className="field" value={draft.alwaysAsk?.join('\n') ?? ''}
          placeholder={'Changes to log retention periods\nChanges to the public API'}
          onChange={e=>update({alwaysAsk:e.target.value.split('\n')})}/>
        <small>Name a specific decision per line, up to six. A match stops automatic replies. Agent permissions stay the same.</small>
      </label>
    </details>
  </section>;
}

function ReplyRoute({draft}:{draft:RunDraft}) {
  const [example,showExample]=useState<string>();
  const auto = draft.mode==='auto';
  const semantic = draft.match==='meaning';
  const tested = draft.rules.some(rule=>rule.test);
  const goal = auto && semantic && draft.allowGoal && !tested;
  const setup = draft.mode==='observe' ? 'Records questions only. No model calls or replies.' :
    draft.mode==='assist' ? toolLabel(draft.reviewer)+' drafts replies. You decide what to send.' :
    [toolLabel(draft.reviewer),draft.rules.length ? (semantic ? 'By meaning · '+(draft.confidence ?? 90)+'%' : 'Exact words only') : 'No rules',
      goal ? 'Goal replies on' : 'Goal replies off'].join(' · ');
  return <div className="rl-main rl-route" role="region" aria-label="How loops work">
    {!example && <>
      <div className="rl-intro">
        <h3>Keep agents working while you’re away</h3>
        <p>Choose <strong>Auto-answer</strong> during a meeting or overnight. When an agent stops to ask a question, Nethos checks your goal and rules. Each follow-up gets a fresh review.</p>
      </div>
      <div className="rl-route-flow">
        <div><Icon name="message"/><span><strong>One rule fits</strong>
          <small>{auto && !semantic ? 'The wording must match exactly and your goal must allow the reply.' :
            'If the intent matches and your goal allows it, Nethos sends your saved reply.'}</small></span></div>
        <div><Icon name="compose"/><span><strong>No rule fits</strong>
          <small>With goal replies on, two reviews must agree on a step your goal supports.</small></span></div>
        <div className="rl-hold"><Icon name="pause"/><span><strong>Needs you</strong>
          <small>Permissions, unclear choices and “Always ask me” topics wait for you.</small></span></div>
      </div>
      <details className="rl-current">
        <summary><strong>Your setup · {modes[draft.mode]} · {duration(draft.minutes)}</strong><span>{setup}</span></summary>
        <p>Keep Nethos open and your Mac awake. Review the threads and duration before starting. Live permission prompts stay in the original tool.</p>
        <p>Choose <b>By meaning</b> to match paraphrases. Goal replies require two reviews at {GOAL_CONFIDENCE}% confidence or higher. A loop allows up to 6 reply attempts and 12 reviews.</p>
        {auto && tested && <p>Checked rules require a passing test on this commit. Test rules turn off goal replies.</p>}
        <p>A confirmed reply appeared in the conversation. Open the thread to check what the agent did next.</p>
      </details>
    </>}
    <ExampleRun reviewer={draft.reviewer} selected={example} select={showExample}/>
  </div>;
}

function Summary({draft, members, review=false}: {draft:RunDraft; members: RunMember[]; review?:boolean}) {
  const projects = new Set(members.map(m=>m.project)).size;
  const reviewer = toolLabel(draft.reviewer);
  return <div className="rl-summary">
    {review && <p className="rl-goal">{draft.goal}</p>}
    <p>{modes[draft.mode]} · {duration(draft.minutes)}{draft.keepAwake && ' · Keep Mac awake'}</p>
    <details open={review}><summary>{count(members.length)}{projects>1 ? ' across '+projects+' projects' : ' in '+members[0]?.projectName}</summary>
      <Members members={members} review={review ? draft.mode : undefined}/>
    </details>
    {draft.mode==='observe' ? <p>Questions stay on this Mac. No model calls or replies.</p> :
      <p>{reviewer} reviews your goal, branch, latest exchange{draft.mode==='auto' && ', rules and the last confirmed decision in that thread'}. Up to 12 reviews use your account.</p>}
    {draft.mode==='assist' && <p>You decide which suggestions to send or save as rules.</p>}
    {draft.mode==='auto' && <>
      <p>Up to 6 replies can resume work after a turn ends, including questions already waiting. Agents keep their existing permissions.</p>
      {!!draft.alwaysAsk?.length && <div><strong>Always ask me</strong><p>{draft.alwaysAsk.join(' · ')}</p></div>}
      {!!draft.rules.length && <strong>{draft.match==='meaning' ? 'Rule matching · '+(draft.confidence ?? 90)+'% or higher' : 'Exact words only'}</strong>}
      {draft.rules.map((r,i)=><div className="rl-rule" key={i}>
        <small>{draft.match==='meaning' ? 'When asked about the same decision' : 'When asked'}</small><p>{r.question}</p>
        <small>{r.test ? 'Send after the test passes' : 'Send after review'}</small><p>{r.answer}</p>
      </div>)}
      {draft.allowGoal && <p>If no rule applies, {reviewer} can reply based on the goal. Both reviews must agree at {GOAL_CONFIDENCE}% or higher.</p>}
      {draft.test && <div><small>Isolated Docker test</small><code>{draft.test.image}{'\n'}{JSON.stringify(draft.test.argv)}</code></div>}
      {review && <small>Pausing stops new replies. Codex can still pick up a reply already in its queue.</small>}
    </>}
    {draft.share && <p>Enrolled threads can share short updates within their own project via Nethos MCP.</p>}
  </div>;
}

// Mounted only for an empty goal on the original thread. Editing the goal,
// changing scope or closing setup cancels the request and discards late text.
function GoalSuggestion({project,target,field,apply}: {
  project:string; target:LoopTarget; field:React.RefObject<HTMLTextAreaElement>; apply:(goal:string)=>void;
}) {
  const hint = useId();
  const request = useRef<AbortController>();
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>()=>request.current?.abort(),[]);
  const provider = target.suggestionProvider;
  if (!provider || !target.identity || target.updatedAt===undefined) return null;
  const suggest = async (button:HTMLButtonElement) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    try {
      const {goal} = await api.suggestLoopGoal(project,target,controller.signal);
      if (controller.signal.aborted || !button.isConnected || !field.current || field.current.value) return;
      if (document.activeElement===button) field.current.focus({preventScroll:true});
      apply(goal);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error && e.message ? e.message : 'Couldn’t suggest a goal. Try again or enter your own.');
    } finally {
      request.current = undefined;
      if (!controller.signal.aborted) setPending(false);
    }
  };
  return <>
    <button type="button" className="link-quiet rl-suggest-goal" aria-disabled={pending} aria-describedby={hint}
      onClick={e=>void suggest(e.currentTarget)}>{pending ? 'Suggesting…' : 'Suggest goal'}</button>
    <small id={hint}>Suggestions share excerpts with {provider.shortLabel || provider.label}.</small>
    {error && <small role="alert">{error}</small>}
  </>;
}

type Template = { run: RunLog };
function Editor({help,project, initial, template, busy, stale, back, start, review, setReview, target, onForget}: {
  help:boolean; project?:string; initial:RunView; template?:Template; busy:boolean; stale:boolean; back:()=>void; start:(request:RunAction)=>void;
  review:boolean; setReview:(review:boolean)=>void; target?:LoopTarget; onForget?:(rule:SavedRunRule)=>void;
}) {
  // The editor freezes the exact recipients. A later scan must never expand a broad selection.
  const candidates = initial.candidates.filter(m=>!project || m.project===project);
  const [picker,setPicker] = useState<LoopPicker>(target && !template ? 'thread' : 'selected');
  const awakeChosen = useRef(template?.run.draft.keepAwake!==undefined);
  const [draft, setDraft] = useState<RunDraft>(() => {
    const existing = template?.run.draft;
    const members = candidates.filter(m => !template || template.run.members.some(saved=>saved.id===m.id && saved.identity===m.identity));
    // Reopening a legacy automatic run must never expand literal rules to paraphrases.
    if (existing) return {...existing, scope:'selected', project, ids:members.map(m=>m.id),
      match:existing.match ?? (existing.mode==='auto' ? 'exact' : 'meaning')};
    const current = !target && !!project && !!members.length;
    return {scope: current ? 'project' : 'selected', project,
      ids:(target ? loopRecipients(candidates,target) : current ? members : []).map(m=>m.id),
      goal:'', mode:'observe', reviewer:'codex', minutes:60, rules:[], share:false, match:'meaning',confidence:90};
  });
  const snapshot = useRef(initial);
  useEffect(()=>{
    if (snapshot.current === initial) return;
    // Refreshing after an error must not silently enroll new or moved threads.
    const prior = new Set(snapshot.current.candidates.map(m=>m.identity));
    const retained = new Set(initial.candidates.filter(m=>prior.has(m.identity)).map(m=>m.id));
    if (prior.size!==initial.candidates.length || retained.size!==prior.size) {
      setDraft(current=>({...current, scope:'selected', project, ids:current.ids.filter(id=>retained.has(id))}));
      setPicker('selected');
    }
    setReview(false);
    snapshot.current = initial;
  },[initial, project, setReview]);
  const update = (patch:Partial<RunDraft>) => setDraft(current=>({...current,...patch}));
  const selected = new Set(draft.ids);
  const members = candidates.filter(m=>selected.has(m.id));
  const single = members.length && members.every(m=>m.project===members[0].project) ? members[0].project : undefined;
  const saved = (initial.savedRules ?? []).filter(rule=>rule.project===single);
  const auto = draft.mode==='auto';
  const semantic = auto && draft.match==='meaning';
  const rules = auto ? draft.rules.map(r=>({...r,question:r.question.trim(),answer:r.answer.trim()})) : [];
  const test = rules.some(r=>r.test) ? draft.test : undefined;
  const allowGoal = semantic && !!draft.allowGoal && !rules.some(r=>r.test);
  const topics = auto ? draft.alwaysAsk?.map(topic=>topic.trim()).filter(Boolean) : undefined;
  const overlap = initial.runs.some(run=>run.state==='running' && run.draft.ids.some(id=>selected.has(id)));
  const problem = stale ? 'Refresh and check the recipients again.' :
    !members.length ? 'Choose at least one thread.' : overlap ? 'Choose threads outside running loops, or pause the current loop first.' :
    !draft.goal.trim() ? 'Enter a goal.' :
    auto && !initial.sending ? 'Enable Send replies from Nethos in Coordinate → Rules → Reply settings.' :
    topics && (topics.length>6 || topics.some(topic=>topic.length>120 || !/[\p{L}\p{N}+#]/u.test(topic))) ?
      'Use up to six topics of 120 characters each in Always ask me.' :
    auto && !rules.length && !allowGoal ? (semantic ? 'Add a rule or allow replies based on the goal.' : 'Add a rule for an exact question.') :
    rules.some(r=>r.sourceProject && r.sourceProject!==single) ? 'Saved rules apply to one project. Change the selection or remove the rule.' :
    rules.some(r=>!r.question || !r.answer) ? 'Complete each question and reply.' :
    !semantic && rules.some(r=>!r.question.endsWith('?')) ? 'The exact question must end with a question mark.' :
    new Set(rules.map(r=>semantic ? r.question.toLowerCase().replace(/\s+/g,' ') : r.question)).size !== rules.length ? 'Use one reply per question.' :
    rules.some(r=>r.test) && (!test?.image.match(/@sha256:[\da-f]{64}$/) || !test.argv[0]?.startsWith('/')) ? 'Enter an image digest and an absolute executable path.' : '';
  const ready:RunDraft = {...draft, alwaysAsk:topics?.length ? topics : undefined, goal:draft.goal.trim(), rules, test, ids:members.map(m=>m.id), allowGoal,
    match:auto ? draft.match : undefined,confidence:semantic ? draft.confidence ?? 90 : undefined};
  const goalId = useId();
  const goalField = useRef<HTMLTextAreaElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const thisThread = project && target && !template && picker==='thread' && draft.scope==='selected' &&
    members.length===1 && loopRecipients(members,target).length===1;
  const withGuidance = draft.goal.trimEnd()+'\n\n'+productionGuidance;
  useEffect(()=>{
    area.current?.scrollTo(0,0);
    (review ? area.current : goalField.current)?.focus({preventScroll:true});
  },[review]);
  return <>
    {help && <ReplyRoute draft={ready}/>}
    <div className="rl-main" hidden={help} tabIndex={-1} ref={area} role={review ? 'region' : undefined} aria-label={review ? 'Review loop' : undefined}>
      {review ? <Summary draft={ready} members={members} review/> : <fieldset disabled={busy} className="rl-setup">
        <div>
          <div className="rl-line rl-goal-label">
            <label htmlFor={goalId} className="rl-label">Goal</label>
            {thisThread && !draft.goal && !stale && !overlap &&
              <GoalSuggestion project={project} target={target} field={goalField} apply={goal=>update({goal})}/>}
            {draft.goal.trim() && !draft.goal.includes(productionGuidance) && withGuidance.length<=1600 &&
              <button className="link-quiet" onClick={()=>update({goal:withGuidance})}>Add production guidelines</button>}
          </div>
          <textarea ref={goalField} id={goalId} className="field" rows={draft.goal.includes(productionGuidance) ? 5 : 2} maxLength={1600} value={draft.goal}
            placeholder={thisThread ? 'What should this thread accomplish?' : 'Finish the billing tests using local fixtures. Keep the API unchanged.'}
            onChange={e=>update({goal:e.target.value})}/>
        </div>
        <Scope draft={draft} candidates={candidates} projectId={project} update={update} target={target} picker={picker} setPicker={setPicker}/>
        <div className="rl-pair">
          <label className="rl-label">When a thread asks
            <select className="field" value={draft.mode} onChange={e=>update({mode:e.target.value as RunDraft['mode'],allowGoal:false})}>
              {Object.entries(modes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="rl-label">Duration
            <select className="field" value={draft.minutes} onChange={e=>{
              const minutes = Number(e.target.value);
              update({minutes,keepAwake:awakeChosen.current ? draft.keepAwake : minutes>=240});
            }}>
              {[5,15,30,60,120,240,480,720].map(n=><option value={n} key={n}>{duration(n)}</option>)}
            </select>
          </label>
        </div>
        {draft.mode==='observe' ? <p>Monitor records questions locally without calling a model. Choose Auto-answer to let agents continue while you’re away.</p> : <>
          <div className={auto ? 'rl-pair' : undefined}>
            <label className="rl-label">Reviewer
              <select className="field" value={draft.reviewer} onChange={e=>update({reviewer:e.target.value as RunDraft['reviewer']})}>
                <option value="codex">Codex</option><option value="claude">Claude Code</option>
              </select>
            </label>
            {auto && <label className="rl-label">Rule matching
              <select className="field" value={semantic ? draft.confidence ?? 90 : 'exact'}
                onChange={e=>update(e.target.value==='exact' ? {match:'exact',allowGoal:false} :
                  {match:'meaning',confidence:Number(e.target.value) as RunDraft['confidence']})}>
                {[85,90,95].map(n=><option key={n} value={n}>By meaning · {n}%</option>)}
                <option value="exact">Exact words only</option>
              </select>
            </label>}
          </div>
          <p>{!auto ? 'Collect questions and suggested replies in a timeline. Only you can send them.' :
            semantic ? 'A paraphrase can match a written rule. This percentage applies only to rules.' :
            'The question must match your wording, capitalization and punctuation.'}</p>
        </>}
        {auto && <Rules draft={draft} members={members} update={update} saved={saved} onForget={onForget}/>}
        <div className="rl-options">
          <label className="rl-option"><input type="checkbox" checked={!!draft.keepAwake} onChange={e=>{
            awakeChosen.current=true;
            update({keepAwake:e.target.checked});
          }}/>Keep this Mac awake during the run</label>
          <label className="rl-option"><input type="checkbox" checked={draft.share} onChange={e=>update({share:e.target.checked})}/>Share temporary updates within each project via Nethos MCP</label>
        </div>
      </fieldset>}
    </div>
    <footer hidden={help}>
      <small>{problem || (review ? (draft.keepAwake ? 'Keep Nethos open and the lid raised.' : 'Keep Nethos open and your Mac awake.') : 'Ends at ' + time(Date.now()+draft.minutes*60000))}</small>
      <button className="btn ghost" disabled={busy} onClick={back}>{review?'Edit':'Cancel'}</button>
      <button className="btn primary" disabled={busy || !!problem} onClick={()=>review ? start({action:'start',draft:ready,identities:members.map(m=>m.identity)}) : setReview(true)}>
        {busy ? 'Starting…' : !review ? 'Review loop' : auto ? 'Start automatic replies' : 'Start loop'}
      </button>
    </footer>
  </>;
}

function Log({help,run, data, edit, busy, change, openThread, stale, thread, historyOnly}: {
  help:boolean; stale:boolean; thread?:string; historyOnly?:boolean;
  run:RunLog; data:RunView; edit:(t?:Template)=>void; busy:boolean; change:(a:RunAction)=>void; openThread?:Props['openThread'];
}) {
  const members = new Set(run.members.map(m=>m.id));
  const projectCount = new Set(run.members.map(m=>m.project)).size;
  const active = run.state==='running';
  const stop=run.state==='paused' ? run.events.find(e=>e.kind==='end') : undefined;
  const statuses = active ? data.statuses.filter(s=>members.has(s.id)) : [];
  return <>
    {help && <ReplyRoute draft={run.draft}/>}
    <div className="rl-main" hidden={help}>
      <div className="rl-line">
        <strong>{active ? stale ? 'Current status unavailable' : 'Running until ' + stamp(run.until) : run.state==='paused' ? 'Paused'+(stop ? ' '+stamp(stop.at) : '') : 'Ended ' + stamp(run.until)}</strong>
        {active && !historyOnly && <button className="btn small" disabled={busy} onClick={()=>change({action:'pause',id:run.id})}><Icon name="pause" size={14}/>{projectCount>1 ? 'Pause across '+projectCount+' projects' : run.members.length>1 ? 'Pause entire loop' : 'Pause loop'}</button>}
      </div>
      {stop && <p>{stop.detail}</p>}
      {active && !stale && run.draft.keepAwake && <small role="status">{run.awake ? 'Keeping this Mac awake' : 'Keep-awake unavailable. Keep your Mac awake manually.'}</small>}
      <p className="rl-goal">{run.draft.goal}</p>
      <details className="rl-fold"><summary>{modes[run.draft.mode]} · {count(run.members.length)} · Loop settings</summary>
        {run.draft.mode!=='observe' && <p>Entire loop · {run.reviews}/12 reviews{run.draft.mode==='auto' && ' · ' + run.sends + '/6 reply attempts'}</p>}
        <Summary draft={run.draft} members={run.members}/>
      </details>
      {active && !historyOnly && run.draft.share && <details className="rl-fold">
        <summary>Shared updates for this loop · {statuses.length}</summary>
        {!statuses.length && <p>No temporary updates from connected agents.</p>}
        {statuses.map(s=><div className="rl-post" key={s.id}><small>{s.title} · {stamp(s.at)}{s.finished && ' · Finished'}</small><p>{s.text}</p></div>)}
        {statuses.some(s=>s.finished) && <button className="btn small" disabled={busy} onClick={()=>change({action:'clean',id:run.id})}>Clear finished updates</button>}
      </details>}
      <RunTimeline run={run} thread={thread} data={data} change={change} busy={busy} openThread={openThread} historyOnly={historyOnly}/>
    </div>
    <footer hidden={help || historyOnly}>
      <small>Started {stamp(run.started)}</small>
      <button className="btn small" disabled={busy} onClick={()=>edit({run})}>Use as template</button>
      <button className="btn primary" disabled={busy} onClick={()=>edit()}>New loop</button>
    </footer>
  </>;
}

export function RunWindow({project, openThread, close, initialRun, initialNew, target, notice, historyOnly}:Props & {
  close:()=>void; initialRun?:string; initialNew?:boolean; target?:LoopTarget;
  historyOnly?:boolean;
  notice?:{run:string;text:string};
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [data,setData] = useState<RunView>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [active,setActive] = useState(initialRun);
  // The picker can intentionally start a loop for different threads.
  const [created,setCreated] = useState<string>();
  const [editing,setEditing] = useState(false);
  const [help,setHelp] = useState(false);
  const helpButton = useRef<HTMLButtonElement>(null);
  const [review,setReview] = useState(false);
  const [template,setTemplate] = useState<Template>();
  const request = useRef(0);
  const pending = useRef(false);
  const relevant = (v:RunView) => v.runs.filter(r=>r.members.some(m=>
    (!project || m.project===project) && (!target || m.id===target.thread || r.id===created)));
  const logs = data ? relevant(data) : [];
  const run = active ? logs.find(r=>r.id===active) : logs.find(r=>r.state==='running') ?? logs[0];
  const back = () => {
    if (help) {
      setHelp(false);
      requestAnimationFrame(()=>helpButton.current?.focus({preventScroll:true}));
    } else if (editing && review) setReview(false);
    else if (editing && run && (!initialNew || active)) {setEditing(false);setError('');}
    else close();
  };
  const edit = (t?:Template) => {if (pending.current) return; request.current++;setTemplate(t);setReview(false);setEditing(true);setError('');};
  const load = async (action?:RunAction) => {
    if (pending.current) return;
    const seq = ++request.current;
    if (action) { pending.current = true;setBusy(true); }
    try {
      const next = await api.runLoops(action);
      if (action) window.dispatchEvent(new Event('nethos-runs-changed'));
      if (request.current!==seq) return;
      const matches = relevant(next);
      if ((historyOnly && !matches.length) || (!action && active && !matches.some(r=>r.id===active))) {
        setData(undefined);
        setError('This loop is no longer available. Reopen loops to see what changed.');
        return;
      }
      setData(next); setError('');
      if (action?.action==='start') {setCreated(next.runs[0]?.id);setActive(next.runs[0]?.id);setEditing(false);}
      else if (action?.action==='forget-rule') return;
      else if (action) setActive(action.id);
      else if (!matches.length || (!data && initialNew)) setEditing(true);
      else if (!active) setActive((matches.find(r=>r.state==='running') ?? matches[0])?.id);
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
  },[editing,data,error,active]);
  return createPortal(<dialog ref={ref} className="rl-window" aria-labelledby={title}
    onKeyDown={e=>{
      if (e.key!=='Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
      // A native cancel can close both this dialog and its thread. Go back one step.
      e.preventDefault();
      e.stopPropagation();
      if (!busy) back();
    }}
    onCancel={e=>{e.preventDefault();if (!busy) back();}}>
    <header>
      <h2 id={title}>{help ? 'How loops work' : editing ? review ? 'Review loop' : 'New loop' : 'Thread loops'}</h2>
      {!help && !editing && logs.length>1 && <select aria-label="View another run" title={run?.draft.goal} className="field" value={run?.id} onChange={e=>setActive(e.target.value)}>
        {logs.map(r=><option key={r.id} value={r.id}>{stamp(r.started)} · {runStates[r.state]}{r.id!==run?.id && ' · '+r.draft.goal.slice(0,42)}</option>)}
      </select>}
      {data && (editing || run) && <button className="btn small ghost rl-help" ref={helpButton} disabled={busy}
        onClick={e=>{
          if (help) return back();
          e.currentTarget.focus({preventScroll:true});
          setHelp(true);
        }}>
        <Icon name={help ? 'chevronLeft' : 'branch'} size={15}/>{help ? 'Back' : 'How loops work'}
      </button>}
      <button aria-label="Close loops" className="btn ghost" disabled={busy} onClick={close}><Icon name="close"/></button>
    </header>
    {error && <div className="rl-error" role="alert">{error} <button className="link-quiet" onClick={()=>void load()}>Refresh</button></div>}
    {!editing && !error && notice && run?.state==='running' && notice.run===run.id &&
      <div className="rl-error" role="status">{notice.text}</div>}
    {!data && !error && <div className="rl-main" role="status">Checking available threads…</div>}
    {data && editing && !historyOnly ? <Editor help={help} initial={data} onForget={rule=>void load({action:'forget-rule',id:rule.id,updatedAt:rule.updatedAt})} project={project} template={template} busy={busy} stale={!!error} review={review} setReview={setReview} target={target}
      back={back} start={a=>void load(a)}/> :
      data && run && <Log help={help} key={run.id} run={run} data={data} edit={edit} change={a=>void load(a)} busy={busy} stale={!!error} historyOnly={historyOnly}
        thread={target && run.members.some(m=>m.id===target.thread && (!project || project===m.project)) ? target.thread : undefined}
        openThread={openThread && (id=>{close();openThread(id);})}/>}
  </dialog>,document.body);
}

type RunSummaries = Awaited<ReturnType<typeof api.runSummaries>>;
type RunTarget = { initialRun?: string; initialNew?: boolean };

function ProjectRuns({project,open}: {project:string; open:(target:RunTarget)=>void}) {
  const [runs,setRuns] = useState<RunSummaries>();
  const [unavailable,setUnavailable] = useState(false);
  const [retry,setRetry] = useState(0);
  useEffect(()=>{
    let request = 0;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      clearTimeout(timer);
      const seq = ++request;
      if (document.visibilityState === 'hidden') return;
      let delay = 30_000;
      try {
        const next = await api.runSummaries(project);
        if (seq !== request) return;
        for (const run of next) {
          if (run.state==='running') delay = Math.min(delay,Math.max(1000,run.until - Date.now() + 50));
        }
        setRuns(next);
        setUnavailable(false);
      } catch {
        if (seq !== request) return;
        setUnavailable(true);
      }
      timer = setTimeout(refresh,delay);
    };
    void refresh();
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('nethos-runs-changed',refresh);
    return ()=>{
      ++request;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('nethos-runs-changed',refresh);
    };
  },[project,retry]);
  const running = runs?.filter(r=>r.state==='running') ?? [];
  const previous = runs?.filter(r=>r.state!=='running') ?? [];
  const recent = running.length ? 0 : 2;
  const row = (run:RunSummaries[number]) => (
    <button key={run.id} type="button" className="rl-overview-row" aria-haspopup="dialog" onClick={()=>open({initialRun:run.id})}>
      <span className="rl-overview-main">
        <strong title={run.goal}>{run.goal}</strong>
        <small>{modes[run.mode]} · {count(run.count)}{run.projects.length>1 && ' across ' + run.projects.length + ' projects'}</small>
      </span>
      <span className="rl-overview-time">
        {run.state==='running' ? unavailable ? 'Status unknown' : 'Running until ' + stamp(run.until)
          : run.state==='paused' ? 'Paused · started ' + stamp(run.started) : 'Ended ' + stamp(run.until)}
      </span>
      <Icon name="chevronRight" size={15}/>
    </button>
  );
  return <section className="rl-entry" aria-label="Thread loops">
    <header className="rl-line">
      <div>
        <h3>Thread loops</h3>
        {(unavailable || !running.length) && <p role="status">
          {unavailable ? <>Loop status unavailable. <button type="button" className="link-quiet" onClick={()=>setRetry(v=>v+1)}>Retry</button></>
            : !runs ? 'Checking loops…'
            : !runs.length ? 'Collect suggested replies or let agents continue within limits you set.'
            : 'No loops running.'}
        </p>}
      </div>
      <button type="button" aria-haspopup="dialog" className="btn small primary" onClick={()=>open({initialNew:true})}>
        <Icon name="plus" size={15}/>New loop
      </button>
    </header>
    {running.map(row)}
    {previous.slice(0,recent).map(row)}
    {previous.length > recent && <details>
      <summary>Earlier loops ({previous.length-recent})</summary>
      {previous.slice(recent).map(row)}
    </details>}
  </section>;
}

export function RunLoop({project,openThread}:Props) {
  const [target,setTarget] = useState<RunTarget>();
  return <>
    {project ? <ProjectRuns key={project} project={project} open={setTarget}/> :
      <button type="button" aria-haspopup="dialog" className="btn small ghost" onClick={()=>setTarget({})}>
        <Icon name="activity" size={15}/>Loops
      </button>}
    {target && <RunWindow key={project} project={project} openThread={openThread} {...target} close={()=>setTarget(undefined)}/>}
  </>;
}
