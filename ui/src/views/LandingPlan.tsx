// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { MergePlanContext, MergeReviewAction } from './MergeReview';
import { preferredRepository, connectionLabels, repositoryLabel } from '../../../src/core/repository-choice';
import { useContext, useEffect, useRef, useState } from 'react';
import { api, subscribe, type Project } from '../api';
import type { LandingPolicy } from '../../../src/core/landing/plan';
import type { LandingAction, LandingView } from '../../../src/core/landing/store';
import { IntegrationRequests } from './IntegrationDesk';
import { CombinedChecks } from './CombinedChecks';
import { Icon } from '../icons';
import { RepositoryEditor, type RequestAccess } from './HealthSources';
import type { Access } from '../../../src/core/health/routes';
import './landing-plan.css';

import type { Discovery } from '../../../src/core/landing/requests';
import { LandingSteps, rehearsalLabels } from './LandingSteps';
import {
  requestedOrder,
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

export function initialComparison(view: LandingView): LandingPolicy {
  if (view.revision || view.policy.forge) return view.policy;
  const selected = preferredRepository(view.targets, url => view.sources?.[url]);
  return selected ? {...view.policy, forge:selected, waitForCI:true, watch:false} : view.policy;
}

const matches = {
  unverified: 'Verify source in GitLab',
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
  source,
  managing,
  initial,
  onFailure,
  onFind,
  add,
}: {
  source?: Access;
  managing: boolean;
  initial?: Discovery;
  onFailure: () => void;
  onFind: () => void;
  project: Project;
  revision: number;
  draft: LandingPolicy;
  add: (branches: string[]) => void;
}) {
  const [result, show] = useState<Discovery | undefined>(initial);
  useEffect(() => {
    if (initial) {
      show(initial);
      report('');
      filterRemote(false);
    }
  }, [initial]);
  const [onlyRemote, filterRemote] = useState(false);
  const remoteRows = result?.rows.filter(r => r.match === 'missing') ?? [];
  const [error, report] = useState('');
  const [loading, start] = useState(false);
  const candidates = [...new Set(result?.rows.filter(r=>r.match==='exact' && !r.draft &&
    r.branch!==project.baseBranch && r.branch!==draft.production && !draft.order.includes(r.branch)).map(r=>r.branch))];
  const remaining = 16-draft.order.length;
  async function find() {
    onFind();
    start(true);
    filterRemote(false);
    report('');
    show(undefined);
    try {
      const response = await api.landing(project.id, {
        action: 'discover',
        revision,
        base: project.baseBranch,
        forge: draft.forge,
        sourceId: source?.id,
      });
      if (response.discovery?.base !== project.baseBranch || response.discovery.forge !== draft.forge)
        throw Error('The target changed. Find merge requests again.');
      show(response.discovery);
    } catch (e) {
      report((e as Error).message);
      onFailure();
    } finally {
      start(false);
    }
  }
  if (managing) return null;
  return (
    <div className="landing-find">
      {!error && <div>
        <button type="button" className="btn small" onClick={() => void find()} disabled={loading}>
          {loading ? 'Checking GitLab…' : result ? 'Refresh open MRs' : 'Find open MRs'}
        </button>
        {!onlyRemote && candidates.length>1 && remaining>0 && <button type="button" className="btn small" onClick={()=>add(candidates.slice(0,remaining))}>
          Add {candidates.length>remaining?'first '+remaining:candidates.length} matching MRs
        </button>}
        <small>{source?.via === 'claude' ? 'Read-only · Checks may use several Claude turns' : 'Read-only'}</small>
      </div>}
      {error && <div role="alert" className="landing-mr-error">
        <span>{error}</span>
        <button type="button" className="btn small ghost" onClick={() => void find()} disabled={loading}>
          Retry with {connectionLabels[source?.via ?? 'direct']}
        </button>
        <a href={draft.forge + '/-/merge_requests?state=opened&target_branch=' + encodeURIComponent(project.baseBranch)}
          target="_blank" rel="noreferrer">View MRs in GitLab <Icon name="arrowUpRight" size={12}/></a>
      </div>}
      {result && (
        <>
          <details open>
            <summary>
              {result.rows.length
                ? result.rows.length + ' open · Add only the branches you want to track.'
                : result.limited ? '' : 'No open MRs for this target.'}{' '}
              {result.limited && 'Partial list. Check GitLab for other MRs.'}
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
                    : r.branch===project.baseBranch ? 'Target branch' : r.branch === draft.production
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
                        onClick={() => add([r.branch])}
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

export function PlanEditor({
  project,
  view,
  suggested,
  save,
  cancel,
  busy,
  reload,
}: {
  reload: () => void;
  project: Project;
  view: LandingView;
  suggested: string[];
  save: (policy: LandingPolicy) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const id = draftId(project, view);
  const [draft, setDraft] = useState<LandingPolicy>(() => drafts.get(id) ?? initialComparison(view));
  const [manage, setManage] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState('');
  const [verified, setVerified] = useState<RequestAccess>();
  const [failedSource, setFailedSource] = useState('');
  const [localSelected, setLocalSelected] = useState(false);
  const source = view.sources?.[draft.forge];
  const remote = draft.forge || (view.targets.length === 1 ? view.targets[0] : '');
  const offline = source?.via === 'local';
  const lookupKey = JSON.stringify([project.id, draft.forge, project.baseBranch, source?.id, view.sourceVersion]);
  const suggest = !!(view.sources?.[remote]?.implicit && (draft.forge || (!localSelected && !view.revision))) ||
    failedSource === lookupKey;
  const initial = verified && verified.sourceId === source?.id && verified.sourceVersion === view.sourceVersion &&
    verified.discovery?.base === project.baseBranch && verified.discovery?.forge === draft.forge ? verified.discovery :
    view.discovery?.base === project.baseBranch && view.discovery.forge === draft.forge ? view.discovery : undefined;
  // Verification may finish after the editor mounts. Never replace a local-only choice or a user draft.
  useEffect(()=>{
    if (localSelected || draft.forge || view.revision || drafts.has(id)) return;
    const next = initialComparison(view);
    if (next.forge) setDraft(next);
  },[id,view,localSelected,draft.forge]);
  const previousSource = useRef(view.policy.forge === draft.forge ? view.source?.id ?? 'direct' : source?.id);
  useEffect(() => {
    if (source?.id !== previousSource.current && draft.watch) patch({watch:false});
    previousSource.current = source?.id;
  }, [source?.id]);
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
  const [advanced, setAdvanced]=useState(!!(draft.production || draft.goal || draft.environment));
  return (
    <fieldset className="landing-setup" disabled={busy}>
      {changed && (
        <label className="landing-permission">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          Use {project.baseBranch} as the new integration base
        </label>
      )}
      {includesBase && (
        <small role="alert">Remove {project.baseBranch} from the order. A branch cannot land on itself.</small>
      )}
      {(view.targets.length>0 || draft.forge) && <div className="landing-source">
        <label>Compare using
        <select
          className="field"
          value={draft.forge}
          onChange={(e) => {
            setManage(false);
            setVerified(undefined);
            setFailedSource('');
            setConnectionNotice('');
            setLocalSelected(!e.target.value);
            patch({ forge: e.target.value, waitForCI: !!e.target.value, environment: '', watch:false });
          }}
        >
          <option value="">Local branches</option>
          {draft.forge && !view.targets.includes(draft.forge) && <option value={draft.forge} disabled>GitLab project unavailable</option>}
          {view.targets.map((t) => (
            <option key={t} value={t}>
              {t.replace('https://', '')} · {repositoryLabel(view.sources?.[t])}{view.sources?.[t]?.primary && view.targets.length > 1 && ' · Default'}
            </option>
          ))}
        </select>
        </label>
        {remote && view.targets.includes(remote) && <button type="button" className="btn small ghost" aria-expanded={manage} onClick={()=>{setConnectionNotice(''); setManage(!manage);}}>
          {manage ? 'Close' : view.sources?.[remote]?.implicit ? 'GitLab sources' : !draft.forge || offline ? 'GitLab connection' : 'Change source'}
        </button>}
        {(manage || suggest) && remote && view.targets.includes(remote) && <RepositoryEditor key={remote}
          project={project} address={remote.replace('https://','')} suggest={!manage}
          onRequests={result=>{setVerified(result); setFailedSource(''); setConnectionNotice('');}}
          close={()=>setManage(false)} changed={via=>{
            if (via && via !== 'local' && !draft.forge) patch({forge:remote,waitForCI:true,watch:false});
            reload();
          }} notify={()=>setConnectionNotice('Project access verified. Find open MRs again.')}/>}
      </div>}
      {connectionNotice && !offline && <small role="status">{connectionNotice}</small>}
      {offline && <small role="status">Remote checks are off. Choose Local branches or connect GitLab.</small>}
      {draft.forge && !offline && !source?.implicit && view.targets.includes(draft.forge) && (
        <FindRequests
          key={lookupKey}
          managing={manage}
          initial={initial}
          onFailure={()=>setFailedSource(lookupKey)}
          onFind={()=>{setConnectionNotice(''); setFailedSource(''); setVerified(undefined);}}
          source={source}
          project={project}
          revision={view.revision}
          draft={draft}
          add={(branches) => {
            const sorted=[...suggested.filter(b=>branches.includes(b)),...branches.filter(b=>!suggested.includes(b))];
            patch({ order: [...new Set([...draft.order, ...sorted])].slice(0,16) });
          }}
        />
      )}
      <div>
        <strong>Order to test</strong>
        <small className="landing-caption">{draft.order.length ? 'First to last · ' + draft.order.length + ' of 16 branches' : 'Add branches in the order you expect to merge them.'}</small>
        <ol className="landing-order">
          {draft.order.map((b, i) => {
            const tip = project.branches.find(t=>t.name===b);
            const conflicts = project.signals.flatMap(({overlap:o})=>{
              if (o?.merge!=='conflict') return [];
              const [mine,peer] = o.a.branch === b ? [o.a,o.b] : [o.b,o.a];
              if (mine.branch !== b || !mine.head || !peer.head || mine.head!==tip?.head ||
                !project.branches.some(t=>t.name===peer.branch && t.head===peer.head)) return [];
              return draft.order.slice(0,i).includes(peer.branch) ? [peer.branch] : [];
            });
            return <li key={b}>
              <span>{b}
                {!!conflicts.length && <small className="branch-issues">Pair conflict with {conflicts.join(', ')}. Check this order to review the files.</small>}
                {!tip?.head && <small>Local revision unavailable</small>}
              </span>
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
            </li>;
          })}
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
            Preview suggested order ({Math.min(16,suggested.filter(b=>choices.includes(b)).length)})
          </button>
        )}
      </div>
      {source?.noPipelines && <small className="muted">This source has no pipeline tool. Choose Local branches to test the order without GitLab checks.</small>}
      {draft.forge && !source?.implicit && !offline && !source?.noPipelines && (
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
            {draft.waitForCI ? 'Continue after the merged commit passes its push pipeline.' : 'Continue after the merge appears on the target. GitLab still controls approvals and pipelines.'}
          </small>
        </div>
      )}
      <details open={advanced} onToggle={e=>setAdvanced(e.currentTarget.open)}>
        <summary>Release goal and deployment</summary>
        <div className="landing-extra">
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
        </div>
      </details>
      {source?.via !== 'claude' && !source?.noPipelines && !source?.implicit && !offline && <label className="landing-permission">
        <input type="checkbox" checked={draft.watch} onChange={(e) => patch({ watch: e.target.checked })} /> Recheck {source?.via === 'codex' ? 'through Codex ' : ''}every five minutes while Nethos is open
      </label>}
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
            offline || source?.implicit || source?.noPipelines || (!draft.order.length && (draft.watch || !view.revision)) || (!!draft.forge && !view.targets.includes(draft.forge)) || includesBase || (changed && !confirmed)
          }
          onClick={() => save({ ...draft, watch:source?.via !== 'claude' && draft.watch, base: project.baseBranch })}
        >
          Save and check
        </button>
      </div>
    </fieldset>
  );
}

export function previewOrder(project:Project, view:LandingView, answer:string, ref:{key:string; revision:number; count:number}) {
  const order=requestedOrder(answer,ref,project,view,Date.now());
  if (!order) throw Error('Check the current order and target before trying a new sequence.');
  const key=draftId(project,view);
  if(drafts.has(key)) throw Error('You have unsaved edits. Review them in Merge order first.');
  drafts.set(key,{...view.policy,order});
}

export function planContext(view: LandingView) {
  const o = view.observed!;
  const lines = [
    'Review this landing plan for the project goal. Identify the next action, any missing checks, and how to resolve conflicts. Distinguish evidence from suggestions.',
    'Give the proposed MR or branch order for this exact target in one line, then the first decision, change and retest. Respect prerequisites, merge trains, review and CI gates. Call out any unknowns. Never infer that a passing pair or clean Git result authorizes a merge. Do not execute any actions.',
    ...(o.ordering?.conflicts ?? []).map(p=>'Direct conflict: '+p.first+' and '+p.second+' in '+p.files+' files.'),
    ...(o.forge?.queue?.length ? ['GitLab train: '+o.forge.queue.map(id=>'!'+id).join(' → ')] : []),
    ...(o.forge?.queueIssue ? [o.forge.queueIssue] : []),
    ...(reviewFacts(o,view.checks??[])['Combined checks'] ? ['Manual check: '+reviewFacts(o,view.checks??[])['Combined checks']] : []),
    ...(o.ordering?.proposal ? ['Proposed sequence: '+JSON.stringify(o.ordering.proposal)] : []),
    ...(o.ordering?.issue ? [o.ordering.issue] : []),
    ...(o.ordering?.unchecked ? [o.ordering.unchecked+' pairs could not be verified.'] : []),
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

/** A saved plan may cover just one of the open requests, or be local only. */
export function OpenRequests({list}: {list:Discovery}) {
  return <div className="landing-find">
    <details open>
      <summary>{list.rows.length}{list.limited ? '+' : ''} open {list.rows.length===1 && !list.limited ? 'MR' : 'MRs'} targeting <code>{list.base}</code>
        {' · '}{list.forge.slice(8)}</summary>
      <div className="landing-results">
        {list.rows.map(row=><div key={row.request}>
          <a href={row.url} target="_blank" rel="noreferrer">!{row.request} <Icon name="arrowUpRight" size={12}/></a>
          <span>{row.branch}</span>{row.draft && <small>Draft</small>}
        </div>)}
      </div>
      {list.limited && <small>Partial list. Check GitLab for other MRs.</small>}
    </details>
  </div>;
}

export function LandingPlan({ project, suggested, ask, openThread, openBranch }: Props) {
  const [view, setView] = useState<LandingView>();
  const navigation=useContext(MergePlanContext);
  const incoming=navigation?.incoming;
  const [draftNotice,notice]=useState('');
  useEffect(()=>{
    if(!view || !incoming || !navigation || incoming.project!==project.id || navigation.target!==project.baseBranch) return;
    navigation.consumed();
    const tips=[incoming.left,incoming.right].filter(t=>t.branch!==project.baseBranch);
    const key=draftId(project,view);
    const draft=drafts.get(key) ?? initialComparison(view);
    const order=[...new Set([...draft.order,...tips.map(t=>t.branch)])];
    if (order.length>16 || tips.some(t=>t.branch===draft.production ||
      !project.branches.some(b=>b.exists && !b.detached && b.name===t.branch && b.head===t.head))) {
      notice('Choose current local branches for this plan. The reviewed pair no longer fits the selected target or order.');
    } else {
      drafts.set(key,{...draft,order});
      notice('');
    }
    setEdit(true);
  },[view,incoming]);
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
          if (drafts.has(draftId(project, v)) || (!v.revision && !v.policy.order.length)) {
            setEdit(true);
            if(v.revision && !incoming) notice('Unsaved draft · Save and check to rehearse the new sequence.');
          }
        }
      }
    } catch (e) {
      if (alive.current && n === version.current) setError((e as Error).message);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    const unsubscribe = subscribe(e => {
      if (e.type === 'repository-source' && e.project === project.id) void load();
    });
    return () => {
      unsubscribe();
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
        if (alive.current) {setEdit(false);notice('');}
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
  const [revisionHistory,bumpHistory]=useState(0);
  const [history,setHistory]=useState<Awaited<ReturnType<typeof api.integration>>>();
  useEffect(()=>{
    setHistory(h=>h?.items.every(a=>a.pair.project===project.id)?h:undefined);
    let version=0;
    function refresh() {
      const ticket=++version;
      api.integration({action:'list',project:project.id}).then(
        v=>{if(ticket===version)setHistory(v);},()=>{if(ticket===version)setHistory(undefined);});
    }
    refresh();
    const unsubscribe=subscribe(event=>{if(event.type==='integration' && event.project===project.id) refresh();});
    return ()=>{version++;unsubscribe();};
  },[project.id,o?.key,revisionHistory]);
  const proposedRequest=history?.items.find(row=>{
    const p=row.publication;
    return row.pair.project===project.id && row.base===o?.base && row.baseHead===o.baseHead &&
      p?.number && (p.state==='draft'||p.state==='open') &&
      (!view?.policy.forge || view.policy.forge==='https://'+p.destination.host+'/'+p.destination.project) &&
      [row.pair.left,row.pair.right].some(t=>t.branch===o.focusBranch) &&
      [row.pair.left,row.pair.right].every(t=>o.rows.some(r=>r.branch===t.branch && r.head===t.head && !r.landedRevision));
  })?.publication;
  const proposal=o?.ordering?.proposal;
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
    <section ref={panel} className="landing-plan" aria-label="Landing plan">
      <header>
        <div>
          <h3>Merge into <code>{project.baseBranch}</code></h3>
          <p className="muted">
            {view?.policy.goal || (edit ? 'Test each merge against the previous result. Your branches stay unchanged.' : view?.policy.forge ? 'GitLab merge requests' : 'Local branches')}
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
      {edit && draftNotice && <p role="status">{draftNotice}</p>}
      {!edit && view?.discovery && <OpenRequests list={view.discovery}/>}
      {edit && view ? (
        incoming ? <p role="status">Preparing the two branches…</p> : <PlanEditor
          project={project}
          view={view}
          suggested={suggested}
          reload={() => void load()}
          save={(policy) => void act({ action: 'save', revision: view.revision, policy, sourceId:view.sources?.[policy.forge]?.id })}
          cancel={() => {
            drafts.delete(draftId(project, view));
            notice("");setEdit(false);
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
                  {view.policy.forge && (view.sources?.[view.policy.forge]?.implicit ? ' · Choose GitLab source'
                    : ' · GitLab via ' + connectionLabels[view.source?.via ?? 'direct'])}
                  {view.policy.watch && !view.error ? ' · checks every 5 min' : ''}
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
                      {stale || (!checked && !expired)
                        ? 'Check now to refresh the recorded revisions and statuses.'
                        : expired
                          ? 'Thread activity has expired. Choose Check now to update the next step.'
                          : proposedRequest ? 'Review the combined '+(proposedRequest.destination.provider==='gitlab'?'MR !':'PR #')+proposedRequest.number+' before landing either source branch. Confirm checks and approvals on the host.'
                          : o.next}
                    </strong>
                  </div>
                  {checked && !proposedRequest && focusGate?.url && !focusGate.issue && (
                    <a className="btn small" href={focusGate.url} target="_blank" rel="noreferrer">
                      Open !{focusGate.request} ↗
                    </a>
                  )}
                  {view.policy.forge && (
                    <small className="muted">
                      Read-only ·{' '}
                      {view.policy.waitForCI ? 'Wait for target CI after each merge' : 'Follow merge status'} · Approve and merge in GitLab
                    </small>
                  )}
                </div>
                {checked && !proposedRequest && proposal && <div className="landing-proposal">
                  <strong>Suggested order</strong>
                  <ol>{proposal.order.map(name=>{
                    const gate=o.forge?.gates.find(g=>g.branch===name);
                    return <li key={name}>{gate?.request && <b>!{gate.request} </b>}<code>{name}</code></li>;
                  })}</ol>
                  <p>{proposal.reason} {proposal.clean?'Git rehearsed this order without conflicts. Check tests and approvals separately.':'This order still needs conflict resolution or a fresh Git check.'}</p>
                  <button className="btn small" disabled={busy} onClick={()=>{
                    drafts.set(draftId(project,view),{...view.policy,order:proposal.order});
                    notice('Suggested order · Save and check to replace the saved order.');
                    setEdit(true);
                  }}>Preview this order</button>
                </div>}
                {!!o.ordering?.unchecked && <p>{o.ordering.unchecked} branch {o.ordering.unchecked===1?'pair needs':'pairs need'} another check. Verify local commits and try again.</p>}
                {o.ordering?.issue && o.ordering.issue!==o.next && <p>{o.ordering.issue}</p>}
                <div className="checked-order-title">
                  <strong>{checked ? 'Checked order' : 'Previous order'}</strong>
                  <span>{o.rows.length} {o.rows.length === 1 ? 'branch' : 'branches'} → <code>{o.base}</code></span>
                </div>
                <LandingSteps
                  project={project.id}
                  review={(pair, targetFile) => <MergeReviewAction pair={pair} focusFile={targetFile} againstBase={!!targetFile} openThread={openThread} compact/>}
                  attempts={history?.items}
                  o={o}
                  policy={view.policy}
                  current={checked}
                  openBranch={openBranch}
                  openThread={openThread}
                />
                <details className="landing-inputs"><summary>Comparison details</summary>
                  <p>Target <code>{o.base} · {sha(o.baseHead)}</code>{o.production && <> · Production <code>{o.production} · {sha(o.productionHead)}</code></>}</p>
                  <p>Each step includes earlier steps. Direct comparisons check just the two named branches.</p>
                  {o.facts?.['Dependency suggestions'] === 'Unavailable' && <p>Tracker dependencies weren’t checked. Verify any required ticket order before merging.</p>}
                </details>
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
                      className="btn ghost small"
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
                      disabled={!checked || missing || busy}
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
            {!changed && view.checkout && (
              <div className="landing-checkout">
                <strong>Integration checkout</strong> ·{' '}
                {checked && o?.key === view.checkout.key ? 'Current inputs' : 'Earlier inputs'}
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
      {history && <IntegrationRequests openThread={openThread} key={project.id} history={history} project={project} refresh={()=>bumpHistory(n=>n+1)}/>}
    </section>
  );
}
