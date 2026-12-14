// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { projectCounts } from '../../../src/core/status';
import { useViewSection } from './ViewHelp';
import { readReviewDays, threadReviewCache, threadReviewReminder } from '../threadReviewState';
import { api } from '../api';
import { useEffect, useState } from 'react';
import type { ViewModel } from '../model';
import type { CoordView } from '../api';
import { BranchesView } from './Branches';
import { CleanupList } from './Cleanup';
import { SessionsView } from './Sessions';

export type Track = (change: { sessions?: string[]; branches?: string[]; closed: boolean }) => void;

/** Branches and threads, filtered to the work that is still open, and checkouts ready to tidy away. */
export function WorkView({
  v,
  open,
  track,
  show,
  notify,
  openThread,
  coord,
}: {
  v: ViewModel;
  open: (b: string) => void;
  track: Track;
  show: string;
  notify: (m: string) => void;
  openThread: (id: string) => void;
  /** Where each watched thread stands, from the coordinator. */
  coord?: CoordView;
}) {
  const repo = !!v.project.commonDir;
  const [picked, setMode] = useState<'branches' | 'threads' | 'cleanup'>('branches');
  const [toClean, setToClean] = useState<number>();
  // A project with no repository has threads only.
  const mode = repo ? picked : 'threads';
  useViewSection(mode === 'threads' ? 'workThreads' : mode);
  const [aged,setAged] = useState<number>();
  useEffect(() => {
    let current = true;
    setAged(undefined);
    if (mode === 'cleanup') threadReviewCache.read(v.project.id, readReviewDays(v.project.id), api.coordReview)
      .then(value => { if (current) setAged(threadReviewReminder(value)?.count ?? 0); }).catch(() => {});
    return () => { current = false; };
  }, [mode,v.project.id,coord?.generatedAt]);
  const counts = projectCounts(v.project.sessionIds.map(id => v.byId.get(id)).filter(s => s?.kind === 'main' && !s.closed).map(s => s?.status), Date.now());
  const stalled = v.rows.filter((r) => r.b.state === 'stalled');
  return (
    <>
      <div className="subbar">
        <div className="seg">
          {repo && (
            <button className={mode === 'branches' ? 'sel' : ''} onClick={() => setMode('branches')}>
              Branches <span className="n">{v.rows.length}</span>
            </button>
          )}
          <button className={mode === 'threads' ? 'sel' : ''} onClick={() => setMode('threads')}>
            Threads <span className="n">{v.visible.length}</span>
          </button>
          {repo && (
            <button className={mode === 'cleanup' ? 'sel' : ''} onClick={() => setMode('cleanup')} title="Checkouts to tidy away, and uncommitted work nobody is on">
              Clean up {toClean !== undefined && <span className="n">{toClean}</span>}
            </button>
          )}
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          {mode === 'cleanup'
            ? 'Every checkout of this project, not just the filtered ones.'
            : mode === 'threads' ? `${counts.working} working · ${counts.needsYou} need you`
            : show === 'done'
            ? 'Merged branches and everything you closed. Reopen brings an item back.'
            : 'Merged work is hidden. Closing only stops tracking here; new activity brings it back.'}
        </span>
        <span className="spacer" />
        {mode === 'branches' && show === 'stalled' && stalled.length > 1 && (
          <button className="btn small" onClick={() => track({ branches: stalled.map((r) => r.b.name), closed: true })}>
            Close all {stalled.length} stalled
          </button>
        )}
      </div>
      {mode === 'branches' ? (
        <BranchesView v={v} open={open} track={track} />
      ) : mode === 'threads' ? (
        <SessionsView v={v} open={open} track={track} openThread={openThread} coord={coord} />
      ) : (
        <>{aged !== undefined && <p className="muted small">{aged} older {aged === 1 ? 'thread' : 'threads'} · Review in Coordinate</p>}<CleanupList project={v.project.id} notify={notify} loaded={setToClean} /></>
      )}
    </>
  );
}
