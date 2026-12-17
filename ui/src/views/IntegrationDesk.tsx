// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { Attempt, DeskView, Preview, Request, Stage, WatchPermission } from '../../../src/core/integration/desk';
import { sameIntegrationInputs } from '../../../src/core/landing/progress';
import { GuideBot } from '../GuideBot';
import type { Mode, IntegrationPlan } from '../../../src/core/integration/decision';
import type { ConflictPair } from '../../../src/core/record/conflict-review';
import { api, subscribe, type Project } from '../api';
import { Spinner } from '../bits';
import { Icon } from '../icons';
import { SourceDraft } from './ConflictResolution';
import { DraftRequest, requestLabel } from './DraftRequest';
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
  prepared: 'Trial checkout · untested',
  verified: 'Local checks passed',
  stale: 'Recheck needed',
  stopped: 'Stopped',
  failed: 'Review incomplete',
};
const phases: Stage[] = ['reviewing', 'combining', 'testing', 'challenging'];
const active = (row: Attempt) => phases.includes(row.stage) || row.stage === 'watching';
const modes: Record<Mode, string> = {
  observe: 'Watch',
  recommend: 'Recommend a resolution',
  auto: 'Build and test locally',
};
const permissions: Record<WatchPermission, string> = {
  pinned: 'Check these commits',
  follow: 'Follow new commits',
  prepare: 'Prepare one local branch',
  integrate: 'After a new commit',
};
function gitLabel(check: NonNullable<Attempt['comparison']>) {
  if (check.git === 'unknown') return 'Git comparison unavailable';
  if (check.git === 'clean') return 'No Git conflicts';
  return 'Git conflicts in ' + check.conflictCount + (check.conflictCount === 1 ? ' file' : ' files');
}
const actions = {
  observe: 'Start watching',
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

function CandidateHandoff({ row, openThread }: { row: Attempt; openThread: (id: string) => void }) {
  const [sources, setSources] = useState<Preview['facts']['sources']>();
  const [error, showError] = useState('');
  const [expanded, expand] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const ctl = new AbortController();
    setSources(undefined);
    showError('');
    api.mergeReviewContext(row.pair, ctl.signal).then(
      ({ facts }) => {
        if (!ctl.signal.aborted)
          setSources(facts.sources.filter((s) => s.kind === 'thread' && s.threadId && s.replyEligible));
      },
      () => {
        if (!ctl.signal.aborted) showError('Recheck both commits before drafting a handoff.');
      },
    );
    return () => ctl.abort();
  }, [expanded, row.id]);
  const c = row.candidate!;
  const text = [
    'Review this separate checkout without editing or publishing. Verify the branch and HEAD before reading. Stop if they differ.',
    c.path + ' · ' + c.branch + ' @ ' + c.sha,
    ...sides.map((s) => row.pair[s].branch + ' @ ' + row.pair[s].head + ' · ' + row.plan.goals[s]),
    'Target ' +
      row.base +
      ' @ ' +
      row.baseHead +
      '. Check both original requirements against the combined change.',
    row.plan.check,
    ...row.receipts.map(
      (r) =>
        r.phase +
        ' ' +
        r.sha.slice(0, 10) +
        ' · ' +
        r.file +
        ' · ' +
        (r.passed ? r.count + ' passed' : 'unverified'),
    ),
    'Identify missing assertions or lost behavior. Do not push, merge or change the source branches.',
  ].join('\n');
  return (
    <details open={expanded} onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>Draft a handoff to a source thread</summary>
      {expanded && (
        <>
          {error ? (
            <p role="alert">{error}</p>
          ) : !sources ? (
            <Spinner />
          ) : sources.length === 0 ? (
            <p>No open Claude or Codex thread is linked to these commits.</p>
          ) : (
            <>
              <p>Review and edit the draft in Threads before sending.</p>
              {sources.map((s) => (
                <SourceDraft
                  key={s.id}
                  pair={row.pair}
                  side={s.side}
                  id={s.threadId!}
                  openThread={openThread}
                  text={text}
                  label={'Draft for ' + s.label}
                />
              ))}
            </>
          )}
        </>
      )}
    </details>
  );
}

