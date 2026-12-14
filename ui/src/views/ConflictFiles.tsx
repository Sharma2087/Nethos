// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../../../src/core/types';
import type { ConflictPair, ConflictFile, FileExplanation, FileSide } from '../../../src/core/record/conflict-review';
import { Spinner } from '../bits';
import { SourceDraft, intentQuestion } from './ConflictResolution';
import { MergeReviewAction } from './MergeReview';
import { api } from '../api';
import { Icon } from '../icons';
import './conflict-files.css';

type Repo = Pick<Project,'id'|'root'>;
type Tree = { folders: Map<string,Tree>; leaves: string[] };
type OpenThread = (id:string)=>void;
const tree = (): Tree => ({ folders:new Map(),leaves:[] });

function FileTree({ paths, root, select, active }: {paths:string[];root:string;select?:(p:string)=>void;active?:string}) {
  const model = useMemo(()=>{
    const top = tree();
    for (const file of new Set(paths)) {
      const parts = file.split('/').filter(Boolean);
      let current = top;
      for (const dir of parts.slice(0,-1)) {
        if (!current.folders.has(dir)) current.folders.set(dir,tree());
        current = current.folders.get(dir)!;
      }
      current.leaves.push(file);
    }
    return top;
  },[paths]);
  function entries(node: Tree, prefix = ''): React.ReactNode {
    return <ul>{Array.from(node.folders).sort(([a],[b])=>a.localeCompare(b)).map(([name,child])=>
      <li key={'d:'+name}><details className="cf-directory" open={paths.length<=12 || !prefix || active?.startsWith(prefix+name+'/')}><summary><Icon name="chevronRight" size={12}/><Icon name="folder" size={15}/>{name}</summary>{entries(child,prefix+name+'/')}</details></li>)}
      {[...node.leaves].sort().map(file=><li key={'f:'+file}>{select
        ? <button type="button" className="cf-leaf" aria-label={'Review '+file} aria-current={active===file?'true':undefined} title={file} onClick={()=>select(file)}>
          <Icon name="document" size={14}/><span>{file.split('/').filter(Boolean).at(-1)}</span><Icon name="chevronRight" size={12}/></button>
        : <span className="cf-leaf"><Icon name="document" size={14}/><span>{file.split('/').filter(Boolean).at(-1)}{file.endsWith('/')?' /':''}</span></span>}</li>)}</ul>;
  }
  return <div className="cf-tree"><div className="cf-root"><Icon name="folder" size={15}/>{root}<span>/</span></div>{entries(model)}</div>;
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
    {region === undefined ? <Diff side={side}/> : <pre className="cf-chunk" tabIndex={0} aria-label={'Conflicting lines on '+side.branch}>{(index===0 ? file.regions[region].left : file.regions[region].right) || 'No lines on this side'}</pre>}
    <div className="cf-context">
      {side.accounts.length ? <details className="cf-records"><summary><Icon name="message" size={14}/>{side.accounts.length===1?'Original thread context':side.accounts.length+' linked threads'}</summary>
        {side.accounts.map(a=><div key={a.id}><strong>{a.title}</strong><small>{a.tool} · {a.scope==='branch'?'Branch objective and conversation':'Explicit file mention'}</small><blockquote>{a.text}</blockquote>{openThread && <button className="link-quiet" onClick={()=>openThread(a.id)}>Open thread <Icon name="arrowUpRight" size={12}/></button>}{openThread && a.replyEligible && <SourceDraft pair={pair} side={index===0?'left':'right'} id={a.id} openThread={openThread} text={intentQuestion(pair,index===0?'left':'right',file.path)} label="Ask original thread"/>}</div>)}</details>
      : <p className="cf-note">{side.threadsChecked ? 'Git evidence only. The linked conversation has no readable request or reply.' : 'Git evidence only. No original thread could be identified for this branch.'}</p>}
      {!!(side.unavailable || side.moreThreads) && <small className="cf-note">{[side.unavailable && side.unavailable+' unreadable or empty',side.moreThreads && side.moreThreads+' older threads outside the review'].filter(Boolean).join(' · ')}</small>}
      {!result && (side.patch || side.accounts.length>0) && <button className="btn small cf-explain" disabled={busy} onClick={explain}>
        <span aria-hidden="true">{busy?<Spinner/>:<Icon name="message" size={14}/>}</span>{busy?'Summarizing…':side.accounts.length?'Summarize change and thread':'Summarize Git diff'}</button>}
      {error && <p className="cf-error" role="alert">{error}</p>}
      {result && <div className="cf-summary"><strong>{account ? 'Thread-informed summary' : 'Git diff summary'}</strong><p>{result.summary}</p><details><summary>Source · {account?.title || 'Git diff'}</summary><blockquote>{result.quote}</blockquote></details></div>}
    </div>
  </section>;
}

