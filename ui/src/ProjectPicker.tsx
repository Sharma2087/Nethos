// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectSummary } from './api';
import { tildify } from './format';
import { Icon } from './icons';
import './project-picker.css';

interface PickerProps {
  projects: ProjectSummary[];
  current?: string;
  select: (id: string) => void;
  create: () => void;
  openAll: boolean;
  purpose?: 'browse' | 'tracker' | 'workflow' | 'assign';
  closeAll: () => void;
  showAll: () => void;
}

/** An empty search includes even quiet repositories. No search means the short list. */
export function projectPickerRows(projects: ProjectSummary[], current?: string, search?: string) {
  const counts = new Map<string, number>();
  for (const p of projects) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
  const term = search?.trim().toLowerCase();
  const matches = projects.filter(p => !term || [p.name, p.root, tildify(p.root), p.group]
    .some(text => text?.toLowerCase().includes(term)));
  if (search === undefined) {
    matches.sort((a, b) => Number(b.id === current) - Number(a.id === current) || b.lastActivityAt - a.lastActivityAt);
    matches.splice(4);
  } else {
    matches.sort((a, b) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
  }
  return matches.map(p => {
    const duplicate = counts.get(p.name)! > 1;
    const path = duplicate ? p.root || p.id : search !== undefined ? tildify(p.root) : '';
    const detail = [p.group && `Clone of ${p.group}`, path].filter(Boolean).join(' · ');
    return { id: p.id, name: p.name, detail };
  });
}

// The picker can outlive the sidebar preview, or open from ⌘K with the sidebar hidden.
function pickerLayer(dialog: React.ReactElement) {
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}

export function ProjectPicker({ projects, current, select, create, openAll, purpose, closeAll, showAll }: PickerProps) {
  const [anchor, setAnchor] = useState<{ left: number; top: number; maxHeight: string }>();
  const [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const open = openAll || !!anchor;
  const title = purpose === 'assign' ? 'Choose a project for unassigned threads'
    : purpose === 'tracker' ? 'Choose a project for your tracker'
    : purpose === 'workflow' ? 'Choose a project for your loop' : 'All projects';

  useEffect(() => {
    const node = dialog.current;
    if (!node || !open) return;
    node.showModal();
    return () => node.close();
  }, [open]);
  useEffect(() => {
    if (openAll) search.current?.focus();
    else setQuery('');
  }, [openAll]);

  function close() {
    dialog.current?.close();
    if (document.activeElement === document.body) document.querySelector<HTMLButtonElement>('.side-toggle')?.focus();
    setAnchor(undefined);
    if (openAll) closeAll();
  }
  function choose(id: string) {
    close();
    select(id);
  }
  function browse() {
    setAnchor(undefined);
    showAll();
  }
  const rows = open ? projectPickerRows(projects, current, openAll ? query : undefined) : [];
  return <>
    <button type="button" className="btn ghost icon-btn"
      title="Recent and all projects" aria-label="Projects" aria-haspopup="dialog" aria-expanded={open}
      onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ left: Math.max(8, Math.min(rect.right + 10, innerWidth - 276)), top: rect.top, maxHeight: `calc(100vh - ${rect.top + 12}px)` });
      }}>
      <Icon name="folder" />
    </button>
    {open && pickerLayer(<dialog ref={dialog} className={`project-picker ${openAll ? 'project-library' : 'project-quick'}`}
      style={openAll ? undefined : anchor} aria-label={openAll ? title : 'Projects'}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') event.stopPropagation();
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          if (openAll) search.current?.select();
          else browse();
        }
        if (event.key === 'Enter' && event.target === search.current && query.trim() && rows.length) {
          event.preventDefault();
          if (rows.length === 1) choose(rows[0].id);
          else event.currentTarget.querySelector<HTMLButtonElement>('.project-choices button')?.focus();
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, .project-choice'));
        const index = options.indexOf(event.target as HTMLElement);
        if (index < 0) return;
        event.preventDefault();
        const next = index + (event.key === 'ArrowDown' ? 1 : -1);
        options[(next + options.length) % options.length]?.focus();
      }}>
      {openAll && <>
        <header><h2>{title}</h2>
          <button type="button" className="btn ghost small" aria-label="Close projects" onClick={close}><Icon name="close" /></button>
        </header>
        <input ref={search} type="search" className="field" value={query} onChange={event => setQuery(event.target.value)}
          aria-label="Search projects" placeholder="Search by name or folder" />
      </>}
      {!!rows.length && <div className="project-choices">
        {rows.map(row => <button type="button" className="project-choice" key={row.id}
          aria-current={row.id === current ? 'page' : undefined} onClick={() => choose(row.id)}>
          <span>{row.name}{row.detail && <small>{row.detail}</small>}</span>
          {row.id === current && <Icon name="check" />}
        </button>)}
      </div>}
      {openAll && !rows.length && <p role="status">{projects.length ? 'No matching projects.' : 'No projects yet.'}</p>}
      <footer>
        {!openAll && <button type="button" className="project-choice" onClick={browse}>
          All projects <Icon name="chevronRight" />
        </button>}
        <button type="button" className="project-choice" onClick={() => { close(); create(); }}>
          New project <Icon name="plus" />
        </button>
      </footer>
    </dialog>)}
  </>;
}
