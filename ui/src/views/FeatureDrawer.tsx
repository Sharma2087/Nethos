// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { trackerRoute } from '../../../src/core/repository-choice';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, type FeatureView, type Lane, type PlanFile, type Project, type WorkView } from '../api';
import { Progress, Spinner, ToolTag } from '../bits';
import { featureStatus } from '../featureStatus';
import { CommitLabel } from './CommitStatusLine';
import { ago, dateIn } from '../format';
import { Icon } from '../icons';
import { TicketMap } from './DepGraph';
import { HealthPill, LANE_LABEL, NO_ESTIMATE, forecastBasis, forecastText, targetLabel, trendOf } from './Plan';
import { featureTimeline, recentFeatureActivity, type FeatureEvent } from '../../../src/core/work/feature-timeline';
import { TrackerTickets } from './TrackerTickets';
import { featureProgress } from '../featureProgress';
import { TicketState } from './TicketState';
import { JiraIssueInfo } from './JiraIssueInfo';
import './feature-progress.css';

const WHY: Record<string, string> = { plan: 'you set this', tracker: 'linked in the tracker', tickets: 'a ticket depends on it', stacked: 'a branch is built on its branch' };
const REMOTE = new Set(['jira', 'linear', 'github', 'gitlab']);
const stamp = (time: number) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

function ActivitySummary({ events, partial }: { events: FeatureEvent[]; partial: boolean }) {
  const { completed, landed } = recentFeatureActivity(events);
  const recent = [
    completed && `${completed} ticket${completed === 1 ? '' : 's'} completed`,
    landed && `${landed} change${landed === 1 ? '' : 's'} landed`,
  ].filter(Boolean);
  const latest = events[0];
  const summary = recent.length ? `Last 7 days · ${recent.join(' · ')}`
    : latest ? `${day(latest.at)} · ${latest.label}` : 'No dated events';
  return <>{summary}{partial && ' · Partial history'}</>;
}

function FeatureHistory({ events, undated }: { events: FeatureEvent[]; undated: number }) {
  const [limit, setLimit] = useState(4);
  if (!events.length && !undated) return <p className="muted">No dated ticket changes or linked Git records in this scope.</p>;
  return <div>
    {undated > 0 && <p className="muted">{undated} completed {undated === 1 ? 'ticket has' : 'tickets have'} no reliable date.</p>}
    {events.length > 0 && <ol className="tw-timeline">
      {events.slice(0, limit).map((event,index) => {
        const previous = events[index-1];
        const repeated = previous?.label === event.label && day(previous.at) === day(event.at);
        return <li key={event.id} className={repeated ? 'same-event' : undefined}>
          {repeated ? <span aria-hidden="true"/> : <time dateTime={new Date(event.at).toISOString()} title={stamp(event.at)}>{day(event.at)}</time>}
          <div>
            {!repeated && <strong>{event.label}</strong>}
            <div>{event.url ? <a href={event.url} target="_blank" rel="noreferrer">{event.detail} ↗</a> : event.detail}</div>
          </div>
        </li>;
      })}
    </ol>}
    {events.length > limit && <button className="btn small ghost" onClick={() => setLimit(count => count + 8)}>Show older activity ({events.length - limit})</button>}
  </div>;
}

