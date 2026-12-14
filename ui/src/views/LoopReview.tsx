// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import type { Enrollment, LoopDecision, LoopView } from '../../../src/core/loops/preview';
import { reviewGroup, type LoopSummary } from '../../../src/core/loops/summary';
import { ToolTag, toolLabel } from '../bits';
import { ago } from '../format';

type ReplyContext = { question: string; observedAt: number; revision: number };
export type ReviewLoopReply = (id: string, text: string, expected: ReplyContext) => Promise<void>;
export type PrepareLoopHandoff = (source: string, destination: string, revision: number, head: string) => Promise<void>;

const dateStamp = (time: number) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const GROUPS = [
  { id: 'needs', label: 'Needs you' },
  { id: 'ready', label: 'Ready for review' },
  { id: 'watching', label: 'Watching' },
] as const;

function HandoffRecipient({ recipients, busy, prepare }: { recipients: Enrollment[]; busy: boolean; prepare: (to: string) => void }) {
  const [to, setTo] = useState('');
  if (!recipients.length) return null;
  const selection = recipients.some((t) => t.id === to) ? to : '';
  return (
    <div className="loop-handoff">
      <label>
        Handoff recipient
        <select className="field small" value={selection} disabled={busy} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose a thread…</option>
          {recipients.map((t) => {
            const sameName = recipients.some((other) => other.id !== t.id && other.tool === t.tool && other.title === t.title);
            return (
              <option key={t.id} value={t.id}>
                {toolLabel(t.tool)} · {t.title}
                {sameName && ' · ' + (t.branch ? t.branch + ' · ' : '') + t.id}
              </option>
            );
          })}
        </select>
      </label>
      <button type="button" className="btn small" disabled={busy || !selection} onClick={() => prepare(selection)}>
        Prepare handoff
      </button>
    </div>
  );
}

