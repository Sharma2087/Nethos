// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ConflictPair, ConflictFile, FileExplanation, FileSide } from '../../../src/core/record/conflict-review';
import { Spinner } from '../bits';
import { SourceDraft, intentQuestion } from './ConflictResolution';
import { api } from '../api';
import { Icon } from '../icons';
import './conflict-files.css';

type Tree = Map<string,Tree|string>;
type OpenThread = (id:string)=>void;

// When a long filename is clipped, keep the distinguishing suffix in view.
function FileName({name}: {name:string}) {
  const parts = /^(.{5,})(.{8})$/u.exec(name);
  return parts
    ? <span className="cf-filename"><span>{parts[1]}</span><span>{parts[2]}</span></span>
    : <span>{name}</span>;
}

export function FileTree({ paths, root, select, active, mark }: {
  paths:string[];root?:string;select?:(p:string)=>void;active?:string;mark?:(path:string)=>React.ReactNode
}) {
  const container=useRef<HTMLDivElement>(null);
  // Insert folders and leaves in Git path order so the arrows follow the visible list.
  const model = useMemo(()=>{
    const top:Tree = new Map();
    for (const file of [...new Set(paths)].sort()) {
      const parts = file.split('/').filter(Boolean);
      let current = top;
      for (const dir of parts.slice(0,-1)) {
        const key=dir+'/';
        const child:Tree|string|undefined=current.get(key);
        if (child instanceof Map) current=child;
        else {const sub:Tree=new Map(); current.set(key,sub); current=sub;}
      }
      current.set(parts.at(-1) ?? file,file);
    }
    return top;
  },[paths]);
  useLayoutEffect(()=>{
    if (!active) return;
    const selected=container.current?.querySelector('button[aria-current]');
    for (let node=selected?.parentElement; node && node!==container.current; node=node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open=true;
    }
    selected?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[active,model]);
  function entries(node: Tree, prefix = ''): React.ReactNode {
    return <ul>{Array.from(node,([name,item])=> <li key={name}>{typeof item!=='string'
      ? <details className="cf-directory" open={paths.length<=(active ? 60 : 12) || !prefix || active?.startsWith(prefix+name)}>
          <summary><Icon name="chevronRight" size={12}/><Icon name="folder" size={15}/>{name.slice(0,-1)}</summary>{entries(item,prefix+name)}</details>
      : select
        ? <button type="button" className="cf-leaf" aria-label={'Review '+item} aria-current={active===item?'true':undefined} title={item} onClick={()=>select(item)}>
          <Icon name="document" size={14}/>{active ? <FileName name={name}/> : <span>{name}</span>}{mark ? mark(item) : <Icon name="chevronRight" size={12}/>}</button>
        : <span className="cf-leaf"><Icon name="document" size={14}/><span>{name}{item.endsWith('/')?' /':''}</span></span>}</li>)}</ul>;
  }
  return <div className="cf-tree" ref={container}>{root && <div className="cf-root"><Icon name="folder" size={15}/>{root}<span>/</span></div>}{entries(model)}</div>;
}

function Diff({side}: {side:FileSide}) {
  let old = 0, next = 0;
  return <>{side.patch && <div className="cf-code" role="region" tabIndex={0} aria-label={'Committed diff for '+side.branch}><pre>{side.patch.split('\n').map((line,i)=>{
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    const sign = line[0];
    if (hunk) { old = Number(hunk[1]); next = Number(hunk[2]); }
    const before = !hunk && (sign==='-' || sign===' ') ? old++ : '';
    const after = !hunk && (sign==='+' || sign===' ') ? next++ : '';
    return <span key={i} className={'cf-line '+(hunk?'hunk':sign==='+'?'added':sign==='-'?'removed':'context')}><i aria-hidden="true">{before}</i><i aria-hidden="true">{after}</i><code>{line}</code></span>;
  })}</pre></div>}{side.notice && <p className="cf-note">{side.notice}</p>}</>;
}

// Git supplies at most 100 lines per side. Match common lines in order so
// an inserted line does not highlight the entire rest of the region.
export function matchingLines(left:string[],right:string[]) {
  const lengths=Array.from({length:left.length+1},()=>new Uint16Array(right.length+1));
  for (let i=left.length-1;i>=0;i--) {
    for (let j=right.length-1;j>=0;j--) {
      lengths[i][j]=left[i]===right[j] ? 1+lengths[i+1][j+1] : Math.max(lengths[i+1][j],lengths[i][j+1]);
    }
  }
  const common=[new Set<number>(),new Set<number>()];
  for (let i=0,j=0;i<left.length && j<right.length;) {
    if (left[i]===right[j]) {common[0].add(i++);common[1].add(j++);}
    else if (lengths[i+1][j]>=lengths[i][j+1]) i++;
    else j++;
  }
  return common;
}

function Region({file,region,index}:{file:ConflictFile;region:number;index:0|1}) {
  const chunk=file.regions[region];
  const {lines,common}=useMemo(()=>{
    const left=chunk.left ? chunk.left.split('\n') : [];
    const right=chunk.right ? chunk.right.split('\n') : [];
    return {lines:index===0 ? left : right,common:chunk.clipped ? undefined : matchingLines(left,right)[index]};
  },[chunk,index]);
  return <pre className="cf-chunk" tabIndex={0} aria-label={'Conflicting lines on '+file.sides[index].branch}>
    {lines.length ? lines.map((line,i)=><span key={i} data-different={common && !common.has(i) || undefined}>{line}{i<lines.length-1 && '\n'}</span>) : 'No lines on this side'}
  </pre>;
}

function SideView({pair,file,index,region,cache,openThread}: {openThread?:OpenThread;cache:Map<string,FileExplanation>;pair:ConflictPair;file:ConflictFile;index:0|1;region?:number}) {
  const side = file.sides[index];
  const cacheKey = file.fingerprint+index;
  const [result,setResult] = useState<FileExplanation | null>(()=>cache.get(cacheKey) ?? null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const run = useRef<AbortController>();
  useEffect(()=>()=>run.current?.abort(),[]);
  async function explain() {
    if (run.current && !run.current.signal.aborted) return;
    const controller = new AbortController(); run.current=controller;
    setBusy(true);setError('');
    try {
      const summary = await api.explainConflict(pair,file.path,index,file.fingerprint,controller.signal);
      if (!controller.signal.aborted) {
        if (summary) cache.set(cacheKey,summary);
        setResult(summary);
      }
    } catch(e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (!controller.signal.aborted) { setBusy(false); run.current=undefined; } }
  }
  const account = result?.source.startsWith('Thread ') ? side.accounts[Number(result.source.slice(7))-1] : undefined;
  return <section className="cf-side" data-side={index}><header><Icon name="branch"/><strong>{side.branch}</strong><code>{side.head.slice(0,8)}</code></header>
    <div className="cf-content">
      {region === undefined ? <Diff side={side}/> : <Region key={region} file={file} region={region} index={index}/>}
    </div>
    <details className="cf-context">
      <summary>{side.accounts.length ? 'Thread context and summary' : result ? 'Change summary' : side.patch ? 'Summarize change' : 'Source details'}</summary>
      {side.accounts.length ? <div className="cf-records">
        {side.accounts.map(a=><div key={a.id}><strong>{a.title}</strong><small>{a.tool} · {a.scope==='branch'?'Branch objective and conversation':'Explicit file mention'}</small><blockquote>{a.text}</blockquote>{openThread && <button className="link-quiet" onClick={()=>openThread(a.id)}>Open thread <Icon name="arrowUpRight" size={12}/></button>}{openThread && a.replyEligible && <SourceDraft pair={pair} side={index===0?'left':'right'} id={a.id} openThread={openThread} text={intentQuestion(pair,index===0?'left':'right',file.path)} label="Ask original thread"/>}</div>)}</div>
      : <p className="cf-note">{side.threadsChecked ? 'Git evidence only. The linked conversation has no readable request or reply.' : 'Git evidence only. No original thread could be identified for this branch.'}</p>}
      {!!(side.unavailable || side.moreThreads) && <small className="cf-note">{[side.unavailable && side.unavailable+' unreadable or empty',side.moreThreads && side.moreThreads+' older threads outside the review'].filter(Boolean).join(' · ')}</small>}
      {!result && (side.patch || side.accounts.length>0) && <button className="btn small cf-explain" disabled={busy} onClick={explain}>
        <span aria-hidden="true">{busy?<Spinner/>:<Icon name="message" size={14}/>}</span>{busy?'Summarizing…':side.accounts.length?'Summarize change and thread':'Summarize Git diff'} with {file.provider}</button>}
      {error && <p className="cf-error" role="alert">{error}</p>}
      {result && <div className="cf-summary"><strong>{account ? 'Thread-informed summary' : 'Git diff summary'}</strong><p>{result.summary}</p><details><summary>Source · {account?.title || 'Git diff'}</summary><blockquote>{result.quote}</blockquote></details></div>}
    </details>
  </section>;
}

export function FileComparison({pair,selected,openThread,cache}: {
  pair:ConflictPair;selected:string;openThread?:OpenThread;cache:Map<string,FileExplanation>
}) {
  const [mode,setMode] = useState<'regions'|'patch'>('regions');
  const [region,setRegion] = useState(0);
  const [file,setFile] = useState<ConflictFile>();
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    setError('');setFile(undefined);setMode('regions');setRegion(0);
    api.conflictFile(pair,selected,controller.signal).then(data=>{if (!controller.signal.aborted) setFile(data);},e=>{if (!controller.signal.aborted) setError(e.message);});
    return ()=>controller.abort();
  },[pair,selected,retry]);
  return <>
      {error ? <div role="alert">{error} <button className="btn small" onClick={()=>setRetry(n=>n+1)}>Retry</button></div>
       : file?.path !== selected ? <p role="status" className="mr-wait"><Spinner/>Reading committed changes…</p> : <>
        {file.regions.length>0 && <div className="cf-toolbar"><div className="seg" role="group" aria-label="Compare">
          <button aria-pressed={mode==='regions'} className={mode==='regions'?'sel':''} onClick={()=>setMode('regions')}>Conflicting lines</button>
          <button aria-pressed={mode==='patch'} className={mode==='patch'?'sel':''} onClick={()=>setMode('patch')}>File changes</button></div>
          {mode==='regions' && file.regions.length>1 && <select className="field" aria-label="Conflict region" value={region} onChange={e=>setRegion(Number(e.target.value))}>
            {file.regions.map((_,i)=><option key={i} value={i}>Region {i+1} of {file.regionCount}</option>)}</select>}
          {mode==='regions' && file.regions[region] && <details className="cf-ancestor">
            <summary>Common ancestor{file.base && <code>{file.base.slice(0,8)}</code>}</summary>
            <pre>{file.regions[region].ancestor || 'No lines in the ancestor'}</pre>
          </details>}
        </div>}
        {mode==='regions' && (file.regions[region]?.clipped || file.regionCount>file.regions.length) && <p className="cf-note">Partial view. Check the remaining lines in your editor.</p>}
        {!file.regions.length && <p className="cf-note">No inline conflict markers available. Showing committed file changes.</p>}
        <div className="cf-sides">{([0,1] as const).map(i=><SideView key={file.fingerprint+i} pair={pair} file={file} index={i} cache={cache} openThread={openThread} region={mode==='regions' && file.regions[region] ? region : undefined}/>)}</div></>}
  </>;
}
