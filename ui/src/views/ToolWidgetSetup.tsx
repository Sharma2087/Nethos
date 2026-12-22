// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {useContext,useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {api,type WidgetResult,type WidgetSpec} from '../api';
import {calculations,hasWindow,sameRead,toolOutputPaths,type ToolFilter,type ToolInput,type ToolProposal} from '../../../src/core/widget-sources/tool-plan';
import type {WidgetSourceTool} from '../../../src/core/widget-sources/providers';
import {argumentFields,hostNames,readArguments,repositoryInputs,toolRef,typedArguments} from './widgetSourceForm';
import {RepositoryContext} from './RepositoryCheck';
import {widgetSourceLabel} from './widgetToolGroups';
import {ArgumentInput} from './ConnectorWidgetSetup';

interface ReadForm {
  input:ToolInput;
  choices:WidgetSourceTool[];
  selected?:WidgetSourceTool;
  values:Record<string,string>;
  prompts:string[];
}
const friendly=(key:string)=>key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[._-]+/g,' ').replace(/^./,s=>s.toUpperCase());
const fieldsFor=({selected,input}:ReadForm)=>selected ? argumentFields(selected.inputSchema)
  .filter(f=>f.name!==input.sinceArg && f.name!==input.untilArg) : [];
function promptsFor(tool:WidgetSourceTool|undefined,values:Record<string,string>) {
  if (!tool) return [];
  return argumentFields(tool.inputSchema).filter(f=>f.required && !values[f.name]?.trim()).map(f=>f.name);
}
function calculation(filter:ToolFilter,forms:ReadForm[]) {
  const fields=[...new Set(forms.map(r=>r.input.field).filter((s):s is string=>!!s).map(friendly))];
  const field=fields.join(' and ');
  if (field) {
    if (filter.operation==='match') return 'Match by '+field;
    if (filter.operation==='group') return 'Group by '+field;
    if (filter.operation==='average' || filter.operation==='sum') return calculations[filter.operation]+' of '+field;
  }
  return calculations[filter.operation]+(filter.compare ? ' · Compared with the previous period' : '');
}

