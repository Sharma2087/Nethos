// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {useEffect, useRef, useState} from 'react';
import type {ActivityFilter} from '../../../src/core/widget-sources/activity';
import {activityClarification} from '../../../src/core/widget-sources/activity-intent';
import {serviceNames} from '../../../src/core/tools-discovery';
import {api, type WidgetResult, type WidgetSpec} from '../api';
import {widgetDefaultOptions} from '../toolConnectionDiscovery';
import {WidgetDefaultSelect} from './WidgetDefaultSelect';
import {activityRoute, type RouteInfo} from './activityRoute';

export function ActivityWidgetSetup({place, initial, ask, prior, back, reviewed}:{
  place:{id:string;name:string}; initial:ActivityFilter; ask:string; prior?:WidgetSpec;
  back:()=>void; reviewed:(result:WidgetResult)=>void;
}) {
  const {service} = initial;
  const mail = service === 'gmail';
  const [values,setValues] = useState(initial);
  const [days,setDays] = useState(String(initial.days));
  const [info,setInfo] = useState<RouteInfo>();
  const [busy,setBusy] = useState('Checking project connections…');
  const [error,setError] = useState('');
  const [confirmed,setConfirmed] = useState(false);
  const [reset,setReset] = useState(false);
  const [attempt, retry] = useState(0);
  const request = useRef<AbortController>();
  const source = info?.source;
  const old = prior?.activity;
  const preference = !reset ? old?.route : undefined;
  useEffect(()=>{
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy('Checking project connections…');
    setInfo(undefined);
    setError('');
    void activityRoute(place.id,service,preference,api,ctrl.signal,attempt>0)
      .then(result=>{ if (!ctrl.signal.aborted) setInfo(result); })
      .catch(e=>{ if (!ctrl.signal.aborted) setError(e.message); })
      .finally(()=>{ if (!ctrl.signal.aborted) setBusy(''); });
    return ()=>{ctrl.abort();request.current?.abort();};
  },[place.id,service,preference,attempt]);

  async function run(label:string, action:(signal:AbortSignal)=>Promise<void>) {
    if (busy) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy(label);
    setError('');
    try { await action(ctrl.signal); }
    catch(e) { if (!ctrl.signal.aborted) setError((e as Error).message); }
    finally { if (!ctrl.signal.aborted) setBusy(''); }
  }
  function preview() {
    if (!source) return;
    void run('Reading ' + serviceNames[service] + '…', async signal=>{
      const filter:ActivityFilter = {service,days:Number(days)};
      if (values.compare) filter.compare=true;
      for (const key of ['from','to','subject','channel'] as const) {
        const v = values[key]?.trim();
        if (v) filter[key] = key === 'channel' ? v.replace(/^#/,'') : v;
      }
      const keep = old && !reset && old.route === source.id && old.filter.service === service && old.filter.channel === filter.channel;
      const next = await api.widgetPreview({
        kind:'activity',id:prior?.id,place:place.id,projects:[place.id],refreshMin:0,
        title:old ? prior?.title : mail ? 'Emails per day' : 'Slack posts per day',
        cols:prior?.cols,appearance:old ? prior?.appearance : undefined,
        view:old ? prior?.view : /\bline (?:graph|chart)\b/i.test(ask) ? 'line' : 'bars',
        activity:{...(keep ? old : {}),filter,route:source.id},
      },signal);
      if (next.error || !next.data) throw Error(next.error || 'No chart returned. Check this connection.');
      if (!signal.aborted) reviewed(next);
    });
  }
  const question = !old && !!ask && activityClarification(ask,initial);
  const confirm = question && (mail || !!initial.channel);
  const choice = info && widgetDefaultOptions(service,place.id,info.hosts,{...info.hub,project:place.id});
  function field(key:keyof Omit<ActivityFilter,'days'|'service'|'compare'>,label:string,hint:string) {
    return <label>{label}<input className="field" value={values[key] ?? ''} maxLength={200} placeholder={hint} autoComplete="off"
      onChange={e=>setValues({...values,[key]:e.target.value})}/></label>;
  }
  return <div className="wm-source">
    <div className="wm-source-heading">
      <h4>{mail ? 'Daily email count' : 'Daily channel posts'}{source && ' · ' + serviceNames[service] + ' via ' + source.label}</h4>
      <button className="btn small ghost" onClick={back}>Back</button>
    </div>
    <fieldset disabled={!!busy}>
      {source && <p className="help">{source.scope} Messages are read when you preview or refresh.</p>}
      {question && <p role="status" className="help">{question}</p>}
      <div className="wm-source-inputs">
        {!mail && field('channel','Channel','#channel or channel ID')}
        {field('from','From',mail ? 'Name or email address' : 'Name or member ID')}
        {mail && field('to','To','Person or distribution list')}
      </div>
      <div className="wm-source-inputs">
        {mail && field('subject','Subject contains','Any subject')}
        <label>Days to include<input className="field" type="number" min={1} max={90} value={days} onChange={e=>setDays(e.target.value)}/></label>
      </div>
      <label className="wm-compare"><input type="checkbox" checked={!!values.compare} onChange={e=>setValues({...values,compare:e.target.checked})}/>
        Compare with the previous {+days===1 ? 'day' : +days>0 && +days<=90 ? days+' days' : 'period'}</label>
      {(error || info?.error) && <>
        <p className="wg-error" role="alert">{error || info?.error}</p>
        {choice && <WidgetDefaultSelect choice={choice} disabled={!!busy} onChange={route=>{
          void run('Saving project default…',async signal=>{
            await api.toolHub({action:'default',project:place.id,service,route},signal);
            if (!signal.aborted) {setReset(true);retry(n=>n+1);}
          });
        }}/>}
        <button className="btn small" onClick={()=>retry(n=>n+1)}>Check again</button>
      </>}
      {old && !reset && <button className="btn small ghost" onClick={()=>{setReset(true);retry(n=>n+1);}}>Review current project source</button>}
      {confirm && <label style={{display:'flex',alignItems:'center'}}><input type="checkbox" checked={confirmed}
        onChange={e=>setConfirmed(e.target.checked)}/> Use only the filters shown above</label>}
      {source && <button className="btn primary" onClick={preview} disabled={(!!confirm && !confirmed) || !Number.isInteger(Number(days)) || +days < 1 || +days > 90 || (!mail && !values.channel?.trim())}>Preview chart</button>}
    </fieldset>
    {busy && <p className="help" role="status">{busy}</p>}
  </div>;
}