export function FeatureDrawer({
  project,
  work,
  id,
  close,
  savePlan,
  openBranch,
  covered,
  notify,
  refreshWork,
}: {
  project: Project;
  work: WorkView;
  id: string;
  close: () => void;
  savePlan: (p: PlanFile) => void;
  openBranch: (b: string) => void;
  covered?: boolean;
  notify: (m: string) => void;
  refreshWork: (source?: string) => Promise<WorkView>;
}) {
  const f = work.features.find((x) => x.id === id);
  const byId = useMemo(() => new Map(work.features.map((x) => [x.id, x])), [work]);
  const [note, setNote] = useState(f?.note ?? '');
  const [showDone, setShowDone] = useState(false);
  const [issue, setIssue] = useState('');
  const [allBranches, showAllBranches] = useState(false);
  const [wide, setWide] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);
  useEffect(()=>setIssue(''), [project.id, id, showDone, showExcluded]);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string>();
  const [syncNote, setSyncNote] = useState<string>();
  const running = useRef(false);
  const panel = useRef<HTMLDialogElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const blocker = useRef<HTMLTableRowElement>(null);
  useLayoutEffect(() => {
    const trigger = document.activeElement;
    const node = panel.current;
    node?.showModal();
    dismiss.current?.focus({preventScroll:true});
    return () => {
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({preventScroll:true});
    };
  }, [id]);
  const progress = useMemo(() => f && featureProgress(f), [f]);
  const timeline = useMemo(() => f && progress
    ? featureTimeline({ ...f, tickets: progress.counted }, work.features, project.landed ?? [])
    : [], [f, progress, work.features, project.landed]);

  const modal = {
    ref: panel,
    'data-covered': covered || undefined,
    onCancel: (e: React.SyntheticEvent<HTMLDialogElement>) => {
      if (e.target !== panel.current) return;
      e.preventDefault();
      close();
    },
    onClick: (e: React.MouseEvent<HTMLDialogElement>) => {
      if (e.target !== panel.current) return;
      const bounds = e.currentTarget.getBoundingClientRect();
      if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) close();
    },
  };
  if (!f || !progress) return <dialog {...modal} className="drawer feature-drawer" aria-label="Feature no longer in scope">
    <div className="drawer-head feature-source-actions">
      <strong>Feature no longer in this scope</strong><button className="btn small ghost" ref={dismiss} aria-label="Close feature" onClick={close}>×</button>
    </div><div className="drawer-body"><p className="muted">Check the tracker scope or choose another feature from Plan.</p></div>
  </dialog>;
  const plan = work.plan;
  const entry = plan.features[f.id] ?? {};
  const update = (patch: Partial<PlanFile['features'][string]>) => savePlan({ ...plan, features: { ...plan.features, [f.id]: { ...entry, ...patch } } });
  const remaining = progress.counted.filter((t) => t.status !== 'done' && t.status !== 'dropped')
    .sort((a, b) => Number(b.status === 'blocked') - Number(a.status === 'blocked'));
  const firstBlocked = remaining.find(t => t.status === 'blocked');
  const revealBlocker = () => {
    const row = blocker.current;
    if (!row) return;
    const note = row.querySelector('details');
    if (note) note.open = true;
    row.scrollIntoView({ block: 'nearest' });
    row.focus({ preventScroll: true });
  };
  const shown = [...(showDone ? progress.counted : remaining), ...(showExcluded ? progress.excluded : [])];
  const excluded = new Set(progress.excluded);
  const status = featureStatus(f,project);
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
  const undated = f.counts.done - timeline.filter(e => e.kind === 'completion').length;
  const partial = undated > 0 || f.scopeComplete === false || f.historyComplete === false || sources.some(s => s.error || s.complete === false);
  const pastTarget = f.target && f.hasStatus && f.counts.remaining > 0 && new Date(f.target + 'T00:00:00').getTime() < new Date().setHours(0, 0, 0, 0);
  const resizeLabel = wide ? 'Narrow feature panel' : 'Expand feature panel';
  const assignees = shown.some(t => t.assignee);
  const dependencies = shown.some(t => t.depends.length || t.waitsOn?.length);
  const openDoc = (p: string) => api.open(`${project.root}/${p}`, 'cursor').catch((e) => notify(String(e.message)));

  return (
      <dialog {...modal} className={wide ? 'drawer feature-drawer wide' : 'drawer feature-drawer'} data-tracker={f.tracker} aria-label={f.title}>
        <div className="drawer-head feature-drawer-head">
          <div className="feature-head-row">
            <div className="feature-head-title">
              <div className="frow-title">
                <span className="tag base">{f.key}</span>
                <b style={{ fontSize: 15 }}>{f.title}</b>
              </div>
              <div className="drawer-meta">
                {f.area && f.area !== f.title && <span>{f.area}</span>}
                {f.url && (
                  <a href={f.url} target="_blank" rel="noreferrer">
                    Open in {tracker?.label ?? 'tracker'} ↗
                  </a>
                )}
                {f.doc && (
                  <button type="button" className="link feature-doc" title={f.doc} onClick={() => openDoc(f.doc!)}>Open document ↗</button>
                )}
              </div>
            </div>
            <div className="feature-head-controls">
              <select className="field small" aria-label="Planning lane" value={f.lane} onChange={(e) => update({ lane: e.target.value as Lane })}>
                {(Object.keys(LANE_LABEL) as Lane[]).map((l) => <option key={l} value={l}>{LANE_LABEL[l]}</option>)}
              </select>
              <button type="button" className="btn small ghost feature-resize" onClick={() => setWide(!wide)} title={resizeLabel} aria-label={resizeLabel}>
                <Icon name={wide ? 'shrink' : 'expand'} size={16} />
              </button>
              <button className="btn small ghost" onClick={close} ref={dismiss} aria-label="Close">✕</button>
            </div>
          </div>
          <div className="kv">
            {f.hasStatus && f.counts.total > f.counts.dropped && <Progress done={f.counts.done} total={f.counts.total - f.counts.dropped} label={`${f.counts.done} of ${f.counts.total - f.counts.dropped} done`} />}
            {!f.hasStatus && <span className="muted">Ticket status unavailable</span>}
            {f.hasStatus && f.counts.active + f.counts.review > 0 && <span>{f.counts.active + f.counts.review} in progress</span>}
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
                  <span>{source.label}{trackerRoute(source) && ' · ' + trackerRoute(source)} · {fullRead ? <>Last complete read <time dateTime={new Date(fullRead).toISOString()}>{stamp(fullRead)}</time></> : 'No complete read yet'}</span>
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
          <section className="feature-standing" aria-label="Where it stands">
            <h3>Where it stands</h3>
            <dl>
              {firstBlocked && <><dt className="warn-text">Blocked</dt><dd>
                <button type="button" className="feature-blocked warn-text" onClick={revealBlocker}>
                  {firstBlocked.id} · {firstBlocked.title}{f.counts.blocked > 1 && ' + ' + (f.counts.blocked - 1)}
                  <Icon name="chevronDown" size={13}/>
                </button>
              </dd></>}
              {status.active && <><dt>Ledger</dt><dd>{status.active}</dd></>}
              {status.blockers && <><dt>Blockers</dt><dd>{status.blockers}</dd></>}
              {status.review && <><dt>Check</dt><dd>{status.review}</dd></>}
              {status.next && <><dt>Next in ledger</dt><dd>{status.next}</dd></>}
              {!status.next && !status.review && !firstBlocked && !status.active && <><dt>Tickets</dt><dd>
                {!f.hasStatus ? 'Status missing from the source.' : !remaining.length ? 'No open tickets in this scope.'
                  : remaining.length + (remaining.length === 1 ? ' ticket left' : ' tickets left') +
                    (f.counts.review ? ' · ' + f.counts.review + ' in review' : '')}
              </dd></>}
              {status.branches.length > 0 && <><dt>Local Git</dt><dd>
                {status.branches.slice(0,allBranches ? undefined : 3).map(({name,branch,status:s})=>
                  <div className="feature-ref" key={name}>
                    <button className="link-quiet" type="button" onClick={()=>openBranch(name)} title={s?.detail}>
                      <code>{name}</code>
                      {s ? <CommitLabel status={s}/> : <span>Refresh to verify</span>}
                      {s?.dirty ? <span className="warn-text">{s.dirty} uncommitted</span> : s?.inUse && <span>In use</span>}
                      {!branch?.sameTree && !!branch?.matchingPatches && <span className="warn-text">Check matching patches</span>}
                      <Icon name="chevronRight" size={14}/>
                    </button>
                    {Object.hasOwn(plan.branches,name) && <button type="button" className="link-quiet" aria-label={'Unassign '+name} onClick={()=>{
                      const { [name]: _drop, ...rest } = plan.branches;
                      savePlan({ ...plan, branches:rest });
                    }}>Unassign</button>}
                  </div>)}
                {status.branches.length > 3 && <button type="button" className="link-quiet" aria-expanded={allBranches} onClick={()=>showAllBranches(!allBranches)}>
                  {allBranches ? 'Show fewer' : 'Show all '+status.branches.length+' branches'}
                </button>}
              </dd></>}
            </dl>
            {(status.savedNext || status.savedBlockers) &&
              <details className="feature-note"><summary>Ledger details</summary>
                {status.savedNext && <p>Next in ledger · {status.savedNext}</p>}
                {status.savedBlockers && <p>Blockers in ledger · {status.savedBlockers}</p>}
              </details>}
          </section>
          <TrackerTickets key={f.id} projectId={project.id} projectName={project.name} work={work} feature={f}
            activity={{ summary: <ActivitySummary events={timeline} partial={partial} />, history: <FeatureHistory events={timeline} undated={undated} /> }}
            refresh={() => void refreshWork().catch(() => notify('Ticket recorded. Use Refresh to read it.'))} />

          {(progress.estimateTotal > 0 || f.counts.remaining > 0) && <details className="feature-schedule">
            <summary className="feature-disclosure">
              <Icon name="chevronRight" size={14} />
              Schedule
              <span>
                {f.target && <span className={pastTarget ? 'warn-text' : undefined}>{pastTarget ? 'Target passed' : 'Target'} {targetLabel(f.target)}</span>}
                {f.target && !pastTarget && <HealthPill f={f} />}
                {!f.target && f.forecast && f.counts.remaining > 0 && <span>Expected in {forecastText(f.forecast)}</span>}
                {progress.unestimatedLeft > 0 && <span>{progress.unestimatedLeft} unestimated</span>}
                {!f.target && !f.forecast && !progress.unestimatedLeft && <span>{f.counts.remaining > 0 ? 'Set a target' : 'Estimates'}</span>}
              </span>
            </summary>
            {f.counts.remaining > 0 && <WhatsLeft f={f} setTarget={(target) => update({ target })} />}
            {progress.estimateTotal > 0 && <section className="feature-estimates" aria-label="Estimate coverage">
              <div className="feature-coverage">
                <strong>{progress.estimated} of {progress.estimateTotal} tickets estimated</strong>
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
          </details>}
          <div className="feature-ticket-heading">
            <h3>{!showDone && !showExcluded && f.hasStatus ? 'Open tickets' : 'Tickets'} <span>{shown.length}</span></h3>
            {progress.counted.length > remaining.length && <label className="check">
              <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done and dropped
            </label>}
            {progress.excluded.length > 0 && <label className="check">
              <input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} /> Show excluded ({progress.excluded.length})
            </label>}
          </div>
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
              {shown.map((t) => <Fragment key={t.id}>
                <tr ref={t === firstBlocked ? blocker : undefined} tabIndex={t === firstBlocked ? -1 : undefined}>
                  <td className="feature-ticket-item"><div className="feature-ticket-meta">
                    {t.url ? (
                      <a href={t.url} target="_blank" rel="noreferrer">
                        {t.id}
                      </a>
                    ) : (
                      t.id
                    )}{t.type && <span>{t.type}</span>}</div>
                    {f.tracker === 'jira' && t.url ? (
                      <button type="button" className="ji-trigger" aria-expanded={issue===t.id} onClick={()=>setIssue(issue===t.id ? '' : t.id)}>
                        <Icon name={issue===t.id ? 'chevronDown':'chevronRight'} size={14}/>{t.title}
                      </button>
                    ) : <span>{t.title}</span>}
                  </td>
                  <td className="r num" title={t.estimateField ? `${t.estimateField.label} (${t.estimateField.id})` : undefined}>{excluded.has(t) ? <span className="muted small">Excluded</span> : t.sp ?? <span className="muted small">Unestimated</span>}</td>
                  {dependencies && <td className="mono muted" style={{ fontSize: 12 }}>
                    {t.waitsOn?.length ? <div className="warn-text">Waiting on {t.waitsOn.join(', ')}</div> : null}
                    {t.depends.filter(key => !t.waitsOn?.includes(key)).join(', ')}
                    {!t.depends.length && !t.waitsOn?.length && '—'}
                  </td>}
                  {assignees && <td className="muted">{t.assignee ?? '—'}</td>}
                  <td>
                    <TicketState ticket={t} tracker={t.statusSource || f.tracker} known={f.hasStatus} />
                    {t.aheadOn && (
                      <div className="muted" style={{ fontSize: 12 }} title="This status is on a branch, not on base yet">
                        on {t.aheadOn}
                      </div>
                    )}
                    {t.status === 'done' && t.doneAt && <div className="muted" style={{ fontSize: 12 }}>{ago(t.doneAt)} ago</div>}
                  </td>
                </tr>
                {issue === t.id && f.tracker === 'jira' && t.url && <tr>
                  <td colSpan={3 + Number(!!dependencies) + Number(!!assignees)}>
                    <JiraIssueInfo key={JSON.stringify([project.id,t.url,t.updatedAt])} projectId={project.id} ticket={t} readIssue={api.jiraIssueDetail}/>
                  </td>
                </tr>}
              </Fragment>)}
            </tbody>
          </table></div> : <p className="muted feature-tickets-empty">{progress.counted.length ? 'No open tickets. Show done and dropped to review completed work.' : 'No tickets in the current scope.'}</p>}

          {f.related && f.related.length > 0 && (
            <details className="feature-schedule">
              <summary className="feature-disclosure"><Icon name="chevronRight" size={14}/>Related documents <span>{f.related.length}</span></summary>
              <div className="kv" style={{ marginBottom: 12 }}>
                {f.related.map((d) =>
                  d.url ? (
                    <a key={d.url} className="tag" href={d.url} target="_blank" rel="noreferrer">
                      {d.title} ↗
                    </a>
                  ) : (
                    <button type="button" key={d.path} className="link-quiet" title={d.path} onClick={() => d.path && openDoc(d.path)}>
                      {d.title} ↗
                    </button>
                  ),
                )}
              </div>
            </details>
          )}

          {(!!f.dependsOn.length || !!candidates.length) && <details className="feature-schedule">
            <summary className="feature-disclosure"><Icon name="chevronRight" size={14}/>Dependencies
              <span>{f.dependsOn.length ? f.dependsOn.map(d=>byId.get(d.id)?.key ?? d.id).join(', ') : 'None'}</span>
            </summary>
            <div className="kv">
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
            {!!candidates.length && <select className="field small" aria-label="Add dependency" value="" onChange={(e) => e.target.value && update({ dependsOn: [...(entry.dependsOn ?? []), e.target.value] })}>
              <option value="">Add dependency…</option>
              {candidates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.key} · {g.title}
                </option>
              ))}
            </select>}
            </div>
          </details>}

          <TicketMap scope={project.name + ' · ' + f.title} tickets={f.tickets} counted={progress.counted} label="Ticket order"
            recommendation={f.recommended?.length ? `The ledger recommends ${f.recommended.join(' → ')}` : undefined} />

          <details className="feature-schedule">
            <summary className="feature-disclosure"><Icon name="chevronRight" size={14}/>{f.note || note ? 'Your note' : 'Add a note'}
              {note !== (f.note ?? '') && <span className="warn-text">Unsaved</span>}
            </summary>
          <textarea className="field" aria-label="Your note" rows={3} style={{ width: '100%' }} value={note} placeholder="Scope, owner, anything to remember…" onChange={(e) => setNote(e.target.value)} />
          <button className="btn small" style={{ marginTop: 6 }} disabled={note === (f.note ?? '')} onClick={() => update({ note })}>
            Save note
          </button>
          </details>
        </div>
      </dialog>
  );
}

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
    </li>
  );
}

function WhatsLeft({ f, setTarget }: { f: FeatureView; setTarget: (target?: string) => void }) {
  const fc = f.forecast;
  const trend = trendOf(fc);
  const half = fc ? Math.floor(fc.days / 2) : 0;
  const sev = Object.entries(f.followUps?.bySeverity ?? {}).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  return (
    <ul className="left-list">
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
      {f.health && f.target && f.health.why !== f.forecastWhy && <li className={f.health.state === 'on' || f.health.state === 'unknown' ? undefined : 'warn-text'}>{f.health.why}</li>}
      {f.followUps && f.followUps.open > 0 && (
        <li>
          <b>
            {f.followUps.open} open follow-up{f.followUps.open === 1 ? '' : 's'}
          </b>{' '}
          {sev.length > 0 && <>({sev.map(([k, n]) => `${n} ${k}`).join(' · ')}) </>}outside this estimate.
        </li>
      )}
    </ul>
  );
}
