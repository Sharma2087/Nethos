// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { LandingPolicy, Observation } from '../../../src/core/landing/plan';
import { completed, handoff, requestStatus } from '../../../src/core/landing/progress';
import { Icon } from '../icons';

export const rehearsalLabels = {
  clean: 'Merges in rehearsal',
  included: 'Already included',
  conflict: 'Resolve conflict',
  waiting: 'Waiting for earlier step',
  unknown: 'Git check incomplete',
};
const sha = (s?: string) => s?.slice(0, 9) ?? 'missing';
const ciLabel = (value?: string) => (value === 'success' ? 'passed' : value?.replaceAll('_', ' ') || 'unverified');
function Pipeline({ name, status }: { name: string; status?: string }) {
  return (
    <span className="landing-ci" data-ci={status}>
      {name} {ciLabel(status)}
    </span>
  );
}
interface Props {
  o: Observation;
  policy: LandingPolicy;
  current: boolean;
  openBranch: (name: string) => void;
  openThread: (id: string) => void;
}
export function LandingSteps({ o, policy, current, openBranch, openThread }: Props) {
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
        const active = current && r.threads.some((t) => t.working && (t.freshUntil ?? 0) > Date.now());
        return (
          <li
            key={r.branch}
            data-state={!current ? 'old' : problem ? 'conflict' : done ? 'included' : step ? 'next' : 'pending'}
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
                {g?.url && (
                  <a href={g.url} target="_blank" rel="noreferrer" aria-label={'Open merge request !' + g.request}>
                    !{g.request} ↗
                  </a>
                )}
                <span className="landing-state">
                  {forge ? requestStatus(g) : r.landed ? 'On base' : rehearsalLabels[r.rehearsal.state]}
                </span>
              </div>
              <div className="landing-meta">
                {g?.state === 'merged' ? (
                  <Pipeline name="Base CI" status={g.basePipeline?.state} />
                ) : (
                  g?.request && (
                    <>
                      {g.source && <Pipeline name="Source CI" status={g.source} />}
                      {g.train ? (
                        <Pipeline name="Train CI" status={g.train.state} />
                      ) : (
                        !g.source && <span>CI unverified</span>
                      )}
                    </>
                  )
                )}
                {waiting && <span>Waiting for step {focus + 1}</span>}
                {!!r.migrations.files.length && (
                  <span>
                    {r.migrations.files.length} migration {r.migrations.files.length === 1 ? 'file' : 'files'}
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
                    {t.tool} · {current && (t.freshUntil ?? 0) > Date.now() ? t.status : 'last seen ' + t.status}
                  </button>
                ))}
              </div>
              {g?.issue && <p className="landing-issue">{g.issue}</p>}
              {r.concerns.map((c) => (
                <p key={c} className="landing-issue">
                  {c}
                </p>
              ))}
              {r.migrations.incomplete && !r.concerns.includes(r.migrations.incomplete) && (
                <p className="landing-issue">{r.migrations.incomplete}</p>
              )}
              <details>
                <summary>
                  {current ? 'Evidence' : 'Last evidence'}
                  {forge ? ' · ' + rehearsalLabels[r.rehearsal.state] : ''}
                </summary>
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
                      GitLab · {g.mergeStatus?.replaceAll('_', ' ') || 'merge status unknown'} · Source CI{' '}
                      {ciLabel(g.source)} · Train CI {ciLabel(g.train?.state)}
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
