// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../../../src/core/types';
import type { ConflictPair } from '../../../src/core/record/conflict-review';
import { Spinner } from '../bits';
import { FileTree } from './ConflictComparison';
import { ReviewDialog } from './MergeReview';
import { api } from '../api';

type Repo = Pick<Project,'id'|'root'>;
type OpenThread = (id:string)=>void;

export function ConflictFiles({repo, pair, paths, total, shared, sharedCount, openThread, flat}: {openThread?:OpenThread;flat?:boolean;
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
    {files.length>0 && (flat && files.length<=60 ?
      <ul className="conflict-paths" aria-label="Conflicting files">{files.map(path=><li key={path}>
        {stable ? <button type="button" aria-label={'Review '+path} onClick={()=>setSelected(path)}>
          <code>{path}</code>
        </button> : <code>{path}</code>}
      </li>)}</ul> :
      <FileTree paths={files} root={name} select={stable?setSelected:undefined}/>)}
    {!files.length && !more && !shared?.length && <small>No conflicting paths were recorded.</small>}
    {!stable && files.length>0 && <small>Rescan to capture both commits for review.</small>}
    {more && !full && <small>{!error && stable && <Spinner/>}{error || (stable?'Loading the remaining conflict paths…':'Showing the recorded paths.')}{error && <button className="btn ghost small" onClick={()=>setRetry(n=>n+1)}>Retry</button>}</small>}
    {shared && (others.length>0 || (sharedCount ?? 0)>shared.length) && <details className="cf-shared" open={!files.length}><summary>{files.length?'Other shared paths':'Shared paths'} · {others.length}{(sharedCount ?? 0)>shared.length?' shown':''}</summary>
      {others.length>0 && <FileTree paths={others} root={name}/>}
      {(sharedCount ?? 0)>shared.length && <small>{shared.length} of {sharedCount} shared paths are recorded in this comparison.</small>}</details>}
    {selected && stable && createPortal(<ReviewDialog key={identity} pair={stable} focusFile={selected} openThread={openThread ? id=>{setSelected('');openThread(id);} : undefined} close={()=>setSelected('')}/>,document.body)}
  </div>;
}
