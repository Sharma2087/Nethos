// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useState } from 'react';
import { api, type CleanupItem, type CleanupView } from '../api';
import { BranchName, Spinner, ToolTag } from '../bits';
import { ago, tildify } from '../format';

const OWNER: Record<string, string> = { manual: 'made by hand', scratch: 'agent scratch' };
const OWNER_GROUP: Record<string, string> = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor', manual: 'By hand', scratch: 'Scratch' };

function Owner({ i }: { i: CleanupItem }) {
  if (i.owner === 'claude' || i.owner === 'codex' || i.owner === 'cursor') return <ToolTag tool={i.owner} />;
  return (
    <span className="tag" title={i.madeBy ? `Made in the thread “${i.madeBy}”` : undefined}>
      {OWNER[i.owner] ?? i.owner}
    </span>
  );
}

function Where({ i }: { i: CleanupItem }) {
  const p = tildify(i.path);
  const cut = p.lastIndexOf('/');
  return (
    <div className="cl-where">
      {/* Right-to-left so a long path loses its start, not the folder name; the bdi keeps the text in order. */}
      <span className="mono cl-path" title={i.path}>
        <bdi dir="ltr">
          <span className="cl-dir">{p.slice(0, cut + 1)}</span>
          {p.slice(cut + 1)}
        </bdi>
      </span>
      {i.branch ? <BranchName name={i.branch} /> : <span className="muted nowrap">no branch</span>}
    </div>
  );
}

const files = (d: NonNullable<CleanupItem['dirty']>) =>
  [d.conflicted && `${d.conflicted} conflicted`, d.staged && `${d.staged} staged`, d.unstaged && `${d.unstaged} modified`, d.untracked && `${d.untracked} untracked`].filter(Boolean).join(' · ');

/**
 * Checkouts to tidy away and checkouts holding work nobody is on. Nethos runs nothing here: each
 * row carries the git command to copy, and git itself refuses to remove a checkout that changed since.
 */
