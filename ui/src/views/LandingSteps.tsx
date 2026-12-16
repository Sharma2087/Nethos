// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ForgeGate } from '../../../src/core/landing/gitlab';
import type { LandingPolicy, LandingRow, Observation } from '../../../src/core/landing/plan';
import { completed, handoff, requestStatus } from '../../../src/core/landing/progress';
import type { Attempt } from '../../../src/core/integration/desk';
import type { ConflictPair } from '../../../src/core/record/conflict-review';
import { Icon } from '../icons';

export const rehearsalLabels = {
  clean: 'Merges in rehearsal',
  included: 'Already included',
  conflict: 'Resolve conflict',
  waiting: 'Waiting for earlier step',
  unknown: 'Git check incomplete',
};
const sha = (s?: string) => s?.slice(0, 9) ?? 'missing';
const ciLabel = (value?: string) =>
  value === 'success' ? 'passed' : value?.replaceAll('_', ' ') || 'unverified';
function Pipeline({ name, status }: { name: string; status?: string }) {
  return (
    <span className="landing-ci" data-ci={status}>
      {name} {ciLabel(status)}
    </span>
  );
}
function stepLabel(r: LandingRow, gate: ForgeGate | undefined, tracked: boolean, after: number | undefined) {
  if (r.rehearsal.state === 'conflict') {
    const count = r.rehearsal.conflictCount ?? r.rehearsal.paths.length;
    return count + ' conflicting ' + (count === 1 ? 'file' : 'files');
  }
  if (gate?.issue) return 'Check MR';
  if (gate?.mergeStatus === 'conflict') return 'Conflict reported by GitLab';
  if (gate?.state === 'merged' && r.landedRevision) return 'Target CI ' + ciLabel(gate.basePipeline?.state);
  if (gate?.source === 'failed' || gate?.train?.state === 'failed') return 'CI failed';
  if (gate?.source === 'manual' || gate?.train?.state === 'manual') return 'Manual CI step';
  if (r.concerns.length) return 'Review needed';
  if (r.rehearsal.state === 'unknown') return rehearsalLabels.unknown;
  if (r.rehearsal.state === 'waiting') return rehearsalLabels.waiting;
  if (tracked && requestStatus(gate) !== 'Open') return requestStatus(gate);
  return after ? 'After step ' + after : rehearsalLabels[r.rehearsal.state];
}
function PairList({ count, children }: { count: number; children: React.ReactNode }) {
  if (count === 1) return <>{children}</>;
  return (
    <details>
      <summary>{count} branch conflicts</summary>
      {children}
    </details>
  );
}
interface Props {
  project: string;
  review: (pair: ConflictPair, targetFile?: string) => React.ReactNode;
  attempts?: Attempt[];
  o: Observation;
  policy: LandingPolicy;
  current: boolean;
  openBranch: (name: string) => void;
  openThread: (id: string) => void;
}
export function LandingSteps({
  project,
  review,
  attempts,
  o,
  policy,
  current,
  openBranch,
  openThread,
}: Props) {
  const forge = o.forge;
  const focus = o.rows.findIndex((r) => r.branch === o.focusBranch);
  return (
    <ol className="landing-chain" aria-label="Planned landing order">
      {o.rows.map((r, i) => {
        const g = forge?.gates.find((g) => g.branch === r.branch);
        const done = current && completed(r, forge, !!policy.waitForCI);
        const step = current && focus === i;
        const waiting = current && focus >= 0 && i > focus && !done && g?.state !== 'merged';
        const problem = !!(
          g?.issue ||
          g?.state === 'closed' ||
          r.rehearsal.state === 'conflict' ||
          g?.mergeStatus === 'conflict' ||
          [g?.source, g?.train?.state, g?.basePipeline?.state].includes('failed')
        );
        const count = r.rehearsal.conflictCount ?? r.rehearsal.paths.length;
        const pairs = o.ordering?.conflicts.filter((p) => p.second === r.branch) ?? [];
        const status = !current
          ? 'Recheck'
          : done
            ? 'On ' + o.base
            : stepLabel(r, g, !!forge, waiting ? i : undefined);
        const paths = r.rehearsal.paths;
        // Once a preceding step changes the tree there is no named branch
        // for the combined result. Never open a different two-tip diff for it.
        const againstBase = o.rows.slice(0, i).every(prev => prev.rehearsal.state === 'included');
        const conflict = current && r.rehearsal.state === 'conflict';
        const active = current && r.threads.some((t) => t.working && (t.freshUntil ?? 0) > Date.now());
        return (
          <li
            key={r.branch}
            data-state={
              !current ? 'old' : problem ? 'conflict' : done ? 'included' : step ? 'next' : 'pending'
            }
            aria-current={step ? 'step' : undefined}
          >
            <span className={'landing-node ' + (active ? 'is-working' : '')}>
              {done ? <Icon name="check" size={15} /> : i + 1}
            </span>
            <div className="landing-item">
              <div className="landing-branch">
                <button
                  type="button"
                  className="landing-name"
                  onClick={() => openBranch(r.branch)}
                  title="Branch details"
                >
                  <Icon name="branch" size={15} />
                  {r.branch}
                </button>
                {g?.url && !g.issue && (
                  <a
                    href={g.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={'Open merge request !' + g.request}
                  >
                    !{g.request} ↗
                  </a>
                )}
                <span className="landing-state">{status}</span>
              </div>
              {conflict && <div className="landing-file">
                <span>{againstBase ? 'Against ' + o.base : 'Against ' + o.base + ' after ' + i + (i === 1 ? ' step' : ' steps')}</span>
                {paths.length > 0 && <code title={paths[0]}>{paths[0].split('/').at(-1)}{count > 1 && ' +' + (count - 1)}</code>}
                {againstBase && r.head && paths[0] && review({
                  project, mergeFirst: o.base, left: { branch: o.base, head: o.baseHead },
                  right: { branch: r.branch, head: r.head },
                }, paths[0])}
              </div>}
              {current && (g?.issue || (!conflict && (r.concerns.length > 0 || waiting))) &&
                <div className="step-reason">
                  {g?.issue || r.concerns[0] || 'Waiting for step ' + i}
                </div>}
              {current && pairs.length > 0 && (
                <PairList count={pairs.length}>
                  {pairs.map((p) => {
                    const left = o.rows.find((a) => a.branch === p.first);
                    if (!left?.head || !r.head) return null;
                    const before = forge?.gates.find((a) => a.branch === p.first);
                    const pair = {
                      project,
                      mergeFirst: p.first,
                      left: { branch: p.first, head: left.head },
                      right: { branch: r.branch, head: r.head },
                    };
                    const match = attempts?.find(
                      (a) =>
                        a.pair.project === project &&
                        a.base === o.base &&
                        a.baseHead === o.baseHead &&
                        a.pair.mergeFirst === p.first &&
                        [pair.left, pair.right].every((t) =>
                          [a.pair.left, a.pair.right].some((s) => s.branch === t.branch && s.head === t.head),
                        ),
                    );
                    return (
                      <div className="landing-pair" key={p.first}>
                        <span>
                          {before?.request && !before.issue ? (
                            'Direct comparison with !' + before.request
                          ) : (
                            <>
                              Direct comparison with <code>{p.first}</code>
                            </>
                          )}
                          {' · ' + p.files + (p.files === 1 ? ' conflicting file' : ' conflicting files')}
                        </span>
                        {review(pair)}
                        {match?.stage === 'verified' && match.candidate && (
                          <small>
                            Local tests passed on <code>{sha(match.candidate.sha)}</code> for these two
                            branches. Review that resolution and retest it against {o.base}.
                          </small>
                        )}
                      </div>
                    );
                  })}
                </PairList>
              )}
              <details>
                <summary>
                  {current ? conflict && paths.length ? 'File paths and details' : 'Details' : 'Last check'}
                  {forge && r.rehearsal.state === 'clean' && status !== rehearsalLabels.clean
                    ? ' · ' + rehearsalLabels.clean
                    : ''}
                </summary>
                <div className="landing-meta">
                  {g?.state === 'merged' ? (
                    g.basePipeline || policy.waitForCI ? (
                      <Pipeline name="Base CI" status={g.basePipeline?.state} />
                    ) : null
                  ) : (
                    g?.request && (
                      <>
                        {g.source && <Pipeline name="Source CI" status={g.source} />}
                        {g.train ? <Pipeline name="Train CI" status={g.train.state} /> : null}
                      </>
                    )
                  )}
                  {!!r.migrations.files.length && (
                    <span>
                      {r.migrations.files.length} migration{' '}
                      {r.migrations.files.length === 1 ? 'file' : 'files'}
                    </span>
                  )}
                  {r.threads.map((t) => (
                    <button
                      className="btn ghost small"
                      key={t.id}
                      onClick={() => openThread(t.id)}
                      title={t.name}
                      aria-label={'Open ' + t.name + ' · ' + t.status}
                    >
                      {t.tool} ·{' '}
                      {current && (t.freshUntil ?? 0) > Date.now() ? t.status : 'last seen ' + t.status}
                    </button>
                  ))}
                </div>
                {!current && g?.issue && <p className="landing-issue">{g.issue}</p>}
                {r.concerns.slice(current && !g?.issue && r.rehearsal.state!=='conflict' ? 1 : 0).map((c) => (
                  <p key={c} className="landing-issue">
                    {c}
                  </p>
                ))}
                {r.migrations.incomplete && !r.concerns.includes(r.migrations.incomplete) && (
                  <p className="landing-issue">{r.migrations.incomplete}</p>
                )}
                <div className="landing-proof">
                  <div>
                    Local tip <code>{sha(r.head)}</code>
                    {g?.head && (
                      <>
                        {' '}
                        · MR tip <code>{sha(g.head)}</code>
                      </>
                    )}
                  </div>
                  {g?.mergedSha && (
                    <div>
                      Merge result <code>{sha(g.mergedSha)}</code> ·{' '}
                      {r.landedRevision ? 'included in ' + o.base : 'base inclusion unverified'}
                    </div>
                  )}
                  {g?.request && g.state !== 'merged' && (
                    <div>
                      GitLab · {g.mergeStatus?.replaceAll('_', ' ') || 'merge status unknown'}
                      {g.train && (
                        <>
                          {' '}
                          at <code>{sha(g.train.sha)}</code>
                        </>
                      )}
                    </div>
                  )}
                  {g?.basePipeline && (
                    <div>
                      {g.url ? (
                        <a
                          href={g.url.replace(/\/merge_requests\/\d+$/, '/pipelines/' + g.basePipeline.id)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Push pipeline #{g.basePipeline.id} ↗
                        </a>
                      ) : (
                        'Push pipeline #' + g.basePipeline.id
                      )}{' '}
                      on {o.base} · <code>{sha(g.basePipeline.sha)}</code> · {ciLabel(g.basePipeline.state)}
                    </div>
                  )}
                  {!!r.rehearsal.paths.length && (
                    <div>
                      Conflicting paths
                      {count > r.rehearsal.paths.length &&
                        ' · first ' + r.rehearsal.paths.length + ' of ' + count}
                      {r.rehearsal.paths.map((p) => (
                        <div key={p}>
                          <code>{p}</code>
                        </div>
                      ))}
                    </div>
                  )}
                  {!!r.migrations.files.length && (
                    <div>
                      Migration files
                      {r.migrations.files.map((m) => (
                        <div key={m.path}>
                          <code>
                            {m.path}
                            {m.version && ' · ' + m.version}
                          </code>
                        </div>
                      ))}
                    </div>
                  )}
                  {!r.migrations.files.length && !r.migrations.incomplete && (
                    <div>No migration paths detected</div>
                  )}
                  {current && policy.share && <div>At the next agent check-in · {handoff(o, r.branch)}</div>}
                </div>
              </details>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