export function LoopReview({
  view,
  threadIds,
  stale = false,
  openThread,
  reviewReply,
  reviewInAsk,
  prepareHandoff,
}: {
  view: LoopView & { summary: LoopSummary; reviewRows: LoopDecision[] };
  threadIds: Set<string>;
  stale?: boolean;
  openThread: (id: string) => void;
  reviewReply: ReviewLoopReply;
  reviewInAsk: (id: string, revision: number) => Promise<void>;
  prepareHandoff: PrepareLoopHandoff;
}) {
  const [pending, setPending] = useState('');
  const [error, setError] = useState<{ id: string; text: string }>();
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const inFlight = useRef(false);
  const { summary } = view;
  const visibleEnrollments = view.policy.threads.filter((t) => threadIds.has(t.id));
  const hasRun = !!view.window || view.policy.preview || !!summary.endedAt;
  const openReview = async (id: string, open: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(id);
    setError(undefined);
    try {
      await open();
    } catch (err) {
      setError({ id, text: (err as Error).message });
    } finally {
      inFlight.current = false;
      setPending('');
    }
  };
  return (
    <section className="loop-review" aria-label="Run review">
      {hasRun && (
        <>
          <div className="loop-review-heading">
            <h4>{view.policy.preview ? 'Run review' : 'Last run review'}</h4>
            <small className="muted">{summary.endedAt ? 'Ended ' + dateStamp(summary.endedAt) : 'Since ' + dateStamp(summary.since)}</small>
          </div>
          <div className="loop-summary" aria-label="Run summary">
            <span>
              <b>{summary.changed}</b> {summary.changed === 1 ? 'thread changed' : 'threads changed'}
            </span>
            <span>
              <b>{summary.needsYou}</b> awaiting input
            </span>
            <span>
              <b>{summary.ready}</b> ready for review
            </span>
            <span>
              <b>{summary.watching}</b> watching
            </span>
          </div>
        </>
      )}
      {GROUPS.map((group) => {
        const rows = view.reviewRows.filter((r) => reviewGroup(r) === group.id);
        const expanded = expandedGroups.includes(group.id);
        return (
          rows.length > 0 && (
            <details className="loop-group" key={group.id} open={group.id === 'needs' || (group.id === 'ready' && summary.needsYou === 0)}>
              <summary>
                {group.label} <span className="loop-group-count">{rows.length}</span>
              </summary>
              <div className="card loop-thread-list">
                {(expanded ? rows : rows.slice(0, 5)).map((row) => {
                  const canOpen = threadIds.has(row.id);
                  const canAsk = !stale && view.policy.preview && canOpen && row.state === 'needs' && !!row.goal && !!row.observedAt;
                  const canReview = canAsk && !!row.candidate && !!row.question;
                  const longQuestion = !!row.question && row.question.length > 150;
                  return (
                    <article className="loop-decision" key={row.id}>
                      <div className="loop-decision-main">
                        <ToolTag tool={row.tool} />
                        <div className="loop-decision-title">
                          {canOpen ? (
                            <button className="link-title" onClick={() => openThread(row.id)}>
                              {row.title}
                            </button>
                          ) : (
                            <b>{row.title}</b>
                          )}
                          <small>
                            {row.label}
                            {row.observedAt !== undefined && (
                              <>
                                {' '}
                                ·{' '}
                                <time title={dateStamp(row.observedAt)} dateTime={new Date(row.observedAt).toISOString()}>
                                  last seen {ago(row.observedAt)}
                                </time>
                              </>
                            )}
                          </small>
                        </div>
                        {canReview && (
                          <button
                            className="btn small"
                            disabled={!!pending}
                            onClick={() =>
                              void openReview(row.id, () =>
                                reviewReply(row.id, row.candidate!, {
                                  question: row.question!,
                                  observedAt: row.observedAt!,
                                  revision: view.policy.revision,
                                }),
                              )
                            }
                          >
                            {pending === row.id ? 'Checking thread…' : 'Review reply'}
                          </button>
                        )}
                      </div>
                      {row.question && <p className="loop-question">{longQuestion ? row.question.slice(0, 147).trimEnd() + '…' : row.question}</p>}
                      <details className="loop-decision-details">
                        <summary>{row.candidate ? 'Proposed reply and rule' : group.id === 'ready' ? 'Review evidence' : 'Decision details'}</summary>
                        {longQuestion && <p>{row.question}</p>}
                        {row.candidate && <blockquote>{row.candidate}</blockquote>}
                        <p>{row.reason}</p>
                        {row.goal && row.goal !== view.policy.goal && <small>{row.goal}</small>}
                        {canAsk && (
                          <button
                            className="link-quiet"
                            disabled={!!pending}
                            onClick={() => void openReview(row.id, () => reviewInAsk(row.id, view.policy.revision))}
                          >
                            Review in Ask
                          </button>
                        )}
                        {!stale && view.policy.preview && canOpen && group.id === 'ready' && row.evidenceHead && (
                          <HandoffRecipient
                            key={view.policy.revision + '-' + row.evidenceHead}
                            recipients={visibleEnrollments.filter((t) => t.id !== row.id)}
                            busy={!!pending}
                            prepare={(destination) =>
                              void openReview(row.id, () => prepareHandoff(row.id, destination, view.policy.revision, row.evidenceHead!))
                            }
                          />
                        )}
                      </details>
                      {error?.id === row.id && (
                        <p role="alert" className="loop-error">
                          {error.text}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
              {rows.length > 5 && (
                <button
                  className="link-quiet"
                  aria-expanded={expanded}
                  onClick={() => setExpandedGroups((groups) => (expanded ? groups.filter((id) => id !== group.id) : [...groups, group.id]))}
                >
                  {expanded ? 'Show fewer threads' : 'Show ' + (rows.length - 5) + ' more'}
                </button>
              )}
            </details>
          )
        );
      })}
      {view.history.length > 0 && (
        <details className="loop-disclosure">
          <summary>Workflow history</summary>
          <ol className="loop-timeline">
            {view.history
              .slice()
              .reverse()
              .map((event, i) => (
                <li key={i}>
                  <time dateTime={new Date(event.at).toISOString()}>{dateStamp(event.at)}</time>
                  <div>
                    {event.threadId && threadIds.has(event.threadId) ? (
                      <button className="link-title" onClick={() => openThread(event.threadId!)}>
                        {event.title}
                      </button>
                    ) : (
                      <b>{event.title}</b>
                    )}
                    <p>{event.detail}</p>
                    <small>Workflow revision {event.revision}</small>
                  </div>
                </li>
              ))}
          </ol>
        </details>
      )}
    </section>
  );
}
