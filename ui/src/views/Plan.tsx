// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { trackerRoute } from '../../../src/core/repository-choice';
import { IntegrationDesk } from './IntegrationDesk';
import { LandingPlan } from './LandingPlan';
import { useViewSection } from './ViewHelp';
import { CopyImage } from './CopyImage';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type BranchCi, type FeatureView, type Lane, type MergeItem, type Pace, type PlanFile, type Project, type WorkView } from '../api';
import { externalDependency, groupWork } from '../../../src/core/work/groups';
import { populationPace, forecastPopulation } from '../../../src/core/work/population';
import { forecastDays, type HealthState } from '../../../src/core/work/forecast';
import { Spinner, BranchName, Progress, ToolTag, toolColor, toolLabel } from '../bits';
import { ago, dateIn, days, since } from '../format';
import { DepGraph, featureNode } from './DepGraph';
import { BurnUp } from './BurnUp';
import { Throughput } from './Throughput';
import type { Track } from './Work';
import { scopeSummary } from './TrackerFocus';
import { GetStarted, TrackersView } from './Trackers';
import { TrackerTickets } from './TrackerTickets';
import { JiraSprintView, sprintSource } from './JiraSprint';

export const LANE_LABEL: Record<Lane, string> = { now: 'Now', next: 'Next', later: 'Later', parked: 'Parked', done: 'Done' };
const LANE_HINT: Record<Lane, string> = {
  now: 'being worked on',
  next: 'starts when a lane frees up',
  later: 'backlog',
  parked: 'on hold',
  done: 'finished',
};

export function forecastText(f?: { p50: number; p85: number }): string {
  if (!f) return '—';
  if (f.p85 === 0) return 'done';
  const [a, b] = [days(f.p50), days(f.p85)];
  if (a === b) return `~${a}`;
  const [na, ua] = a.split(' ');
  const [nb, ub] = b.split(' ');
  return ua === ub ? `${na}–${nb} ${ub}` : `${a} – ${b}`;
}

/** A Now feature nobody has begun: nothing done or in progress, and no branch. */
export const notStarted = (f: FeatureView) =>
  f.lane === 'now' && f.hasStatus && f.counts.remaining > 0 && f.counts.done === 0 && f.counts.active + f.counts.review === 0 && !f.branches.length;

const HEALTH: Record<HealthState, { label: string; tone: string; icon: string }> = {
  on: { label: 'On track', tone: 'ok', icon: '●' },
  risk: { label: 'At risk', tone: 'warn', icon: '▲' },
  off: { label: 'Off track', tone: 'risk', icon: '■' },
  unknown: { label: 'No pace yet', tone: '', icon: '○' },
};

/** "Nov 30" for a YYYY-MM-DD target, read as a local date. */
export function targetLabel(target: string): string {
  const [y, m, d] = target.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: y === new Date().getFullYear() ? undefined : 'numeric' });
}

/** How likely a feature is to make your target: a shape and a word, never color alone. */
export function HealthPill({ f, short }: { f: FeatureView; short?: boolean }) {
  if (!f.health || !f.target) return null;
  const h = HEALTH[f.health.state];
  const pct = f.health.state !== 'unknown' && f.health.chance !== undefined ? ` ${Math.round(f.health.chance * 100)}%` : '';
  return (
    <span className={`health-pill ${h.tone}`} title={`Target ${targetLabel(f.target)}. ${f.health.why}`}>
      <span aria-hidden>{h.icon}</span>
      {short ? '' : ` ${h.label}${pct}`}
    </span>
  );
}

/** A slow feature may still trail its group's overall historical pace. */
export function slowestFeature(work?: WorkView): FeatureView | undefined {
  const timed = work?.features.filter((f) => (f.lane === 'now' || f.lane === 'next') && f.forecast) ?? [];
  const last = timed.sort((a, b) => b.forecast!.p85 - a.forecast!.p85)[0];
  return last && work?.velocity.forecast && last.forecast!.p85 > work.velocity.forecast.p85 ? last : undefined;
}

export function SlowestNote({ f }: { f: FeatureView }) {
  return (
    <div className="foot warn-text" title={`${f.title} has ${f.counts.remaining} tickets left. At the pace it has kept, it finishes after the rest of the plan unless more effort moves to it.`}>
      {f.key} alone: {forecastText(f.forecast)} at its pace
    </div>
  );
}

/** Whether the pace a forecast replays is holding: the later half of its days against the earlier half. */
export function trendOf(p?: Pace): { icon: string; label: string; tone: 'ok' | 'warn' | '' } | undefined {
  if (!p || p.days < 8 || p.recent + p.before < 4) return;
  if (p.recent === 0) return { icon: '↘', label: 'Stopped', tone: 'warn' };
  const r = p.recent / Math.max(p.before, 1);
  if (r >= 1.3) return { icon: '↗', label: 'Speeding up', tone: 'ok' };
  if (r <= 0.7) return { icon: '↘', label: 'Slowing', tone: 'warn' };
  return { icon: '→', label: 'Steady', tone: '' };
}

export function Trend({ p }: { p?: Pace }) {
  const t = trendOf(p);
  if (!t || !p) return null;
  return (
    <span className={`trend ${t.tone}`} title={`${t.label}: ${p.recent} done in the last ${Math.floor(p.days / 2)} days, ${p.before} in the ${Math.floor(p.days / 2)} before`}>
      {t.icon}
    </span>
  );
}

