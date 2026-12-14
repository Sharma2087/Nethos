// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { Project } from './api';

type BranchSource = Pick<Project, 'id' | 'baseBranch' | 'baseBranchChoices' | 'defaultBaseBranch' | 'baseBranchOverride' | 'branches'>;
const searchValue = '\u0000find';
const historyKey = (id: string) => 'nethos-bases:' + id;
function recent(id: string): string[] {
  try { const list: unknown = JSON.parse(localStorage.getItem(historyKey(id)) ?? '[]'); return Array.isArray(list) ? list.filter(n => typeof n === 'string').slice(0,5) : []; }
  catch { return []; }
}
export function baseMenu(names: string[], current: string, defaultBase: string, history: string[], query: string) {
  const short = [...new Set([current,defaultBase,...history.slice(0,5)])].filter(n => names.includes(n));
  const term = query.trim().toLowerCase();
  const results = term ? names.filter(n => n.toLowerCase().includes(term)).sort().slice(0,12) : [];
  return { short, results };
}
export function BaseBranchSelect({ project, value, choose, id, disabled }: {
  project: BranchSource; value: string; choose: (branch: string) => void; id?: string; disabled?: boolean;
}) {
  const [query,setQuery] = useState<string>();
  const select = useRef<HTMLSelectElement>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => { setQuery(undefined); },[project.id]);
  const names = project.baseBranchChoices ?? project.branches.filter(b => b.exists && !b.detached).map(b => b.name);
  const defaultBase = project.defaultBaseBranch || project.baseBranch;
  const history = recent(project.id);
  const { short, results } = baseMenu(names, project.baseBranch, defaultBase, history, query ?? '');
  const close = () => { setQuery(undefined); select.current?.focus(); };
  function pick(branch: string) {
    if (branch === searchValue) { setQuery(''); return; }
    if (branch) try { localStorage.setItem(historyKey(project.id),JSON.stringify([branch,...history.filter(b => b !== branch)].slice(0,5))); } catch { /* Storage is optional. */ }
    close(); choose(branch);
  }
  return <span className="base-menu no-drag" ref={wrap} onBlur={e => { if (!wrap.current?.contains(e.relatedTarget)) setQuery(undefined); }}>
    <select ref={select} id={id} className={id ? 'field' : 'base-pick no-drag'} value={value} disabled={disabled} onChange={e => pick(e.target.value)}
      aria-label={id ? undefined : 'Base branch'} aria-describedby={id ? id + '-help' : undefined}>
      <option value="">Automatic{defaultBase ? ' · ' + defaultBase : ''}</option>
      {value && !short.includes(value) && <option value={value} disabled>{value} unavailable · using {project.baseBranch}</option>}
      {short.map(n => <option key={n} value={n}>{n}</option>)}
      {names.some(n => !short.includes(n)) && <option value={searchValue}>Find another branch…</option>}
    </select>
    {query !== undefined && <span className="base-search" onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement && results.length === 1) { e.preventDefault(); pick(results[0]); }
    }}>
      <input type="search" autoFocus aria-label="Find a local branch" placeholder="Find a local branch…" value={query} onChange={e => setQuery(e.target.value)} />
      {query.trim() && !results.length && <span role="status">No matching branches</span>}
      {results.map(n => <button key={n} type="button" onClick={() => pick(n)}>{n}</button>)}
    </span>}
  </span>;
}
