// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { projectWidgetPages, type ProjectWidgetPage, type WidgetPosition as Position } from '../../../src/core/widgets/placement';
import { Icon } from '../icons';

const pages = Object.keys(projectWidgetPages) as ProjectWidgetPage[];

export function visiblePage(page: ProjectWidgetPage, repo: boolean): ProjectWidgetPage {
  return !repo && (page === 'work' || page === 'health') ? 'overview' : page;
}

/** Arrows only affect siblings on the same page. A new page gets the widget at the end. */
export function moveWidget(rows: Position[], id: string, to: ProjectWidgetPage | -1 | 1) {
  const index = rows.findIndex(row => row.id === id);
  if (index < 0 || to === rows[index].page) return rows;
  if (typeof to === 'string') return [...rows.filter(row => row.id !== id), { id, page: to }];
  for (let i = index + to; rows[i]; i += to) {
    if (rows[i].page !== rows[index].page) continue;
    const next = rows.slice();
    [next[i], next[index]] = [next[index], next[i]];
    return next;
  }
  return rows;
}

export function ProjectWidgetLayout({ project, repo, initial, titles, save, close }: {
  project: string; repo: boolean; initial: Position[]; titles: Map<string, string>;
  save: (next: Position[], expected: Position[]) => Promise<void>;
  close: () => void;
}) {
  // Keep the version that was actually opened, even if another window changes the order.
  const [expected] = useState(initial);
  const [names] = useState(titles);
  const original = expected.map(({ id, page }) => ({ id, page: visiblePage(page, repo) }));
  const [draft, setDraft] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [announcement, announce] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body)
        opener.focus({ preventScroll: true });
    };
  }, []);

  const available = pages.filter(p => visiblePage(p, repo) === p);
  const byPage = (rows: Position[]) => available.map(page => rows.filter(r => r.page === page));
  const changed = JSON.stringify(byPage(draft)) !== JSON.stringify(byPage(original));
  const stale = !busy && JSON.stringify(initial) !== JSON.stringify(expected);
  function move(row: Position, to: ProjectWidgetPage | -1 | 1, control: HTMLButtonElement | HTMLSelectElement) {
    const next = moveWidget(draft, row.id, to);
    const page = typeof to === 'string' ? to : row.page;
    const peers = next.filter(item => item.page === page);
    setDraft(next);
    setError('');
    announce(names.get(row.id) + ' · ' + projectWidgetPages[page] + ' · ' + (peers.findIndex(w => w.id === row.id) + 1) + ' of ' + peers.length);
    requestAnimationFrame(() => {
      const target = control.disabled ? control.parentElement?.querySelector('button:enabled') : control;
      if (target instanceof HTMLElement) target.focus();
    });
  }
  async function commit() {
    if (!changed || busy || stale) return;
    setBusy(true);
    setError('');
    try {
      await save(byPage(draft).flat(), expected);
      close();
    } catch (e) {
      setError((e as Error).message || 'Could not save the arrangement.');
      setBusy(false);
    }
  }
  return <dialog ref={dialog} className="modal project-editor pw-arrange" aria-labelledby={heading}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}>
    <header className="modal-head">
      <h3 id={heading}>Arrange widgets in {project}</h3>
      <button className="btn ghost small" disabled={busy} aria-label="Close" onClick={close}><Icon name="close" /></button>
    </header>
    <div className="modal-body">
      <ol>{byPage(draft).flatMap(group => group.map((row, index) => {
        const title = names.get(row.id);
        return <li key={row.id}>
          <span>{title}</span>
          <select className="field" aria-label={'Page for ' + title} disabled={busy} value={row.page}
            onChange={e => move(row, e.currentTarget.value as ProjectWidgetPage, e.currentTarget)}>
            {available.map(page => <option key={page} value={page}>{projectWidgetPages[page]}</option>)}
          </select>
          <div className="pw-move">
            <button className="btn ghost small" disabled={busy || index === 0} aria-label={'Move ' + title + ' earlier'} title="Move earlier"
              onClick={e => move(row, -1, e.currentTarget)}><Icon name="chevronUp" /></button>
            <button className="btn ghost small" disabled={busy || index === group.length - 1} aria-label={'Move ' + title + ' later'} title="Move later"
              onClick={e => move(row, 1, e.currentTarget)}><Icon name="chevronDown" /></button>
          </div>
        </li>;
      }))}</ol>
      <span className="sr-only" role="status">{announcement}</span>
    </div>
    {(stale || error) && <div className="project-editor-error" role="alert">
      {stale ? 'Widgets changed while you were arranging. Reopen Arrange to see the latest layout.' : error}
    </div>}
    <footer className="modal-foot">
      <button className="btn" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!changed || busy || stale} onClick={commit}>{busy ? 'Saving…' : 'Save layout'}</button>
    </footer>
  </dialog>;
}
