// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { SourceHealth } from '../api';
import { useEffect, useState } from 'react';
import { HealthSources } from './HealthSources';
import { Icon } from '../icons';
import { api, type BaseHealth, type BranchCi, type Project } from '../api';
import type { ViewModel } from '../model';
import { Spinner } from '../bits';
import { TargetHistory } from './TargetHistory';
import { since } from '../format';
import { SignalsView } from './Signals';

const VERDICT: Record<BaseHealth['verdict'], { label: string; icon: string }> = {
  healthy: { label: 'Healthy', icon: '✓' },
  failing: { label: 'Failing', icon: '✕' },
  running: { label: 'Running', icon: '…' },
  unknown: { label: 'No result yet', icon: '–' },
};

export function VerdictPill({ v }: { v: BaseHealth['verdict'] }) {
  return (
    <span className={`verdict ${v}`}>
      <span className="icon">{VERDICT[v].icon}</span>
      {VERDICT[v].label}
    </span>
  );
}

/** Pipelines on the branches waiting to merge, with failures base shares told apart from new ones. */
function BranchPipelines({
  project,
  open,
  checkedAt,
}: {
  project: Project;
  open: (b: string) => void;
  checkedAt: number;
}) {
  const [results, setResults] = useState<BranchCi[] | null>();
  const [attempt,retry] = useState(0);
  useEffect(() => {
    let live = true;
    setResults(undefined);
    api.branchCi(project.id).then(
      (r) => live && setResults(r),
      () => live && setResults(null),
    );
    return () => {
      live = false;
    };
  }, [project.id, checkedAt, attempt]);
  if (results === null) return <div className="read-retry" role="status">
    <span>Couldn’t read branch pipelines.</span>
    <button className="btn small" onClick={() => retry(n => n + 1)}>Retry</button>
  </div>;
  if (!results) {
    return (
      <div className="muted">
        <Spinner /> Reading pipelines for open branches…
      </div>
    );
  }
  if (!results.length) return <div className="muted">No branch results yet. Open a branch to review its checks.</div>;
  const rows = results.filter((x) => !x.error);
  const issues = new Set(results.flatMap((x) => x.error ? [(x.label || 'Direct') + ' · ' + x.error] : []));
  const issuesView = [...issues].map((issue) => <div key={issue} role="status" className="muted">{issue}</div>);
  if (!rows.length) return <>{issuesView}</>;
  const counts = new Map<string,number>();
  for (const row of rows) {
    const state = !row.pushed || row.stale || row.verdict === 'none' || row.verdict === 'unknown' ? 'unverified' : row.verdict;
    counts.set(state,(counts.get(state) ?? 0) + 1);
  }
  return (
    <div className="health-branches">
      {issuesView}
      <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
        {[...counts].map(([state,n]) => n + ' ' + state).join(' · ')}
      </div>
      {rows.map((r) => (
        <div key={`${r.branch}:${r.address ?? r.label}`} className="bci-row">
          <button className="bci-branch" onClick={() => open(r.branch)}>
            <span
              className={`run ${r.stale || !r.pushed ? 'other' : r.verdict === 'passing' ? 'success' : r.verdict === 'failing' ? 'failed' : r.verdict === 'running' ? 'running' : 'other'}`}
            >
              {r.stale || !r.pushed ? '·' : r.verdict === 'passing' ? '✓' : r.verdict === 'failing' ? '✕' : r.verdict === 'running' ? '…' : '·'}
            </span>
            <span className="mono bci-name">{r.branch}</span>
            <span className="muted">{r.label?.replace(/ Actions$/, '')}</span>
            <span className="bci-what" title={r.comparisonIssue}>
              {!r.pushed ? 'No matching fetched commit' : r.stale ? 'Only an older run' : r.verdict === 'failing'
                ? r.comparisonIssue ? 'Failed · ' + r.comparisonIssue : !r.failing.length
                  ? 'Failed'
                  : r.newHere.length
                    ? `${r.newHere.length} new: ${r.newHere.slice(0, 2).join(', ')}${r.newHere.length > 2 ? ', …' : ''}${r.sameAsBase.length ? ` · ${r.sameAsBase.length} same as base` : ''}`
                    : `same ${r.unit} as base: ${r.sameAsBase.slice(0, 2).join(', ')}`
                : r.verdict === 'none' ? 'No run for this commit' : r.verdict}
            </span>
          </button>
          {r.url && r.pushed && !r.stale && (
            <a className="muted" href={r.url} target="_blank" rel="noreferrer" aria-label={'Open pipeline for ' + r.branch}>
              Open pipeline
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

export function HealthView({
  initialSource,
  sources,
  openThread,
  project,
  health,
  failed,
  reload,
  v,
  open,
  notify,
}: {
  project: Project;
  initialSource?: string;
  sources?: SourceHealth[];
  openThread: (id: string) => void;
  health?: BaseHealth;
  failed?: boolean;
  reload: (force?: boolean) => void;
  v: ViewModel;
  open: (b: string) => void;
  notify: (m: string) => void;
}) {
  const [showBranches, toggleBranches] = useState(false);
  const affected = [...v.byId.values()].filter(
    (s) => !s.closed && s.kind === 'main' && s.status?.reason === 'Unrecognized thread records',
  );
  const readers = sources?.filter((s) => s.unknown) ?? [];
  const diagnostics = readers.length > 0 && (
    <details className="health-reader-details">
      <summary>
        Reader diagnostics
        {affected.length > 0 && (
          <span>
            {' '}
            · {affected.length} thread{affected.length === 1 ? '' : 's'} with uncertain status in this project
          </span>
        )}
      </summary>
      {affected.length > 0 && (
        <div className="health-reader-threads">
          <p>Open a conversation to see its last exchange.</p>
          {affected.map((s) => (
            <button key={s.id} className="link-quiet" onClick={() => openThread(s.id)}>
              {s.title || s.id}
            </button>
          ))}
        </div>
      )}
      {readers.map((s) => (
        <details key={s.tool}>
          <summary>
            {s.label} · {s.unknown!.total.toLocaleString()} unrecognized records across projects
          </summary>
          <ul>
            {Object.entries(s.unknown!.kinds).map(([kind, count]) => (
              <li key={kind}>
                <code>{kind}</code> · {count.toLocaleString()}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </details>
  );
  const risks = <section className="health-risks" aria-label="Branch risks">
    <SignalsView v={v} open={open} openThread={openThread} />
  </section>;
  if (!health) {
    return (
      <div className="project-health">
        <div role="status" className="read-retry">
          {failed ? <>
            <span>Couldn’t check <code>{project.baseBranch}</code>. Branch risks come from the local scan.</span>
            <button className="btn small" onClick={() => reload(true)}>Retry</button>
          </> : <span><Spinner /> Checking {project.baseBranch}…</span>}
        </div>
        {risks}
        {diagnostics}
      </div>
    );
  }
  const h = health;
  const dirty = h.checkout?.dirty || 0;
  const checkout = h.checkout?.branch;
  const hasBranchChecks = h.ci.some(c => !c.access?.noPipelines && c.access?.via !== 'local' &&
    (c.connected || c.access?.via === 'claude' || c.access?.via === 'codex'));
  return (
    <div className="project-health">
      <HealthSources
        key={JSON.stringify([project.id, h.branch, h.ci.map(c => c.target)])}
        initialSource={initialSource}
        project={project}
        health={h}
        notify={notify}
        reload={() => reload(true)}
      />
      <div className="health-local">
        {h.checkout &&
          (checkout ? (
            <button className="btn small ghost" onClick={() => open(checkout)}>
              <Icon name="branch" size={14} />
              {dirty ? dirty + ' uncommitted on ' + checkout : 'Clean checkout · ' + checkout}
              <Icon name="chevronRight" size={12} />
            </button>
          ) : (
            <span>Detached checkout · {dirty} uncommitted</span>
          ))}
        {h.sync.length > 0 && <span>{h.fetchedAt ? 'Fetched ' + since(h.fetchedAt) : 'No recorded fetch'}</span>}
      </div>
      <TargetHistory health={h} localDetails/>
      {hasBranchChecks && (
        <details className="health-waiting" onToggle={(e) => toggleBranches(e.currentTarget.open)}>
          <summary>Open branch checks</summary>
          {showBranches && <BranchPipelines project={project} open={open} checkedAt={h.checkedAt} />}
        </details>
      )}
      {risks}
      {diagnostics}
    </div>
  );
}
