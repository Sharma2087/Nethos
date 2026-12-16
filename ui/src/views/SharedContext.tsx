// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Decision, type Project, type ThreadView } from '../api';
import type { SharedAction, SharedView } from '../../../src/core/shared-context';
import { Icon } from '../icons';
import { ago } from '../format';
import { Spinner, toolLabel } from '../bits';
import { ViewHelp } from './ViewHelp';
import './shared-context.css';

interface Props {
  project: Project;
  threads: ThreadView[];
  selected?: Decision;
  clearSelection: () => void;
  openThread: (id: string) => void;
  decisions: () => void;
}

type Editor = 'brief' | 'request' | 'pin' | 'accept';
const prompt = 'What must survive a merge? List any dependencies, unfinished work and the checks still needed.';
const time = (at: number) =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function SharedContext({ project, threads, selected, clearSelection, openThread, decisions }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, show] = useState(false);
  const [state, set] = useState<SharedView>();
  const [mode, edit] = useState<Editor>();
  const [error, fail] = useState('');
  const [notice, say] = useState('');
  const [busy, wait] = useState(false);
  const [text, write] = useState('');
  const [goal, aim] = useState('');
  const [target, choose] = useState<{ thread: string; branch?: string; head?: string }>();
  const [checkedEarlier, acknowledge] = useState(false);
  const [latest, showLatest] = useState(false);
  const [submitError, report] = useState('');
  const [request, review] = useState('');
  const [requestsOnly, showRequests] = useState(false);
  const [confirm, ask] = useState('');
  const generation = useRef(0);
  const saving = useRef(false);
  const sessionIds = new Set(project.sessionIds);
  const members = threads.filter((t) => sessionIds.has(t.id));
  const eligible = members.filter((t) => t.tool === 'claude' || t.tool === 'codex');
  const find = (id: string) => members.find((t) => t.id === id);
  const name = (id: string) => find(id)?.title || id.split(':')[0] + ' · ' + id.slice(-8);
  const source = state?.questions.find((q) => q.id === request);
  const hasBrief = !!(state?.goal || state?.description || state?.pins.length);
  const questions = state?.questions ?? [];
  const available = eligible.filter((t) => !questions.some((q) => q.thread === t.id && q.id !== request));
  const inRequests = requestsOnly && questions.length > 0;
  const emptyBrief = !inRequests && !hasBrief && !state?.receipts.length;
  const approvals = questions.filter((q) => q.reply && !q.unavailable).length;
  const stale = questions.filter((q) => q.unavailable || (!q.reply && q.earlierBrief)).length;
  const duplicate = !!state?.pins.some((pin) => pin.text === text.trim());
  const scope = (id: string) => {
    const thread = eligible.find((t) => t.id === id);
    if (!thread) return;
    const branch = thread.branch;
    return {
      thread: id,
      branch,
      head: branch ? project.branches.find((b) => b.name === branch && b.exists)?.head : undefined,
    };
  };
  const current = target && scope(target.thread);
  const moved =
    target &&
    (!current ||
      !available.some((t) => t.id === target.thread) ||
      current.branch !== target.branch ||
      current.head !== target.head);
  const invalid =
    !state ||
    (mode === 'brief'
      ? goal.trim() === state.goal && text.trim() === state.description
      : !text.trim() ||
        text.length > 240 ||
        (mode === 'request'
          ? !target || moved || (request && !source)
          : duplicate ||
            state.pins.length >= 3 ||
            (mode === 'accept' && (!source?.reply || source.unavailable || (source.earlierBrief && !checkedEarlier)))));

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => say(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  async function load(keepDraft = false) {
    const ticket = ++generation.current;
    try {
      const data = await api.sharedContext(project.id);
      if (ticket !== generation.current) return;
      if (keepDraft) {
        showLatest(!!mode);
        acknowledge(false);
        report('');
      }
      set(data);
      fail('');
    } catch {
      if (ticket === generation.current) fail('Shared context is unavailable. Refresh to try again.');
    }
  }
  useEffect(() => {
    if (mode || confirm || busy) return;
    // Delay the next poll until this one completes. A slow read must be able to win.
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(first = false) {
      if (first || !document.hidden) await load();
      if (active) timer = setTimeout(poll, open ? 5000 : 30000);
    }
    void poll(true);
    return () => {
      active = false;
      generation.current++;
      clearTimeout(timer);
    };
  }, [project.id, open, mode, confirm, busy]);
  // Direct sharing can preempt the first background read. Read once on entry,
  // never over a draft or a rejected save.
  useEffect(() => {
    if (mode !== 'pin') return;
    void load();
    return () => {
      generation.current++;
    };
  }, [mode]);
  useEffect(() => {
    if (selected) {
      showRequests(false);
      write(selected.answer.replace(/\s+/g, ' ').trim());
      edit('pin');
      show(true);
      say('');
    }
  }, [selected]);
  // Close before React removes the dialog so native focus restoration can run.
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d || !open) return;
    const opener = document.activeElement;
    d.showModal();
    return () => {
      d.close();
      if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body)
        opener.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const d = dialog.current;
    const body = d?.querySelector(':scope > .modal-body');
    if (!confirm) body?.scrollTo(0, 0);
    body?.querySelector<HTMLElement>('[data-focus]')?.focus();
  }, [open, mode, confirm, inRequests]);

  function reset() {
    ask('');
    edit(undefined);
    clearSelection();
    review('');
    write('');
    aim('');
    choose(undefined);
    acknowledge(false);
    showLatest(false);
    report('');
  }
  function close() {
    if (busy) return;
    if (mode || confirm) {
      reset();
      return;
    }
    show(false);
    report('');
    say('');
  }
  function visit(id: string) {
    close();
    openThread(id);
  }
  async function commit(action: SharedAction, status: string) {
    if (!state || saving.current) return;
    saving.current = true;
    generation.current++;
    wait(true);
    report('');
    fail('');
    say('');
    try {
      const result = await api.sharedContext(project.id, { ...action, revision: state.revision });
      set(result);
      showRequests(action.action === 'ask' || action.action === 'dismiss');
      reset();
      say(status);
    } catch (e) {
      report(
        (e as Error).name === 'TimeoutError'
          ? 'Nethos could not confirm the save. Refresh before trying again.'
          : (e as Error).message
      );
      dialog.current?.querySelector(':scope > .modal-body')?.scrollTo(0, 0);
    } finally {
      saving.current = false;
      wait(false);
    }
  }
  function submit() {
    if (invalid || error || busy) return;
    if (mode === 'brief')
      return commit(
        { action: 'save', goal, description: text },
        goal.trim() || text.trim()
          ? 'Project brief updated. Available at the next check-in.'
          : 'Goal and description cleared.'
      );
    if (mode === 'request' && target)
      return commit(
        { action: 'ask', ...target, text, replaces: request || undefined },
        'Request queued for the next named check-in.'
      );
    if (mode === 'pin' && selected)
      return commit(
        { action: 'pin', id: selected.id, text },
        'Decision shared. Other threads can pick it up at check-in.'
      );
    if (mode === 'accept' && source)
      return commit(
        { action: 'accept', id: source.id, text, reviewedEarlier: checkedEarlier },
        'Reply shared as a project decision.'
      );
  }
  function askThread(id = '') {
    const prior = questions.find((q) => q.id === id);
    review(id);
    choose(prior && scope(prior.thread));
    write(prior?.text ?? prompt);
    edit('request');
    say('');
    report('');
  }
  const contact = (id: string) => (
    <button
      type="button"
      className="link-quiet sc-contact"
      title={name(id)}
      disabled={busy || !!confirm || !find(id)}
      onClick={() => visit(id)}
    >
      {name(id)}
    </button>
  );
  const sharing = 'Project Ask uses this brief. Connected threads receive it at their next check-in. Workflows use only the copy you select.';
  function browseReplies() {
    close();
    decisions();
  }
  const actions = state && (
    <>
      <button
        className={hasBrief || inRequests ? 'btn small' : 'btn small primary'}
        data-focus={emptyBrief || undefined}
        disabled={busy || !!confirm}
        onClick={() => {
          report('');
          aim(state.goal);
          write(state.description);
          edit('brief');
          say('');
        }}
      >
        {state.goal || state.description ? 'Edit brief' : 'Set goal'}
      </button>
      {eligible.length > 0 && (
        <button
          className={hasBrief && !inRequests ? 'btn small primary' : 'btn small'}
          disabled={busy || !!confirm || questions.length >= 4 || !available.length}
          onClick={() => askThread()}
        >
          <Icon name="message" size={15} /> Ask a thread
        </button>
      )}
    </>
  );
  return (
    <>
      <button
        type="button"
        className="btn small ghost sc-trigger"
        onClick={() => {
          showRequests(questions.length > 0);
          show(true);
        }}
        aria-haspopup="dialog"
      >
        <Icon name="layers" /> Shared context
        {approvals ? (
          <span className="n">{approvals} to review</span>
        ) : stale ? (
          <span className="n">{stale} to revisit</span>
        ) : state?.questions.length ? (
          <small>{state.questions.length} pending</small>
        ) : hasBrief ? (
          <Icon name="check" size={14} />
        ) : null}
      </button>
      {open && (
        <dialog
          className={mode ? 'modal sc-modal sc-editing' : emptyBrief ? 'modal sc-modal sc-start' : 'modal sc-modal'}
          ref={dialog}
          aria-labelledby="sc-title"
          onCancel={(e) => {
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            close();
          }}
        >
          <header className="modal-head">
            <h3 id="sc-title">
              <span>{mode === 'request' ? 'Ask a thread' : mode === 'brief' ? 'Project brief' : mode ? 'Share a decision' : 'Shared context'}</span> <span className="muted" title={project.name}>{project.name}</span>
            </h3>
            {busy ? (
              <span className="sc-saving" role="status" aria-label="Updating context"><Spinner /></span>
            ) : !mode && !confirm && (
              <button
                className="btn small ghost"
                disabled={busy}
                onClick={() => void load(true)}
                aria-label="Refresh shared context"
              >
                <Icon name="refresh" />
              </button>
            )}
            <ViewHelp tab="coord" selected="context" project={project.name} />
            <button
              className="btn small ghost"
              disabled={busy}
              onClick={close}
              aria-label={mode || confirm ? 'Back' : 'Close'}
            >
              <Icon name={mode || confirm ? 'chevronLeft' : 'close'} />
            </button>
          </header>
          <section className="modal-body">
            {(error || submitError) && (
              <div role="alert">
                {error || submitError}{' '}
                <button className="btn small" disabled={busy} onClick={() => void load(true)}>
                  {mode ? 'Refresh and keep draft' : 'Refresh'}
                </button>
              </div>
            )}
            {mode && (latest || (mode === 'accept' && source?.earlierBrief)) && state && (
              <div className="sc-current">
                <strong>
                  {source?.earlierBrief
                    ? 'This thread received an earlier brief.'
                    : 'Refreshed. Your draft is still below.'}
                </strong>
                <small>
                  Current brief ·{' '}
                  {hasBrief
                    ? [state.goal, state.description, ...state.pins.map((p) => p.text)].filter(Boolean).join(' · ')
                    : 'Empty'}
                </small>
              </div>
            )}
            {!busy && notice && <div className="sc-notice" role="status">{notice}</div>}
            {!state && !error && <Spinner />}
            {state && mode && (
              <form
                className="sc-editor"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                {mode === 'brief' ? (
                  <>
                    <label>
                      Project goal
                      <input
                        className="field"
                        data-focus
                        disabled={busy}
                        value={goal}
                        onChange={(e) => aim(e.target.value)}
                        maxLength={160}
                        placeholder="Ship API v2 without breaking older clients"
                      />
                    </label>
                    <label>
                      What needs to stay true?
                      <input
                        className="field"
                        disabled={busy}
                        value={text}
                        onChange={(e) => write(e.target.value)}
                        maxLength={220}
                        placeholder="Keep error.message for older mobile clients"
                      />
                    </label>
                    {(state.goal || state.description) && (
                      <small>Clear both fields to remove the goal and description. Pinned decisions stay shared.</small>
                    )}
                  </>
                ) : (
                  <>
                    {mode === 'request' ? (
                      <>
                        <label>
                          Ask for an update
                          <select
                            data-focus={request ? undefined : true}
                            disabled={busy || !!request}
                            className="field"
                            value={moved ? '' : (target?.thread ?? '')}
                            onChange={(e) => choose(scope(e.target.value))}
                          >
                            <option value="">Choose a Claude or Codex thread</option>
                            {available.map((t) => (
                              <option key={t.id} value={t.id}>
                                {toolLabel(t.tool)} · {t.branch ?? 'No branch'} · {t.title} · {t.id.slice(-6)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <small>
                          Only the selected thread receives this question, at its next check-in. It won’t start a
                          turn. The request expires in seven days.
                        </small>
                        {target && !moved && (
                          <small className="sc-target">
                            <Icon name="branch" size={14} /> {target.branch ?? 'No branch'} ·{' '}
                            {target.head?.slice(0, 8) ?? 'No observed commit to check for changes'}
                          </small>
                        )}
                        {moved && (
                          <small role="alert">
                            The branch or thread changed.{' '}
                            {request ? 'Go back and choose Ask again.' : 'Select the thread again.'}
                          </small>
                        )}
                        {request && (
                          <small>
                            {source
                              ? 'Sending replaces the earlier request and any reply. Late answers to the old request will be ignored.'
                              : 'The original request was closed. Go back to ask a new question.'}
                          </small>
                        )}
                      </>
                    ) : (
                      <>
                        <strong>{selected?.question ?? source?.text}</strong>
                        <small>
                          {selected ? 'Recorded answer' : 'Unverified reply'} ·{' '}
                          {selected?.thread ?? name(source?.thread ?? '')} · Check the wording and leave out private
                          details.
                        </small>
                      </>
                    )}
                    <label>
                      {mode === 'request' ? 'Question' : 'Decision for this project'}
                      <textarea
                        disabled={busy}
                        data-focus={mode === 'request' && !request ? undefined : true}
                        className="field"
                        rows={3}
                        value={text}
                        onChange={(e) => write(e.target.value.replace(/[\r\n]+/g, ' '))}
                      />
                    </label>
                    <small>
                      {text.length} / 240 characters
                      {mode !== 'request' && state.pins.length >= 3 && ' · Stop sharing a decision to make room.'}
                    </small>
                    {mode === 'request' && (
                      <small>First time? Use <b>Connected tools → Set up an agent</b> to enable <code>my_context</code> check-ins.</small>
                    )}
                    {mode !== 'request' && duplicate && <small role="alert">This decision is already shared.</small>}
                    {mode === 'accept' && (!source || source.unavailable) && (
                      <small role="alert">
                        {source?.unavailable ?? 'Request closed'}. Go back to review the current requests.
                      </small>
                    )}
                    {mode === 'accept' && source?.earlierBrief && !source.unavailable && (
                      <label className="sc-verify">
                        <input
                          type="checkbox"
                          checked={checkedEarlier}
                          onChange={(e) => acknowledge(e.target.checked)}
                        />
                        I checked this reply against the current brief.
                      </label>
                    )}
                  </>
                )}
                {mode !== 'request' && <small>{sharing}</small>}
                <div className="sc-row">
                  <button type="button" disabled={busy} className="btn small" onClick={close}>
                    Cancel
                  </button>
                  <button className="btn small primary" disabled={!!(busy || invalid || error)}>
                    {mode === 'brief'
                      ? goal.trim() || text.trim() || !(state.goal || state.description)
                        ? 'Save and share'
                        : 'Clear goal and details'
                      : mode === 'request'
                        ? request
                          ? 'Replace request'
                          : 'Queue question'
                        : 'Share decision'}
                  </button>
                </div>
              </form>
            )}
            {state && !mode && (
              <>
                {(!emptyBrief || questions.length > 0) && (
                  <div className="sc-row sc-toolbar">
                    {questions.length ? (
                      <div className="seg sc-switch" role="group" aria-label="Shared context view">
                        <button
                          aria-pressed={!inRequests}
                          className={!inRequests ? 'sel' : ''}
                          disabled={busy || !!confirm}
                          onClick={() => {
                            showRequests(false);
                            say('');
                          }}
                        >
                          Brief & map
                        </button>
                        <button
                          aria-pressed={inRequests}
                          className={inRequests ? 'sel' : ''}
                          disabled={busy || !!confirm}
                          onClick={() => {
                            showRequests(true);
                            say('');
                          }}
                        >
                          Requests · {questions.length}
                          {approvals ? ' · ' + approvals + ' to review' : ''}
                        </button>
                      </div>
                    ) : (
                      <span className="sc-updated">
                        {state.changed && hasBrief ? 'Updated ' + time(state.changed) : 'Project brief'}
                      </span>
                    )}
                    {!emptyBrief && <><span className="spacer" />{actions}</>}
                  </div>
                )}
                {emptyBrief && (
                  <section className="sc-empty" aria-labelledby="sc-empty-title">
                    <h4 id="sc-empty-title">What should every thread know?</h4>
                    <p>
                      Connected threads receive your goal and up to three pinned decisions at their next check-in.
                      Saving won’t start a new turn.
                    </p>
                    <div className="sc-example">
                      <small>Example goal</small>
                      <p>Ship API v2 without breaking older clients.</p>
                    </div>
                    <div className="sc-row">
                      {actions}
                      <span className="spacer" />
                      <button className="link-quiet" disabled={busy} onClick={browseReplies}>
                        Browse sent replies <Icon name="chevronRight" size={14} />
                      </button>
                    </div>
                  </section>
                )}
                {!emptyBrief && !inRequests && (
                  <>
                    <small>
                      {sharing}
                      {!!questions.length && !!state.changed && ' Updated ' + time(state.changed) + '.'}
                    </small>
                    <ContextMap
                      state={state}
                      project={project}
                      busy={busy}
                      confirm={confirm}
                      ask={(id) => {
                        say('');
                        ask(id);
                      }}
                      contact={contact}
                      hasBrief={hasBrief}
                      onBrowse={browseReplies}
                      onRemove={(id) => void commit({ action: 'remove', id }, 'Removed from future briefings.')}
                    />
                    <small className="sc-note">
                      <Icon name="message" size={15} />
                      Check-ins show which threads received this brief. They don’t confirm action or approve a merge.
                    </small>
                  </>
                )}
                {!inRequests && !eligible.length && (
                  <small>Open a tracked Claude or Codex thread in this project to request an update.</small>
                )}
                {inRequests && (
                  <RequestList
                    state={state}
                    busy={busy}
                    hasAvailable={!!available.length}
                    contact={contact}
                    canAsk={(id) => !!find(id)}
                    askThread={askThread}
                    onReview={(id, text) => {
                      review(id);
                      write(text);
                      edit('accept');
                      say('');
                      report('');
                    }}
                    onDismiss={(id) => void commit({ action: 'dismiss', id }, 'Request closed.')}
                  />
                )}
              </>
            )}
          </section>
        </dialog>
      )}
    </>
  );
}

function ToolName({ id }: { id: string }) {
  const tool = id.split(':')[0];
  return (
    <span className="sc-tool" data-tool={tool}>
      <span aria-hidden="true" className="dot" />
      {toolLabel(tool)}
    </span>
  );
}

interface ContextPanel {
  state: SharedView;
  busy: boolean;
  contact: (id: string) => React.ReactNode;
}

// A link joins each card to the brief, even when a title wraps or a confirmation opens.
// An expanded receipt list shares a single link. Stacked layouts use the reading order.
function MapLinks() {
  const ref = useRef<SVGSVGElement>(null);
  const [links, setLinks] = useState<{ path: string; tool?: string; x: number; y: number; end: string }[]>([]);
  useLayoutEffect(() => {
    const svg = ref.current!;
    const flow = svg.parentElement!;
    const goal = flow.querySelector<HTMLElement>('.sc-goal')!;
    const inputs = [...flow.querySelectorAll<HTMLElement>('.sc-decisions .sc-node')];
    const outputs = [...flow.querySelectorAll<HTMLElement>('.sc-checkins .sc-node')];
    const destinations = outputs.length > 3 ? [flow.querySelector<HTMLElement>('.sc-receipts')!] : outputs;
    const observer = new ResizeObserver(() => {
      if (!svg.clientWidth) return;
      const center = goal.getBoundingClientRect();
      const bounds = svg.getBoundingClientRect();
      const edge = (node: HTMLElement, incoming: boolean, index: number, count: number) => {
        const box = node.getBoundingClientRect();
        const port = center.top + center.height / 2 + (index - (count - 1) / 2) * 20;
        const mid = box.top + box.height / 2;
        const x = (incoming ? box.right : center.right) - bounds.left;
        const y = (incoming ? mid : port) - bounds.top;
        const endX = (incoming ? center.left : box.left) - bounds.left - 3;
        const endY = (incoming ? port : mid) - bounds.top;
        const bend = (endX - x) * 0.53;
        return {
          tool: node.dataset.tool,
          x,
          y,
          path: `M${x} ${y} C${x + bend} ${y} ${endX - bend} ${endY} ${endX} ${endY}`,
          end: `M${endX - 5} ${endY - 4} l5 4 -5 4`,
        };
      };
      setLinks([
        ...inputs.map((node, i) => edge(node, true, i, inputs.length)),
        ...destinations.map((node, i) => edge(node, false, i, destinations.length)),
      ]);
    });
    // Absolute SVG geometry never affects the grid we observe.
    for (const node of [svg, ...flow.querySelectorAll('section, section > *'), ...destinations]) observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <svg ref={ref} aria-hidden="true" className="sc-links" fill="none" stroke="currentColor" strokeWidth="1.6">
      {links.map(({ path, tool, x, y, end }, i) => (
        <g key={i} data-tool={tool}>
          <path d={path} strokeOpacity=".78" />
          <circle cx={x} cy={y} r="2.7" fill="currentColor" stroke="none" />
          <path d={end} />
        </g>
      ))}
    </svg>
  );
}

function ContextMap({
  state,
  project,
  busy,
  confirm,
  ask,
  contact,
  hasBrief,
  onBrowse,
  onRemove,
}: ContextPanel & {
  project: Project;
  hasBrief: boolean;
  confirm: string;
  ask: (id: string) => void;
  onBrowse: () => void;
  onRemove: (id: string) => void;
}) {
  const [all, expand] = useState(false);
  const { receipts } = state;
  const expanded = all && receipts.length > 3;
  const visible = expanded ? receipts : receipts.slice(0, 3);
  const linkKey = [...state.pins.map((p) => p.id), ...visible.map((r) => r.thread)].join('|');
  return (
    <div className="sc-flow" role="group" aria-label="How context moves from decisions to the project and its threads">
      <MapLinks key={linkKey} />
      <section className="sc-decisions">
        <h4>
          <Icon name="document" /> Decisions <span>{state.pins.length}/3</span>
        </h4>
        {state.pins.map((pin) => (
          <div className="sc-node" data-tool={pin.source.thread.split(':')[0]} key={pin.id}>
            <small className="sc-agent">
              <ToolName id={pin.source.thread} /> <span>{time(pin.source.at)}</span>
            </small>
            <strong>{pin.text}</strong>
            <div className="sc-source">
              {contact(pin.source.thread)}
              {pin.source.branch && (
                <code>
                  <Icon name="branch" size={13} /> {pin.source.branch} {pin.source.head?.slice(0, 8)}
                </code>
              )}
            </div>
            <div className="sc-row sc-origin">
              <small>
                {pin.source.kind === 'reply' ? 'Reviewed reply' : 'Recorded answer'}
                {pin.source.edited ? ' · edited' : ''}
              </small>
              {confirm !== pin.id && (
                <button className="link-quiet" disabled={busy || !!confirm} onClick={() => ask(pin.id)}>
                  Stop sharing
                </button>
              )}
            </div>
            {confirm === pin.id && (
              <>
                <small>Stop sharing at future check-ins? Existing workflow copies remain.</small>
                <div className="sc-row">
                  <button className="btn small" data-focus disabled={busy} onClick={() => ask('')}>
                    Keep
                  </button>
                  <button className="btn small" disabled={busy} onClick={() => onRemove(pin.id)}>
                    Remove
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
        {!state.pins.length && <small>Share an answer or review a thread’s reply.</small>}
        {state.pins.length < 3 && (
          <button className="link-quiet" disabled={busy || !!confirm} onClick={onBrowse}>
            Browse sent replies →
          </button>
        )}
      </section>
      <section className="sc-goal">
        <h4>
          <Icon name="layers" size={16}/>
          {project.name}
        </h4>
        {state.goal && <strong>{state.goal}</strong>}
        {state.description && <span>{state.description}</span>}
        {!state.goal && !state.description && <small>Set a goal everyone should keep in mind.</small>}
        {project.baseBranch && (
          <code>
            <Icon name="branch" size={13} /> {project.baseBranch}
          </code>
        )}
      </section>
      <section className="sc-checkins">
        <h4>
          <Icon name="activity" /> Check-ins <span>{receipts.length}</span>
        </h4>
        {!receipts.length && (
          <small>
            {hasBrief
              ? 'Waiting for the first named thread to check in.'
              : 'Threads that receive this version will appear here.'}
          </small>
        )}
        {!!visible.length && (
          <div
            className={expanded ? 'sc-receipts sc-expanded' : 'sc-receipts'}
            role="group"
            aria-label="Threads that received this brief"
            tabIndex={expanded ? 0 : undefined}
          >
            {visible.map((r) => (
              <div className="sc-node" key={r.thread} data-tool={r.thread.split(':')[0]}>
                <small className="sc-agent">
                  <ToolName id={r.thread} /> <span>{time(r.at)}</span>
                </small>
                {contact(r.thread)}
              </div>
            ))}
          </div>
        )}
        {receipts.length > 3 && (
          <button className="link-quiet" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? 'Show fewer' : 'Show all'}
          </button>
        )}
      </section>
    </div>
  );
}

function RequestList({
  state,
  busy,
  hasAvailable,
  contact,
  canAsk,
  askThread,
  onReview,
  onDismiss,
}: ContextPanel & {
  hasAvailable: boolean;
  canAsk: (id: string) => boolean;
  askThread: (id: string) => void;
  onReview: (id: string, text: string) => void;
  onDismiss: (id: string) => void;
}) {
  const { questions } = state;
  return (
    <>
      {(!hasAvailable || questions.length >= 4) && (
        <small>
          {questions.length >= 4
            ? 'Four requests are open. Finish or dismiss one before asking another.'
            : 'Every available thread already has a request. Review or close one to ask again.'}
        </small>
      )}
      {questions.some((q) => !q.reply && !q.unavailable && !q.earlierBrief) && (
        <details className="sc-help">
          <summary>Waiting for a reply?</summary>
          <p>
            Queued questions arrive when the selected thread calls <code>my_context</code>. Waiting for reply means
            Nethos returned the question. Neither starts a turn.
          </p>
          <p>
            Check <b>Connected tools → Set up an agent</b>. In the original thread, ask the agent to call{' '}
            <code>my_context</code> and reply with the request ID. Requests expire in seven days.
          </p>
        </details>
      )}
      {[...questions]
        .sort((a, b) => Number(!!b.reply && !b.unavailable) - Number(!!a.reply && !a.unavailable))
        .map((q) => (
          <div
            className="sc-request"
            data-state={q.unavailable || q.earlierBrief ? 'stale' : q.reply ? 'reply' : 'pending'}
            key={q.id}
          >
            <div className="sc-row">
              <span className="sc-agent">
                <ToolName id={q.thread} />
              </span>
              {contact(q.thread)}
              {q.branch && (
                <code>
                  {q.branch} {q.head?.slice(0, 8)}
                </code>
              )}
              <span className="spacer" />
              <small className="sc-status">
                {q.unavailable ||
                  (q.earlierBrief
                    ? 'Earlier brief'
                    : q.reply
                      ? 'Reply for review'
                      : q.offered
                        ? 'Waiting for reply'
                        : 'Queued')}{' '}
                · {ago(q.reply?.at ?? q.offered ?? q.at)}
              </small>
            </div>
            <div>{q.text}</div>
            {q.reply && <strong>{q.reply.text}</strong>}
            {q.unavailable && (
              <small>This request is no longer current. Verify the thread and branch before asking again.</small>
            )}
            {!q.unavailable && q.earlierBrief && (
              <small>
                {q.reply
                  ? 'The brief changed after pickup. Check the reply against the latest decisions.'
                  : 'The brief changed after pickup. Ask again to get a fresh answer.'}
              </small>
            )}
            {q.reply && !q.unavailable && state.pins.length >= 3 && (
              <small>All three decisions are in use. Open Brief & map to stop sharing one first.</small>
            )}
            <div className="sc-row">
              {q.reply && !q.unavailable && (
                <button
                  className="btn small primary"
                  disabled={busy || state.pins.length >= 3}
                  onClick={() => onReview(q.id, q.reply!.text)}
                >
                  Review reply
                </button>
              )}
              {(q.unavailable || q.earlierBrief) && canAsk(q.thread) && (
                <button className="btn small" disabled={busy} onClick={() => askThread(q.id)}>
                  Ask again
                </button>
              )}
              <button className="btn small ghost" disabled={busy} onClick={() => onDismiss(q.id)}>
                {q.reply || q.unavailable ? 'Dismiss' : 'Cancel request'}
              </button>
            </div>
          </div>
        ))}
    </>
  );
}
