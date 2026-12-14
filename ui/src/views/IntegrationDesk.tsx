// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { Attempt, Preview, Request, Stage, WatchPermission } from '../../../src/core/integration/desk';
import { GuideBot } from '../GuideBot';
import type { Mode, IntegrationPlan } from '../../../src/core/integration/decision';
import type { ConflictPair } from '../../../src/core/record/conflict-review';
import { api, subscribe, type Project } from '../api';
import { Spinner } from '../bits';
import { Icon } from '../icons';
import './integration-desk.css';

const sides = ['left', 'right'] as const;
const labels: Record<Stage, string> = {
  watching: 'Watching',
  reviewing: 'Reviewing goals',
  combining: 'Combining changes',
  testing: 'Running checks',
  challenging: 'Checking for regressions',
  decision: 'Needs your review',
  recommended: 'Recommendation',
  prepared: 'Local branch · untested',
  verified: 'Local checks passed',
  stale: 'Recheck needed',
  stopped: 'Stopped',
  failed: 'Review incomplete',
};
const phases: Stage[] = ['reviewing', 'combining', 'testing', 'challenging'];
const active = (row: Attempt) => phases.includes(row.stage) || row.stage === 'watching';
const modes: Record<Mode, string> = { observe: 'Watch', recommend: 'Recommend', auto: 'Auto-integrate' };
const permissions: Record<WatchPermission, string> = {
  pinned: 'Check these commits',
  follow: 'Follow new commits',
  prepare: 'Prepare one local branch',
};
function gitLabel(check: NonNullable<Attempt['comparison']>) {
  if (check.git === 'unknown') return 'Git comparison unavailable';
  if (check.git === 'clean') return 'No Git conflicts';
  return 'Git conflicts in ' + check.conflictCount + (check.conflictCount === 1 ? ' file' : ' files');
}
const actions = {
  observe: 'Watch for 1 hour',
  recommend: 'Request recommendation',
  auto: 'Build and test locally',
};
const blank = (): IntegrationPlan => ({
  mode: 'observe',
  provider: 'claude-cli',
  goals: { left: '', right: '' },
  tests: { left: '', right: '' },
  check: '',
  confirmed: false,
});
const same = (a: ConflictPair, b: ConflictPair) =>
  sides.every((s) => a[s].branch === b[s].branch && a[s].head === b[s].head) && a.mergeFirst === b.mergeFirst;