function FileReview({repo,pair,paths,initial,close,openThread}: {openThread?:OpenThread;repo:string;pair:ConflictPair;paths:string[];initial:string;close:()=>void}) {
  const [selected,setSelected] = useState(initial);
  const [mode,setMode] = useState<'regions'|'patch'>('regions');
  const [region,setRegion] = useState(0);
  const [file,setFile] = useState<ConflictFile>();
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const summaries = useRef(new Map<string,FileExplanation>());
  useEffect(()=>{
    const node=ref.current!, opener=document.activeElement;
    node.showModal();
    return ()=>{node.close();if (opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{
    const controller = new AbortController();
    setError('');setFile(undefined);setMode('regions');setRegion(0);
    api.conflictFile(pair,selected,controller.signal).then(data=>{if (!controller.signal.aborted) setFile(data);},e=>{if (!controller.signal.aborted) setError(e.message);});
    return ()=>controller.abort();
  },[pair,selected,retry]);
  return <dialog className="cf-dialog" ref={ref} aria-labelledby={title} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close();}}} onCancel={e=>{e.stopPropagation();e.preventDefault();close();}}>
    <header className="cf-top"><div><span><Icon name="merge" size={15}/>Merge conflict</span><h2 id={title}>File comparison</h2></div>
      <div className="cf-top-actions"><button autoFocus type="button" className="btn ghost" onClick={close} aria-label="Close file comparison"><Icon name="close"/></button></div></header>
    <div className="cf-workspace"><nav aria-label="Conflicting files"><label className="cf-chooser">Conflicting file
      <select className="field" title={selected} value={selected} onChange={e=>setSelected(e.target.value)}>{paths.map(f=><option key={f} value={f}>{f}</option>)}</select></label><FileTree root={repo} paths={paths} select={setSelected} active={selected}/></nav>
      <section className="cf-main"><div className="cf-file-title"><h3>{selected}</h3><MergeReviewAction pair={pair} focusFile={selected} openThread={openThread}/></div>
      {error ? <div role="alert">{error} <button className="btn small" onClick={()=>setRetry(n=>n+1)}>Retry</button></div>
       : file?.path !== selected ? <p role="status" className="mr-wait"><Spinner/>Reading committed changes…</p> : <>
        <p className="cf-caption">Committed changes{file.base && <> from common ancestor <code>{file.base.slice(0,8)}</code></>}. Summaries use {file.provider}.</p>
        {file.regions.length>0 && <div className="cf-toolbar"><div className="seg">
          <button aria-pressed={mode==='regions'} className={mode==='regions'?'sel':''} onClick={()=>setMode('regions')}>Conflicting lines</button>
          <button aria-pressed={mode==='patch'} className={mode==='patch'?'sel':''} onClick={()=>setMode('patch')}>File changes</button></div>
          {mode==='regions' && file.regions.length>1 && <select className="field" aria-label="Conflict region" value={region} onChange={e=>setRegion(Number(e.target.value))}>
            {file.regions.map((_,i)=><option key={i} value={i}>Region {i+1} of {file.regionCount}</option>)}</select>}</div>}
        {mode==='regions' && file.regions[region] && <details className="cf-ancestor"><summary>Common ancestor lines</summary><pre>{file.regions[region].ancestor || 'No lines in the ancestor'}</pre></details>}
        {mode==='regions' && (file.regions[region]?.clipped || file.regionCount>file.regions.length) && <p className="cf-note">Showing up to 30 regions and 100 lines per side. Long excerpts are shortened.</p>}
        {!file.regions.length && <p className="cf-note">No inline conflict markers available. Showing committed file changes.</p>}
        <div className="cf-sides">{([0,1] as const).map(i=><SideView key={file.fingerprint+i} pair={pair} file={file} index={i} cache={summaries.current} openThread={openThread} region={mode==='regions' && file.regions[region] ? region : undefined}/>)}</div></>}
      </section></div>
  </dialog>;
}

export function ConflictFiles({repo, pair, paths, total, shared, sharedCount, openThread}: {openThread?:OpenThread;
  repo:Repo;pair?:ConflictPair;paths:string[];total?:number;shared?:string[];sharedCount?:number;
}) {
  const [full,setFull]=useState<string[]>();
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const [selected,setSelected]=useState('');
  // Parent views refresh on scan. Keep the request identity stable across renders with identical tips.
  const identity = pair ? JSON.stringify(pair) : '';
  const stable = useMemo<ConflictPair | undefined>(()=>identity ? JSON.parse(identity) : undefined,[identity]);
  const more = total !== undefined ? total > paths.length : paths.length >= 60;
  useEffect(()=>{
    setFull(undefined);setError('');setSelected('');
    if (!more || !stable) return;
    const controller=new AbortController();
    api.conflictPaths(stable,controller.signal).then(res=>{if (!controller.signal.aborted) setFull(res);},e=>{if (!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[stable,more,retry]);
  const files=full ?? paths, confirmed=new Set(files);
  const others=shared?.filter(p=>!confirmed.has(p)) ?? [];
  const name=repo.root.split('/').filter(Boolean).at(-1) || 'Repository';
  return <div className="cf-browser">
    {files.length>0 && <FileTree paths={files} root={name} select={stable?setSelected:undefined}/>}
    {!files.length && !more && !shared?.length && <small>No conflicting paths were recorded.</small>}
    {!stable && files.length>0 && <small>Rescan to attach commit revisions and open diffs.</small>}
    {more && !full && <small>{!error && stable && <Spinner/>}{error || (stable?'Loading the remaining conflict paths…':'Showing the recorded paths.')}{error && <button className="btn ghost small" onClick={()=>setRetry(n=>n+1)}>Retry</button>}</small>}
    {shared && (others.length>0 || (sharedCount ?? 0)>shared.length) && <details className="cf-shared" open={!files.length}><summary>{files.length?'Other shared paths':'Shared paths'} · {others.length}{(sharedCount ?? 0)>shared.length?' shown':''}</summary>
      {others.length>0 && <FileTree paths={others} root={name}/>}
      {(sharedCount ?? 0)>shared.length && <small>{shared.length} of {sharedCount} shared paths are recorded in this comparison.</small>}</details>}
    {selected && stable && createPortal(<FileReview repo={name} pair={stable} paths={files} initial={selected} openThread={openThread ? id=>{setSelected('');openThread(id);} : undefined} close={()=>setSelected('')}/>,document.body)}
  </div>;
}