function Run({
  row,
  moved = false,
  send,
  busy,
  remotes,
  sources,
  openThread,
}: {
  openThread?: (id: string) => void;
  moved?: boolean;
  row: Attempt;
  remotes: string[];
  sources: DeskView['sources'];
  send: (r: Pick<Request, 'action' | 'id' | 'remote'>) => void;
  busy: boolean;
}) {
  const { candidate, plan, summary, stage, challenge } = row;
  const [error, setError] = useState('');
  const pending = phases.includes(stage);
  return (
    <section className="ig-run" data-stage={stage}>
      <div className="ig-line">
        <strong role="status">
          {pending && <GuideBot working />} {moved && stage === 'verified' ? 'Past results' : labels[stage]}
        </strong>
        {stage === 'watching' && row.comparison && (
          <small>
            {gitLabel(row.comparison)} · Checked{' '}
            {new Date(row.checkedAt ?? row.comparison.checkedAt).toLocaleTimeString()}
          </small>
        )}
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
      {pending && plan.mode === 'auto' && (
        <ol className="ig-steps">
          {phases.map((phase, i) => (
            <li
              key={phase}
              aria-current={stage === phase ? 'step' : undefined}
              className={i < phases.indexOf(stage) ? 'done' : ''}
            >
              {['Goals', 'Trial', 'Tests', 'Review'][i]}
            </li>
          ))}
        </ol>
      )}
      {stage === 'watching' && (
        <small>
          <code>{row.pair.left.branch}</code> + <code>{row.pair.right.branch}</code>
        </small>
      )}
      {moved && !active(row) && <p>These results cover earlier commits. Recheck both branches and the target before continuing.</p>}
      {stage !== 'verified' && <p>{row.note}</p>}
      {active(row) && (
        <small>
          {row.continuous
            ? 'Every 3 minutes while Nethos is open. Changes appear here and in an in-app alert. Resumes on restart.'
            : 'Ends by ' +
              new Date(row.expires).toLocaleTimeString() +
              ' · Closing this panel keeps it running.'}
        </small>
      )}
      {stage === 'verified' && !moved && (
        <p>
          Both selected tests passed on the combined commit. A second review found no blocker.{' '}
          {row.publication?.state==='closed' ? 'The request is closed.' :
            row.publication?.state==='merged' ? 'Refresh the target to check the remaining order.' :
            row.publication ? 'Check the request and CI before landing.' :
            remotes.length ? 'Review the integration branch before publishing.' : 'Inspect the branch in Finder.'}
        </p>
      )}
      {row.receipts.length > 0 && (
        <details open={row.receipts.some(r=>!r.passed) || undefined}>
          <summary>Test results · {row.receipts.filter(r=>r.passed).length} of 4 checks passed</summary>
          <div className="ig-checks" role="table" aria-label="Source and combined test results">
            <div role="row">
              <span role="columnheader">Test suite</span>
              <span role="columnheader">Source</span>
              <span role="columnheader">Combined</span>
            </div>
            {sides.map(side => {
              const receipts = row.receipts.filter(r => r.side === side);
              const file = receipts[0]?.file;
              return <div role="row" key={side}>
                <div role="rowheader"><b>{row.pair[side].branch}</b>{file && <code>{file}</code>}</div>
                {(['source','combined'] as const).map(phase => {
                  const receipt = receipts.find(r=>r.phase===phase);
                  return <div role="cell" key={phase}>
                    {receipt ? <>
                      <strong data-pass={receipt.passed}>{receipt.passed ? receipt.count+' passed' : 'Unverified'}</strong>
                      <code>{receipt.sha.slice(0,8)}</code>
                      {receipt.file!==file && <code>{receipt.file}</code>}
                    </> : <span>Not recorded</span>}
                  </div>;
                })}
              </div>;
            })}
          </div>
        </details>
      )}
      {candidate && (
        <div className="ig-line">
          <div>
            <b title={candidate.branch}>{candidate.branch}</b> <code>{candidate.sha.slice(0, 8)}</code>
            <small>
              {candidate.branch.startsWith('trial/')
                ? 'Trial only · Check the results before continuing.'
                : 'Separate checkout · Original branches unchanged.'}
            </small>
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
      {candidate && openThread && stage === 'verified' && !moved && (
        <CandidateHandoff row={row} openThread={openThread} />
      )}
      <DraftRequest
        key={row.id + (moved ? '-past' : '-current')}
        moved={moved}
        row={row}
        remotes={moved ? [] : remotes}
        sources={sources}
        disabled={busy}
        refresh={() => send({ action: 'list' })}
      />
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Run details{summary ? ' and findings' : ''}</summary>
        <small>
          {row.watch ? permissions[row.watch] : modes[plan.mode]} · {new Date(row.started).toLocaleString()}
        </small>

        <div className="ig-pair">
          {sides.map((s) => (
            <div key={s}>
              <b>{row.pair[s].branch}</b> <code>{row.pair[s].head.slice(0, 8)}</code>
              {summary && <p>{summary[s]}</p>}
            </div>
          ))}
        </div>

        {row.comparison && (
          <small>
            Source branches · {gitLabel(row.comparison)} · Checked{' '}
            {new Date(row.checkedAt ?? row.comparison.checkedAt).toLocaleTimeString()}
          </small>
        )}
        <p>
          {row.rule && (
            <>
              Armed at <code>{row.rule.initial.left.head.slice(0, 8)}</code> and{' '}
              <code>{row.rule.initial.right.head.slice(0, 8)}</code> ·{' '}
            </>
          )}
          Target {row.base} · <code>{row.baseHead.slice(0, 8)}</code> · First branch {row.pair.mergeFirst}
        </p>
        {plan.mode !== 'observe' && (
          <>
            <small>
              {plan.provider === 'claude-cli' ? 'Claude Code' : 'Codex'} ·{' '}
              {row.rule && stage === 'watching'
                ? 'Passing reports required'
                : plan.confirmed
                  ? 'Completion confirmed by you'
                  : 'Completion evidence checked'}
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
  openThread,
  setupRequest,
  background = false,
}:
  | { project: Project; fixed?: never; background?: boolean; openThread?: never; setupRequest?: never }
  | {
      project?: Project;
      fixed: ConflictPair;
      background?: never;
      openThread?: (id: string) => void;
      setupRequest?: { provider: IntegrationPlan['provider'] };
    }) {
  const id = fixed?.project ?? project!.id;
  const [open, setOpen] = useState(background),
    [remotes, setRemotes] = useState<string[]>([]),
    [sources, setSources] = useState<DeskView['sources']>([]),
    [rows, setRows] = useState<Attempt[]>([]);
  const [selection, select] = useState({ left: '', right: '' }),
    [preview, setPreview] = useState<Preview>();
  const [plan, edit] = useState(blank),
    [watch, setWatch] = useState<WatchPermission>('follow'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const panel = useRef<HTMLDetailsElement>(null);
  const reveal = useRef<'options' | 'result' | 'setup'>();
  const requested = useRef<typeof setupRequest>();
  const [testSetup, setTestSetup] = useState(false);
  const seq = useRef(0),
    sending = useRef(false);
  const current = rows.find(active);
  const visible = rows.filter((row) =>
    background
      ? !!row.watch
      : !fixed ||
        same(row.pair, fixed) ||
        (row.watch === 'follow' && sides.every((s) => row.pair[s].branch === fixed[s].branch)) ||
        (row.rule && same(row.rule.initial, fixed)),
  );
  // Completed runs shouldn't displace a new setup, but an active run must stay visible.
  const latest = testSetup ? visible.find(active) : visible[0];
  const history = visible.filter((row) => row !== latest);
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
  const deferred = auto && watch === 'integrate';
  const confirm = ((!deferred && auto) || prepare) && !!gate?.needsConfirmation.length;
  const duplicateTests = auto && !!plan.tests.left.trim() && plan.tests.left.trim() === plan.tests.right.trim();
  const valid =
    !duplicateTests &&
    (!confirm || plan.confirmed) &&
    (review
      ? plan.check.trim().length >= 5 &&
        sides.every((s) => plan.goals[s].trim().length >= 5 && (!auto || plan.tests[s].trim()))
      : !prepare || canPrepare);
  async function send(request: Omit<Request, 'project'>, setupProvider?: IntegrationPlan['provider']) {
    const quiet = request.action === 'list';
    if (sending.current) return;
    if (!quiet) sending.current = true;
    const ticket = ++seq.current;
    if (!quiet) {
      setBusy(true);
      setError('');
    }
    if (setupProvider) setPreview(undefined);
    try {
      const result = await api.integration({ project: id, ...request });
      if (ticket !== seq.current) return;
      setRemotes(result.remotes);
      setSources(result.sources);
      setRows(result.items);
      if (!quiet) setError('');
      if (result.preview) {
        reveal.current = setupProvider ? 'setup' : 'options';
        setWatch(setupProvider ? 'pinned' : 'follow');
        const g = result.preview.gate;
        setPreview(result.preview);
        const { left, right } = result.preview.suggestions;
        const unique = left.length === 1 && right.length === 1 && left[0] !== right[0];
        const previous = setupProvider && (evidence || (testSetup && auto)) ? plan : undefined;
        edit({
          ...blank(),
          mode: setupProvider && !g.blockers.length && !result.preview.manual ? 'auto' : 'observe',
          provider: setupProvider ?? 'claude-cli',
          goals: previous?.goals ?? g.suggested,
          check: previous?.check ?? g.check,
          tests: previous?.tests ?? (unique ? { left: left[0], right: right[0] } : blank().tests),
        });
      }
      if (request.action === 'start') {
        reveal.current = 'result';
        setTestSetup(false);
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
  // The review hands off a new object only on an explicit setup click. This
  // authorizes inspecting the two commits, never a run or a background watch.
  useEffect(() => {
    if (!fixed || !setupRequest || setupRequest === requested.current || busy) return;
    const provider =
      testSetup && setupRequest.provider === requested.current?.provider ? plan.provider : setupRequest.provider;
    requested.current = setupRequest;
    setTestSetup(true);
    setOpen(true);
    panel.current?.querySelector('summary')?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'start' });
    if (current) {
      reveal.current = 'setup';
      setPreview(undefined);
    } else void send({ action: 'inspect', pair: fixed }, provider);
  }, [setupRequest, busy]);
  useEffect(() => {
    // Only scroll after a direct action. A scheduled scan should never move the reader.
    if (!reveal.current || busy || !panel.current?.open) return;
    const target = reveal.current;
    reveal.current = undefined;
    if (target === 'setup') {
      panel.current.scrollIntoView({ block: 'start' });
      return;
    }
    const result = target === 'result';
    panel.current
      .querySelector<HTMLElement>(result ? '.ig-run' : '.ig-allow')
      ?.scrollIntoView({ block: result ? 'center' : 'nearest' });
  }, [busy, rows, watch, open, setupRequest]);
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
      moved={!sameIntegrationInputs(project, row)}
      openThread={openThread}
      remotes={remotes}
      sources={sources}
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
  const heading = background ? 'Branch watch'
    : testSetup ? 'Test in a separate branch'
    : fixed ? 'Watch or test these branches'
    : 'Watch or test two branches';
  return (
    <details
      ref={panel}
      className="ig"
      open={open}
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open && fixed && !testSetup && !current && !latest && !gate && !busy)
          void send({ action: 'inspect', pair });
      }}
    >
      <summary>
        <span>
          <Icon name="merge" size={16} />{' '}
          {heading}
        </span>
        <small>
          {open
            ? ''
            : current && current !== latest
              ? 'Integration active'
              : latest?.stage === 'watching' && latest.comparison
                ? 'Watching · ' + gitLabel(latest.comparison)
                : latest
                  ? !active(latest) && !sameIntegrationInputs(project, latest) ? 'Recheck inputs' : labels[latest.stage]
                  : ''}{' '}
          <Icon name="chevronRight" size={14} />
        </small>
      </summary>
      {open && (
        <div className="ig-content">
          {latest && run(latest)}
          {current && current !== latest && (
            <p role="status">Another integration is active ({labels[current.stage]}). Manage it in Plan → Merge order.</p>
          )}
          {!current && (
            <>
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
              {hasPair && !gate && (
                <div className="ig-line">
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy}
                    onClick={() => void send({ action: 'inspect', pair }, testSetup ? requested.current?.provider : undefined)}
                  >
                    {busy ? <><Spinner /> Checking readiness…</> : 'Check readiness'}
                  </button>
                  <small>Local Git and thread activity</small>
                </div>
              )}
              {gate && evidence && (
                <>
                  <div className="ig-line">
                    <strong>
                      {gate.blockers.length
                        ? 'Automatic integration paused'
                        : evidence.manual
                          ? 'Review the resolution first'
                          : testSetup ? 'Review the goals and tests' : 'Choose how to proceed'}
                    </strong>
                    <button
                      type="button"
                      className="btn ghost small"
                      disabled={busy}
                      onClick={() => void send({ action: 'inspect', pair }, testSetup ? plan.provider : undefined)}
                    >
                      {busy && <Spinner />} Refresh readiness
                    </button>
                  </div>
                  {(gate.blockers[0] || evidence.manual) && <p>{gate.blockers[0] || evidence.manual}</p>}
                  <details>
                    <summary>
                      {fixed ? 'Readiness details' : gitLabel(evidence.facts)} · target <code>{gate.base}</code>
                      {gate.blockers.length > 1 && ' · ' + (gate.blockers.length - 1) + ' more checks'}
                    </summary>
                    <div className="ig-pair">
                      {sides.map((s) => (
                        <div key={s}>
                          <code>
                            {pair[s].branch} · {pair[s].head.slice(0, 8)}
                          </code>
                          {gate.owners[s].map((o) => (
                            <small key={o.id}>
                              {o.tool} · {o.title} · {o.state === 'handed-back' ? 'Turn finished' : o.state}
                            </small>
                          ))}
                          {!gate.owners[s].length && <small>Owner unknown</small>}
                        </div>
                      ))}
                    </div>
                    <small>
                      First {pair.mergeFirst} · {gate.base} at {gate.baseHead.slice(0, 8)} ·{' '}
                      {evidence.facts.sampledPaths} of {evidence.facts.changedPaths} paths
                    </small>
                    {gate.blockers.length > 0 && evidence.manual && <p>{evidence.manual}</p>}
                    {gate.blockers.length > 1 && (
                      <ul>
                        {gate.blockers.slice(1).map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}
                  </details>
                  {!testSetup && <label className="ig-choice">
                    Action
                    <select
                      className="field"
                      disabled={busy}
                      value={review ? plan.mode : watch}
                      onChange={(e) => {
                        const v = e.target.value;
                        const mode = v === 'auto' || v === 'recommend' ? v : 'observe';
                        setWatch(mode === 'observe' ? (v as WatchPermission) : 'pinned');
                        edit({ ...plan, mode, confirmed: false });
                      }}
                    >
                      <option value="follow">Follow new commits</option>
                      <option value="pinned">Watch these commits only</option>
                      {!background && !gate.blockers.length && (
                        <option value="recommend">{modes.recommend}</option>
                      )}
                      {!background && !gate.blockers.length && !evidence.manual && (
                        <option value="auto">{modes.auto}</option>
                      )}
                      {canPrepare && <option value="prepare">Prepare one local branch · untested</option>}
                    </select>
                  </label>}
                  {review ? (
                    <>
                      <div className={testSetup ? 'ig-pair ig-test-goals' : 'ig-pair'}>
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
                      {auto && !testSetup && (
                        <label>
                          Run once
                          <select
                            className="field"
                            value={deferred ? 'integrate' : 'pinned'}
                            disabled={busy}
                            onChange={(e) => {
                              setWatch(e.target.value === 'integrate' ? 'integrate' : 'pinned');
                              edit({ ...plan, confirmed: false });
                            }}
                          >
                            <option value="pinned">Now, on these commits</option>
                            <option value="integrate">After a new commit · within 1 hour</option>
                          </select>
                        </label>
                      )}
                      {deferred && (
                        <p>
                          After either branch advances, Nethos waits for passing reports on both commits. The
                          selected reviewer receives updated code and thread excerpts. Changing the base, owners
                          or selected tests cancels the rule.
                        </p>
                      )}
                      <p>
                        {auto
                          ? 'For trusted projects only. Nethos can combine compatible insertions on a separate local branch. Each test runs on its source commit and the combined commit. Up to two reviews and four test runs. Nothing is pushed.'
                          : 'One fresh review of both goals. No checkout or tests.'}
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
                  ) : !testSetup && (
                    <div className="ig-watch">
                      <p>
                        {prepare
                          ? 'Allow one untested checkout on the next scan within an hour. Changed inputs or a restart cancel this permission.'
                          : watch === 'follow'
                            ? 'Nethos checks new local commits every 3 minutes and alerts you in the app when conflicts or readiness change.'
                            : 'Nethos checks every 3 minutes and alerts you in the app if either commit moves or readiness changes. A new commit stops this watch.'}
                      </p>
                      {!prepare && (
                        <small>
                          Read-only · Runs while Nethos is open, resumes on restart and stops if the target
                          changes.
                        </small>
                      )}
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
                  {(!testSetup || auto) && <div className="ig-line ig-allow">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy || blocked || !valid}
                      onClick={() =>
                        void send({
                          action: 'start',
                          plan,
                          pair,
                          guard: gate.guard,
                          continuous: !review && !prepare,
                          watch: deferred ? 'integrate' : review ? undefined : watch,
                        })
                      }
                    >
                      {busy && <Spinner />}{' '}
                      {deferred
                        ? 'Allow one run after a new commit'
                        : prepare
                          ? 'Allow once on next scan'
                          : testSetup ? 'Create branch and test locally' : actions[plan.mode]}
                    </button>
                    {duplicateTests ? (
                      <small>Choose a different regression file for each branch.</small>
                    ) : review && !valid && (
                      <small>
                        Complete both goals and the combined check
                        {auto ? ', select two tests' : ''}
                        {confirm ? ' and confirm completion' : ''}.
                      </small>
                    )}
                  </div>}
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {testSetup && !current && !busy && (
            <div>
              <button type="button" className="link-quiet" onClick={() => setTestSetup(false)}>Other integration options</button>
            </div>
          )}
          {history.length > 0 && (
            <details>
              <summary>Previous runs · {history.length}</summary>
              {history.map(run)}
            </details>
          )}
        </div>
      )}
    </details>
  );
}

// Reuse the same results and permissions in Plan, including drafts whose local
// inputs subsequently moved. A request never clears the source conflict by itself.
export function IntegrationRequests({
  openThread,
  history,
  project,
  refresh,
}: {
  openThread?: (id: string) => void;
  history: import('../../../src/core/integration/desk').DeskView;
  project: Project;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const rows = history.items.filter(
    (row) =>
      row.pair.project === project.id &&
      (row.publication ||
        row.candidate ||
        active(row) ||
        row.stage === 'decision' ||
        row.stage === 'failed' ||
        row.stage === 'recommended'),
  );
  if (!rows.length) return null;
  return (
    <section className="ig ig-requests" aria-label="Integration requests">
      <h4>
        Integration history <small>{rows.length}</small>
      </h4>
      {rows.map((row) => {
        const c = row.candidate;
        const moved = !sameIntegrationInputs(project, row);
        const source = history.sources.find(s => s.key === row.ci?.source);
        const ci =
          row.ci?.sha === c?.sha &&
          row.ci && source &&
          (!row.publication || row.publication.destination.remote === row.ci.remote)
            ? row.ci
            : undefined;
        return (
          <details key={row.id} name={'integration-history-' + project.id}>
            <summary>
              <span>
                <code>{row.pair.left.branch}</code> + <code>{row.pair.right.branch}</code> →{' '}
                <code>{row.base}</code>
              </span>
              <span>
                {requestLabel(row)}{row.publication && moved ? ' · Inputs changed' : ''}
                {!requestLabel(row) && (moved
                    ? 'Recheck inputs'
                    : row.stage === 'verified'
                      ? 'Ready for review'
                      : labels[row.stage])}
              </span>
              {ci && <small>{moved && 'Previous '}{source?.pushOnly ? 'Push CI ' : 'CI '}{ci.state}</small>}
            </summary>
            <div className="ig-content">
              {row.publication?.state === 'draft' && !moved && (
                <p>Decide whether this draft replaces the individual requests before landing either one.</p>
              )}
              <Run
                openThread={openThread}
                row={row}
                moved={moved}
                remotes={history.remotes}
                sources={history.sources}
                busy={busy}
                send={async (req) => {
                  if (req.action === 'list') return refresh();
                  setBusy(true);
                  setError('');
                  try {
                    await api.integration({ ...req, project: project.id });
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                    refresh();
                  }
                }}
              />
            </div>
          </details>
        );
      })}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
