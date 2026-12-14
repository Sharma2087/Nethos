// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, type FeatureView, type Lane, type PlanFile, type Project, type WorkView } from '../api';
import { BranchName, Progress, Spinner, StateBadge, ToolTag } from '../bits';
import { ago, dateIn } from '../format';
import { TicketMap } from './DepGraph';
import { HealthPill, LANE_LABEL, NO_ESTIMATE, Trend, forecastBasis, forecastText, trendOf } from './Plan';
import { featureTimeline } from '../../../src/core/work/feature-timeline';
import { TrackerTickets } from './TrackerTickets';
import { featureProgress } from '../featureProgress';
import { TicketState } from './TicketState';
import './feature-progress.css';

const WHY: Record<string, string> = { plan: 'you set this', tracker: 'linked in the tracker', tickets: 'a ticket depends on it', stacked: 'a branch is built on its branch' };
const REMOTE = new Set(['jira', 'linear', 'github']);
const stamp = (time: number) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function FeatureDrawer({
  project,
  work,
  id,
  close,
  savePlan,
  openBranch,
  notify,
  refreshWork,
}: {
  project: Project;
  work: WorkView;
  id: string;
  close: () => void;
  savePlan: (p: PlanFile) => void;
  openBranch: (b: string) => void;
  notify: (m: string) => void;
  refreshWork: (source?: string) => Promise<WorkView>;
}) {
  const f = work.features.find((x) => x.id === id);
  const byId = useMemo(() => new Map(work.features.map((x) => [x.id, x])), [work]);
  const [note, setNote] = useState(f?.note ?? '');
  const [showDone, setShowDone] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string>();
  const [syncNote, setSyncNote] = useState<string>();
  const running = useRef(false);
  const dismiss = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const trigger = document.activeElement;
    dismiss.current?.focus({preventScroll:true});
    return () => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({preventScroll:true}); };
  }, [id]);
  const progress = useMemo(() => f && featureProgress(f), [f]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  if (!f || !progress) return <>
    <div className="scrim" onClick={close} />
    <aside className="drawer wide" aria-label="Feature no longer in scope"><div className="drawer-head feature-source-actions">
      <strong>Feature no longer in this scope</strong><button className="btn small ghost" ref={dismiss} aria-label="Close feature" onClick={close}>×</button>
    </div><div className="drawer-body"><p className="muted">Check the tracker scope or choose another feature from Plan.</p></div></aside>
  </>;
  const plan = work.plan;
  const entry = plan.features[f.id] ?? {};
  const update = (patch: Partial<PlanFile['features'][string]>) => savePlan({ ...plan, features: { ...plan.features, [f.id]: { ...entry, ...patch } } });
  const remaining = progress.counted.filter((t) => t.status !== 'done' && t.status !== 'dropped');
  const shown = [...(showDone ? progress.counted : remaining), ...(showExcluded ? progress.excluded : [])];
  const excluded = new Set(progress.excluded);
  const branchState = new Map(project.branches.map((b) => [b.name, b]));
  const candidates = work.features.filter((g) => g.id !== f.id && g.lane !== 'done' && !f.dependsOn.some((d) => d.id === g.id));
  const tracker = work.trackers.find((t) => t.id === f.tracker);
  const mirrorIds = new Set(f.tracker === 'docs' ? f.tickets.map((ticket) => ticket.canonicalId?.split(':', 1)[0]).filter((source) => !!source && REMOTE.has(source)) : []);
  const sources = work.trackers.filter((t) => t.enabled && (t.id === f.tracker || mirrorIds.has(t.id)));
  const refreshTargets = sources.some((source) => REMOTE.has(source.id)) ? sources.filter((source) => REMOTE.has(source.id)) : sources;
  const read = async () => {
    if (running.current || !refreshTargets.length) return;
    running.current = true;
    setSyncing(true);
    setSyncError(undefined);
    setSyncNote(undefined);
    try {
      let next = work;
      for (const source of refreshTargets) next = await refreshWork(source.id);
      const refreshed = next.trackers.filter((source) => sources.some((previous) => previous.id === source.id));
      if (refreshed.length && refreshed.every((source) => source.complete && !source.error)) setSyncNote('Read complete.');
    }
    catch (error) { setSyncError((error as Error).message); }
    finally { running.current = false; setSyncing(false); }
  };
  const timeline = featureTimeline(f, work.features, project.landed ?? []).slice(0, 8);
  const assignees = shown.some(t => t.assignee);
  const dependencies = shown.some(t => t.depends.length || t.waitsOn?.length);
  const openDoc = (p: string) => api.open(`${project.root}/${p}`, 'cursor').catch((e) => notify(String(e.message)));

  return (
    <>
      <div className="scrim" onClick={close} />
      <aside className="drawer wide" aria-label={f.title}>
        <div className="drawer-head feature-drawer-head">
          <div className="feature-head-row">
            <div className="feature-head-title">
              <div className="frow-title">
                <span className="tag base">{f.key}</span>
                <b style={{ fontSize: 15 }}>{f.title}</b>
              </div>
              <div className="drawer-meta">
                {f.area && <span>{f.area}</span>}
                {f.url && (
                  <a href={f.url} target="_blank" rel="noreferrer">
                    Open in {tracker?.label ?? 'tracker'} ↗
                  </a>
                )}
                {f.doc && (
                  <span className="mono link" onClick={() => openDoc(f.doc!)}>
                    {f.doc}
                  </span>
                )}
              </div>
            </div>
            <div className="feature-head-controls">
              <select className="field small" aria-label="Planning lane" value={f.lane} onChange={(e) => update({ lane: e.target.value as Lane })}>
                {(Object.keys(LANE_LABEL) as Lane[]).map((l) => <option key={l} value={l}>{LANE_LABEL[l]}</option>)}
              </select>
              <button className="btn small ghost" onClick={close} ref={dismiss} aria-label="Close">✕</button>
            </div>
          </div>
          <div className="kv">
            {f.counts.total > 0 && <Progress done={f.counts.done} total={f.counts.total - f.counts.dropped} label={`${f.counts.done} of ${f.counts.total - f.counts.dropped} done`} />}
            {f.counts.remaining > 0 && (
              <span className={`tag ${f.forecast ? 'info' : ''}`} title={f.forecast ? forecastBasis(f.forecast) : f.forecastWhy || NO_ESTIMATE}>
                {f.forecast ? `Expected in ${forecastText(f.forecast)}` : 'No forecast date'} <Trend p={f.forecast} />
              </span>
            )}
            <HealthPill f={f} />
            {f.criticalPath.length > 1 && (
              <span className="tag" title={f.criticalPath.join(' → ')}>
                {f.criticalPath.length} tickets in a chain
              </span>
            )}
            {f.tools.map((t) => (
              <ToolTag key={t} tool={t} />
            ))}
          </div>
          {refreshTargets.length > 0 && <div className="feature-source-actions">
            <div className="feature-source-status" role="status" aria-live="polite">
              {sources.map((source) => {
                const fullRead = source.lastCompleteAt ?? (source.complete !== false && !source.error ? source.fetchedAt : undefined);
                return <div key={source.id}>
                  <span>{source.label} · {fullRead ? <>Last complete read <time dateTime={new Date(fullRead).toISOString()}>{stamp(fullRead)}</time></> : 'No complete read yet'}</span>
                  {(source.error || source.complete === false) && <span className="warn-text"> · {source.error ? 'Refresh failed' : 'Latest read is partial'}{source.attemptedAt ? ` at ${stamp(source.attemptedAt)}` : ''}</span>}
                </div>;
              })}
              {syncNote && sources.every((source) => source.complete && !source.error) && <div>{syncNote}</div>}
              {syncError && <div className="warn-text">Refresh failed · {syncError}</div>}
            </div>
            <button className="btn small" disabled={syncing} onClick={() => void read()} title={sources.some((source) => source.id === 'jira') ? 'Read this Jira scope again. Recent Jira changes may take time to appear in search.' : undefined}>{syncing ? <><Spinner /> Refreshing…</> : sources.length > 1 ? 'Refresh linked sources' : `Refresh ${sources[0].id === 'docs' ? 'ledger' : sources[0].label}`}</button>
          </div>}
        </div>
        <div className="drawer-body">
          {progress.estimateTotal > 0 && <section className="feature-estimates" aria-label="Estimate coverage">
            <div className="feature-coverage">
              <strong>{progress.estimated} of {progress.estimateTotal} tickets estimated</strong>
              {progress.unestimatedLeft > 0 && <span className="warn-text">{f.hasStatus ? `${progress.unestimatedLeft} open without an estimate` : `${progress.estimateTotal - progress.estimated} without an estimate`}</span>}
            </div>
            {progress.scales.length > 0 && <ul className="feature-scales">
              {progress.scales.map((scale) => <li key={scale.key}>
                {progress.scales.length > 1 && <span className="muted">{scale.label || 'Separate scale'} · includes {scale.example}</span>}
                <span>{progress.estimated < progress.estimateTotal ? 'Known ' : ''}{scale.unit} · {f.hasStatus ? `${scale.done.toLocaleString()} done · ${scale.left.toLocaleString()} left` : `${(scale.done + scale.left).toLocaleString()} total`}</span>
              </li>)}
            </ul>}
            {progress.latestChange && <div className="muted small">Latest ticket change <time dateTime={new Date(progress.latestChange).toISOString()}>{stamp(progress.latestChange)}</time></div>}
            {(!!f.warnings?.length || sources.some((source) => source.error)) && <details className="feature-estimate-details">
              <summary>Scope and estimate details</summary>
              <ul>{[...new Set([...sources.flatMap((source) => source.error ? [`${source.label} · ${source.error}`] : []), ...(f.warnings ?? [])])].map((message) => <li key={message}>{message}</li>)}</ul>
            </details>}
          </section>}
          {f.counts.remaining > 0 && <WhatsLeft f={f} setTarget={(target) => update({ target })} />}
          <div className="feature-ticket-heading">
            <h3>Tickets <span>{shown.length}</span></h3>
            <label className="check">
              <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done and dropped
            </label>
            {progress.excluded.length > 0 && <label className="check">
              <input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} /> Show excluded ({progress.excluded.length})
            </label>}
          </div>
          <TrackerTickets key={f.id} projectId={project.id} projectName={project.name} work={work} feature={f} refresh={() => void refreshWork().catch(() => notify('Ticket recorded. Use Refresh to read it.'))} />
          {shown.length > 0 ? <div className="feature-ticket-scroll" role="region" aria-label="Tickets in this feature" tabIndex={0}><table className="table compact feature-tickets">
            <thead>
              <tr>
                <th scope="col">Work item</th>
                <th className="r">Estimate</th>
                {dependencies && <th>Depends on</th>}
                {assignees && <th>Assignee</th>}
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td className="feature-ticket-item"><div className="feature-ticket-meta">
                    {t.url ? (
                      <a href={t.url} target="_blank" rel="noreferrer">
                        {t.id}
                      </a>
                    ) : (
                      t.id
                    )}{t.type && <span>{t.type}</span>}</div>
                    <span>{t.title}</span>
                  </td>
                  <td className="r num" title={t.estimateField ? `${t.estimateField.label} (${t.estimateField.id})` : undefined}>{excluded.has(t) ? <span className="muted small">Excluded</span> : t.sp ?? <span className="muted small">Unestimated</span>}</td>
                  {dependencies && <td className="mono muted" style={{ fontSize: 12 }}>
                    {t.depends.join(', ') || '—'}
                    {t.waitsOn && <div className="tag warn">waits on {t.waitsOn.join(', ')}</div>}
                  </td>}
                  {assignees && <td className="muted">{t.assignee ?? '—'}</td>}
                  <td>
                    <TicketState ticket={t} tracker={t.statusSource || f.tracker} known={f.hasStatus} />
                    {t.aheadOn && (
                      <div className="muted" style={{ fontSize: 12 }} title="This status is on a branch, not on base yet">
                        on {t.aheadOn}
                      </div>
                    )}
                    {t.doneAt && <div className="muted" style={{ fontSize: 12 }}>{ago(t.doneAt)} ago</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div> : <p className="muted feature-tickets-empty">{progress.counted.length ? 'No open tickets. Show done and dropped to review completed work.' : 'No tickets in the current scope.'}</p>}

          <div className="section-title">Activity <span className="hint">Tracker and git evidence</span></div>
          {timeline.length ? <ol className="tw-timeline">
            {timeline.map((event) => <li key={event.id}>
              <div><strong>{event.label}</strong><small>{event.url ? <a href={event.url} target="_blank" rel="noreferrer">{event.detail} ↗</a> : event.detail}</small></div>
              <time className="muted" dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
            </li>)}
          </ol> : <p className="muted">No dated tracker completion or linked git landing is available in this window.</p>}
          {f.resume && (f.resume.active || f.resume.next || f.resume.blockers) && (
            <>
              <div className="section-title">Where it stands · from the ledger’s resume pointer</div>
              <div className="card">
                {f.resume.active && (
                  <div>
                    <span className="muted">Active:</span> {f.resume.active}
                  </div>
                )}
                {f.resume.next && (
                  <div>
                    <span className="muted">Next:</span> {f.resume.next}
                  </div>
                )}
                {f.resume.blockers && (
                  <div>
                    <span className="muted">Blockers:</span> {f.resume.blockers}
                  </div>
                )}
              </div>
            </>
          )}

          {f.related && f.related.length > 0 && (
            <>
              <div className="section-title">Design and reading</div>
              <div className="kv" style={{ marginBottom: 12 }}>
                {f.related.map((d) =>
                  d.url ? (
                    <a key={d.url} className="tag" href={d.url} target="_blank" rel="noreferrer">
                      {d.title} ↗
                    </a>
                  ) : (
                    <span key={d.path} className="tag link" title={d.path} onClick={() => d.path && openDoc(d.path)}>
                      {d.title}
                    </span>
                  ),
                )}
              </div>
            </>
          )}

          <div className="section-title">Depends on</div>
          <div className="kv" style={{ marginBottom: 12 }}>
            {f.dependsOn.length === 0 && <span className="muted">Nothing. It can go in the first wave.</span>}
            {f.dependsOn.map((d) => {
              const g = byId.get(d.id);
              return (
                <span key={d.id} className={`tag ${g?.status === 'done' ? '' : 'warn'}`} title={WHY[d.why]}>
                  {g?.key ?? d.id} · {g?.status === 'done' ? 'done' : LANE_LABEL[g?.lane ?? 'later']}
                  {g?.dependsOn.some((x) => x.id === f.id) && ' · each waits on the other'}
                  {d.why === 'plan' && (
                    <button className="x" onClick={() => update({ dependsOn: (entry.dependsOn ?? []).filter((x) => x !== d.id) })} aria-label="Remove">
                      ×
                    </button>
                  )}
                </span>
              );
            })}
            <select className="field small" value="" onChange={(e) => e.target.value && update({ dependsOn: [...(entry.dependsOn ?? []), e.target.value] })}>
              <option value="">Add dependency…</option>
              {candidates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.key} · {g.title}
                </option>
              ))}
            </select>
          </div>

          <div className="section-title">Branches</div>
          {f.branches.length === 0 && (
            <div className="muted" style={{ marginBottom: 12 }}>
              No open branch. Name a branch after a ticket ({f.tickets[0]?.id ?? `${f.key}-1`}) or assign one from “Branches with no feature”.
            </div>
          )}
          {f.branches.map((b) => {
            const br = branchState.get(b);
            return (
              <div key={b} className="mrow" onClick={() => openBranch(b)}>
                <BranchName name={b} style={{ flex: 1 }} />
                {br && <StateBadge workingSeenAt={br.workingSeenAt} state={br.state} evidence={br.evidence} />}
                {br && <span className="muted">{ago(br.lastActivityAt)} ago</span>}
                {plan.branches[b] !== undefined && (
                  <button
                    className="btn ghost small"
                    title="Undo your assignment"
                    onClick={(e) => {
                      e.stopPropagation();
                      const { [b]: _drop, ...rest } = plan.branches;
                      savePlan({ ...plan, branches: rest });
                    }}
                  >
                    Unassign
                  </button>
                )}
              </div>
            );
          })}

          <TicketMap scope={project.name + ' · ' + f.title} tickets={f.tickets} counted={progress.counted} label="Ticket order"
            recommendation={f.recommended?.length ? `The ledger recommends ${f.recommended.join(' → ')}` : undefined} />

          <div className="section-title">Your note</div>
          <textarea className="field" rows={3} style={{ width: '100%' }} value={note} placeholder="Scope, owner, anything to remember…" onChange={(e) => setNote(e.target.value)} />
          <button className="btn small" style={{ marginTop: 6 }} disabled={note === (f.note ?? '')} onClick={() => update({ note })}>
            Save note
          </button>
        </div>
      </aside>
    </>
  );
}