function Run({
  row,
  send,
  busy,
  remotes,
}: {
  row: Attempt;
  remotes: string[];
  send: (r: Pick<Request, 'action' | 'id' | 'remote'>) => void;
  busy: boolean;
}) {
  const { candidate, plan, summary, stage, challenge } = row;
  const [error, setError] = useState(''),
    [remote, choose] = useState('');
  const pending = phases.includes(stage);
  return (
    <section className="ig-run" data-stage={stage}>
      <div className="ig-line">
        <strong role="status">
          {pending && <GuideBot working />} {labels[stage]}
        </strong>
        <small>
          {row.watch ? permissions[row.watch] : modes[plan.mode]} · {new Date(row.started).toLocaleString()}
        </small>
        {active(row) ? (
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => send({ action: 'stop', id: row.id })}
          >
            {pending ? 'Stop run' : 'Stop watching'}
          </button>
        ) : (
          candidate && (
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => send({ action: 'recheck', id: row.id })}
            >
              Recheck inputs
            </button>
          )
        )}
      </div>
      <div className="ig-pair">
        {sides.map((s) => (
          <div key={s}>
            <b>{row.pair[s].branch}</b> <code>{row.pair[s].head.slice(0, 8)}</code>
            {summary && <p>{summary[s]}</p>}
          </div>
        ))}
      </div>
      {pending && plan.mode === 'auto' && (
        <ol className="ig-steps">
          {phases.map((phase, i) => (
            <li
              key={phase}
              aria-current={stage === phase ? 'step' : undefined}
              className={i < phases.indexOf(stage) ? 'done' : ''}
            >
              {['Intent', 'Branch', 'Tests', 'Challenge'][i]}
            </li>
          ))}
        </ol>
      )}
      {row.comparison && <small>{gitLabel(row.comparison)} · Last checked {new Date(row.comparison.checkedAt).toLocaleTimeString()}</small>}
      <p>{row.note}</p>
      {active(row) && (
        <small>
          Ends by {new Date(row.expires).toLocaleTimeString()} · Closing this panel keeps the{' '}
          {pending ? 'run' : 'watch'} active.
        </small>
      )}
      {row.receipts.length > 0 && (
        <ul className="ig-results">
          {row.receipts.map((r) => (
            <li key={r.phase + r.side}>
              <strong data-pass={r.passed}>{r.passed ? 'Passed · ' + r.count : 'Unverified'}</strong>
              <span>
                {r.phase === 'source' ? row.pair[r.side].branch : 'Combined'} · <code>{r.sha.slice(0, 8)}</code>
              </span>
              <code>{r.file}</code>
            </li>
          ))}
        </ul>
      )}
      {candidate && (
        <div className="ig-line">
          <div>
            <b title={candidate.branch}>{candidate.branch.slice(0, 27)}…</b>{' '}
            <code>{candidate.sha.slice(0, 8)}</code>
            <small>{row.watch === 'prepare' ? 'Separate checkout · Original branches unchanged.' : 'Local checkout · Source conflict stays open until you land the fix.'}</small>
          </div>
          <button
            type="button"
            className="btn small"
            onClick={() => void api.open(candidate.path, 'finder').catch((e) => setError(e.message))}
          >
            Show in Finder
          </button>
        </div>
      )}
      {candidate && stage === 'verified' && !!remotes.length && (
        <div className="ig-line">
          <label>
            CI remote
            <select className="field" value={remote} disabled={busy} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose a remote</option>
              {remotes.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn small"
            disabled={busy || !remote}
            onClick={() => send({ action: 'ci', id: row.id, remote })}
          >
            {busy && <Spinner />} Check combined CI
          </button>
          <small>
            {row.ci
              ? 'CI ' +
                row.ci.state +
                ' · ' +
                row.ci.remote +
                ' · ' +
                row.ci.sha.slice(0, 8) +
                ' · ' +
                new Date(row.ci.at).toLocaleString()
              : 'Queries this commit on the selected remote. Nothing is pushed.'}
          </small>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Run details{summary ? ' and findings' : ''}</summary>
        <p>
          Target {row.base} · <code>{row.baseHead.slice(0, 8)}</code> · First branch {row.pair.mergeFirst}
        </p>
        {plan.mode !== 'observe' && (
          <>
            <small>
              {plan.provider === 'claude-cli' ? 'Claude Code' : 'Codex'} ·{' '}
              {plan.confirmed ? 'Completion confirmed by you' : 'Completion evidence checked'}
            </small>
            {sides.map((s) => (
              <p key={s}>
                <b>{row.pair[s].branch}</b> · {plan.goals[s]}
              </p>
            ))}
            <p>{plan.check}</p>
          </>
        )}
        {summary && (
          <>
            <p>{summary.reason}</p>
            {summary.files.map((f) => (
              <p key={f.path}>
                <code>{f.path}</code> · {f.reason}
              </p>
            ))}
            <ul>
              {summary.checks.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </>
        )}
        {challenge && (
          <>
            <b>Independent review</b>
            <p>{challenge.left}</p>
            <p>{challenge.right}</p>
            <p>{challenge.risk}</p>
          </>
        )}
        {candidate && (
          <p>
            <code>{candidate.branch}</code>
            <br />
            <code>{candidate.path}</code>
          </p>
        )}
        <small>Run {row.id}</small>
      </details>
    </section>
  );
}

export function IntegrationDesk({
  project,
  fixed,
  background = false,
}: { project: Project; fixed?: never; background?: boolean } | { project?: never; fixed: ConflictPair; background?: never }) {
  const id = project?.id ?? fixed!.project;
  const [open, setOpen] = useState(background),
    [remotes, setRemotes] = useState<string[]>([]),
    [rows, setRows] = useState<Attempt[]>([]);
  const [selection, select] = useState({ left: '', right: '' }),
    [preview, setPreview] = useState<Preview>();
  const [plan, edit] = useState(blank),
    [watch, setWatch] = useState<WatchPermission>('pinned'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const panel = useRef<HTMLDetailsElement>(null);
  const reveal = useRef<'options' | 'result'>();
  const seq = useRef(0),
    sending = useRef(false);
  const current = rows.find(active);
  const visible = rows.filter((row) => background ? !!row.watch : !fixed || same(row.pair, fixed));
  const latest = visible[0];
  const branches =
    project?.branches.filter(
      (b) => b.head && !b.isBase && !b.detached && b.state !== 'merged' && b.state !== 'closed',
    ) ?? [];
  const tip = (side: (typeof sides)[number]) => ({
    branch: selection[side],
    head: branches.find((b) => b.name === selection[side])?.head ?? '',
  });
  const pair = fixed ?? { project: id, left: tip('left'), right: tip('right'), mergeFirst: selection.left };
  const hasPair = pair.left.head && pair.right.head && pair.left.branch !== pair.right.branch;
  const evidence = preview && same(preview.facts.pair, pair) ? preview : undefined;
  const gate = evidence?.gate;
  const auto = plan.mode === 'auto',
    review = plan.mode !== 'observe';
  const blocked = review && !!gate?.blockers.length;
  const prepare = !review && watch === 'prepare';
  const canPrepare = !!gate && !gate.blockers.length && evidence?.facts.git === 'clean';
  const confirm = (auto || prepare) && !!gate?.needsConfirmation.length;
  const valid = (!confirm || plan.confirmed) && (review
    ? plan.check.trim().length >= 5 &&
      sides.every((s) => plan.goals[s].trim().length >= 5 && (!auto || plan.tests[s].trim()))
    : !prepare || canPrepare);
  async function send(request: Omit<Request, 'project'>) {
    const quiet = request.action === 'list';
    if (sending.current) return;
    if (!quiet) sending.current = true;
    const ticket = ++seq.current;
    if (!quiet) {
      setBusy(true);
      setError('');
    }
    try {
      const result = await api.integration({ project: id, ...request });
      if (ticket !== seq.current) return;
      setRemotes(result.remotes);
      setRows(result.items);
      if (!quiet) setError('');
      if (result.preview) {
        reveal.current = 'options';
        setWatch('pinned');
        const g = result.preview.gate;
        setPreview(result.preview);
        const { left, right } = result.preview.suggestions;
        const unique = left.length === 1 && right.length === 1 && left[0] !== right[0];
        edit({
          ...blank(),
          goals: g.suggested,
          check: g.check,
          tests: unique ? { left: left[0], right: right[0] } : blank().tests,
        });
      }
      if (request.action === 'start') {
        reveal.current = 'result';
        setPreview(undefined);
        edit(blank());
      }
    } catch (e) {
      if (ticket === seq.current) setError((e as Error).message);
    } finally {
      if (!quiet && ticket === seq.current) {
        sending.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    // Only scroll after a direct action. A scheduled scan should never move the reader.
    if (!reveal.current || busy || !panel.current?.open) return;
    const result = reveal.current === 'result';
    reveal.current = undefined;
    panel.current.querySelector<HTMLElement>(result ? '.ig-run' : '.ig-allow')
      ?.scrollIntoView({ block: result ? 'center' : 'nearest' });
  }, [busy, rows, watch]);
  useEffect(() => {
    const refresh = () => void send({ action: 'list' });
    refresh();
    const off = subscribe((e) => {
      if (e.type === 'integration' && e.project === id) refresh();
    }, refresh);
    return () => {
      seq.current++;
      off();
    };
  }, [id]);
  useEffect(() => {
    if (!current || busy) return;
    const handle = setTimeout(() => void send({ action: 'list' }), current.stage === 'watching' ? 8000 : 1500);
    return () => clearTimeout(handle);
  }, [rows, busy, current]);
  const run = (row: Attempt) => (
    <Run
      key={row.id}
      remotes={remotes}
      row={row}
      busy={busy}
      send={(request) => {
        if (request.action === 'stop' && !fixed) {
          const { left, right, mergeFirst } = row.pair;
          select({ left: mergeFirst, right: left.branch === mergeFirst ? right.branch : left.branch });
        }
        void send(request);
      }}
    />
  );
  return (
    <details
      ref={panel}
      className="ig"
      open={open}
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
      }}
    >
      <summary>
        <span>
          <Icon name="merge" size={16} /> {background ? 'Branch watch' : 'Intelligent integration'}
        </span>
        <small>
          {current && current !== latest ? 'Integration active' : latest?.stage === 'watching' && latest.comparison ? 'Watching · ' + gitLabel(latest.comparison) : latest ? labels[latest.stage] : 'Off'} <Icon name="chevronRight" size={14} />
        </small>
      </summary>
      {open && (
        <div className="ig-content">
          {latest && run(latest)}
          {latest?.stage === 'watching' && (
            <small>
              {latest.watch === 'prepare' ? 'Stop watching to cancel preparation.' : 'Stop watching before starting a review.'} In manual scan mode, choose Rescan to update the watch.
            </small>
          )}
          {current && current !== latest && (
            <p>An integration is active. Open Coordinate → Project loop to manage it.</p>
          )}
          {!current && (
            <>
              {!background && <p>
                Check two branches against their original goals. Each run is optional and leaves both branches and
                conversations untouched.
              </p>}
              {!fixed &&
                (branches.length < 2 ? (
                  <p>Two open local feature branches are required. Rescan after both are available.</p>
                ) : (
                  <div className="ig-pair">
                    {sides.map((s, i) => (
                      <label key={s}>
                        {i ? 'Merge in' : 'Start from'}
                        <select
                          disabled={busy}
                          className="field"
                          value={selection[s]}
                          onChange={(e) => {
                            select({ ...selection, [s]: e.target.value });
                            setPreview(undefined);
                            setError('');
                          }}
                        >
                          <option value="">Select branch</option>
                          {branches.map((b) => (
                            <option
                              key={b.name}
                              value={b.name}
                              disabled={selection[i ? 'left' : 'right'] === b.name}
                            >
                              {b.name} · {b.head!.slice(0, 8)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                ))}
              {hasPair && (
                <div className="ig-line">
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy}
                    onClick={() => void send({ action: 'inspect', pair })}
                  >
                    {busy && <Spinner />} {gate ? 'Refresh readiness' : 'Check readiness'}
                  </button>
                  <small>
                    {gate
                      ? 'First ' +
                        pair.mergeFirst +
                        ' · Target ' +
                        gate.base +
                        ' · ' +
                        gate.baseHead.slice(0, 8) +
                        ' · ' +
                        evidence!.facts.sampledPaths +
                        ' of ' +
                        evidence!.facts.changedPaths +
                        ' paths'
                      : 'Local evidence only · No model call'}
                  </small>
                </div>
              )}
              {gate && evidence && (
                <>
                  <strong className="ig-verdict" data-result={evidence.facts.git}>{gitLabel(evidence.facts)}</strong>
                  <div className="ig-pair">
                    {sides.map((s) => (
                      <div key={s}>
                        <b>{pair[s].branch}</b> <code>{pair[s].head.slice(0, 8)}</code>
                        {gate.owners[s].map((o) => (
                          <small key={o.id}>
                            {o.tool} · {o.title} · {o.state === 'handed-back' ? 'Turn finished' : o.state}
                          </small>
                        ))}
                        {!gate.owners[s].length && <small>Owner unknown</small>}
                      </div>
                    ))}
                  </div>
                  {gate.blockers.length > 0 && (
                    <div className="ig-hold">
                      <b>Watch only</b>
                      <p>{gate.blockers[0]}</p>
                      {gate.blockers.length > 1 && (
                        <details>
                          <summary>{gate.blockers.length - 1} more checks</summary>
                          <ul>
                            {gate.blockers.slice(1).map((b, i) => (
                              <li key={i}>{b}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
                  {!background && !gate.blockers.length && evidence.manual && (
                    <p>{evidence.manual} Choose Recommend to compare the two goals.</p>
                  )}
                  {!background && <div className="ig-modes" role="group" aria-label="Integration mode">
                    {(Object.keys(modes) as Mode[]).map((m) => (
                      <button
                        type="button"
                        key={m}
                        disabled={
                          busy ||
                          (!!gate.blockers.length && m !== 'observe') ||
                          (m === 'auto' && !!evidence.manual)
                        }
                        aria-pressed={plan.mode === m}
                        onClick={() => edit({ ...plan, mode: m, confirmed: false })}
                      >
                        {modes[m]}
                      </button>
                    ))}
                  </div>}
                  {review ? (
                    <>
                      <div className="ig-pair">
                        {sides.map((s) => (
                          <div key={s}>
                            <label>
                              Goal for {pair[s].branch}
                              <textarea
                                className="field"
                                maxLength={500}
                                rows={3}
                                value={plan.goals[s]}
                                placeholder="Ticket and behavior to keep"
                                onChange={(e) =>
                                  edit({
                                    ...plan,
                                    goals: { ...plan.goals, [s]: e.target.value },
                                    confirmed: false,
                                  })
                                }
                              />
                            </label>
                            {auto && (
                              <label>
                                Regression file
                                <input
                                  className="field"
                                  value={plan.tests[s]}
                                  placeholder={s === 'left' ? 'tests/upload.test.js' : 'tests/test_import.py'}
                                  onChange={(e) =>
                                    edit({
                                      ...plan,
                                      tests: { ...plan.tests, [s]: e.target.value },
                                      confirmed: false,
                                    })
                                  }
                                />
                              </label>
                            )}
                            {auto && evidence.suggestions[s].length > 0 && (
                              <small>
                                Changed tests ·{' '}
                                {evidence.suggestions[s].map((file) => (
                                  <button
                                    type="button"
                                    key={file}
                                    className="ig-file"
                                    onClick={() =>
                                      edit({ ...plan, tests: { ...plan.tests, [s]: file }, confirmed: false })
                                    }
                                  >
                                    {file}
                                  </button>
                                ))}
                              </small>
                            )}
                          </div>
                        ))}
                      </div>
                      <label>
                        What must work together?
                        <textarea
                          className="field"
                          rows={2}
                          value={plan.check}
                          maxLength={500}
                          placeholder="Both existing clients can still use their own endpoints."
                          onChange={(e) => edit({ ...plan, check: e.target.value, confirmed: false })}
                        />
                      </label>
                      <label>
                        Reviewer
                        <select
                          className="field"
                          value={plan.provider}
                          onChange={(e) =>
                            edit({ ...plan, provider: e.target.value as IntegrationPlan['provider'] })
                          }
                        >
                          <option value="claude-cli">Claude Code</option>
                          <option value="codex-cli">Codex</option>
                        </select>
                      </label>
                      <p>
                        {auto
                          ? 'Up to two fresh reviews. Only compatible changes proceed. Git may combine source insertions in a separate checkout. Check the suggested paths. Each selected Node or Python test runs on its branch and again on the combined commit. Choose a trusted project. No push or CI approval.'
                          : 'One fresh review of the two goals. No checkout or tests.'}
                      </p>
                      <details>
                        <summary>What the reviewer receives</summary>
                        <p>
                          Goals, target, branch names, commits, reports and these excerpts
                          {auto ? ', then the combined diff and test counts for an independent review' : ''}.
                          Provider usage applies.
                        </p>
                        {sides.map((s) =>
                          gate.owners[s].map(
                            (o) =>
                              o.report && (
                                <p key={o.id}>
                                  {o.report.summary} · {o.report.checks.join(' · ')}
                                </p>
                              ),
                          ),
                        )}
                        {evidence.facts.sources.map((x) => (
                          <details key={x.id}>
                            <summary>
                              {x.side} · {x.label}
                            </summary>
                            <pre>{x.text}</pre>
                          </details>
                        ))}
                      </details>
                    </>
                  ) : (
                    <div className="ig-watch">
                      <label>
                        Allow for this pair
                        <select className="field" disabled={busy} value={watch} onChange={e => {
                          reveal.current = 'options';
                          setWatch(e.target.value as WatchPermission);
                          edit({ ...plan, confirmed: false });
                        }}>
                          <option value="pinned">{permissions.pinned}</option>
                          {!fixed && <option value="follow">{permissions.follow}</option>}
                          <option value="prepare" disabled={!canPrepare}>{permissions.prepare}</option>
                        </select>
                      </label>
                      <p>{prepare
                        ? 'On the next scan, create one separate, untested branch only if both commits, the base and completion evidence still match. Changes cancel permission.'
                        : watch === 'follow'
                          ? 'Check the latest local commits on these two branches for conflicts and readiness. No checkout or changes to either branch.'
                          : 'Check conflicts and readiness at these exact commits. A moved branch stops the watch. No checkout.'}</p>
                      {!canPrepare && <small>Branch preparation needs a clean Git comparison and finished work on both sides.</small>}
                      <small>Up to 1 hour while Nethos is running. No model calls, tests, pushes or changes to source branches.</small>
                    </div>
                  )}
                  {confirm && (
                    <label className="ig-confirm">
                      <input
                        type="checkbox"
                        checked={plan.confirmed}
                        onChange={(e) => edit({ ...plan, confirmed: e.target.checked })}
                      />
                      I verified both goals are complete at these commits. Passing completion reports are
                      missing for {gate.needsConfirmation.map((s) => pair[s].branch).join(' and ')}.
                    </label>
                  )}
                  <div className="ig-line ig-allow">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy || blocked || !valid}
                      onClick={() => void send({ action: 'start', plan, pair, guard: gate.guard, watch: review ? undefined : watch })}
                    >
                      {busy && <Spinner />} {prepare ? 'Allow once on next scan' : actions[plan.mode]}
                    </button>
                    {review && !valid && (
                      <small>
                        Complete both goals and the combined check
                        {auto ? ', select two tests and confirm any missing reports' : ''}.
                      </small>
                    )}
                  </div>
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {visible.length > 1 && (
            <details>
              <summary>Previous runs · {visible.length - 1}</summary>
              {visible.slice(1).map(run)}
            </details>
          )}
        </div>
      )}
    </details>
  );
}