export function CleanupList({ project, notify, loaded }: { project: string; notify: (m: string) => void; loaded: (n: number) => void }) {
  const [view, setView] = useState<CleanupView>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [owner, setOwner] = useState<string>();

  const load = useCallback(async (force = false) => {
    setBusy(true);
    setErr(undefined);
    try {
      const v = await api.cleanup(project, force);
      setView(v);
      loaded(v.remove.length + v.forgotten.length + v.missing.length);
    } catch (e) {
      setErr(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  }, [project, loaded]);
  useEffect(() => {
    setView(undefined);
    load();
  }, [load]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`Copied ${what}. Paste it in a terminal to run it.`);
    } catch {
      notify('Couldn’t reach the clipboard; select the command and copy it.');
    }
  };
  const openIn = async (path: string, app: 'cursor' | 'terminal' | 'reveal') => {
    try {
      await api.open(path, app);
    } catch (e) {
      notify(String((e as Error).message));
    }
  };

  if (err) return <div className="empty">{err}</div>;
  if (!view)
    return (
      <div className="empty">
        <Spinner /> Checking every checkout of this project. The first check can take half a minute.
      </div>
    );
  const { forgotten, missing } = view;
  const nothing = !view.remove.length && !forgotten.length && !missing.length;
  const owners = new Map<string, number>();
  for (const i of view.remove) owners.set(i.owner, (owners.get(i.owner) ?? 0) + 1);
  const remove = owner && owners.has(owner) ? view.remove.filter((i) => i.owner === owner) : view.remove;
  const when = ago(view.checkedAt);

  return (
    <div className="cleanup">
      <div className="cl-note">
        <span>
          Nethos never removes anything. Copy a command and run it yourself; git refuses to remove a checkout with changes, and the branch always stays.
        </span>
        <span className="spacer" />
        <span className="muted num">
          {view.checked} checked · {view.inUse} in use or changed today · {when === 'now' ? 'just now' : `${when} ago`}
        </span>
        <button className="btn small ghost" disabled={busy} onClick={() => load(true)}>
          {busy ? 'Checking…' : 'Recheck'}
        </button>
      </div>

      {nothing && <div className="empty">Nothing to clean up. Every checkout is in use, has work on it that base lacks, or changed today.</div>}

      {view.remove.length > 0 && (
        <section className="cl-section">
          <div className="cl-head">
            <div>
              <div className="cl-title">
                Safe to remove <span className="n">{view.remove.length}</span>
              </div>
              <div className="muted cl-sub">Clean, everything on it is already on base, and nothing moved in it for a day.</div>
            </div>
            <span className="spacer" />
            {owners.size > 1 && (
              <div className="seg small" aria-label="Who made the checkout">
                <button className={!owner ? 'sel' : ''} onClick={() => setOwner(undefined)}>
                  All
                </button>
                {[...owners].sort((a, b) => b[1] - a[1]).map(([o, n]) => (
                  <button key={o} className={owner === o ? 'sel' : ''} onClick={() => setOwner(o)}>
                    {OWNER_GROUP[o] ?? o} <span className="n">{n}</span>
                  </button>
                ))}
              </div>
            )}
            <button className="btn small" onClick={() => copy(remove.map((i) => i.command).join('\n'), `${remove.length} commands`)}>
              Copy all {remove.length}
            </button>
          </div>
          <div className="cl-rows">
            {remove.map((i) => (
              <div key={i.path} className="cl-row">
                <Where i={i} />
                <span className="cl-why">{i.why}</span>
                <Owner i={i} />
                <span className="muted num cl-ago" title={new Date(i.touchedAt).toLocaleString()}>
                  {ago(i.touchedAt)}
                </span>
                <button className="btn small ghost" title={i.command} onClick={() => copy(i.command!, 'the command')}>
                  Copy
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {forgotten.length > 0 && (
        <section className="cl-section">
          <div className="cl-head">
            <div>
              <div className="cl-title">
                Uncommitted work nobody is on <span className="n warn">{forgotten.length}</span>
              </div>
              <div className="muted cl-sub">No thread there and no change for 3 days or more. Open it and commit or discard; there’s no command because that’s your call.</div>
            </div>
          </div>
          <div className="cl-rows">
            {forgotten.map((i) => (
              <div key={i.path} className="cl-row tall">
                <div className="cl-line">
                  <Where i={i} />
                  <Owner i={i} />
                  <span className="muted num cl-ago" title={new Date(i.touchedAt).toLocaleString()}>
                    {ago(i.touchedAt)}
                  </span>
                </div>
                <div className="cl-line">
                  <span className="tag warn">{files(i.dirty!)}</span>
                  <span className="cl-files mono muted" title={i.dirty!.files.join('\n')}>
                    {i.dirty!.files.join(', ')}
                  </span>
                  <span className="cl-why">{i.why}</span>
                  <span className="cl-open">
                    <button className="btn small" onClick={() => openIn(i.path, 'cursor')}>
                      Cursor
                    </button>
                    <button className="btn small" onClick={() => openIn(i.path, 'terminal')}>
                      Terminal
                    </button>
                    <button className="btn small" onClick={() => openIn(i.path, 'reveal')}>
                      Finder
                    </button>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {missing.length > 0 && (
        <section className="cl-section">
          <div className="cl-head">
            <div>
              <div className="cl-title">
                Missing checkouts <span className="n">{missing.length}</span>
              </div>
              <div className="muted cl-sub">The folder is gone but git still lists it, which blocks checking out its branch elsewhere. One command drops them all.</div>
            </div>
            <span className="spacer" />
            <button className="btn small" onClick={() => copy(view.prune!, 'the command')}>
              Copy command
            </button>
          </div>
          <div className="cl-rows">
            {missing.map((i) => (
              <div key={i.path} className="cl-row">
                <Where i={i} />
                <Owner i={i} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
