// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { api, type Project } from '../api';
import type { LandingPolicy } from '../../../src/core/landing/plan';
import type { LandingAction, LandingView } from '../../../src/core/landing/store';
import { CombinedChecks } from './CombinedChecks';
import { Icon } from '../icons';
import './landing-plan.css';

import type { Discovery } from '../../../src/core/landing/requests';
import { LandingSteps, rehearsalLabels } from './LandingSteps';
import {
  currentObservation,
  requestStatus,
  sameInputs,
  needsBaseReview,
  savedBase,
  threadAdviceExpired,
  reviewApplies,
  reviewFacts,
} from '../../../src/core/landing/progress';
const time = (at: number) => new Date(at).toLocaleString();
const sha = (value?: string) => value?.slice(0, 9) ?? 'missing';
const compactFact = (value: string) => value.replace(/\b(?:[a-f\d]{64}|[a-f\d]{40})\b/g, (h) => h.slice(0, 9));
// Unsubmitted plans only live in this renderer. Never restore across bases or revisions.
const drafts = new Map<string, LandingPolicy>();
const draftId = (p: Project, v: LandingView) => JSON.stringify([p.id, p.baseBranch, v.revision]);
export interface PlanContext {
  base: string;
  goal: string;
  next: string;
  steps: { name: string; focus: boolean; status: string }[];
  key: string;
  revision: number;
  label: string;
  text: string;
}
interface Props {
  project: Project;
  suggested: string[];
  ask: (brief: PlanContext) => void;
  openThread: (id: string) => void;
  openBranch: (name: string) => void;
}

const matches = {
  missing: 'No local branch',
  different: 'Different local tip',
  ambiguous: 'Multiple matches',
  fork: 'Fork',
  exact: '',
};

