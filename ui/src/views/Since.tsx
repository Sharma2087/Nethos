// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { BriefRange, BriefRequest, BriefView } from '../../../src/server/activity-brief';
import { api, type HomeItem, type HomeView } from '../api';
import { BranchName } from '../bits';
import { Decision, branchLabels, decisionGroups, waitingBranches } from './HomeRequest';
import { STATUS_LIMITS } from '../../../src/core/status';
import { ago } from '../format';
import { Icon } from '../icons';
import { useStatusClock } from '../StatusChip';
import './daily-summary.css';

type Report = BriefView['projects'][number];
type Navigation = { openThread: (id:string)=>void; open: (id:string,tab:string)=>void };
const labels = { day:'Last 24 hours', today:'Today', yesterday:'Yesterday', visit:'Since your visit' };
const targets = { merge:'health', plan:'merge', progress:'plan', thread:'chats', loop:'coord' };
const date = (at:number) => new Date(at).toLocaleDateString(undefined,{month:'short',day:'numeric'});
const time = (at:number) => new Date(at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hour12:false});

/** Count from when the viewer left, after at least half an hour away. */
export function previousVisit(seen:unknown, now=Date.now()) {
  return typeof seen==='number' && Number.isSafeInteger(seen) && seen>0 && now-seen>=30*60_000 ? seen : undefined;
}

function visitPeriod(since:number, home:boolean, limited:boolean, clock:Date) {
  if (!home) return limited ? 'Last 7 days' : labels.visit+' · '+ago(since);
  if (limited) return labels.visit+' · Last 7 days';
  const today = new Date(since).toDateString()===clock.toDateString();
  return labels.visit+' · '+(today ? '' : date(since)+', ')+time(since);
}

const failures = {
  busy:'Another summary is running.',
  timeout:'No reply within 45 seconds.',
  signIn:'Sign in again to generate a summary.',
  quota:'Usage limit reached.',
  missing:'Command-line app not found.',
  policy:'The provider blocked this request.',
  model:'Choose another quick model.',
  empty:'The reply was empty.',
  tooLong:'The reply was too long to display.',
  invalid:'The reply had no usable highlights.',
  connection:'Couldn’t reach the provider.',
  unavailable:'The request didn’t finish.',
};
type Change = Pick<BriefRequest,'configure'|'generate'>;

const modelName = (choice:BriefView['choice']) => choice?.label.replace(/· haiku$/i,'· Haiku');

function noteGroups(notes:Report['notes'],limit:number) {
  const shown = new Set<string>();
  return notes.flatMap(note=>{
    const points = note.text.split('\n').filter(point=>{
      if (!point || shown.size>=limit || shown.has(point)) return false;
      shown.add(point);
      return true;
    });
    return points.length ? [{note,points}] : [];
  });
}