/** Tickets to go, when they should be done and on what basis, and the follow-ups the estimate leaves out. */
/** Your date for the feature; its health is judged against it. */
function TargetRow({ f, save }: { f: FeatureView; save: (target?: string) => void }) {
  const [value, setValue] = useState(f.target ?? '');
  useEffect(() => setValue(f.target ?? ''), [f.target]);
  return (
    <li className="target-row">
      <b>Target</b>
      <input type="date" className="field small" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Target date" />
      {value !== (f.target ?? '') && (
        <button className="btn small" onClick={() => save(value || undefined)}>
          Save
        </button>
      )}
      {f.target && value === f.target && (
        <button className="btn small ghost" onClick={() => save(undefined)}>
          Clear
        </button>
      )}
      {f.target && value === f.target && <HealthPill f={f} />}
      {!f.target && <span className="muted">set one to see whether it will make it</span>}
    </li>
  );
}

function WhatsLeft({ f, setTarget }: { f: FeatureView; setTarget: (target?: string) => void }) {
  const fc = f.forecast;
  const trend = trendOf(fc);
  const half = fc ? Math.floor(fc.days / 2) : 0;
  const going = f.counts.active + f.counts.review;
  const lastDone = Math.max(0, ...f.tickets.map((t) => t.doneAt ?? 0));
  const sev = Object.entries(f.followUps?.bySeverity ?? {}).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  return (
    <>
      <div className="section-title">What’s left</div>
      <ul className="left-list">
        <li>
          <b>
            {f.counts.remaining} ticket{f.counts.remaining === 1 ? '' : 's'}
          </b>
          {going > 0 && ` · ${going} in progress`}
          {f.counts.blocked > 0 && <span className="warn-text"> · {f.counts.blocked} blocked</span>}
        </li>
        {fc ? (
          <li>
            <b>
              Expected {dateIn(fc.p50)} – {dateIn(fc.p85)}
            </b>{' '}
            ({forecastText(fc)}). {forecastBasis(fc)}
          </li>
        ) : (
          <li className="muted">{f.forecastWhy || NO_ESTIMATE}</li>
        )}
        {fc && trend && (
          <li className={trend.tone === 'warn' ? 'warn-text' : undefined}>
            {trend.icon} <b>{trend.label}</b>: {fc.recent} done in the last {half} days, {fc.before} in the {half} before.
            {trend.tone === 'warn' && ' If it stays this slow, the dates move out.'}
          </li>
        )}
        <TargetRow f={f} save={setTarget} />
        {f.health && f.target && <li className={f.health.state === 'on' || f.health.state === 'unknown' ? undefined : 'warn-text'}>{f.health.why}</li>}
        {lastDone > 0 && <li>Last ticket done {ago(lastDone)} ago.</li>}
        {f.followUps && f.followUps.open > 0 && (
          <li>
            <b>
              {f.followUps.open} open follow-up{f.followUps.open === 1 ? '' : 's'}
            </b>{' '}
            ({sev.map(([k, n]) => `${n} ${k}`).join(' · ')}) are not in the estimate: review findings and deferrals the ledger keeps beside its tickets.
          </li>
        )}
      </ul>
    </>
  );
}