function FindRequests({
  project,
  revision,
  draft,
  add,
}: {
  project: Project;
  revision: number;
  draft: LandingPolicy;
  add: (branch: string) => void;
}) {
  const [result, show] = useState<Discovery>();
  const [onlyRemote, filterRemote] = useState(false);
  const remoteRows = result?.rows.filter(r => r.match === 'missing') ?? [];
  const [error, report] = useState('');
  const [loading, start] = useState(false);
  async function find() {
    start(true);
    report('');
    show(undefined);
    try {
      const response = await api.landing(project.id, {
        action: 'discover',
        revision,
        base: project.baseBranch,
        forge: draft.forge,
      });
      show(response.discovery);
    } catch (e) {
      report((e as Error).message);
    } finally {
      start(false);
    }
  }
  return (
    <div className="landing-find">
      <div>
        <button type="button" className="btn small" onClick={() => void find()} disabled={loading}>
          {loading ? 'Checking GitLab…' : result ? 'Refresh open MRs' : 'Find open MRs'}
        </button>
        <small>
          Read-only · target <b>{project.baseBranch}</b>
        </small>
      </div>
      {error && <div role="alert">{error}</div>}
      {result && (
        <>
          <details open>
            <summary>
              {result.rows.length
                ? result.rows.length + ' open · Add only the branches you want to track.'
                : 'No open MRs for this target.'}{' '}
              {result.limited && 'Showing the first 100 results. You can still add local branches below.'}
            </summary>
            {!!remoteRows.length && <label className="small">
              <input type="checkbox" checked={onlyRemote} onChange={e => filterRemote(e.target.checked)}/>
              Only MRs without a local branch ({remoteRows.length}) · View in GitLab
            </label>}
            <div className="landing-results">
              {(onlyRemote && remoteRows.length ? remoteRows : result.rows).map((r) => {
                const selected = draft.order.includes(r.branch);
                const reason =
                  r.match !== 'exact'
                    ? matches[r.match]
                    : r.branch === draft.production
                      ? 'Production branch'
                      : selected
                        ? 'Added'
                        : draft.order.length >= 16
                          ? 'Plan full'
                          : '';
                return (
                  <div key={r.request}>
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={'Open merge request !' + r.request}
                    >
                      !{r.request} ↗
                    </a>
                    <span>
                      {r.branch}
                      {r.draft ? ' · Draft' : ''}
                    </span>
                    {reason ? (
                      <small>{reason}</small>
                    ) : (
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => add(r.branch)}
                        aria-label={'Add !' + r.request + ' to the plan'}
                      >
                        + Add
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </details>
        </>
      )}
    </div>
  );
}

function PlanEditor({
  project,
  view,
  suggested,
  save,
  cancel,
  busy,
}: {
  project: Project;
  view: LandingView;
  suggested: string[];
  save: (policy: LandingPolicy) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const id = draftId(project, view);
  const [draft, setDraft] = useState<LandingPolicy>(() => drafts.get(id) ?? { ...view.policy });
  const [confirmed, confirm] = useState(false);
  const changed = needsBaseReview(view.policy, view.observed, project.baseBranch);
  const includesBase = draft.order.includes(project.baseBranch);
  const branches =
    project.baseBranchChoices ?? project.branches.filter((b) => b.exists && !b.detached).map((b) => b.name);
  const choices = branches.filter((b) => b !== project.baseBranch && b !== draft.production);
  const patch = (change: Partial<LandingPolicy>) => {
    const next = { ...draft, ...change };
    drafts.set(id, next);
    setDraft(next);
  };
  function move(i: number, delta: number) {
    const next = [...draft.order];
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    patch({ order: next });
  }
  return (
    <fieldset className="landing-setup" disabled={busy}>
      <label>
        Release goal
        <input
          className="field"
          maxLength={1000}
          value={draft.goal}
          placeholder="What does this release need to deliver?"
          onChange={(e) => patch({ goal: e.target.value })}
        />
      </label>
      <div className="landing-fields">
        <label>
          Integration base<strong>{project.baseBranch}</strong>
        </label>
        <label>
          Production branch
          <select
            className="field"
            value={draft.production}
            onChange={(e) => patch({ production: e.target.value })}
          >
            <option value="">Choose later</option>
            {[...new Set([...branches, ...(draft.production ? [draft.production] : [])])]
              .filter((b) => !draft.order.includes(b))
              .map((b) => (
                <option key={b}>{b}</option>
              ))}
          </select>
        </label>
      </div>
      {changed && (
        <label className="landing-permission">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          Use {project.baseBranch} as the new integration base
        </label>
      )}
      {includesBase && (
        <small role="alert">Remove {project.baseBranch} from the order. A branch cannot land on itself.</small>
      )}
      <label>
        GitLab access
        <select
          className="field"
          value={draft.forge}
          onChange={(e) => patch({ forge: e.target.value, waitForCI: !!e.target.value, environment: '' })}
        >
          <option value="">Local Git only</option>
          {view.targets.map((t) => (
            <option key={t} value={t}>
              Read {t.replace('https://', '')}
            </option>
          ))}
        </select>
      </label>
      {!view.targets.length && (
        <small className="muted">No GitLab remote detected. You can still rehearse local branches.</small>
      )}
      {draft.forge && (
        <FindRequests
          key={draft.forge + project.baseBranch}
          project={project}
          revision={view.revision}
          draft={draft}
          add={(branch) => patch({ order: [...draft.order, branch] })}
        />
      )}
      <div>
        <strong>Landing order</strong>
        <p className="muted">Add up to 16 branches. Use the arrows to put prerequisites first.</p>
        <ol className="landing-order">
          {draft.order.map((b, i) => (
            <li key={b}>
              <span>{b}</span>
              <button aria-label={'Move ' + b + ' earlier'} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button
                aria-label={'Move ' + b + ' later'}
                disabled={i === draft.order.length - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <button
                aria-label={'Remove ' + b}
                onClick={() => patch({ order: draft.order.filter((n) => n !== b) })}
              >
                ×
              </button>
            </li>
          ))}
        </ol>
        <select
          aria-label="Add a branch"
          className="field"
          value=""
          disabled={draft.order.length >= 16}
          onChange={(e) => patch({ order: [...draft.order, e.target.value] })}
        >
          <option value="">Add a branch…</option>
          {choices
            .filter((b) => !draft.order.includes(b))
            .map((b) => (
              <option key={b}>{b}</option>
            ))}
        </select>
        {!draft.order.length && suggested.some((b) => choices.includes(b)) && (
          <button
            className="btn small ghost"
            onClick={() => patch({ order: suggested.filter((b) => choices.includes(b)).slice(0, 16) })}
          >
            Use suggested merge order
          </button>
        )}
      </div>
      {draft.forge && (
        <div>
          <label className="landing-permission">
            <input
              type="checkbox"
              checked={!!draft.waitForCI}
              onChange={(e) => patch({ waitForCI: e.target.checked })}
            />{' '}
            Wait for base CI after each merge
          </label>
          <small className="muted">
            Requires a successful push pipeline on the exact merged commit. Turn off for projects without base
            pipelines. Nethos only recommends the next step. GitLab controls merges.
          </small>
        </div>
      )}
      {draft.forge && (
        <label>
          GitLab environment
          <input
            className="field"
            value={draft.environment}
            maxLength={128}
            placeholder="e.g. production"
            onChange={(e) => patch({ environment: e.target.value })}
          />
        </label>
      )}
      <label className="landing-permission">
        <input type="checkbox" checked={draft.watch} onChange={(e) => patch({ watch: e.target.checked })} /> Check
        this plan every five minutes while Nethos is running
      </label>
      <label className="landing-permission">
        <input type="checkbox" checked={!!draft.share} onChange={(e) => patch({ share: e.target.checked })} />{' '}
        Share this plan with Project Ask and participating agents
      </label>
      {draft.share && (
        <small className="muted">
          Project Ask gets the goal, order, current review and next step. Agents get the goal and their own step at
          check-in. No sessions start automatically.
        </small>
      )}
      <div className="landing-actions">
        <button className="btn" onClick={cancel}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={
            (!draft.order.length && (draft.watch || !view.revision)) || includesBase || (changed && !confirmed)
          }
          onClick={() => save({ ...draft, base: project.baseBranch })}
        >
          Save and check
        </button>
      </div>
    </fieldset>
  );
}

export function planContext(view: LandingView) {
  const o = view.observed!;
  const lines = [
    'Review this landing plan for the project goal. Identify the next action, any missing checks, and how to resolve conflicts. Distinguish evidence from suggestions.',
    'Goal: ' + (view.policy.goal || 'Unspecified'),
    'Observed: ' + new Date(o.at).toISOString(),
    'Next step: ' + o.next,
    'Integration base: ' + o.base + ' ' + o.baseHead,
    'Production branch: ' + (o.production || 'unconfigured') + ' ' + (o.productionHead || ''),
    ...(o.forge
      ? [
          'GitLab · read only · ' +
            (view.policy.waitForCI ? 'Wait for base push CI after each merge' : 'Verify merge completion'),
        ]
      : []),
    ...o.rows.map((r, i) => {
      const gate = o.forge?.gates.find((g) => g.branch === r.branch);
      return [
        i + 1 + '. ' + r.branch + ' ' + (r.head ?? 'missing') + ' · ' + rehearsalLabels[r.rehearsal.state],
        'Migration paths: ' +
          (r.migrations.files
            .slice(0, 8)
            .map((m) => m.path)
            .join(', ') ||
            r.migrations.incomplete ||
            'none detected'),
        'Conflicts: ' + (r.rehearsal.paths.join(', ') || 'none recorded'),
        ...r.concerns,
        ...(gate
          ? [
              gate.issue ||
                [
                  'MR !' + gate.request,
                  requestStatus(gate),
                  'source CI ' + (gate.source || 'unverified'),
                  'train CI ' + (gate.train?.state || 'unverified'),
                  'base CI ' + (gate.basePipeline?.state || 'unverified'),
                ].join(' · '),
            ]
          : ['No GitLab evidence']),
        'Agents at last check: ' +
          (r.threads
            .slice(0, 5)
            .map(
              (t) => t.tool + ' · ' + (t.freshUntil && t.freshUntil <= Date.now() ? 'status expired' : t.status),
            )
            .join(', ') || 'none observed'),
      ].join('\n');
    }),
    ...(view.review && reviewApplies(o, view.checks ?? [], view.review)
      ? [
          'Last review: ' + view.review.note,
          'Changed since review: ' + (view.changes.join(', ') || 'none observed'),
        ]
      : []),
  ];
  if (o.facts?.['Dependency suggestions'] === 'Unavailable') lines.push('Tracker dependencies were not checked.');
  const summary = lines.join('\n');
  return {
    base: o.base,
    goal: view.policy.goal,
    next: o.next,
    steps: o.rows.map((r) => {
      const gate = o.forge?.gates.find((g) => g.branch === r.branch);
      return {
        name: r.branch,
        focus: r.branch === o.focusBranch,
        status: gate?.request
          ? '!' + gate.request + ' · ' + requestStatus(gate)
          : rehearsalLabels[r.rehearsal.state],
      };
    }),
    key: o.key,
    revision: view.revision,
    label:
      o.rows.length + ' ' + (o.rows.length === 1 ? 'branch' : 'branches') + ' → ' + o.base + ' · ' + time(o.at),
    text: summary.length > 15000 ? summary.slice(0, 14960) + '\n[Partial plan. Details truncated.]' : summary,
  };
}

export function LandingPlan({ project, suggested, ask, openThread, openBranch }: Props) {
  const [view, setView] = useState<LandingView>();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [note, setNote] = useState('');
  const [now, setNow] = useState(Date.now);
  const panel = useRef<HTMLElement>(null);
  function showResult() {
    requestAnimationFrame(() => {
      const node = panel.current;
      if (!node) return;
      node.closest('.content')?.scrollTo({ top: 0, behavior: 'instant' });
      node.querySelector<HTMLElement>('[role=alert],.landing-next')?.focus({ preventScroll: true });
    });
  }
  const alive = useRef(false);
  const version = useRef(0);
  const set = (v: LandingView) => {
    if (alive.current) setView(v);
  };
  async function load() {
    const n = ++version.current;
    try {
      const v = await api.landing(project.id);
      if (n === version.current) {
        set(v);
        if (alive.current) {
          setError('');
          if (drafts.has(draftId(project, v))) setEdit(true);
        }
      }
    } catch (e) {
      if (alive.current && n === version.current) setError((e as Error).message);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      version.current++;
    };
  }, [project.id]);
  useEffect(() => {
    const observation = view?.observed;
    if (!observation) return;
    const expiries = [
      observation.at + 600001,
      ...observation.rows.flatMap((r) => r.threads.map((t) => t.freshUntil ?? 0)),
    ].filter((at) => at > now);
    if (!expiries.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(...expiries) - Date.now()));
    return () => clearTimeout(timer);
  }, [view?.observed, now]);
  useEffect(() => {
    if (!view?.policy.watch || edit || busy || reviewing) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 20000);
    return () => clearInterval(timer);
  }, [project.id, view?.policy.watch, edit, busy, reviewing]);
  async function act(action: LandingAction) {
    if (busy) return false;
    version.current++;
    setBusy(true);
    setError('');
    try {
      let next = await api.landing(project.id, action);
      set(next);
      if (action.action === 'save') {
        if (view) drafts.delete(draftId(project, view));
        if (alive.current) setEdit(false);
        next = await api.landing(project.id, { action: 'refresh', revision: next.revision });
        set(next);
      }
      if (action.action === 'save' || action.action === 'refresh') showResult();
      if (alive.current && action.action === 'review') {
        setReviewing(false);
        setNote('');
      }
      return true;
    } catch (e) {
      if (alive.current) {
        setError((e as Error).message);
        showResult();
      }
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const changed = !!view && needsBaseReview(view.policy, view.observed, project.baseBranch);
  const o = changed ? undefined : view?.observed;
  const expired = !!o && threadAdviceExpired(o, Math.max(now, Date.now()));
  const facts = o && reviewFacts(o, view?.checks ?? []);
  const focusGate = o?.forge?.gates.find((g) => g.branch === o.focusBranch);
  const matches = !!o && sameInputs(project, o);
  const missing = o?.rows.some((r) => !r.head && !r.landedRevision) || !!(o?.production && !o.productionHead);
  const checked =
    !!o &&
    !!view &&
    !expired &&
    matches &&
    currentObservation(o, view.policy, Math.max(now, Date.now())) &&
    !view.error &&
    !error;
  const stale = o && (!matches || o.at > Date.now() || Date.now() - o.at > 600000 || view?.error || error);
  return (
    <section ref={panel} className="card landing-plan" aria-label="Landing plan">
      <header>
        <div>
          <h3>Landing plan</h3>
          <p className="muted">
            {view?.policy.goal || 'Choose what lands first. Rehearse locally or follow GitLab merge requests.'}
          </p>
        </div>
        {view && !edit && (
          <button className={'btn small ' + (!o ? 'primary' : '')} disabled={busy} onClick={() => setEdit(true)}>
            {view.revision ? 'Edit plan' : 'Set up plan'}
          </button>
        )}
      </header>
      <div role="status">{busy ? 'Checking landing evidence…' : !view && !error ? 'Loading plan…' : null}</div>
      {(error || view?.error) && (
        <div className="landing-issue" role="alert" tabIndex={-1}>
          {error || view?.error}{' '}
          <button
            className="btn small"
            disabled={busy}
            onClick={() => {
              setEdit(false);
              setReviewing(false);
              void load();
            }}
          >
            Reload plan
          </button>
        </div>
      )}
      {edit && view ? (
        <PlanEditor
          project={project}
          view={view}
          suggested={suggested}
          save={(policy) => void act({ action: 'save', revision: view.revision, policy })}
          cancel={() => {
            drafts.delete(draftId(project, view));
            setEdit(false);
            showResult();
          }}
          busy={busy}
        />
      ) : (
        view && (
          <>
            {changed && (
              <p className="landing-issue" role="status">
                Plan paused.{' '}
                {savedBase(view.policy, view.observed)
                  ? 'This plan targets ' +
                    savedBase(view.policy, view.observed) +
                    '. Switch back in the project header or choose Edit plan to use '
                  : 'Choose Edit plan to confirm '}
                {project.baseBranch}.
              </p>
            )}
            {!changed && view.revision > 0 && (
              <div className="landing-toolbar">
                <span className="muted">
                  {o ? 'Checked ' + time(o.at) : 'Awaiting check'}
                  {view.policy.watch ? ' · checks every 5 min' : ''}
                </span>
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() => void act({ action: 'refresh', revision: view.revision })}
                >
                  <Icon name="refresh" size={14} /> Check now
                </button>
              </div>
            )}
            {o && (
              <>
                <div className="landing-next" tabIndex={-1} aria-label="Landing recommendation">
                  <div>
                    <small>{checked ? 'Next step' : 'Needs verification'}</small>
                    <strong>
                      {stale
                        ? 'Check now to refresh the recorded revisions and statuses.'
                        : expired
                          ? 'Thread activity has expired. Choose Check now to update the next step.'
                          : o.next}
                    </strong>
                  </div>
                  {checked && focusGate?.url && (
                    <a className="btn small" href={focusGate.url} target="_blank" rel="noreferrer">
                      Open !{focusGate.request} ↗
                    </a>
                  )}
                  {view.policy.forge && (
                    <small className="muted">
                      Read-only ·{' '}
                      {view.policy.waitForCI ? 'Wait for base CI after each merge' : 'Follow merge status'} · Merge
                      and approve in GitLab
                    </small>
                  )}
                </div>
                <div className="landing-targets">
                  {o.facts?.['Dependency suggestions'] === 'Unavailable' && (
                    <span>Tracker dependencies unchecked</span>
                  )}
                  <span>
                    Base <b>{o.base}</b> <code>{sha(o.baseHead)}</code>
                  </span>
                  {!view.policy.forge && <span>GitLab checks off</span>}
                  {o.production && (
                    <span>
                      Production branch <b>{o.production}</b> <code>{sha(o.productionHead)}</code>
                    </span>
                  )}
                </div>
                <LandingSteps
                  o={o}
                  policy={view.policy}
                  current={checked}
                  openBranch={openBranch}
                  openThread={openThread}
                />
                {!!o.rows.length && (
                  <CombinedChecks
                    key={project.id}
                    o={o}
                    checks={view.checks ?? []}
                    current={checked && !missing}
                    busy={busy}
                    save={(draft) => act({ action: 'combined', revision: view.revision, key: o.key, draft })}
                  />
                )}
                {o.production && (
                  <details>
                    <summary>Production comparison</summary>
                    <p>Base into production · {o.promotion ? rehearsalLabels[o.promotion.state] : 'Unknown'}</p>
                    {o.forge && (
                      <p>
                        GitLab production branch ·{' '}
                        {o.forge.productionHead
                          ? sha(o.forge.productionHead) +
                            (o.forge.productionHead === o.productionHead
                              ? ' · matches local'
                              : ' · local revision differs')
                          : o.forge.productionIssue || 'Unverified'}
                      </p>
                    )}
                    {o.promotion?.paths.map((p) => (
                      <code key={p}>{p} </code>
                    ))}
                    <p>
                      Migrations on base since divergence ·{' '}
                      {o.pendingPromotion?.incomplete ||
                        (o.productionHead ? (o.pendingPromotion?.files.length ?? 0) : 'Unknown')}
                    </p>
                    {o.pendingPromotion?.files.map((m) => (
                      <div key={m.path}>
                        <code>{m.path}</code>
                      </div>
                    ))}
                    <p>
                      Production-only migration paths ·{' '}
                      {o.productionDrift?.incomplete ||
                        (o.productionHead ? (o.productionDrift?.files.length ?? 0) : 'Unknown')}
                    </p>
                    {o.productionDrift?.files.map((m) => (
                      <div key={m.path}>
                        <code>{m.path}</code>
                      </div>
                    ))}
                  </details>
                )}
                {view.policy.environment && view.policy.forge && (
                  <p>
                    Latest deployment · {view.policy.environment} ·{' '}
                    {o.forge?.deployment
                      ? o.forge.deployment.state + ' · ' + sha(o.forge.deployment.sha)
                      : o.forge?.deploymentIssue || 'Unverified'}
                  </p>
                )}
                {o.forge && !o.forge.issue && (!!o.forge.queueIssue || !!o.forge.queue?.length) && (
                  <p className="muted">
                    {o.forge.queueIssue ||
                      'GitLab train · ' + (o.forge.queue?.map((n) => '!' + n).join(' → ') || 'No active entries')}
                  </p>
                )}
                {view.review && (
                  <details>
                    <summary>
                      {view.changes.length
                        ? view.changes.length +
                          ' change' +
                          (view.changes.length === 1 ? '' : 's') +
                          ' since review'
                        : 'Last review'}{' '}
                      · {time(view.review.at)}
                    </summary>
                    {(!checked || !reviewApplies(o, view.checks ?? [], view.review)) && (
                      <p className="muted">
                        Previous decision only. Check the current evidence before relying on this note.
                      </p>
                    )}
                    <p>{view.review.note}</p>
                    {view.changes.map((k) => (
                      <div key={k} className="landing-delta">
                        <strong>{k}</strong>
                        <s title={view.review?.facts[k]}>{compactFact(view.review?.facts[k] || 'Absent')}</s>
                        <span title={facts?.[k]}>{compactFact(facts?.[k] || 'Removed')}</span>
                      </div>
                    ))}
                  </details>
                )}
                {!!o.rows.length && (
                  <div className="landing-actions">
                    <button
                      className="btn primary small"
                      disabled={!checked || busy}
                      onClick={() => ask(planContext(view))}
                    >
                      Ask about this plan
                    </button>
                    <button
                      className="btn small"
                      disabled={!checked || busy}
                      onClick={() => setReviewing(!reviewing)}
                    >
                      Record review
                    </button>
                    <button
                      className="btn small"
                      disabled={!!stale || missing || busy}
                      onClick={() => void act({ action: 'checkout', revision: view.revision, key: o.key })}
                    >
                      Prepare integration checkout
                    </button>
                  </div>
                )}
                {reviewing && (
                  <div className="landing-review">
                    <label>
                      Review note
                      <textarea
                        className="field"
                        maxLength={1200}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="What was checked, and what still needs a decision?"
                      />
                    </label>
                    <button
                      className="btn small"
                      disabled={!checked || busy || !note.trim()}
                      onClick={() => void act({ action: 'review', revision: view.revision, key: o.key, note })}
                    >
                      Save review
                    </button>
                  </div>
                )}
              </>
            )}
            {view.checkout && (
              <div className="landing-checkout">
                <strong>Integration checkout</strong> ·{' '}
                {o?.key === view.checkout.key ? 'Reviewed inputs' : 'Earlier inputs'}
                {view.checkout.conflict && (
                  <p>Resolve {view.checkout.conflict} here and commit the resolution before continuing.</p>
                )}
                <code>{view.checkout.path}</code>{' '}
                <button
                  className="btn ghost small"
                  onClick={() => api.open(view.checkout!.path, 'finder').catch((e) => setError(e.message))}
                >
                  Open folder
                </button>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
