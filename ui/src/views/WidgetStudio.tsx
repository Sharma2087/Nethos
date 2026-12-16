// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';
import { sharingDefaults, widgetContext, type StudioMode, type StudioRequest, type StudioView } from '../../../src/core/widgets/studio';
import { validGroups } from '../../../src/core/widgets/appearance';
import type { DesignerChoice } from '../../../src/core/widgets/drafts';
import { api, type WidgetResult, type ModelCatalog } from '../api';
import { Icon } from '../icons';
import { Spinner } from '../bits';
import { Markdown } from '../markdown';
import { WidgetBody } from './Widget';
import { linkedLayout } from './LinkedView';
import { surface } from './WidgetAppearance';
import './widget-studio.css';

const previewNav={preview:true,project:()=>{},thread:()=>{}};
const label=(id:string)=>({'claude-cli':'Claude Code','codex-cli':'Codex','anthropic-api':'Anthropic API'}[id] || id);
const stamp=(at:number)=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const describe=(p:DesignerChoice)=>[label(p.provider),p.model].filter(Boolean).join(' · ');

function Preview({result,compare,setCompare,request,disabled,changes}:{
  result:WidgetResult;compare:boolean;setCompare:(show:boolean)=>void;request:(action:'apply'|'discard')=>void;disabled:boolean;changes:string[];
}) {
  const [rendered,setRendered]=useState<string>();
  const {spec,data}=result;
  const ready=data && (linkedLayout(spec)?validGroups(data):spec.html?rendered===spec.html:
    spec.chart?data.kind==='chart'&&rendered==='chart':true);
  return <>
    <div className="studio-review">
      <div><strong>Preview</strong> · {spec.title}<small>{changes.join(' · ')}</small></div>
      <button className="btn small ghost" onClick={()=>setCompare(!compare)}>{compare?'Show preview':'Compare saved'}</button>
      <button className="btn small" disabled={disabled} onClick={()=>request('discard')}>Discard</button>
      <button className="btn small primary" disabled={!ready||disabled||compare} onClick={()=>request('apply')}>Apply</button>
      {!ready && <small role="status">Apply needs a working preview with data. Check the view below.</small>}
    </div>
    <section className="widget-content studio-proposal" aria-label="Proposed widget" hidden={compare}
      style={surface(spec.appearance)} data-glass={spec.appearance?.glass}>
      <WidgetBody r={result} nav={previewNav} onPlotReady={setRendered}/>
      {result.note && <p className="wg-note muted">{result.note}</p>}
    </section>
  </>;
}

