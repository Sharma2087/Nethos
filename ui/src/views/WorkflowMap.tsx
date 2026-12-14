// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { CopyImage } from './CopyImage';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { LoopReference, LoopView } from '../../../src/core/loops/preview';
import { toolColor, toolLabel } from '../bits';
import {
  changedObservations,
  mapSelection,
  observationFrame,
  visibleNodes,
  workflowThreads,
  type MapSelection,
  type MapThread,
  type ObservationFrame,
} from '../workflowMap';
import type { ReviewLoopReply } from './LoopReview';
import './workflow-map.css';

interface Props {
  view: LoopView;
  projectName?: string;
  threadIds: ReadonlySet<string>;
  openThread: (id: string) => void;
  openEvidence?: (id: string, head: string) => void;
  reviewReply?: ReviewLoopReply;
  reviewInAsk?: (id: string, revision: number) => Promise<void> | void;
  copyBriefing?: (id: string) => void;
  onAddNote?: () => void;
  onEditNote?: (id: string) => void;
  reviewScope?: (id: string) => void;
  stale?: boolean;
}

const stamp = (time: number) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function NodeIcon({ kind }: { kind: 'goal' | 'reference' | 'note' }) {
  return (
    <svg
      className="wf-icon"
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {kind === 'goal' ? (
        <>
          <circle cx="10" cy="10" r="7" />
          <circle cx="10" cy="10" r="3.3" />
        </>
      ) : kind === 'note' ? (
        <>
          <path d="M5 3.5h10a1 1 0 0 1 1 1V12l-4.5 4.5H5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Z" />
          <path d="M11.5 16.5V12H16M7 7h6M7 10h4" />
        </>
      ) : (
        <>
          <path d="m8 12 4-4m-6 3-1 1a2.8 2.8 0 0 0 4 4l3-3m2-4 1-1a2.8 2.8 0 0 0-4-4L8 7" />
        </>
      )}
    </svg>
  );
}

function ReferenceDetail({ reference, onEditNote }: { reference: LoopReference; onEditNote?: Props['onEditNote'] }) {
  return (
    <>
      <div className="wf-detail-head">
        <strong>{reference.label}</strong>
        <small>
          {reference.source} · {reference.revision}
        </small>
      </div>
      {reference.note && <small>Saved {stamp(reference.note.updatedAt)}</small>}
      {reference.detail && <p className="wf-full-text">{reference.detail}</p>}
      {reference.id.startsWith('memory:') && <small>Pinned snapshot · Edit the workflow to replace it when the evidence changes.</small>}
      {reference.note && onEditNote && (
        <div className="wf-detail-actions">
          <button type="button" className="btn small" onClick={() => onEditNote(reference.id)}>
            Edit note
          </button>
        </div>
      )}
    </>
  );
}