export function DailyEvents({report,home,waiting=[],openThread,open,choice,tools}:Navigation & {
  report:Report; home:boolean; waiting?:HomeItem[]; choice?:BriefView['choice']; tools?:ReactNode;
}) {
  const {facts,highlights,notes} = report;
  const target = (f:Report['facts'][number]) => f.thread ? () => openThread(f.thread!)
    : f.kind==='thread' ? undefined : () => open(report.id,!home && f.kind==='merge' ? 'history' : targets[f.kind]);
  const decisions = home ? decisionGroups(waiting) : [];
  const limit = home ? 2-decisions.length : 3;
  const live = new Set(waiting.map(x=>x.threadId).filter(Boolean));
  const remaining = report.covered ? highlights.filter(h=>home && h.reportedIssue) : home
    ? highlights.filter(h=>!h.pending && !(h.label==='Decision' && live.has(facts[h.index]?.thread))) : highlights;
  // A model may cover one day of a longer visit. Reserve room for uncovered
  // changes, including the whole priority group ahead of a cached recap.
  const priority = remaining.findLastIndex(h=>h.reportedIssue || h.pending)+1;
  const reserve = remaining.length ? Math.max(1,priority) : 0;
  const groups = limit<=reserve || (decisions.length && facts.every(f=>f.kind==='thread' && live.has(f.thread)))
    ? [] : noteGroups(notes,limit-reserve);
  const count = groups.reduce((sum,g)=>sum+g.points.length,0);
  const picks = remaining.slice(0,limit-count);
  const split = groups.length ? priority : 0;
  const sources = new Map<string,NonNullable<BriefView['choice']>>();
  for (const {note} of groups) {
    const source = note.source ?? choice;
    if (source) sources.set(source.id,source);
  }
  const used = [...sources.values()];
  const [showActivity,setActivity] = useState(false);
  const localPoints = (points:Report['highlights']) => points.length>0 &&
    <ul className="brief-picks">
      {points.map(h=>{
        const f = facts[h.index];
        const go = f && target(f);
        const ref = home && f?.kind==='thread' && f.branch && !h.text.endsWith(' on '+f.branch+'.')
          ? <bdi><BranchName name={f.branch}/></bdi> : null;
        const text = <>{h.reportedBy && <span className="brief-attribution">{h.reportedBy} reported · </span>}
          {ref && <>{ref}<span className="brief-divider"> · </span></>}{h.text}</>;
        return <li key={h.label+h.index}>
          {go ? <button type="button" className="brief-source" title={[h.source,f.title,f.branch].filter(Boolean).join(' · ')} onClick={go}>
            <span>{text}</span><Icon name="chevronRight" size={13}/></button> : text}
        </li>;
      })}
    </ul>;
  return <div className="brief-project">
    {home && <button type="button" className="brief-name" onClick={()=>open(report.id,'overview')}>
      {report.name} <Icon name="chevronRight" size={14}/></button>}
    {decisions.length>0 && <ul className="brief-picks brief-decisions">
      {decisions.map(items=><li key={items[0].id}><Decision items={items} choice={choice} open={open} openThread={openThread}/></li>)}
    </ul>}
    {localPoints(picks.slice(0,split))}
    {!!groups.length && <div className="brief-notes">
      {groups.map(({note,points})=><div className="brief-note" key={note.day}>
        {groups.length>1 && <time dateTime={new Date(note.day).toISOString()}>{date(note.day)}</time>}
        <ul>{points.map((point,j)=><li key={j}>{point}</li>)}</ul>
      </div>)}
    </div>}
    {localPoints(picks.slice(split))}
    <div className="brief-footer">
      {home && !groups.length && (picks.length>0 || decisions.length>0) && <span className="brief-muted">Local records</span>}
      {!!used.length && <span className="brief-muted" title={used.map(modelName).join(', ')}>
        {picks.length || decisions.length ? 'Local records and ' : 'Via '}{used.map(c=>c.shortLabel ?? modelName(c)).join(' and ')}
      </span>}
      {groups.length>0 && !picks.length && facts.length===1 && target(facts[0]) &&
        <button type="button" className="brief-source" onClick={target(facts[0])}>
          {facts[0].thread ? 'Open thread' : 'View source'}<Icon name="chevronRight" size={13}/>
        </button>}
      {facts.length>0 && <details className="brief-history" onToggle={e=>setActivity(e.currentTarget.open)}>
        <summary>Activity · {facts.length}</summary>
        {showActivity && <>
          {facts.some(f=>f.observed) && <p className="brief-muted">“Seen” marks when Nethos detected a change.</p>}
          <ol>{facts.map((f,i)=>{
            const go = target(f);
            const body = <>
              <time dateTime={new Date(f.at).toISOString()}>{f.observed && 'Seen '}{date(f.at)} · {time(f.at)}</time>
              <span className="brief-event"><strong>{f.title}</strong>
                <span className={home ? 'home-request' : undefined}>
                  <span>{[f.tool && f.tool[0].toUpperCase()+f.tool.slice(1),f.detail].filter(Boolean).join(' · ')}</span>
                  {home && f.kind==='thread' && branchLabels(waitingBranches(f))}
                </span>
              </span>
              {go && <Icon name="chevronRight" size={14}/>}
            </>;
            return <li key={[f.at,f.kind,f.thread,i].join('-')}>
              {go ? <button type="button" onClick={go}>{body}</button> : <div>{body}</div>}
            </li>;
          })}</ol>
        </>}
      </details>}
      {report.warning && (home ? <span className="brief-warning">{report.warning}</span>
        : <details><summary>Partial history</summary><p className="brief-muted">{report.warning}</p></details>)}
      {tools}
    </div>
  </div>;
}