export function WidgetStudio({r,visible,open,close,applied}:{
  r:WidgetResult;visible:boolean;open:()=>void;close:()=>void;applied:()=>void;
}) {
  const [view,setView]=useState<StudioView>();
  const [busy,setBusy]=useState<StudioRequest['action']>();
  const [error,setError]=useState('');
  const [mode,modeTo]=useState<StudioMode>('ask');
  const [message,update]=useState({ask:'',edit:''});
  const [choice,choose]=useState<DesignerChoice|undefined>(r.spec.designer);
  const [catalog,setCatalog]=useState<ModelCatalog>();
  const [options,showOptions]=useState(false);
  const [history,showHistory]=useState(false);
  const [clearing,confirmClear]=useState(false);
  const [rows,shareRows]=useState({ask:true,edit:false});
  const [recent,shareRecent]=useState(true);
  const [filter,narrow]=useState('');
  const [compare,setCompare]=useState(false);
  const active=useRef<AbortController>();
  const input=useRef<HTMLTextAreaElement>(null);
  const log=useRef<HTMLDivElement>(null);
  const provider=choice??view?.configured;
  const target=view?.preview??r;
  const includeRows=rows[mode] && !!target.data;
  const context=useMemo(()=>provider && view && widgetContext(target,view.turns,mode,includeRows,recent,filter,provider),
    [target,view,mode,includeRows,recent,filter,provider]);
  const models=choice?.provider==='claude-cli'?catalog?.claude.models:catalog?.codex.models;
  const writing=busy==='ask'||busy==='edit';
  const question=message[mode];
  const canSend=!!view && !!context && !busy && !view.previewError && !!question.trim() && !compare;
  const draft=(text:string)=>{update(prev=>({...prev,[mode]:text}));input.current?.focus();};

  async function request(action:StudioRequest['action'],version?:string) {
    if (active.current) return;
    const controller=active.current=new AbortController();
    setError('');setBusy(action);confirmClear(false);
    try {
      const next=await api.widgetStudio({expected:r.spec,action,revision:view?.revision,version,proof:view?.proof,
        ...(action==='ask'||action==='edit'?{choice,provider,question,includeRows,includeHistory:recent,filter,context:context?.text}:{})},controller.signal);
      if (controller.signal.aborted) return;
      if (action==='open' && !view) {
        const defaults=sharingDefaults(next.turns);
        shareRows(defaults.rows);
        shareRecent(defaults.recent);
        const last=next.turns.at(-1);
        if (last) choose(last.explicitProvider ? {provider:last.provider,model:last.model} : undefined);
        if (next.preview) modeTo('edit');
      }
      setView(next);setCompare(false);
      if (action==='ask'||action==='edit') {
        update(prev=>({...prev,[action]:''}));
        showOptions(false);
      }
      if (action==='apply') applied();
      if (action==='version') {showHistory(false);modeTo('edit');}
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (active.current===controller) {active.current=undefined;setBusy(undefined);}
    }
  }

  useEffect(()=>{
    void request('open');
    return ()=>{active.current?.abort();active.current=undefined;};
  },[]);
  useEffect(()=>{
    if (visible && !history && !options && !busy) input.current?.focus({preventScroll:true});
  },[visible,mode,history,options,busy]);
  useEffect(()=>{
    const list=log.current;
    if (!visible || !list) return;
    let following=true;
    const track=()=>{following=list.scrollHeight-list.scrollTop-list.clientHeight<8;};
    const follow=()=>{if (following) list.scrollTop=list.scrollHeight;};
    follow();
    const observer=new ResizeObserver(follow);
    observer.observe(list);
    list.addEventListener('scroll',track);
    return ()=>{observer.disconnect();list.removeEventListener('scroll',track);};
  },[view,visible,history]);
  useEffect(()=>{
    if (!options || catalog) return;
    let live=true;
    void api.models(false,r.spec.place).then(c=>{if(live)setCatalog(c);}).catch(()=>{});
    return ()=>{live=false;};
  },[options,catalog,r.spec.place]);

  if (!visible) return <div className="studio-invite">
    <button type="button" onClick={open}><Icon name="message"/>{writing?'Working…':view?.preview||view?.previewError?'Review pending preview':view?.turns.length?'Continue chat':'Ask about this widget or change the view'}<Icon name="chevronRight"/></button>
  </div>;
  const source=target.spec.query?.source;
  const audit=mode==='ask' && target.spec.html?.includes('<widget-canvas');
  const starter=audit
    ? 'Check the saved chart’s grouping, filters and totals against the supplied rows. Flag possible double counting and missing coverage. Cite the relevant rows and suggest one next step. Say what cannot be verified.'
    :mode==='ask'
    ? source==='commits'?'Which days stand out, and which projects are missing from the counts?':
      'What needs my attention here? Show the evidence and any gaps.'
    :target.data?.kind==='brief'?'Turn this brief into a compact reading view with expandable details.':
      'Make a searchable review list with expandable rows and a live summary at the top.';
  return <>
    {view?.preview && <Preview key={JSON.stringify(view.preview.spec)} result={view.preview} compare={compare} setCompare={setCompare}
      changes={view.changes??[]} disabled={!!busy} request={action=>void request(action)}/>}
    <aside className="studio-chat" aria-label="Widget chat" data-snapshot-root="">
      <header>
        {(['ask','edit'] as const).map(k=><button key={k} aria-pressed={!history&&mode===k}
          onClick={()=>{modeTo(k);showHistory(false);confirmClear(false);}}>{k==='ask'?'Ask':'Edit view'}</button>)}
        <button aria-pressed={history} onClick={()=>{showHistory(!history);confirmClear(false);}}>Versions</button>
        <button aria-label="Close chat" onClick={close}><Icon name="close"/></button>
      </header>
      {history?<div className="studio-log">
        <h3>Saved views</h3>
        <p className="muted">Preview an earlier design with current data. Your scope and refresh schedule stay the same.</p>
        {!view?.versions.length && <p>Previous views will appear here after you save a change.</p>}
        {view?.versions.map((version,i)=><div className="studio-version" key={version.id}>
          <small>{stamp(version.at)}</small><strong>{version.title}</strong>
          <span>{version.summary}</span>
          <button className="btn small" disabled={!!busy || !!view.preview || !version.summary} onClick={()=>void request('version',version.id)}>{i?'Preview this version':'Preview undo'}</button>
        </div>)}
        {view?.preview && <p>Apply or discard the current preview first.</p>}
      </div>:<>
        <div className="studio-log" ref={log} role="log" aria-label="Conversation">
          {!view?.turns.length && !busy && <div className="studio-start">
            <h3>{mode==='ask'?'What do you want to know?':'What would make this view useful?'}</h3>
            <p>{mode==='ask'?'Explore the data, compare results or draft an update. Asking keeps your widget unchanged.':'Describe the result you want. Check the live preview before applying it.'}</p>
            <button onClick={()=>draft(starter)}>{audit?'Audit this chart':starter}<Icon name="arrowUpRight"/></button>
          </div>}
          {view?.turns.map((turn,i)=><article key={turn.at+'-'+i}>
            <div className="studio-question">{turn.question}</div>
            <small>{describe(turn)} · {turn.mode==='ask'?'Answer':'Edit'} · {stamp(turn.at)}</small>
            <Markdown text={turn.answer}/>
            {turn.rows!==undefined && <details className="studio-evidence">
              <summary>{turn.evidence?.length?turn.evidence.length+' cited · ':''}{turn.rows} of {turn.total} rows{turn.sourceAt?' · '+stamp(turn.sourceAt):''}</summary>
              {turn.evidence?.length?turn.evidence.map(e=><p key={e.ref}><b>{e.ref}</b> {e.text}</p>):<p>No specific rows cited. Check the source data.</p>}
            </details>}
          </article>)}
        </div>
        {view?.previewError && <div className="studio-error">{view.previewError} <button className="link-quiet" disabled={!!busy} onClick={()=>void request('discard')}>Discard preview</button></div>}
        {view && provider && context && <div className="studio-compose">
          {writing && <div role="status"><Spinner/> {busy==='ask'?'Asking ':'Designing with '}{label(provider.provider)}… <button className="link-quiet" onClick={()=>active.current?.abort()}>Stop</button></div>}
          {compare && <small>Choose Show preview to continue editing.</small>}
          {view.preview && !compare && <small>Chat uses the preview. Apply to keep it.</small>}
          <button className="studio-details" title="Model and outgoing context" aria-expanded={options} onClick={()=>showOptions(!options)}>
            <Icon name="sliders"/>{describe(provider)} · {includeRows?context.records.length+' of '+context.total+' rows':'No rows'}{context.recent?' · '+context.recent+' recent':''}
          </button>
          {options && <section className="studio-options">
            <label>Provider<select aria-label="Provider" className="field" disabled={!!busy} value={choice?.provider??''} onChange={e=>choose(e.target.value?{provider:e.target.value}:undefined)}>
              <option value="">Settings · {describe(view.configured)}</option>
              <option value="claude-cli">Claude Code</option><option value="codex-cli">Codex</option>
            </select></label>
            {choice && <label>Model<select aria-label="Model" className="field" value={choice.model??''} disabled={!!busy} onChange={e=>choose({...choice,model:e.target.value||undefined})}>
              <option value="">Provider default</option>
              {choice.model && !models?.some(m=>m.id===choice.model) && <option value={choice.model}>{choice.model}</option>}
              {models?.map(m=><option value={m.id} key={m.id}>{m.label}</option>)}
            </select></label>}
            <label><input type="checkbox" disabled={!target.data || !!busy} checked={includeRows} onChange={e=>shareRows({...rows,[mode]:e.target.checked})}/> Include source rows and note</label>
            {includeRows && <input type="search" className="field" aria-label="Narrow rows sent to the model" placeholder="Only rows containing…" value={filter} maxLength={120} disabled={!!busy} onChange={e=>narrow(e.target.value)}/>}
            <label><input type="checkbox" checked={recent} disabled={!!busy} onChange={e=>shareRecent(e.target.checked)}/> Include recent turns with this model</label>
            <small>Source rows ignore visual filters. Your provider may process data online.</small>
            <details><summary>Inspect outgoing context</summary><pre>{JSON.stringify(JSON.parse(context.text),null,2)}</pre></details>
            {!!view.turns.length && (clearing?<div>Clear saved chat? <button className="link-quiet" disabled={!!busy} onClick={()=>void request('clear')}>Clear</button> <button className="link-quiet" onClick={()=>confirmClear(false)}>Cancel</button></div>:<button className="link-quiet" onClick={()=>confirmClear(true)}>Clear chat</button>)}
          </section>}
          <form onSubmit={e=>{e.preventDefault();if(canSend)void request(mode);}}>
            <textarea ref={input} rows={3} maxLength={4000} aria-label={mode==='ask'?'Ask about the widget':'Describe a change'} value={question}
              disabled={writing} placeholder={mode==='ask'?'Ask a question…':'Describe the view you want…'}
              onChange={e=>draft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(canSend)void request(mode);}}}/>
            <div><small>{context.matching>context.records.length?'Partial data · narrow rows':includeRows?'Sends rows and source note':'Sends definition'}{context.recent?' + history':''}</small>
              <button className="btn primary small" disabled={!canSend} type="submit">{mode==='ask'?'Send':'Preview'}</button></div>
          </form>
        </div>}
      </>}
      {busy&&!writing && <div className="studio-status" role="status"><Spinner/> {busy==='apply'?'Saving':'Loading'}…</div>}
      {error && <div role="alert" className="studio-error">{error} <button className="link-quiet" disabled={!!busy} onClick={()=>void request('open')}>Reload</button></div>}
    </aside>
  </>;
}