/** What a forecast is based on, in a sentence. */
export function forecastBasis(f: Pace): string {
  return `Replays ${f.days} full days of this work (${f.done} tickets done) 2,000 times${(f.capacityGroups ?? 1) > 1 ? ', keeping each team’s capacity separate' : ''}. Half the replays finish by the first date, 85% by the second. Assumes fixed scope and unchanged pace; blockers, holidays and new scope can delay it.`;
}

/** Why a feature with work left has no date. */
export const NO_ESTIMATE = 'No reliable completion range yet. Check scope, completion history and source warnings.';

function VelocityStrip({ work, projectName }: { work: WorkView; projectName: string }) {
  const v = work.velocity;
  const planned = work.features.some((f) => f.hasStatus);
  const slowest = slowestFeature(work);
  const partial = !!work.progress.incomplete;
  return (
    <>
      <div className="kpis">
        <div className="kpi">
          <div className="label">Tickets done · 7 days</div>
          <div className="value">{partial ? '—' : v.done7}</div>
          <div className="foot">{partial ? 'Source refresh incomplete' : v.estimates?.complete ? `${v.sp7} estimate units` : 'Estimates incomplete or from different scales'}</div>
        </div>
        <div className="kpi">
          <div className="label">Tickets done · 30 days</div>
          <div className="value">{partial ? '—' : v.done30}</div>
          <div className="foot">
            {partial ? 'Source refresh incomplete' : <>{v.estimates?.complete ? `${v.sp30} estimate units · ` : ''}{(v.done30 / 30).toFixed(1)}/day</>}
          </div>
        </div>
        <div className="kpi">
          <div className="label">Left in Now + Next</div>
          <div className="value">{partial ? '—' : v.remaining.tickets}</div>
          <div className="foot">{partial ? 'Source refresh incomplete' : v.remainingEstimates?.remaining !== undefined ? `${v.remainingEstimates.remaining} estimate units` : 'Estimates incomplete or from different scales'}</div>
        </div>
        <div className="kpi">
          <div className="label">Forecast for Now + Next</div>
          <div className="value" style={{ fontSize: 20 }}>
            {partial ? 'Awaiting refresh' : planned ? forecastText(v.forecast) : 'No plan yet'}
          </div>
          <div className="foot">{partial ? v.forecastWhy : !planned ? 'no tracker has found any tickets' : v.forecast ? `85% of replays by ${dateIn(v.forecast.p85)}` : v.forecastWhy || 'not enough history'}</div>
          {!partial && planned && slowest && <SlowestNote f={slowest} />}
        </div>
      </div>
      {(planned || partial) && (
        <div data-snapshot-root="" className="card" style={{ marginBottom: 18 }}>
          <div className="card-title snapshot-heading">
            <span>Progress <span className="muted">· tickets done against tickets in scope</span></span>
            {!partial && <CopyImage title="Tickets done against tickets in scope" context={projectName} />}
          </div>
          <BurnUp progress={work.progress} />
        </div>
      )}
      {planned && !partial && (
        <div data-snapshot-root="" className="card" style={{ marginBottom: 18 }}>
          <div className="card-title snapshot-heading">
            <span>Tickets done per day <span className="muted">· last 30 days · by tracker completion date or, for repository ledgers, the linked commit date</span></span>
            <CopyImage title="Tickets done per day" context={projectName + ' · Last 30 days'} />
          </div>
          <Throughput days={v.days} values={v.tickets} extra={v.estimates?.complete ? i => v.sp[i] + " estimate units" : undefined} />
        </div>
      )}
    </>
  );
}

function FeatureRow({
  f,
  byId,
  move,
  setLane,
  open,
  source,
  showArea = true,
}: {
  f: FeatureView;
  byId: Map<string, FeatureView>;
  move?: (dir: -1 | 1) => void;
  setLane: (l: Lane) => void;
  open: () => void;
  /** Tracker name, shown only when features come from more than one. */
  source?: string;
  showArea?: boolean;
}) {
  const waits = f.dependsOn.map((d) => byId.get(d.id)).filter((g): g is FeatureView => !!g && g.status !== 'done');
  return (
    <div className="frow" onClick={open}>
      <div className="frow-main">
        <div className="frow-title">
          {!f.custom && f.key !== f.title && <span className="tag base">{f.key}</span>}
          <button type="button" className="t link-quiet" title={f.title} onClick={e => { e.stopPropagation(); open(); }}>
            {f.title}
          </button>
          {source && <span className="tag">{source}</span>}
          {byId.size > 1 && f.wave && (f.lane === 'now' || f.lane === 'next') ? (
            <span className="tag info" title="Features in the same wave can run in parallel">
              wave {f.wave}
            </span>
          ) : null}
        </div>
        <div className="frow-sub">
          {showArea && areaHint(f) && <span className="muted frow-area">{areaHint(f)}</span>}
          {f.counts.total > 0 && <Progress done={f.counts.done} total={f.counts.total - f.counts.dropped} />}
          {f.sp.remaining > 0 && <span className="muted">{f.sp.remaining} estimate units left</span>}
          {f.counts.blocked > 0 && <span className="tag warn">{f.counts.blocked} blocked</span>}
          {notStarted(f) && (
            <span className="tag" title="In Now, but no ticket is done or in progress and no branch is on it">
              not started
            </span>
          )}
          {!f.hasStatus && <span className="tag">Ticket statuses incomplete</span>}
          {f.hasStatus && f.counts.total === 0 && !f.custom && <span className="muted">no tickets yet</span>}
          {waits.length > 0 && (
            <span className="muted" title={f.dependsOn.map((d) => `${byId.get(d.id)?.key} (${d.why})`).join(', ')}>
              after {waits.map((g) => g.key).join(', ')}
            </span>
          )}
        </div>
      </div>
      <div className="frow-side">
        <span className="frow-branches" title={f.branches.join('\n')}>
          {f.tools.map((t) => (
            <span key={t} className="dot" style={{ background: toolColor(t) }} title={toolLabel(t)} />
          ))}
          {f.branches.length ? `${f.branches.length} branch${f.branches.length > 1 ? 'es' : ''}` : <span className="muted">no branch</span>}
        </span>
        <HealthPill f={f} />
        {f.hasStatus && f.counts.total > f.counts.dropped && <span className="frow-fc" title={f.forecast ? `Expected ${dateIn(f.forecast.p50)} – ${dateIn(f.forecast.p85)}. ${forecastBasis(f.forecast)}` : f.forecastWhy || NO_ESTIMATE}>
          {f.counts.remaining ? forecastText(f.forecast) : <span className="muted">{f.scopeComplete === false ? "Partial ticket list" : "Tickets complete"}</span>}
          {f.counts.remaining > 0 && <Trend p={f.forecast} />}
        </span>}
        <span className="frow-ctl" onClick={(e) => e.stopPropagation()}>
          {move && (
            <>
              <button className="btn ghost small" title="Move up" onClick={() => move(-1)}>
                ↑
              </button>
              <button className="btn ghost small" title="Move down" onClick={() => move(1)}>
                ↓
              </button>
            </>
          )}
          <select className="field small" value={f.lane} onChange={(e) => setLane(e.target.value as Lane)} title="Lane">
            {(Object.keys(LANE_LABEL) as Lane[]).map((l) => (
              <option key={l} value={l}>
                {LANE_LABEL[l]}
              </option>
            ))}
          </select>
        </span>
      </div>
    </div>
  );
}