function ThreadDetail({
  thread,
  preview,
  stale,
  revision,
  openThread,
  openEvidence,
  reviewInAsk,
  reviewReply,
  copyBriefing,
  reviewScope,
}: {
  thread: MapThread;
  preview: boolean;
  stale: boolean;
  revision: number;
} & Pick<Props, 'openThread' | 'openEvidence' | 'reviewInAsk' | 'reviewReply' | 'copyBriefing' | 'reviewScope'>) {
  const { enrollment, decision, available } = thread;
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const canReview = preview && !stale && available && decision?.state === 'needs' && !!decision.goal && !!decision.observedAt;
  const verifiedHead = preview && !stale && available && decision?.state === 'finished' && decision.label === 'Ready for review' && decision.evidenceHead;
  const canReviewReply = canReview && reviewReply && decision?.candidate && decision.question;
  async function review(mode: 'reply' | 'ask') {
    if (!canReview || pending) return;
    setError('');
    setPending(true);
    try {
      if (mode === 'ask') await reviewInAsk?.(enrollment.id, revision);
      else if (canReviewReply && decision?.candidate && decision.question && decision.observedAt) {
        await reviewReply(enrollment.id, decision.candidate, { revision, question: decision.question, observedAt: decision.observedAt });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this question for review.');
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className="wf-detail-head">
        <strong>{decision?.title || enrollment.title}</strong>
        {enrollment.branch && <code title="Enrolled branch">{enrollment.branch}</code>}
      </div>
      {decision?.question && <p className="wf-question">{decision.question}</p>}
      <p className="wf-detail-reason">
        {decision?.reason ||
          (available
            ? preview
              ? 'Waiting for a workflow observation.'
              : 'Enrolled in the saved workflow. Preview is off.'
            : 'This enrolled thread is outside the current scan.')}
      </p>
      {decision?.observedAt !== undefined && (
        <small>
          {preview && !stale ? 'Observed' : 'Last recorded'}{' '}
          <time dateTime={new Date(decision.observedAt).toISOString()}>{stamp(decision.observedAt)}</time>
        </small>
      )}
      {decision?.evidenceHead && (
        <small>
          Verified commit <code>{decision.evidenceHead.slice(0, 12)}</code>
        </small>
      )}
      {available && (
        <div className="wf-detail-actions">
          {decision?.label === 'Scope changed' && !stale && reviewScope && (
            <button type="button" className="btn small" onClick={() => reviewScope(enrollment.id)}>Review scope change</button>
          )}
          {canReviewReply && (
            <button type="button" className="btn small primary" disabled={pending} onClick={() => void review('reply')}>
              Review reply
            </button>
          )}
          {verifiedHead && openEvidence && (
            <button type="button" className="btn small" onClick={() => openEvidence(enrollment.id, verifiedHead)}>
              View branch evidence
            </button>
          )}
          <button type="button" className="btn small" onClick={() => openThread(enrollment.id)}>
            Open thread
          </button>
          {canReview && reviewInAsk && (
            <button type="button" className="btn small ghost" onClick={() => void review('ask')} disabled={pending}>
              {pending ? 'Opening…' : 'Review in Ask'}
            </button>
          )}
          {copyBriefing && !stale && (
            <button type="button" className="btn small ghost" onClick={() => copyBriefing(enrollment.id)}>
              Prepare briefing
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="loop-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

interface DirectoryItem {
  id: string;
  title: string;
  subtitle: string;
}

function NodeDirectory({ title, items, select, close }: { title: string; items: DirectoryItem[]; select: (id: string) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [query, setQuery] = useState('');
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const term = query.trim().toLowerCase();
  const results = items.filter((i) => (i.title + ' ' + i.subtitle).toLowerCase().includes(term));
  return (
    <dialog
      ref={dialog}
      className="wf-directory"
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h4 id={heading}>{title}</h4>
        <button type="button" className="btn small ghost" onClick={close}>
          Close
        </button>
      </header>
      <input
        className="field"
        autoFocus
        aria-label={'Find in ' + title.toLowerCase()}
        placeholder="Filter by name or source"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul>
        {results.map((i) => (
          <li key={i.id}>
            <button type="button" onClick={() => select(i.id)}>
              <b>{i.title}</b>
              <small>{i.subtitle}</small>
            </button>
          </li>
        ))}
      </ul>
      {!results.length && <p role="status">No matches</p>}
    </dialog>
  );
}

export function WorkflowMap({
  view, projectName,
  threadIds,
  openThread,
  openEvidence,
  reviewInAsk,
  reviewReply,
  copyBriefing,
  onAddNote,
  onEditNote,
  reviewScope,
  stale = false,
}: Props) {
  const { policy } = view;
  const layoutKey = 'nethos-workflow-layout:' + policy.project;
  const [list, setList] = useState(() => {
    try { return localStorage.getItem(layoutKey) === 'list'; } catch { return false; }
  });
  const changeLayout = (next: boolean) => {
    setList(next);
    try { localStorage.setItem(layoutKey, next ? 'list' : 'map'); } catch { /* Available for this visit. */ }
  };
  const heading = useId();
  const inspector = useId();
  const inspectorRef = useRef<HTMLDivElement>(null);
  const [directory, setDirectory] = useState<'thread' | 'reference'>();
  const threads = useMemo(() => workflowThreads(view, threadIds, stale), [view, threadIds, stale]);
  const frame = useMemo(() => observationFrame(view, threads, stale), [view, threads, stale]);
  const previous = useRef<ObservationFrame>();
  const [changed, setChanged] = useState<Map<string, number>>(() => new Map());
  useEffect(() => {
    const delta = changedObservations(previous.current, frame, Date.now());
    previous.current = frame;
    if (delta.size) {
      setChanged(delta);
      const timer = setTimeout(() => setChanged(new Map()), 1000);
      return () => clearTimeout(timer);
    }
    setChanged((old) => (old.size ? new Map() : old));
  }, [frame]);

  const [picked, setPicked] = useState(() => mapSelection(undefined, threads, policy.references));
  const selection = mapSelection(picked, threads, policy.references);
  useEffect(() => {
    if (selection !== picked) setPicked(selection);
  }, [selection, picked]);
  const chosenReference = selection.kind === 'reference' ? policy.references.find((r) => r.id === selection.id) : undefined;
  const thread = selection.kind === 'thread' ? threads.find((t) => t.enrollment.id === selection.id) : undefined;
  const inspect = (selection: MapSelection, keyboard: boolean) => {
    setPicked(selection);
    requestAnimationFrame(() => {
      const element = inspectorRef.current;
      if (!element) return;
      if (keyboard) element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    });
  };
  const selectedGoal = !thread && !chosenReference;
  const refs = visibleNodes(policy.references, 3, chosenReference);
  const nodes = list ? threads : visibleNodes(threads, 4, thread);
  const lastSeen = Math.max(0, ...threads.map((t) => t.decision?.observedAt ?? 0));
  const previousRun = !policy.preview && !!view.window?.endedAt;
  const selectedNodeProps = (pressed: boolean) => ({ 'aria-pressed': pressed, 'aria-controls': inspector });
  const dateLabel = stale
    ? 'Updates interrupted'
    : previousRun
      ? 'Preview ended · ' + stamp(view.window!.endedAt!)
      : lastSeen
        ? 'Last thread activity · ' + stamp(lastSeen)
        : policy.preview
          ? 'Waiting for a thread observation'
          : 'Preview off';

  return (
    <section data-snapshot-root="" className="wf-map" aria-labelledby={heading} data-layout={list ? 'list' : 'map'}>
      <header className="wf-heading">
        <h4 id={heading}>{list ? 'Workflow list' : 'Workflow map'}</h4>
        <small>{dateLabel}</small>
        <CopyImage title={list ? 'Workflow list' : 'Workflow map'} context={[projectName, dateLabel].filter(Boolean).join(' · ')} />
        <div className="seg" role="group" aria-label="Workflow layout">
          <button type="button" className={list ? '' : 'sel'} aria-pressed={!list} onClick={() => changeLayout(false)}>Map</button>
          <button type="button" className={list ? 'sel' : ''} aria-pressed={list} onClick={() => changeLayout(true)}>List</button>
        </div>
      </header>
      <div data-snapshot-content="" className="wf-board">
        <div className="wf-layout">
          <div className="wf-lane-heading wf-memory-heading">
            Project context
            {!!policy.references.length && <span>{policy.references.length}</span>}
          </div>

          <div className="wf-lane-heading wf-threads-heading">
            Agent threads <span>{threads.length}</span>
            {list && threads.length > 8 && <button type="button" className="link-quiet" aria-haspopup="dialog" onClick={() => setDirectory('thread')}>Find a thread</button>}
          </div>
          <div className="wf-memory-lane wf-lane">
            {refs.length ? (
              <ul className="wf-branches" aria-label="Context pinned to the goal">
                {refs.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="wf-node"
                      {...selectedNodeProps(chosenReference?.id === r.id)}
                      onClick={(e) => inspect({ kind: 'reference', id: r.id }, e.detail === 0)}
                    >
                      <span className="wf-type">
                        <NodeIcon kind={r.note ? 'note' : 'reference'} />
                        {r.source}
                      </span>
                      <strong>{r.label}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              !onAddNote && <span className="wf-placeholder">No pinned context</span>
            )}
            {!refs.length && onAddNote && (
              <button type="button" className="wf-add" disabled={stale} onClick={onAddNote}>
                + Meeting note
              </button>
            )}
          </div>
          <button
            type="button"
            className="wf-node wf-goal"
            {...selectedNodeProps(selectedGoal)}
            onClick={(e) => inspect({ kind: 'goal' }, e.detail === 0)}
          >
            <span className="wf-type">
              <NodeIcon kind="goal" />
              Project goal
            </span>
            <strong>{policy.goal || 'No goal set'}</strong>
          </button>
          <div className="wf-thread-lane wf-lane">
            {nodes.length ? (
              <ul className="wf-branches" aria-label="Threads enrolled in the goal">
                {nodes.map((item) => {
                  const { enrollment, decision, status } = item;
                  const pulse = policy.preview && !stale && changed.get(enrollment.id);
                  return (
                    <li key={enrollment.id}>
                      <button
                        type="button"
                        className="wf-node wf-thread"
                        {...selectedNodeProps(thread?.enrollment.id === enrollment.id)}
                        onClick={(e) => inspect({ kind: 'thread', id: enrollment.id }, e.detail === 0)}
                      >
                        <span className="wf-thread-meta">
                          <span className="wf-type">
                            <i key={pulse || 'at-rest'} className={pulse ? 'wf-event' : ''} style={{ background: toolColor(enrollment.tool) }} />
                            {toolLabel(enrollment.tool)}
                            {item.identity && (
                              <span className="wf-identity" title={item.identity}>
                                {item.identity}
                              </span>
                            )}
                          </span>
                          <span className="wf-status" data-tone={item.tone}>
                            {status}
                          </span>
                        </span>
                        <strong>{decision?.title || enrollment.title}</strong>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <span className="wf-placeholder">No threads selected</span>
            )}
          </div>
        </div>
        {((!list && threads.length > 4) || policy.references.length > 3 || (onAddNote && refs.length > 0)) && (
          <div data-snapshot-omit="" className="wf-show">
            {onAddNote && refs.length > 0 && (
              <button type="button" className="link-quiet" disabled={stale} onClick={onAddNote}>
                + Meeting note
              </button>
            )}
            {policy.references.length > 3 && (
              <button type="button" className="link-quiet" aria-haspopup="dialog" onClick={() => setDirectory('reference')}>
                Show all {policy.references.length} references
              </button>
            )}
            {!list && threads.length > 4 && (
              <button type="button" className="link-quiet" aria-haspopup="dialog" onClick={() => setDirectory('thread')}>
                Show all {threads.length} threads
              </button>
            )}
          </div>
        )}
      </div>
      <div className="wf-inspector" ref={inspectorRef} tabIndex={-1} id={inspector} role="region" aria-label="Selected node">
        {chosenReference ? (
          <ReferenceDetail reference={chosenReference} onEditNote={stale ? undefined : onEditNote} />
        ) : thread ? (
          <ThreadDetail
            key={thread.enrollment.id + ':' + policy.revision}
            thread={thread}
            preview={policy.preview}
            stale={stale}
            revision={policy.revision}
            openThread={openThread}
            openEvidence={openEvidence}
            reviewInAsk={reviewInAsk}
            reviewReply={reviewReply}
            copyBriefing={copyBriefing}
            reviewScope={reviewScope}
          />
        ) : (
          <>
            <div className="wf-detail-head">
              <strong>{policy.goal || 'Project goal'}</strong>
            </div>
            {policy.check && (
              <p>
                <b>Ready for review when</b> {policy.check}
              </p>
            )}
            {policy.scopes.map((s) => (
              <p key={s.key}>
                <b>{s.label}</b> · {s.goal}
              </p>
            ))}
          </>
        )}
      </div>
      {directory && (
        <NodeDirectory
          key={directory}
          title={directory === 'thread' ? 'Enrolled threads' : 'Pinned references'}
          items={
            directory === 'thread'
              ? threads.map(({ enrollment, decision, status, identity }) => ({
                  id: enrollment.id,
                  title: decision?.title || enrollment.title,
                  subtitle: [toolLabel(enrollment.tool), identity || enrollment.branch, status].filter(Boolean).join(' · '),
                }))
              : policy.references.map((ref) => ({ id: ref.id, title: ref.label, subtitle: ref.source + ' · ' + ref.revision }))
          }
          close={() => setDirectory(undefined)}
          select={(id) => {
            inspect({ kind: directory, id }, true);
            setDirectory(undefined);
            if (list && directory === 'thread') requestAnimationFrame(() => {
              const lane = inspectorRef.current?.closest('.wf-map')?.querySelector<HTMLElement>('.wf-thread-lane');
              const node = lane?.querySelector<HTMLElement>('[aria-pressed="true"]');
              if (lane && node) lane.scrollTop += node.getBoundingClientRect().top - lane.getBoundingClientRect().top - 3;
            });
          }}
        />
      )}
    </section>
  );
}