export function SummarySetting({report,choice,alternatives=[],save,saving,openAgentSettings}:{
  report:Report; choice:BriefView['choice']; alternatives?:BriefView['alternatives'];
  saving:false | keyof Change; save:(change:Change)=>void; openAgentSettings?:()=>void;
}) {
  const {mode,reason,generating,excerpts,backup} = report;
  const enabled = mode!=='off' && mode!=='paused';
  const pending = saving || generating;
  const local = report.facts.length>0 && !report.notes.length;
  const label = (c:BriefView['choice']) => c?.shortLabel ?? modelName(c);
  const [requested,setRequested] = useState<BriefView['choice']>();
  const configure = (enable:boolean,withText=false,nextBackup?:string)=>
    save({configure:{enable,choice:choice?.id ?? '',excerpts:withText,backup:nextBackup}});
  const generate = (target:NonNullable<BriefView['choice']>,withText:boolean)=>{
    if (!choice || pending) return;
    setRequested(target);
    save({generate:{choice:choice.id,excerpts:withText,via:target.id===choice.id ? undefined : target.id}});
  };
  const failed = !pending && !report.covered && reason;
  const failedSource = report.failedSource ?? choice;
  const available = choice ? [choice,...alternatives] : [];
  const retry = available.find(c=>c.id===failedSource?.id);
  const other = available.find(c=>c.id!==failedSource?.id);
  const canTry = failed && failed!=='policy' && failed!=='busy' && other;
  const include = !!report.retryExcerpts;
  const activeBackup = alternatives.find(c=>c.id===backup);
  return <>
    {local && !pending && <span className="brief-muted">Local summary</span>}
    {pending && <span role="status" className="brief-muted">{saving==='generate' || generating ?
      'Summarizing with '+label(saving==='generate' ? requested ?? choice : report.pendingSource ?? choice)+'…' : 'Saving settings…'}</span>}
    {canTry && <button type="button" className="link-btn brief-try" title={modelName(canTry)} onClick={()=>generate(canTry,include)}>
      Try {label(canTry)}{include ? ' with excerpts' : ' · events only'}
    </button>}
    <details className="brief-tools">
      <summary>{mode==='paused' ? 'Automatic summaries paused' : failed && !canTry ? 'Summary options · '+failures[failed] : 'Summary options'}</summary>
      <div className="brief-settings">
        {failed && <div className="brief-recovery">
          <span role="status" title={modelName(failedSource)}>{label(failedSource)}{(canTry || mode==='paused') && ' · '+(failures[failed] ?? failures.unavailable)}</span>
          {retry && failed!=='busy' && failed!=='policy' && <button type="button" className="link-btn" title={modelName(retry)}
            onClick={()=>generate(retry,include)}>{include ? 'Retry with excerpts' : 'Retry with event details only'}</button>}
        </div>}
        {!pending && !failed && !!report.facts.length && !report.covered && choice && <div className="brief-generate">
          <span>One recap with short excerpts</span>
          {available.map(c=><button key={c.id} type="button" className="link-btn" title={modelName(c)}
            onClick={()=>generate(c,true)}>Use {label(c)}</button>)}
        </div>}
        {mode==='paused' && <p>The default model changed. Confirm the new model to resume automatic summaries.</p>}
        {choice && <label className="check">
          <input type="checkbox" checked={enabled} disabled={!!saving}
            onChange={e=>configure(e.currentTarget.checked)}/>
          Automatic summaries with {modelName(choice)}
        </label>}
        {!choice && <p>Choose a provider in Agent settings.</p>}
        {enabled && <>
          {(!!alternatives.length || backup) && <label className="brief-backup">
            Backup model
            <select value={backup ?? ''} disabled={!!saving} onChange={e=>configure(true,excerpts,e.currentTarget.value || undefined)}>
              <option value="">None</option>
              {backup && !activeBackup && <option value={backup} disabled>Unavailable</option>}
              {alternatives.map(c=><option value={c.id} key={c.id}>{modelName(c)}</option>)}
            </select>
          </label>}
          <label className="check"><input type="checkbox" checked={excerpts} disabled={!!saving}
            onChange={e=>configure(true,e.currentTarget.checked,activeBackup?.id)}/>Include short question and reply excerpts</label>
          <p>{activeBackup ? label(activeBackup)+' receives the same details only if '+label(choice)+' fails. ' :
            alternatives.length ? 'A backup receives the same details only if the first model fails. ' : ''}
            Calls use your account and share event details, including thread names, branches and ticket IDs.</p>
        </>}
        {openAgentSettings && <button type="button" className="link-btn" onClick={openAgentSettings}>Agent settings</button>}
      </div>
    </details>
  </>;
}

