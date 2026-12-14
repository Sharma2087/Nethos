// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, type FolderInfo, type Overview, type ProjectDef } from '../api';
import { editedProjectList } from '../projectFolders';
import { ToolTag } from '../bits';
import { ago, tildify } from '../format';

/**
 * Name a project and pick the folders it covers. Every tool works in folders, so a folder is
 * what maps a Claude, Codex or Cursor project here; a repository brings its linked worktrees.
 */
export function ProjectEditor({
  overview,
  start,
  close,
  saved,
}: {
  overview: Overview;
  /** The project to edit, or a starting point for a new one. */
  start: Partial<ProjectDef>;
  close: () => void;
  saved: (id: string) => void;
}) {
  const titleId = useId();
  const nameId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const [initial] = useState(overview.myProjects);
  const editing = initial.find((d) => d.id === start.id);
  const [name, setName] = useState(start.name ?? '');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(start.folders ?? []));
  const [q, setQ] = useState('');
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const [id] = useState(() => editing?.id ?? crypto.randomUUID());
  const paths = useMemo(() => {
    const folders = new Set(chosen);
    const path = extra.trim().replace(/\/+$/, '');
    if (path.startsWith('/')) folders.add(path);
    return [...folders];
  }, [chosen, extra]);
  const [result, setResult] = useState<{ paths: string[]; preview?: Awaited<ReturnType<typeof api.previewProject>>; error?: string }>();
  useEffect(() => {
    if (!paths.length) return;
    let current = true;
    const timer = window.setTimeout(() => {
      const defs = editedProjectList(initial, id, { id, name: 'Preview', folders: paths });
      api.previewProject(id, defs).then(preview => { if (current) setResult({ paths, preview }); },
        () => { if (current) setResult({ paths, error: 'Couldn’t read the project preview.' }); });
    }, 150);
    return () => { current = false; clearTimeout(timer); };
  }, [initial, id, paths]);
  const preview = result?.paths === paths ? result.preview : undefined;

  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    node?.showModal();
    nameField.current?.focus({ preventScroll: true });
    return () => {
      node?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // Folders the tools use, plus any chosen by hand; the project's own first, then the busiest.
  // The order is fixed while the editor is open, so a row never moves under the pointer.
  const rows = useMemo(() => {
    const own = new Set(start.folders);
    const known = new Map(overview.folders.map((f) => [f.path, f]));
    for (const p of chosen) if (!known.has(p)) known.set(p, { path: p, repo: false, threads: {}, lastActivityAt: 0 });
    const needle = q.trim().toLowerCase();
    return [...known.values()]
      .filter((f) => !needle || f.path.toLowerCase().includes(needle) || f.named?.toLowerCase().includes(needle))
      .sort((a, b) => Number(own.has(b.path)) - Number(own.has(a.path)) || b.lastActivityAt - a.lastActivityAt);
  }, [overview.folders, start.folders, chosen, q]);

  const toggle = (p: string) =>
    setChosen((cur) => {
      const next = new Set(cur);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });

  const addExtra = () => {
    const p = extra.trim().replace(/\/+$/, '');
    if (!p.startsWith('/')) return setError('Give the folder’s full path, starting with /.');
    setChosen((cur) => new Set(cur).add(p));
    setExtra('');
    setError(undefined);
  };

  const save = async (remove = false) => {
    const folders = new Set(chosen);
    if (!remove && !name.trim()) return setError('Give the project a name.');
    if (!remove && extra.trim()) {
      const path = extra.trim().replace(/\/+$/, '');
      if (!path.startsWith('/')) return setError('Give the folder’s full path, starting with /.');
      folders.add(path);
    }
    if (!remove && !folders.size) return setError('Pick at least one folder or enter its full path.');
    if (remove && !window.confirm(`Remove ${editing?.name} from Nethos? Its folders will show separately.`)) return;
    const list = editedProjectList(initial, id, remove ? undefined : { id, name: name.trim(), folders: [...folders] });
    setBusy(true);
    try {
      await api.saveProjects(list, initial);
      saved(remove ? '' : id);
    } catch (e) {
      setError(String((e as Error).message));
      setBusy(false);
    }
  };

  return (
      <dialog
        ref={dialog}
        className="modal project-editor"
        aria-labelledby={titleId}
        onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
        onCancel={(event) => { event.preventDefault(); close(); }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
          if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
        }}
      >
        <div className="modal-head">
          <h3 id={titleId}>{editing ? `Edit ${editing.name}` : start.name ? `Make ${start.name} a project of yours` : 'New project'}</h3>
          <button className="btn ghost small" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="form-grid">
            <label htmlFor={nameId}>Project name</label>
            <input className="field" id={nameId} ref={nameField} value={name} placeholder="e.g. Harbor API" onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="section-title">
            Folders <span className="hint">every Claude, Codex and Cursor thread in these folders belongs to the project · {chosen.size} chosen</span>
          </div>
          <input className="field" aria-label="Filter folders" value={q} placeholder="Filter folders" onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} />
          <div className="folder-list">
            {rows.map((f) => (
              <FolderRow key={f.path} f={f} on={chosen.has(f.path)} owner={f.project && f.project !== editing?.name ? f.project : undefined} toggle={() => toggle(f.path)} />
            ))}
            {!rows.length && <div className="muted">{q.trim() ? 'No folders match this filter.' : 'Enter the full path below to add your first folder.'}</div>}
          </div>
          <div className="folder-add">
            <input className="field" aria-label="Another folder, by its full path" value={extra} placeholder="Another folder, by its full path" onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addExtra()} />
            <button className="btn" onClick={addExtra} disabled={!extra.trim()}>
              Add
            </button>
          </div>
          {paths.length > 0 && <section className="project-preview" aria-label="Project preview" aria-live="polite">
            {preview ? <>
              <div className="project-preview-count"><strong>{preview.threads} {preview.threads === 1 ? 'thread' : 'threads'}</strong>
                {Object.entries(preview.tools).sort().map(([tool, count]) => <ToolTag key={tool} tool={tool} count={count} />)}</div>
              <div className="muted">{preview.primary ? <>Git, Plan and Health use <span title={preview.primary}>{tildify(preview.primary)}</span>.</> : 'Folder project · no Git repository found.'}</div>
              {preview.moves.map(move => <div className="warn-text" key={move.folder}>{tildify(move.folder)} will move from {move.from}.</div>)}
              {preview.incomplete.length > 0 && <div className="muted">Partial scan · {preview.incomplete.join(', ')}</div>}
            </> : <span className="muted">{result?.paths === paths ? result.error : 'Checking folders…'}</span>}
          </section>}
        </div>
        {error && <div className="project-editor-error warn-text" role="alert">{error}</div>}
        <div className="modal-foot">
          {editing && (
            <button className="btn ghost" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => save(true)} title="Its folders go back to showing on their own. Nothing in the tools changes.">
              Remove project
            </button>
          )}
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => save()} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </dialog>
  );
}

function FolderRow({ f, on, owner, toggle }: { f: FolderInfo; on: boolean; owner?: string; toggle: () => void }) {
  const tools = Object.entries(f.threads).sort((a, b) => b[1] - a[1]);
  return (
    <label className={`folder-row${on ? ' on' : ''}`}>
      <input type="checkbox" checked={on} onChange={toggle} />
      <span className="folder-main">
        <span className="folder-name">
          {f.path.split('/').pop()}
          {f.repo && <span className="tag">git</span>}
          {f.named && <span className="muted"> · Codex project “{f.named}”</span>}
          {owner && <span className="muted"> · in {owner}</span>}
        </span>
        <span className="folder-path mono">{tildify(f.path)}</span>
      </span>
      <span className="folder-side">
        {tools.map(([t, n]) => (
          <ToolTag key={t} tool={t} count={n} />
        ))}
        <span className="muted">{f.lastActivityAt ? ago(f.lastActivityAt) : 'entered folder'}</span>
      </span>
    </label>
  );
}
