// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {channelId,connectedTitle,isMatch,isTracker,operations,services,validateConnected,
  type ConnectedFilter,type Input,type Operation,type Proposal,type Service} from '../../../src/core/widget-sources/connected-plan';
import {api,type WidgetResult,type WidgetSpec} from '../api';

type Directory={key:string;name:string}[];

export function ConnectedWidgetSetup({place,ask,footer,choice,prior,initial,back,reviewed,tools}:{
  place:{id:string;name:string}; ask:string; choice?:WidgetSpec['designer']; prior?:WidgetSpec;
  footer:HTMLElement|null;
  initial?:ConnectedFilter; back:()=>void; reviewed:(result:WidgetResult)=>void; tools:()=>void;
}) {
  const [plan,setPlan]=useState<Proposal>();
  const [directories,setDirectories]=useState<Partial<Record<Service,Directory>>>({});
  const [accepted,setAccepted]=useState(false);
  const [reset,setReset]=useState(false);
  const [busy,setBusy]=useState('Checking project connections…');
  const [error,setError]=useState('');
  const pending=useRef<AbortController>();
  const f=plan?.filter;
  const sources=f?.sources ?? [];
  const selected=({service,route}:Input)=>plan?.catalog.find(c=>c.service===service)?.choices.find(o=>o.id===route);
  const ready=!!f && sources.every(s=>!!selected(s));
  const missing=plan?.catalog.some(c=>!c.choices.length);
  const pair=sources.length===2 && sources.some(s=>s.service==='calendar') && sources.some(s=>s.service==='gmail');
  const guests=sources.every(s=>selected(s)?.guests!==false);
  const calendarOnly=sources.length===1 && sources[0].service==='calendar';
  const dated=sources.some(s=>!isTracker(s.service));
  const pinned=!!initial && !reset && initial.operation===f?.operation && sources.every((s,i)=>
    s.route===initial.sources[i]?.route && s.scope===initial.sources[i]?.scope);

  async function run(label:string, action:(signal:AbortSignal)=>Promise<void>) {
    pending.current?.abort();
    const ctl=pending.current=new AbortController();
    setBusy(label);
    setError('');
    try {await action(ctl.signal);}
    catch(e) {if (!ctl.signal.aborted) setError((e as Error).message);}
    finally {if (!ctl.signal.aborted) setBusy('');}
  }

  function load(refresh=false) {
    void run(refresh ? 'Refreshing connections…' : 'Checking project connections…',async signal=>{
      const next=await api.widgetPlanSources(place.id,ask,choice,signal,refresh,initial);
      if (signal.aborted) return;
      if (next.useTools && !initial) {tools();return;}
      if (refresh && f) {
        // Never replace a deliberate choice on refresh, even if a different account is now available.
        if (f.sources.length!==next.filter.sources.length || f.sources.some(s=>!next.catalog.some(c=>c.service===s.service)))
          throw Error('The suggested sources changed. Go back to review the request.');
        next.filter={...f,sources:f.sources.map(s=>{
          const found=next.filter.sources.find(item=>item.service===s.service)!;
          return s.route ? s : {...found,...(s.scope && found.route!=='plan' ? {scope:s.scope} : {})};
        })};
        next.chooseMatch=plan?.chooseMatch;
      }
      setDirectories({});
      setAccepted(false);
      setPlan(next);
    });
  }

  useEffect(()=>{
    load();
    return ()=>pending.current?.abort();
  },[place.id,ask,choice,initial]);

  function update(fields:Partial<ConnectedFilter>) {
    setPlan(p=>p && {...p,filter:{...p.filter,...fields},chooseMatch:fields.operation ? false : p.chooseMatch});
    setError('');
  }

  function change(row:Input,fields:Partial<Input>) {
    update({sources:sources.map(s=>s===row ? {...s,...fields} : s)});
  }

  function findScopes(row:Input) {
    void run(row.service==='jira' ? 'Checking Jira projects…' : 'Checking Linear teams…',async signal=>{
      const items=await api.widgetIssueScopes(place.id,row.service,row.route,signal);
      if (signal.aborted) return;
      if (!items.length) throw Error('No choices found. Enter the key if you know it.');
      setDirectories(prev=>({...prev,[row.service]:items}));
      change(row,{scope:items.length===1 ? items[0].key : undefined});
    });
  }

  function preview() {
    if (!f || !ready) return;
    void run('Reading the selected sources…',async signal=>{
      const filter=validateConnected({...f,sources:pinned ? sources : sources.map(({pin,...s})=>s)});
      const next=await api.widgetPreview({
        kind:'activity',id:prior?.id,place:place.id,projects:[place.id],refreshMin:0,
        title:initial && prior?.title!==connectedTitle(initial) ? prior?.title : connectedTitle(filter),
        cols:prior?.cols,appearance:initial ? prior?.appearance : undefined,view:'bars',
        activity:{...(pinned ? prior?.activity : {}),route:'connected',filter},
      },signal);
      if (next.error || !next.data) throw Error(next.error || 'No counts returned. Check your sources.');
      if (!signal.aborted) reviewed(next);
    });
  }

  return <div className="wm-source">
    <div className="wm-source-heading">
      <h4>{missing ? 'Check connections' : plan?.chooseMatch ? 'How should events match email?' : f ? connectedTitle(f) : 'Project sources'}</h4>
      <button className="btn small ghost" onClick={back}>{initial ? 'Back' : 'Edit request'}</button>
    </div>
    <fieldset disabled={!!busy}>
      {plan && f && <>
        <div className="wm-connections">
          {sources.map(row=>{
            const {service,route,scope}=row;
            const cap=plan.catalog.find(c=>c.service===service)!;
            const current=selected(row);
            const label=services[service];
            const tracker=isTracker(service);
            const items=directories[service];
            const key=service==='jira' ? 'Jira project' : 'Linear team';
            return <div className="wm-connection" key={service}>
              {cap.choices.length>1 || !current && cap.choices.length ? <label>{label}
                <select className="field" value={current?.id ?? ''} onChange={e=>{
                  const route=e.target.value;
                  setDirectories(prev=>({...prev,[service]:undefined}));
                  change(row,{route,scope:route==='plan' ? undefined : scope ?? (cap.keys?.length===1 ? cap.keys[0] : undefined)});
                }}>
                  <option value="" disabled>Choose a connection</option>
                  {cap.choices.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label> : current && <div className="wm-connection-name">{label}<span className="help">{current.label}</span></div>}
              {!current && <p className={cap.choices.length ? 'help' : 'wm-recovery'} role="status">{cap.reason ?? (route ? 'Your saved connection is unavailable. Choose a replacement.' : 'Choose which account to use.')}</p>}
              {current && tracker && route!=='plan' && <div className="wm-scope-picker">
                <label>{key}{!items && ' key'}
                  {items ? <select className="field" value={scope ?? ''} onChange={e=>change(row,{scope:e.target.value})}>
                    <option value="" disabled>Choose {service==='jira' ? 'a project' : 'a team'}</option>
                    {items.map(x=><option key={x.key} value={x.key}>{x.name} · {x.key}</option>)}
                  </select> : <input className="field" value={scope ?? ''} maxLength={20} onChange={e=>change(row,{scope:e.target.value.trim()})}/>}
                </label>
                {current.host!=='direct' && !items && <button className="btn small" onClick={()=>findScopes(row)}>{service==='jira' ? 'Find projects' : 'Find teams'}</button>}
              </div>}
              {current && service==='slack' && <label>{current.channelNames===false ? 'Slack channel ID' : 'Slack channel'}<input className="field" placeholder={current.channelNames===false ? 'Channel ID' : '#channel'} maxLength={80}
                value={scope ?? ''} onChange={e=>change(row,{scope:e.target.value.trim().replace(/^#/,'')})}/></label>}
              {current?.channelNames===false && !channelId.test(scope ?? '') && <p className="help">This connection can’t look up channel names. Enter the ID from Slack.</p>}
            </div>;
          })}
        </div>
        {ready && <>
          <div className="wm-source-inputs">
            {pair && <label>Match by<select className="field" value={plan.chooseMatch ? '' : f.operation} onChange={e=>{
              const operation=e.target.value as Operation;
              update({operation,...(operation==='totals' && {sender:undefined})});
            }}>
              <option disabled value="">Choose how to match</option>
              <option value="sender" disabled={!guests}>{operations.sender}</option>
              <option value="subject">{operations.subject}</option>
              <option value="totals">Separate totals</option>
            </select></label>}
            {calendarOnly && <label>Period<select className="field" value={f.forward ? 'next' : 'last'}
              onChange={e=>update({forward:e.target.value==='next',compare:false})}><option value="last">Last</option><option value="next">Next</option></select></label>}
            {dated && <label>{calendarOnly ? 'Days' : sources.some(s=>isTracker(s.service)) ? 'Activity window in days' : 'Past days'}<input className="field" type="number" min={1} max={90}
              value={f.days || ''} onChange={e=>update({days:Number(e.target.value)})}/></label>}
            {f.sender!==undefined && <label>From<input type="email" className="field" value={f.sender} onChange={e=>update({sender:e.target.value})}/></label>}
          </div>
          {calendarOnly && !f.forward && <label className="wm-compare"><input type="checkbox" checked={f.compare}
            onChange={e=>update({compare:e.target.checked})}/>Compare with the previous {f.days || 0} days</label>}
          {pair && !guests && <p className="help">Guest lists aren’t available here. Match by subject or choose another calendar connection.</p>}
          {!plan.chooseMatch && <p className="help">{isMatch(f.operation)
            ? 'Each event counts once. Both dates must fall in this window.'
            : sources.some(s=>isTracker(s.service)) ? 'Issue counts reflect the current project or team.' : 'The date range moves with each refresh.'}
            {sources.some(s=>selected(s)?.host==='claude') && ' Claude Code uses model turns to read its sources.'}</p>}
          {plan.clarification && <><p className="help">{plan.clarification}</p>
            <label className="wm-compare"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>Use the counts shown here</label></>}
        </>}
      </>}
      {busy && <p className="help" role="status">{busy}</p>}
      {error && <p role="alert" className="wg-error">{error}</p>}
      {missing && ask && <p className="help wm-context">{ask}</p>}
      {error && pinned && <button className="btn small" onClick={()=>{setReset(true);setError('');}}>Verify current connections</button>}
    </fieldset>
    {footer && createPortal(<>
        {!initial && (missing || plan?.clarification || error) && <button className="btn small ghost" disabled={!!busy} onClick={tools}>Check other tools</button>}
        {(!busy || plan) && <button className={missing || !plan ? 'btn primary' : 'btn small ghost'} disabled={!!busy} onClick={()=>load(true)}>{missing || !plan ? 'Check again' : 'Refresh tools'}</button>}
        {ready && <button className="btn primary" disabled={!!busy || plan?.chooseMatch || !!plan?.clarification && !accepted ||
          !guests && f?.operation==='sender' || sources.some(s=>(isTracker(s.service) && s.route!=='plan' || s.service==='slack') && !s.scope ||
            selected(s)?.channelNames===false && !channelId.test(s.scope ?? ''))}
          onClick={preview}>Preview widget</button>}
    </>,footer)}
  </div>;
}