export function ToolWidgetSetup({place,ask:words,setWords,footer,choice,prior,initial,back,reviewed,tasks}:{
  place:{id:string;name:string}; ask:string; choice?:WidgetSpec['designer']; prior?:WidgetSpec;
  setWords:(value:string)=>void; footer:HTMLElement|null;
  initial?:ToolFilter; back:()=>void; reviewed:(result:WidgetResult)=>void; tasks:()=>void;
}) {
  const repository=useContext(RepositoryContext)?.result;
  const id=useId();
  const body=useRef<HTMLDivElement>(null);
  const details=useRef<HTMLDetailsElement>(null);
  const [plan,setPlan]=useState<ToolProposal>();
  const [blocked,setBlocked]=useState<ToolProposal>();
  const [forms,setForms]=useState<ReadForm[]>([]);
  const [days,setDays]=useState('');
  const [error,setError]=useState('');
  const [fieldError,setFieldError]=useState(false);
  const [busy,setBusy]=useState('');
  const pending=useRef<AbortController>();
  const proposal=blocked ?? plan;
  const filter=proposal?.filter;
  const asking=!initial && (!plan || plan.clarify);
  const html=initial ? prior?.html : plan?.html;
  const ready=!!filter && forms.every(row=>row.selected && fieldsFor(row).every(f=>!f.required || row.values[f.name]?.trim()));
  const validDays=Number.isInteger(+days) && +days>=1 && +days<=90;

  function inputs(tool:WidgetSourceTool,input:ToolInput) {
    const values={...(!initial && repositoryInputs(tool,repository)),...typedArguments(tool,input.args)};
    return {values,prompts:promptsFor(tool,values)};
  }

  async function run(label:string,action:(signal:AbortSignal)=>Promise<void>) {
    pending.current?.abort();
    const ctl=pending.current=new AbortController();
    setBusy(label);setError('');setFieldError(false);
    try {await action(ctl.signal);}
    catch(e) {
      if (ctl.signal.aborted) return;
      const message=(e as Error).message;
      if (details.current && /\b(?:field|fields|lists?|timestamp|category|key|filters?|date input)\b/i.test(message)) {
        details.current.open=true;
        setFieldError(true);
      }
      setError(message);
    }
    finally {if (!ctl.signal.aborted) setBusy('');}
  }

  function load(refresh=false) {
    void run(refresh ? 'Refreshing tools…' : 'Checking project tools…',async signal=>{
      // Verify a selection in place. A refresh must not design another
      // calculation, change accounts, or overwrite the user's field edits.
      const current=refresh && plan?.filter ?
        {...plan.filter,sources:plan.filter.sources.map((s,i)=>({...s,tool:toolRef(forms[i].selected ?? s.tool)}))} : initial;
      const next=await api.widgetPlanTools(place.id,initial ? '' : words,choice,signal,refresh,current);
      if (signal.aborted) return;
      if (current && plan?.filter && !next.filter) {setBlocked(next);return;}
      setBlocked(undefined);
      const rows=next.filter?.sources.map((input,i)=>{
        const choices=next.choices[i];
        const previous=refresh && current ? forms[i] : undefined;
        const saved=previous?.selected && choices.find(t=>sameRead(t,previous.selected!));
        if (saved && previous) return {...previous,selected:saved,choices};
        const selected=!previous && choices.length===1 ? choices.find(t=>sameRead(t,input.tool)) : undefined;
        return {input,choices,selected,...(selected ? inputs(selected,input) : {values:{},prompts:[]})};
      }) ?? [];
      setForms(rows);
      if (!current || !plan?.filter) setDays(String(next.filter?.days ?? 7));
      setPlan(current && plan?.filter ? {...next,title:plan.title,html:plan.html} : next);
    });
  }
  useEffect(()=>{
    if (words || initial) load();
    return ()=>pending.current?.abort();
  },[place.id,choice,initial]);

  useEffect(()=>{
    if (!body.current) return;
    const field=body.current.querySelector<HTMLElement>('textarea.wm-ask-tool, .wm-connection :is(select,input,textarea)');
    if (field) field.focus();
    else body.current.querySelector<HTMLElement>('h4')?.focus({preventScroll:true});
    body.current.parentElement?.scrollTo(0,0);
  },[proposal]);
  useEffect(()=>{
    if (error) body.current?.querySelector<HTMLElement>('[role=alert]')?.focus();
  },[error]);

  function update(index:number,patch:Partial<ReadForm>) {
    setForms(rows=>rows.map((row,i)=>i===index ? {...row,...patch} : row));
    setError('');
  }

  function preview() {
    if (!filter || !ready || !validDays || !proposal) return;
    if (hasWindow(filter) && forms.some(({input},i)=>{
      const original=filter.sources[i];
      return original.date && !input.date || original.sinceArg && !input.sinceArg || original.untilArg && !input.untilArg;
    })) {
      if (details.current) details.current.open=true;
      setFieldError(true);setError('Restore the missing date or range field to keep this time window.');
      return;
    }
    void run('Reading selected tools…',async signal=>{
      const sources=forms.map(row=>{
        const selected=row.selected!;
        const args=readArguments(fieldsFor(row),row.values);
        const label=widgetSourceLabel(selected).label+' · '+hostNames[selected.provider];
        return {...row.input,label,tool:toolRef(selected),args};
      });
      const next=await api.widgetPreview({
        kind:'activity',id:prior?.id,place:place.id,projects:[place.id],refreshMin:0,
        title:initial ? prior?.title : proposal.title,cols:prior?.cols,appearance:initial ? prior?.appearance : undefined,view:'bars',html,
        activity:{route:'tools',filter:{...filter,sources,days:Number(days)}},
      },signal);
      if (next.error || !next.data) throw Error(next.error || 'Check the selected fields and preview again.');
      if (!signal.aborted) reviewed(next);
    });
  }

  const alert=error && <p className="wg-error" role="alert" tabIndex={-1}>{error}</p>;
  return <div ref={body} className="wm-source">
    <div className="wm-source-heading">
      <h4 id={id} tabIndex={-1}>{initial ? prior?.title : proposal?.title ?? 'What should this widget track?'}</h4>
      <button className="btn small ghost" onClick={back}>{!initial && proposal && !asking ? 'Edit request' : 'Back'}</button>
    </div>
    <fieldset disabled={!!busy}>
      {proposal?.reason && <p className="wm-recovery" role="status">{proposal.reason}</p>}
      {asking && (!busy || plan || !words) &&
        <textarea aria-labelledby={id} className="field wm-ask-tool" rows={2} value={words} maxLength={400} onChange={e=>{setWords(e.target.value);setError('');}}
          placeholder="Describe a source and what to measure" onKeyDown={e=>{
            if (e.key==='Enter' && words.trim() && !e.shiftKey && !e.nativeEvent.isComposing) {e.preventDefault();load();}
          }}/>}
      {!asking && !filter && words && <p className="help wm-context">{words}</p>}
      {filter && <>
        <div className="wm-connections">
          {forms.map((row,i)=>{
            const {input,choices,selected,values}=row;
            const {label,action}=widgetSourceLabel(selected ?? input.tool);
            const fields=fieldsFor(row);
            const formField=(field:typeof fields[number])=><ArgumentInput key={field.name} field={{...field,description:''}}
              value={values[field.name] ?? ''} change={value=>update(i,{values:{...values,[field.name]:value}})}/>;
            const main=fields.filter(f=>row.prompts.includes(f.name));
            const summary=fields.filter(f=>!row.prompts.includes(f.name) && values[f.name]?.trim())
              .map(f=>friendly(f.name)+' '+values[f.name]);
            return <div className="wm-connection" key={i}>
              {choices.length===1 && selected ? <div className="wm-connection-name">{label}<span className="help">{hostNames[selected.provider]}</span></div>
              : <label>{label} connection<select className="field" value={selected ? choices.indexOf(selected) : ''}
                onChange={e=>{
                  const tool=choices[Number(e.target.value)];
                  const keys=argumentFields(tool.inputSchema).map(f=>f.name);
                  if (Object.keys(input.args).some(key=>!keys.includes(key))) {
                    setError('That connection can’t apply the same filters. Choose another or revise the request.');
                    return;
                  }
                  update(i,{selected:tool,...inputs(tool,input)});
                }}>
                <option value="" disabled>Choose a connection</option>
                {choices.map((t,j)=><option key={j} value={j}>{hostNames[t.provider]}{choices.some(o=>o!==t && o.provider===t.provider) ? ' · '+t.server : ''}</option>)}
              </select></label>}
              <p className="help">{[action,...summary].join(' · ')}</p>
              {main.map(formField)}
            </div>;
          })}
        </div>
        <div className="wm-calculation">
          {hasWindow(filter) && <label>Last<input className="field" aria-label="Days to include" type="number" min={1} max={90} value={days} aria-invalid={!validDays} onChange={e=>setDays(e.target.value)}/>{+days===1 ? 'day' : 'days'}</label>}
          <p className="help">{validDays ? calculation(filter,forms) : 'Enter 1 to 90 days'}</p>
        </div>
        <details className="wm-source-filters" ref={details}>
          <summary>Fields and filters</summary>
          {fieldError && alert}
          {forms.map((row,i)=>{
            const {input,selected,values}=row;
            const {lists,fields}=toolOutputPaths(selected?.outputFields,input.rows);
            const path=(key:'rows'|'field'|'date'|'sinceArg'|'untilArg',name:string)=>{
              const options=key==='rows' ? lists : key==='date' || key==='field' ? fields : [];
              const list=options.length ? id+'-'+i+'-'+key : undefined;
              return <label>{name}
                <input className="field" value={input[key] ?? ''} list={list} placeholder={key==='rows' ? 'Detect automatically' : ''}
                  onChange={e=>update(i,{input:{...input,[key]:e.target.value.trim() || undefined}})}/>
                {list && <datalist id={list}>{options.map(v=><option key={v} value={v}/>)}</datalist>}
              </label>;
            };
            return <div key={i} className="wm-source-inputs">
              <p className="help wm-read-identity">{(selected ?? input.tool).server} · {(selected ?? input.tool).tool}</p>
              {fieldsFor(row).filter(f=>!row.prompts.includes(f.name)).map(field=>
                <ArgumentInput key={field.name} field={{...field,description:''}} value={values[field.name] ?? ''}
                  change={value=>update(i,{values:{...values,[field.name]:value}})}/>)}
              {path('rows','List path')}
              {filter.operation!=='daily' && path('field',filter.operation==='match' ? 'Match field' : filter.operation==='group' ? 'Group field' : 'Value field')}
              {(hasWindow(filter) || input.date) && path('date','Date field')}
              {filter.sources[i].sinceArg && path('sinceArg','Start input')}
              {filter.sources[i].untilArg && path('untilArg','End input')}
            </div>;
          })}
        </details>
        <p className="help">{html && 'Interactive view · '}Reads on preview and refresh.{forms.some(r=>r.selected?.provider==='claude') && ' Claude Code uses a model turn per read.'}</p>
      </>}
      {busy && <p className="help" role="status">{busy}</p>}
      {(!fieldError || !filter) && alert}
      {!initial && !filter && (proposal || error) && /\b(?:tasks?|tickets?|issues?)\b/i.test(words) && <button className="btn small ghost" onClick={tasks}>Map task statuses</button>}
    </fieldset>
    {footer && createPortal(<>
      {filter && <button className="btn small ghost" disabled={!!busy} onClick={()=>load(true)}>Refresh tools</button>}
      {filter ? <button className="btn primary" disabled={!!busy || !ready || !validDays} onClick={preview}>Preview widget</button>
        : asking ? <button className="btn primary" disabled={!!busy || !words.trim()} onClick={()=>load()}>Review sources</button>
        : <button className="btn primary" disabled={!!busy} onClick={()=>load(true)}>Check again</button>}
    </>,footer)}
  </div>;
}