export function greeting(hour:number) {
  return hour<5 ? 'Welcome back' : hour<12 ? 'Good morning' : hour<18 ? 'Good afternoon' : 'Good evening';
}

type Coverage = { projects:string[]; incomplete?:boolean; inboxGap?:boolean; retry?:()=>void };

export function SummaryStatus({projects,view,incomplete,inboxGap,retry,limited,hasDecisions}:Coverage & {
  view:BriefView; limited:boolean; hasDecisions?:boolean;
}) {
  const reported = new Set(view.projects.map(p=>p.id));
  if (!reported.size || projects.some(id=>!reported.has(id))) return <p role="status" className="brief-warning">
    {view.projects.length ? 'Activity is missing for some projects.' : 'Project activity is unavailable.'}{' '}
    {retry ? <button type="button" className="link-btn" onClick={retry}>Refresh projects</button> : 'Refresh the project list.'}
  </p>;
  if (inboxGap) return <p role="status" className="brief-warning">Some Inbox sources are out of date.</p>;
  if (view.projects.some(p=>p.facts.length || p.warning)) return null;
  if (incomplete) return <p role="status" className="brief-warning">Activity history is incomplete.</p>;
  if (hasDecisions) return null;
  return <p className="brief-muted">{limited ? 'No changes recorded in the last 7 days.' : 'No changes recorded for this period.'}</p>;
}

/** A first scan can find a waiting request without a recorded transition.
 * Use the same period as the history and keep Home's project priority order. */
export function homeReports(view:BriefView, requests:Pick<HomeView,'generatedAt'|'needs'> | undefined, now:number) {
  const projects = new Map(view.projects.map(report=>[report.id, report]));
  const pending = new Map<string, {report:Report; waiting:HomeItem[]}>();
  const needs = requests && now-requests.generatedAt<STATUS_LIMITS.unseenMs ? requests.needs : [];
  for (const x of needs) {
    if (x.type!=='agent' || !x.ask || !(x.at>=view.from && x.at<view.until)) continue;
    const report = projects.get(x.projectId);
    if (!report) continue;
    const group = pending.get(x.projectId);
    if (group) group.waiting.push(x);
    else pending.set(x.projectId,{report,waiting:[x]});
  }
  const rest = view.projects.filter(r=>!pending.has(r.id) && (r.facts.length || r.warning));
  const hasIssue = (r:Report) => r.highlights.some(h=>h.reportedIssue);
  rest.sort((a,b)=>Number(hasIssue(b))-Number(hasIssue(a)));
  return [...pending.values(), ...rest.map(report=>({report,waiting:[]}))];
}