/** A tracker's name for features that come from outside the repo (Jira…); docs are the default and go unlabelled. */
function sourceLabel(work: WorkView): (f: FeatureView) => string | undefined {
  const label = new Map(work.trackers.map((t) => [t.id, t.label]));
  return (f) => (f.tracker === 'docs' || f.tracker === 'plan' ? undefined : label.get(f.tracker));
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The area, unless it only repeats the feature's name (docs/Shipping_Labels → "Shipping Labels"). */
const areaHint = (f: FeatureView) => (f.area && !squash(f.title).includes(squash(f.area)) ? f.area : undefined);


function Areas({ work, byId, openFeature, setLane }: { work: WorkView; byId: Map<string, FeatureView>; openFeature: (id: string) => void; setLane: (f: FeatureView, l: Lane) => void }) {
  const groups = useMemo(() => groupWork(work.features, work.velocity.days, work.generatedAt), [work]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => Object.fromEntries(groups.filter((g) => g.inFlight).map((g) => [g.id, true])));
  const source = sourceLabel(work);
  return (
    <>
      {groups.map((g) => {
        const open = expanded[g.id] ?? false;
        const fc = g.forecast;
        // Unfinished features first, in your order; finished ones last.
        const fs = [...g.features].sort((a, b) => Number(a.lane === 'done') - Number(b.lane === 'done'));
        return (
          <section key={g.id} className="lane-group">
            <button className="lane-group-head area-head" onClick={() => setExpanded({ ...expanded, [g.id]: !open })}>
              <span className="chev">{open ? '▾' : '▸'}</span>
              <span className="area-name">{g.name}</span>
              <span className="pill">{g.features.length}</span>
              {g.inFlight > 0 && <span className="tag info">{g.inFlight} in Now</span>}
              <span className="spacer" />
              {g.total > 0 && <Progress done={g.done} total={g.total} />}
              {g.left > 0 && <span className="muted area-left">{ `${g.left} left${g.estimates.remaining !== undefined ? ` · ${g.estimates.remaining} estimate units` : ''}`}</span>}
              <span className="frow-fc" title={g.forecastWhy || 'Joint replay of each capacity group’s own history. Fixed scope and unchanged pace; dependencies can delay work.'}>
                {g.left ? forecastText(fc) : ''}
              </span>
            </button>
            {open && g.left > 0 && g.forecastWhy && <div className="muted small" style={{ marginBottom: 8 }}>{g.forecastWhy}</div>}
            {open && fs.map((f) => <FeatureRow key={f.id} f={f} byId={byId} setLane={(l) => setLane(f, l)} open={() => openFeature(f.id)} source={source(f)} showArea={false} />)}
          </section>
        );
      })}
    </>
  );
}

type RoadmapMode = 'lanes' | 'areas' | 'graph';
const ROADMAP_HINT: Record<RoadmapMode, string> = {
  lanes: 'Choose a feature to see its branches and dependencies.',
  areas: 'Progress by the source grouping you chose. Multi-group features appear in each group; project totals still count each ticket once.',
  graph: 'Now and Next. Select a feature to explore its prerequisites and the work that depends on it.',
};

function Roadmap({ work, savePlan, openFeature, openBranch, projectName, planningOpen }: { work: WorkView; projectName: string; savePlan: (p: PlanFile) => void; openFeature: (id: string) => void; openBranch: (b: string) => void; planningOpen?: boolean }) {
  const [mode, setMode] = useState<RoadmapMode>('lanes');
  // A folded roadmap stays mounted to preserve edits. Its hidden tabs shouldn't own the help button.
  const sprint = sprintSource(work.trackers);
  const planningActive = planningOpen ?? (mode !== 'lanes');
  const showSprintHelp = sprint && (!work.features.length || !planningActive);
  useViewSection(showSprintHelp ? 'sprint' : work.features.length ? mode : undefined);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ now: true, next: true });
  const source = sourceLabel(work);
  const [newTitle, setNewTitle] = useState('');
  const byId = useMemo(() => new Map(work.features.map((f) => [f.id, f])), [work]);
  const plan = work.plan;

  const setLane = (f: FeatureView, lane: Lane) => savePlan({ ...plan, features: { ...plan.features, [f.id]: { ...plan.features[f.id], lane } } });
  const move = (f: FeatureView, dir: -1 | 1) => {
    const ids = work.features.map((x) => x.id);
    const lane = work.features.filter((x) => x.lane === f.lane).map((x) => x.id);
    const i = lane.indexOf(f.id);
    const j = i + dir;
    if (j < 0 || j >= lane.length) return;
    const a = ids.indexOf(lane[i]);
    const b = ids.indexOf(lane[j]);
    [ids[a], ids[b]] = [ids[b], ids[a]];
    savePlan({ ...plan, order: ids });
  };
  const assign = (branch: string, featureId: string) => {
    if (featureId === '__new') return;
    savePlan({ ...plan, branches: { ...plan.branches, [branch]: featureId } });
  };
  const addFeature = () => {
    const title = newTitle.trim();
    if (!title) return;
    const id = `custom:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    savePlan({ ...plan, custom: [...plan.custom.filter((c) => c.id !== id), { id, title }], features: { ...plan.features, [id]: { lane: 'now' } } });
    setNewTitle('');
  };

  const assignable = work.features.filter(f=>f.lane!=='done');
  const planned = work.features.filter((f) => f.lane === 'now' || f.lane === 'next');
  const nodes = useMemo(() => work.features.map(f => featureNode(f)), [work]);
  return (
    <>
      {work.features.length>0&&<><div className="subbar">
        <div className="seg">
          <button className={mode === 'lanes' ? 'sel' : ''} onClick={() => setMode('lanes')}>
            Lanes
          </button>
          <button className={mode === 'areas' ? 'sel' : ''} onClick={() => setMode('areas')}>
            Areas
          </button>
          <button className={mode === 'graph' ? 'sel' : ''} onClick={() => setMode('graph')}>
            Dependency graph
          </button>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          {ROADMAP_HINT[mode]}
        </span>
      </div>
      {mode === 'graph' ? (
        <DepGraph scope={projectName} nodes={nodes} overviewIds={planned.map(f => f.id)} onClick={openFeature} />
      ) : mode === 'areas' ? (
        <Areas work={work} byId={byId} openFeature={openFeature} setLane={setLane} />
      ) : (
        (Object.keys(LANE_LABEL) as Lane[]).map((lane) => {
          const fs = work.features.filter((f) => f.lane === lane);
          if (!fs.length) return null;
          const open = expanded[lane] ?? false;
          return (
            <section key={lane} className="lane-group">
              <button className="lane-group-head" onClick={() => setExpanded({ ...expanded, [lane]: !open })}>
                <span className="chev">{open ? '▾' : '▸'}</span>
                {LANE_LABEL[lane]}
                {fs.length > 1 && <span className="pill">{fs.length}</span>}
                <span className="muted">{lane === 'now' && sprint ? 'current work' : LANE_HINT[lane]}</span>
              </button>
              {open && fs.map((f) => (
                <FeatureRow key={f.id} f={f} byId={byId} move={lane === 'done' || fs.length < 2 ? undefined : (d) => move(f, d)} setLane={(l) => setLane(f, l)} open={() => openFeature(f.id)} source={source(f)} />
              ))}
            </section>
          );
        })
      )}</>}

      {!!work.features.length && <h3 className="feature-organize">Assign branches to features</h3>}
      <div className="feature-unplanned">
        <div className="unplanned">
          <input aria-label="New feature name" className="field" placeholder="Name a feature…" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addFeature()} />
          <button className="btn small" onClick={addFeature} disabled={!newTitle.trim()}>
            Add feature
          </button>
        </div>
        {!!work.features.length && !work.unplanned.length && <div className="muted">Every open branch belongs to a feature.</div>}
        {!!work.unplanned.length && !assignable.length && <p className="muted">Create a feature to group these branches and track progress.</p>}
        {work.unplanned.slice(0, 40).map((b) => (
          <div key={b} className="unplanned">
            <button className="branch-name link candidate-name" onClick={() => openBranch(b)} title={b}>
              {b}
            </button>
            {assignable.length>0&&<select aria-label={'Assign '+b+' to feature'} className="field small" value="" onChange={(e) => assign(b, e.target.value)}>
              <option value="">Add to feature…</option>
              {assignable.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.key} · {f.title}
                  </option>
                ))}
            </select>}
          </div>
        ))}
        {work.unplanned.length > 40 && <div className="muted">+{work.unplanned.length - 40} more</div>}

      </div>
    </>
  );
}

const short = (label?: string) => (label ?? 'CI').replace(/ Actions$/, '');
const few = (xs: string[]) => xs.slice(0, 8).join('\n') + (xs.length > 8 ? `\n+${xs.length - 8} more` : '');

/** One chip per CI the branch's remotes have: passing, running, or what fails and whether base fails it too. */
function CiChips({ rows }: { rows?: BranchCi[] }) {
  if (!rows) return null;
  return (
    <>
      {rows.filter((c) => !c.error).map((c) => {
        const name = short(c.label);
        const older = c.stale ? ' (older commit)' : '';
        if (c.verdict === 'passing') return <span key={c.label} className="tag ok" title={`Pipeline passed${older}`}>✓ {name}{older}</span>;
        if (c.verdict === 'running') return <span key={c.label} className="tag info">{name} running{older}</span>;
        if (c.verdict === 'failing') {
          if (c.comparisonIssue) return <span key={c.label} className="tag risk" title={c.comparisonIssue}>{name} failed · Base comparison unavailable{older}</span>;
          if (!c.newHere.length && c.sameAsBase.length)
            return <span key={c.label} className="tag" title={`Fails the same ${c.unit} as base:\n${few(c.sameAsBase)}`}>✕ {name}: same as base{older}</span>;
          return (
            <span key={c.label} className="tag risk" title={`New on this branch:\n${few(c.newHere)}${c.sameAsBase.length ? `\n\nAlso failing on base:\n${few(c.sameAsBase)}` : ''}`}>
              ✕ {name}: {c.newHere.length || ''} {c.newHere.length ? `new failing ${c.unit === 'tests' ? 'test' : 'job'}${c.newHere.length === 1 ? '' : 's'}` : 'failing'}
              {c.sameAsBase.length ? ` (+${c.sameAsBase.length} as base)` : ''}
              {older}
            </span>
          );
        }
        if (!c.pushed) return <span key={c.label} className="tag" title="The remote doesn’t have this branch’s latest commit, so CI hasn’t seen it">not pushed</span>;
        return <span key={c.label} className="muted">no {name} run</span>;
      })}
    </>
  );
}

function MergeRow({ m, i, byId, openBranch, track, ci, base }: { m: MergeItem; i?: number; byId: Map<string, FeatureView>; openBranch: (b: string) => void; track?: Track; ci?: BranchCi[]; base: string }) {
  const feature = m.feature && byId.get(m.feature);
  const c = m.check;
  const issue = c?.base.length ? 'Conflicts with ' + base : c?.inOrder?.length ? 'Conflict in this order'
    : c?.pairs.length ? 'Conflicts with ' + c.pairs[0].branch : undefined;
  const reason = m.reasons[0] ?? (m.after.length ? 'Depends on ' + m.after.join(', ') :
    i !== undefined ? 'No known prerequisites' : track ? 'Check whether this work is still needed' :
    m.state === 'working' ? 'Wait for the active thread to finish' : 'Check recent edits before including this branch');
  return <div className="candidate-row">
    {i !== undefined && <span className="num">{i+1}</span>}
    <div>
      <button className="candidate-name" onClick={()=>openBranch(m.branch)}><BranchName name={m.branch}/></button>
      {feature && <span> · {feature.key}</span>}
      <small>{reason}</small>
      {m.reasons.length>1 && <details><summary>More reasons ({m.reasons.length-1})</summary>
        {m.reasons.slice(1).map((r,j)=><p key={j}>{r}</p>)}</details>}
    </div>
    <div>
      <span className={issue?'branch-issues':'muted'}>{issue || (c ? 'Clean against ' + base : 'Target check unavailable')}</span>
      <small>{m.ahead ?? '—'} ahead · {m.behind ?? '—'} behind · {since(m.lastActivityAt)}</small>
      <CiChips rows={ci}/>
    </div>
    {track && <button className="btn ghost small" title="Stop tracking until new activity. Git stays unchanged." onClick={()=>track({branches:[m.branch],closed:true})}>Hide</button>}
  </div>;
}

function IntegrationBuild({ plan }: { plan: NonNullable<WorkView['merge']['integration']> }) {
  const [copied, setCopied] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plan.commands);
      setCopied('Copied. Paste in a terminal to build it.');
    } catch {
      setCopied('Couldn’t reach the clipboard; select the commands and copy them.');
    }
  };
  return (
    <div className="card integ">
      <div className="integ-head">
        <div>
          <div className="card-title" style={{ marginBottom: 2 }}>
            Integration build
          </div>
          <div className="muted" style={{ fontSize: 12 }}>
            {plan.clean.length} of {plan.clean.length + plan.conflicted.length + plan.carried.length + (plan.unchecked?.length ?? 0)} merge cleanly one after another in this order
            {!!plan.unchecked?.length && ` · ${plan.unchecked.length} unchecked`}
            {plan.carried.length ? `; ${plan.carried.length} come${plan.carried.length === 1 ? 's' : ''} in with a branch built on top of it` : ''}
            {plan.conflicted.length ? `; ${plan.conflicted.length} conflict${plan.conflicted.length === 1 ? 's' : ''} and ${plan.conflicted.length === 1 ? 'is' : 'are'} left out` : ''}. Checked in memory; nothing was merged.
          </div>
        </div>
        <span className="spacer" />
        {copied && <span className="muted" style={{ fontSize: 12 }}>{copied}</span>}
        <button className="btn small" onClick={copy}>
          Copy commands
        </button>
      </div>
      <pre className="integ-cmds">{plan.commands}</pre>
    </div>
  );
}

function MergeOrder({ project, work, openBranch, track }: { project: Project; work: WorkView; openBranch: (b: string) => void; track: Track }) {
  const byId = useMemo(() => new Map(work.features.map((f) => [f.id, f])), [work]);
  const { ready, inProgress, stalled, integration } = work.merge;
  const [ci, setCi] = useState<Map<string, BranchCi[]>>();
  const names = [...ready, ...inProgress].map((m) => m.branch).join('\n');
  useEffect(() => {
    setCi(undefined);
    if (!project.commonDir || !names) return;
    let live = true;
    api.branchCi(project.id).then(
      (rows) => {
        if (!live) return;
        const by = new Map<string, BranchCi[]>();
        for (const r of rows) by.set(r.branch, [...(by.get(r.branch) ?? []), r]);
        setCi(by);
      },
      () => live && setCi(new Map()),
    );
    return () => {
      live = false;
    };
  }, [project.id, project.commonDir, project.baseBranch, work.generatedAt, names]);
  const base = project.baseBranch || 'base';
  const ciRows = ci ? [...ci.values()].flat() : [];
  const unconnected = [...new Set(ciRows.filter((r) => r.error).map((r) => short(r.label)))];
  return (
    <>
      {unconnected.length > 0 && <p className="muted">Some pipeline checks are unavailable. Review {unconnected.join(' and ')} access in Health.</p>}
      {ready.length > 0 && <section className="local-candidates">
        <h4>Candidate order for {base}</h4>
        <p>Prerequisites come first, followed by target compatibility and feature priority. Save and check your selection above to verify it together.</p>
        {ready.map((m, i) => <MergeRow key={m.branch} m={m} i={i} byId={byId} openBranch={openBranch} ci={ci?.get(m.branch)} base={base} />)}
        {integration && ready.length > 1 && <details><summary>Local trial commands</summary><IntegrationBuild plan={integration}/></details>}
      </section>}
      {!!inProgress.length && <details className="local-candidates">
        <summary>Active or recently changed ({inProgress.length})</summary>
        <p>These branches are outside the suggested order. Review ongoing work before adding one to your plan.</p>
        {inProgress.map(m=><MergeRow key={m.branch} m={m} byId={byId} openBranch={openBranch} ci={ci?.get(m.branch)} base={base}/>)}
      </details>}
      {!!stalled.length && <details className="local-candidates">
        <summary>Inactive branches ({stalled.length})</summary>
        <p>Hide a branch until new activity. Restore it under Branches → Hidden or unavailable.</p>
        {stalled.map(m=><MergeRow key={m.branch} m={m} byId={byId} openBranch={openBranch} track={track} base={base}/>)}
      </details>}
    </>
  );
}

function Forecaster({ work }: { work: WorkView }) {
  const v = work.velocity;
  const candidates = work.features.filter((f) => f.counts.remaining > 0 && f.hasStatus && f.lane !== 'done');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(candidates.filter((f) => f.lane === 'now' || f.lane === 'next').map((f) => f.id)));
  const [custom, setCustom] = useState('');
  const pace = populationPace(candidates.filter((f) => picked.has(f.id)), v.days, work.generatedAt);
  const fromFeatures = pace.population.counts.remaining;
  const severalTeams = (pace.cohorts?.length ?? 0) > 1;
  const blocker = externalDependency(work.features, picked);
  const why = blocker ? `Depends on ${blocker.key || blocker.title}, which is outside the selected scope. Throughput alone cannot give a start date.` : pace.reason;
  const n = custom.trim() && !severalTeams ? Math.max(0, Number(custom) || 0) : fromFeatures;
  const fc = why ? undefined : custom.trim() && !severalTeams ? forecastDays(n, pace.samples) : forecastPopulation(pace);
  const commitTotals = Object.entries(v.commits).map(([t, xs]) => [t, xs.reduce((a, b) => a + b, 0)] as const).sort((a, b) => b[1] - a[1]);
  const totalCommits = commitTotals.reduce((a, [, c]) => a + c, 0);
  return (
    <div className="fc-grid">
      <div className="card">
        <div className="card-title">How long will it take?</div>
        <div className="fc-input">
          <input className="field" style={{ width: 120 }} placeholder={String(fromFeatures)} disabled={severalTeams} title={severalTeams ? 'Choose features below so each team keeps its own remaining workload.' : undefined} value={severalTeams ? '' : custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9]/g, ''))} />
          <span className="muted">tickets {custom.trim() ? '(typed)' : '(from the features ticked below)'}</span>
        </div>
        <div className="fc-answer">
          <div>
            <div className="muted">Half the replays finish by</div>
            <div className="big">{fc ? (fc.p50 ? dateIn(fc.p50) : 'now') : '—'}</div>
            <div className="muted">{fc ? days(fc.p50) : ''}</div>
          </div>
          <div>
            <div className="muted">85% of replays finish by</div>
            <div className="big">{fc ? (fc.p85 ? dateIn(fc.p85) : 'now') : '—'}</div>
            <div className="muted">{fc ? days(fc.p85) : ''}</div>
          </div>
        </div>
        <div className="help">
          {why || `Replays ${pace.days} full days of the selected work (${pace.completed} completions), 2,000 times. ${severalTeams ? 'Each team keeps its own workload and daily capacity; a single typed total cannot safely redistribute work between teams.' : 'A typed total assumes the same mix of work as this selected scope.'}`}
          {' '}Assumes fixed scope and unchanged pace. Dependencies, holidays and new scope are not scheduled by this replay.

        </div>
        <div className="fc-list">
          {candidates.map((f) => (
            <label key={f.id} className="check">
              <input
                type="checkbox"
                checked={picked.has(f.id)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(f.id);
                  else next.delete(f.id);
                  setPicked(next);
                  setCustom('');
                }}
              />
              <span className="tag base">{f.key}</span> {f.title} <span className="muted">· {f.counts.remaining} left · {LANE_LABEL[f.lane]}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="card">
        <div className="card-title">Commits by agent · 30 days</div>
        {commitTotals.map(([t, c]) => (
          <div key={t} className="share">
            <span className="share-label">
              {t === 'other' ? (
                <span className="tag" title="No Co-Authored-By trailer: usually Codex or commits you made yourself">
                  No agent trailer
                </span>
              ) : (
                <ToolTag tool={t} />
              )}
            </span>
            <span className="share-bar">
              <span style={{ width: `${(c / Math.max(1, totalCommits)) * 100}%`, background: t === 'other' ? 'var(--ink-3)' : toolColor(t) }} />
            </span>
            <span className="num">{c}</span>
          </div>
        ))}
        <div className="help">Read from each commit’s Co-Authored-By trailer on {work.features.length ? 'base and open branches' : 'base'}.</div>
      </div>
    </div>
  );
}

export type PlanMode = 'roadmap' | 'merge' | 'forecast' | 'trackers';
interface PlanProps {
  setupTracker?: string;
  project: Project;
  work?: WorkView;
  savePlan: (p: PlanFile) => void;
  setWork: (w: WorkView) => void;
  openFeature: (id: string) => void;
  openBranch: (b: string) => void;
  track: Track;
  explore?: () => void;
  askLanding?: (brief:import('./LandingPlan').PlanContext)=>void;
  openThread?: (id:string)=>void;
  mode:PlanMode;
  setMode:(mode:PlanMode)=>void;
  failed:boolean;
  retry:()=>void;
}

export function PlanView(props:PlanProps) {
  const {project,work,setMode,failed,retry,askLanding,openThread,openBranch,track}=props;
  const [showCandidates, setShowCandidates] = useState(false);
  const mode=!project.commonDir && props.mode==='merge'?'roadmap':props.mode;
  useViewSection(mode === 'roadmap' ? undefined : mode);
  const tips = new Map(project.branches.filter(b=>b.exists).map(b=>[b.name,b.head]));
  const candidates = work ? [...work.merge.ready,...work.merge.inProgress,...work.merge.stalled] : [];
  const current = !failed && !!work?.comparison?.head && work.comparison.branch===project.baseBranch &&
    work.comparison.head===tips.get(project.baseBranch) && candidates.every(m=>m.head && m.head===tips.get(m.branch));
  const failing=work?.trackers.filter(t=>t.enabled&&(t.error||t.complete===false))??[];
  return <>
      <div className="plan-nav">
        <div className="project-switch">
          <button aria-pressed={mode==='roadmap'} className={mode === 'roadmap' ? 'sel' : ''} onClick={() => setMode('roadmap')}>
            {work && sprintSource(work.trackers) ? 'Sprint' : 'Features'}
          </button>
          {project.commonDir && <button aria-pressed={mode==='merge'} className={mode === 'merge' ? 'sel' : ''} onClick={() => setMode('merge')}>
            Merge order
          </button>}
          <button aria-pressed={mode==='forecast'} className={mode === 'forecast' ? 'sel' : ''} onClick={() => setMode('forecast')}>
            Forecast
          </button>
          <button aria-pressed={mode==='trackers'} className={mode === 'trackers' ? 'sel' : ''} onClick={() => setMode('trackers')}>
            Trackers {failing.length > 0 && <span className="n warn">!</span>}
          </button>
        </div>
        <span className="spacer" />
      </div>
    {failed && <div className="read-retry" role="status">
      <span>Tracker history couldn’t refresh. {mode==='merge'?'Local checks are available. Dependency suggestions may be incomplete.':work?'Showing the last available results.':project.commonDir?'Try again or open Merge order for local checks.':'Retry when the source is available.'}</span>
      <button className="btn small" onClick={retry}>Retry trackers</button>
    </div>}
    {mode==='merge' ? <>
      {project.commonDir && <IntegrationDesk key={project.id} project={project}/>}
      {askLanding && openThread && <LandingPlan key={project.id} project={project} suggested={current && work ? work.merge.ready.map(r=>r.branch) : []} ask={askLanding} openThread={openThread} openBranch={openBranch}/>}
      {current && work && !!candidates.length && <details className="landing-suggestions" open={showCandidates} onToggle={e=>setShowCandidates(e.currentTarget.open)}>
        <summary>Local candidates · {work.merge.ready.length ? work.merge.ready.length+' suggested' : 'No idle branches to suggest'}</summary>
        {showCandidates && <MergeOrder project={project} work={work} openBranch={openBranch} track={track}/>}
      </details>}
      {!failed && work && !current && !!candidates.length && <p className="muted">Local suggestions need a new comparison. <button className="link-quiet" onClick={retry}>Refresh</button></p>}
    </> : work ? <PlanReports {...props} mode={mode} work={work}/> : !failed && <div className="empty" role="status"><Spinner/> Reading trackers and history…</div>}
  </>;
}

function PlanReports({project,work,setupTracker,failed,savePlan,setWork,openFeature,openBranch,track,explore,mode,setMode}:PlanProps & {work:WorkView}) {
  const [planningOpen, setPlanningOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string>();
  const receive = useRef(setWork);
  receive.current = setWork;
  const generation = useRef(0);
  const refreshing = useRef(false);
  const refreshQueued = useRef<boolean|string>(false);
  const on = work.trackers.filter((t) => t.enabled);
  const remote = on.filter((t) => ['jira', 'linear', 'github', 'gitlab'].includes(t.id));
  const failing = on.filter((t) => t.error || t.complete === false);
  const trigger = useRef<(force: boolean|string) => void>(() => {});
  // A saved filter change can keep the same number of sources. Discard reads of the prior scope.
  const scopeKey = JSON.stringify(on.map(t => [t.id, t.config, t.gitlab, t.github, t.connectionVersion]));
  useEffect(() => {
    const run = ++generation.current;
    refreshing.current = false;
    refreshQueued.current = false;
    setSyncing(false);
    function load(force: boolean|string) {
      if (refreshing.current) {
        if (force) { refreshQueued.current = force; setSyncing(true); }
        return;
      }
      refreshing.current = true;
      if (force) setSyncing(true);
      api.work(project.id, force, remote.find(t=>t.id===force)?.connectionVersion).then((next) => {
        if (generation.current !== run) return;
        receive.current(next);
        setSyncError(undefined);
      }, (e) => {
        if (generation.current === run) setSyncError((e as Error).message);
      }).finally(() => {
        if (generation.current !== run) return;
        refreshing.current = false;
        if (refreshQueued.current) {
          const queued = refreshQueued.current;
          refreshQueued.current = false;
          load(queued);
          return;
        }
        setSyncing(false);
      });
    }
    trigger.current = load;
    const timer = remote.length ? setInterval(() => { if (document.visibilityState === 'visible') load(false); }, 60_000) : undefined;
    return () => { generation.current++; clearInterval(timer); };
  }, [project.id, remote.length, scopeKey]);
  // A tracker that is on but found nothing (the ledger default, in most repositories) is noise here.
  const found = on.filter((t) => t.features > 0);
  // Keep the local ticket history accessible even after a tracker has been disconnected.
  const ticketActivity=<div className="tw-plan-tickets"><TrackerTickets key={project.id} projectId={project.id} projectName={project.name} work={work} refresh={() => trigger.current(true)} /></div>;
  const sprint = mode === 'roadmap' ? sprintSource(on) : undefined;
  const otherSources = on.filter(t => t !== sprint && (t.features || remote.includes(t) || t.error || t.complete === false));
  const otherRemote = remote.filter(t => t !== sprint);
  const manual = otherRemote.filter(t => t.gitlab?.via === 'claude' || t.github?.via === 'claude' || t.github?.via === 'codex');
  const onlyManual = manual.length === 1 && remote.length === 1 ? manual[0] : undefined;
  const onlySprint = sprint && !otherSources.length && !work.features.some(f => f.tracker !== 'jira' && f.tracker !== 'plan');
  const roadmap = mode === 'roadmap' && <Roadmap projectName={project.name} work={work} savePlan={savePlan} openFeature={openFeature} openBranch={openBranch}
    planningOpen={onlySprint ? planningOpen : undefined} />;
  const completeReads = otherRemote.map((t) => t.lastCompleteAt ?? (t.complete !== false && !t.error ? t.fetchedAt : undefined));
  const lastRead = completeReads.length && completeReads.every((at): at is number => !!at) ? Math.min(...completeReads) : undefined;
  return (
    <>
      {sprint && <JiraSprintView key={project.id + scopeKey} source={sprint} features={work.features}
        projectId={project.id} readIssue={api.jiraIssueDetail} openBranch={openBranch}
        refresh={() => trigger.current(true)} syncing={syncing} failed={failed || !!syncError}
        setup={() => setMode('trackers')} openFeature={openFeature}/>}
      {mode!=='trackers' && (!sprint || otherSources.length > 0) && (mode!=='roadmap'||found.length>0||remote.length>0||failing.length>0||syncError)&&<div className="tw-source-summary">
        <div>
          <strong>{sprint ? 'Other work sources' : 'Work sources'}</strong>
          <p className="muted">
            {found.length || remote.length ? otherSources.map(t =>
              [t.label, trackerRoute(t), scopeSummary(t),
                t.error && !t.fetchedAt ? 'Read unavailable' : t.complete === false && !t.tickets ? 'Count unavailable' : `${t.tickets} ticket${t.tickets === 1 ? '' : 's'}`,
                manual.includes(t) && !onlyManual && 'Refresh in Trackers'].filter(Boolean).join(' · ')).join('  /  ') : 'Add a tracker or repository ledger'}
            {lastRead && <> · {otherRemote.length > 1 ? 'Oldest complete read' : 'Last complete read'} <time dateTime={new Date(lastRead).toISOString()} title={new Date(lastRead).toLocaleString()}>{Date.now() - lastRead < 60_000 ? 'just now' : `${ago(lastRead)} ago`}</time></>}
          </p>
          {(failing.length > 0 || syncError) && <p className="warn-text" role="status">{syncError || `${failing.map((t) => t.label).join(', ')} has incomplete or stale data. See Trackers for details.`}</p>}
        </div>
        {(!sprint || otherRemote.length>0) && <button className="btn small ghost" onClick={() => setMode('trackers')}>{remote.length ? 'Manage trackers' : found.length ? 'Edit scope' : 'Set up tracker'}</button>}
        {!sprint && (onlyManual || remote.length > manual.length) && <button className="btn small" disabled={syncing}
          onClick={() => trigger.current(onlyManual?.id || true)}>{syncing ? 'Refreshing…' : onlyManual ? 'Read with ' + trackerRoute(onlyManual) : manual.length ? 'Refresh automatic sources' : 'Refresh trackers'}</button>}
      </div>}
      {mode==='forecast' && (found.length>0 || work.features.length>0) && <VelocityStrip projectName={project.name} work={work} />}
      {mode === 'roadmap' && !work.features.length && !remote.length && <GetStarted project={project} work={work} setWork={setWork} setup={() => setMode('trackers')} explore={explore} />}
      {mode==='roadmap' && (remote.length>0 || found.length>0) && ticketActivity}
      {onlySprint ? <details className="jsprint-plan" open={planningOpen} onToggle={e => setPlanningOpen(e.currentTarget.open)}>
        <summary>Planning lanes and dependencies</summary>{roadmap}
      </details> : roadmap}
      {mode==='roadmap' && !remote.length && !found.length && ticketActivity}
      {mode === 'forecast' && <Forecaster work={work} />}
      {mode === 'trackers' && <TrackersView setupTracker={setupTracker} project={project} work={work} setWork={setWork} showSprint={()=>setMode('roadmap')} />}
    </>
  );
}
