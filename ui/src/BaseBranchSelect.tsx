// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { Project } from './api';
import { Icon } from './icons';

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
  const { short, results } = baseMenu(names, value || project.baseBranch, defaultBase, history, query ?? '');
  if (names.length <= 12) short.push(...names.filter(n => !short.includes(n)));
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

type Scope = 'project' | 'session';
const shown = new Set<string>();
function shouldSuggest(key: string) {
  if (shown.has(key)) return false;
  try { return localStorage.getItem(key) !== '1'; } catch { return true; }
}

export function ProjectBase({ project, choose, disabled }: {
  project: Project; choose: (name: string, scope: Scope) => void; disabled: boolean;
}) {
  const { baseBranch: base, baseBranchOverride: saved, sessionBaseBranch: temporary, defaultBaseBranch: detected } = project;
  const names = project.baseBranchChoices ?? [];
  const savedBase = saved && names.includes(saved) ? saved : detected;
  const key = 'nethos-base-intro:' + project.id;
  const [firstVisit, setFirstVisit] = useState(() => shouldSuggest(key));
  const preferred = temporary || saved;
  const missing = !!preferred && !names.includes(preferred);
  const suggest = firstVisit && names.length > 0 && (missing || (!temporary && !saved));
  const [scope, setScope] = useState<Scope>('project');
  const [query, setQuery] = useState<string>();
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const open = query !== undefined;
  useEffect(() => {
    if (!suggest) return;
    shown.add(key);
    try { localStorage.setItem(key, '1'); } catch { /* In-memory fallback for this window. */ }
  }, [key, suggest]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setQuery(undefined); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  const close = () => { setQuery(undefined); trigger.current?.focus(); };
  const show = () => { setFirstVisit(false); setScope(temporary ? 'session' : 'project'); setQuery(''); };
  const selected = scope === 'session' ? temporary : saved;
  const term = query?.trim().toLowerCase();
  const pendingSession = scope === 'project' && temporary;
  const choices = open ? [...new Set([base, savedBase, detected, ...names])].filter((n): n is string =>
    !!n && (!term || n.toLowerCase().includes(term))) : [];
  function pick(name: string) {
    close();
    if (name !== (selected ?? '') || pendingSession) choose(name, scope);
  }
  return <>
    <div className="project-base no-drag" ref={wrap} onKeyDown={e => {
      if (open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
      <button className="btn small branch-trigger" ref={trigger} aria-expanded={open} aria-haspopup="dialog"
        aria-label={'Base branch, ' + base} title={'Compare against ' + base + (temporary ? ' this session' : '')}
        disabled={disabled} onClick={() => open ? close() : show()}>
        <Icon name="branch" /><code>{base}</code>{temporary && <span>Session</span>}<Icon name="chevronDown" size={14} />
      </button>
      {open && <div className="project-popup branch-popup" role="dialog" aria-label="Compare against">
        <div className="branch-selection">
          <strong>Compare against</strong>
          <div className="branch-scope" role="group" aria-label="Use branch for">
            <button aria-pressed={scope === 'project'} onClick={() => setScope('project')}>This project</button>
            <button aria-pressed={scope === 'session'} onClick={() => setScope('session')}>This session</button>
          </div>
          <input autoFocus className="field" type="search" aria-label="Find a local branch" placeholder="Find a local branch"
            value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && term) {
                const match = choices.find(n => n === query.trim()) ?? (choices.length === 1 && choices[0]);
                if (match) pick(match);
              }
              if (e.key === 'ArrowDown') { e.preventDefault(); wrap.current?.querySelector<HTMLButtonElement>('.branch-options button')?.focus(); }
            }} />
        </div>
        <div className="branch-options" key={query} onKeyDown={e => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const b = e.target as HTMLElement;
          const target = e.key === 'ArrowDown' ? b.nextElementSibling : b.previousElementSibling ?? wrap.current?.querySelector('input');
          if (target instanceof HTMLElement) target.focus();
        }}>
          {!term && <button aria-pressed={!selected} onClick={() => pick('')}>
            {scope === 'session' ? 'Use project setting' : 'Automatic'}
            <code>{scope === 'session' ? savedBase : detected}</code>{!selected && <Icon name="check" />}
          </button>}
          {choices.map(n => <button key={n} title={n} aria-pressed={selected === n} onClick={() => pick(n)}>
            <code>{n}</code>{selected === n && <Icon name="check" />}
          </button>)}
          {!choices.length && <div role="status">No matching branches</div>}
        </div>
        <div className="branch-help">
          {missing && <><code>{preferred}</code> is unavailable. </>}
          {scope === 'session' ? 'Applies until you quit Nethos.' : pendingSession ? 'Saving ends the session override.' : 'Saved for this project.'} Changes the merge target, leaving your checkout untouched.
        </div>
      </div>}
    </div>
    {suggest && <div className="base-intro no-drag" role="status">
      <Icon name="branch" />
      <span>{missing ? 'Previous branch unavailable. ' : ''}Track merge requests and compare branches against <code>{base}</code>?</span>
      <button className="btn small" disabled={disabled} onClick={() => {setFirstVisit(false); choose(base, 'project');}}>Use {base}</button>
      <button className="link-quiet" onClick={show}>Change branch</button>
      <button className="btn small" aria-label="Dismiss branch suggestion" onClick={() => setFirstVisit(false)}><Icon name="close" /></button>
    </div>}
  </>;
}