export function SinceStrip({projects,home=false,requests,active=true,since,stamp,openThread,open,openAgentSettings,incomplete,inboxGap,retry}:Navigation & Coverage & {
  home?:boolean; requests?:Pick<HomeView,'generatedAt'|'needs'>; active?:boolean; since?:number; stamp:string;
  openAgentSettings?:()=>void;
}) {
  const id = useId();
  const clock = new Date(useStatusClock());
  const [expanded,expand] = useState(!home);
  const [selection,select] = useState<BriefRange>();
  const range = selection && selection!=='visit' ? selection : since ? 'visit' : 'day';
  const scope = JSON.stringify({projects:[...projects].sort(),range,since:range==='visit' ? since : undefined,home});
  const [result,setResult] = useState<{scope:string;view:BriefView}>();
  const view = result?.scope===scope ? result.view : undefined;
  const [error,setError] = useState('');
  const [saving,setSaving] = useState<false | keyof Change>(false);
  const load = useRef<(change?:Change)=>void>(()=>{});
  useEffect(()=>{
    if (!active || !expanded) return;
    let current = true;
    let busy = false;
    let serial = 0;
    let next: ReturnType<typeof setTimeout>;
    const stop = new AbortController();
    let writing = false;
    const refresh = async (change?:Change)=>{
      if (!current || writing || (busy && !change)) return;
      const request:BriefRequest = {...JSON.parse(scope),...change};
      if (change) {
        writing=true;
        setSaving(change.generate ? 'generate' : 'configure');
      }
      busy=true;
      const sequence=++serial;
      clearTimeout(next);
      try {
        const data = await api.activityBrief(request,AbortSignal.any([stop.signal,AbortSignal.timeout(request.generate ? 60_000 : 30_000)]));
        if (!current || sequence!==serial) return;
        setResult({scope,view:data});
        setError('');
        next = setTimeout(()=>void refresh(),data.projects.some(p=>p.generating) ? 2500 : 30_000);
      } catch {
        if (!current || sequence!==serial) return;
        next = setTimeout(()=>void refresh(),60_000);
        setError(request.generate ? 'Couldn’t confirm the model summary. Refresh before retrying.' : !request.configure ? 'Couldn’t refresh the daily summary. Any changes shown may be out of date.' : 'Couldn’t confirm the setting. Refresh to check it.');
      } finally {
        if (current && sequence===serial) { busy=false; writing=false; setSaving(false); }
      }
    };
    load.current=refresh;
    setSaving(false);
    setError('');
    void refresh();
    return ()=>{ current=false; clearTimeout(next); stop.abort(); };
  },[scope,active,expanded]);
  useEffect(()=>{ if (expanded && active) load.current(); },[stamp,expanded,active]);
  // Prefer the actual period returned by the service once the visit is loaded.
  const limited = !!since && (range==='visit' && view ? view.from>since : Date.now()-since>7*86_400_000);
  const visitLabel = since && visitPeriod(since,home,limited,clock);
  const label = range==='visit' ? visitLabel : labels[range];
  const reports = !view || !expanded ? [] : home ? homeReports(view,requests,+clock)
    : view.projects.map(report=>({report,waiting:[]}));
  return <section className={'daily-brief'+(home?'':' project-brief')} aria-label="Daily summary">
    {!home && <div className="brief-welcome">
      <h2>{greeting(clock.getHours())}</h2>
      <time dateTime={clock.toISOString()}>{clock.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})}</time>
    </div>}
    <div className={'brief-head'+(home && since ? ' has-visit' : '')}>
      <button type="button" aria-expanded={expanded} aria-controls={id} onClick={()=>expand(!expanded)}>
        <Icon name={expanded?'chevronDown':'chevronRight'} size={15}/>
        Daily summary {!expanded && <span>{label}</span>}
      </button>
      {expanded && <select aria-label="Summary period" value={range} onChange={e=>select(e.currentTarget.value as BriefRange)}>
        {since && <option value="visit">{visitLabel}</option>}
        <option value="day">Last 24 hours</option><option value="today">Today</option><option value="yesterday">Yesterday</option>
      </select>}
    </div>
    <div id={id} hidden={!expanded} className="brief-body">
      {expanded && <>
        {home && range==='visit' && limited && since && view && <p className="brief-muted">
          Your last visit was {date(since)}. Activity before {date(view.from)}, {time(view.from)} isn’t included.
        </p>}
        {error && <p role="status">{error} <button type="button" className="link-btn" onClick={()=>load.current()}>Refresh</button></p>}
        {!error && !view && <p role="status">Reading recorded changes…</p>}
        {view && <>
          {!error && <SummaryStatus projects={projects} view={view} incomplete={incomplete} inboxGap={inboxGap}
            retry={retry} limited={range==='visit' && limited} hasDecisions={reports.some(r=>r.waiting.length)}/>}
          {reports.map(({report:r,waiting})=><DailyEvents key={scope+r.id} report={r} choice={view.choice} home={home} waiting={waiting} openThread={openThread} open={open}
            tools={!error && !home && view.projects.length===1 &&
              <SummarySetting report={r} choice={view.choice} alternatives={view.alternatives} saving={saving} openAgentSettings={openAgentSettings} save={change=>load.current(change)}/>}/>)}
        </>}
      </>}
    </div>
  </section>;
}
