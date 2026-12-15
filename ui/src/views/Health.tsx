// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { SourceHealth } from '../api';
import { useEffect, useState } from 'react';
import { api, type BaseHealth, type BranchCi, type CiStatus, type Project } from '../api';
import type { ViewModel } from '../model';
import { Spinner } from '../bits';
import { ago, since } from '../format';
import { SignalsView } from './Signals';

const VERDICT: Record<BaseHealth['verdict'], { label: string; icon: string }> = {
  healthy: { label: 'Healthy', icon: '✓' },
  failing: { label: 'Failing', icon: '✕' },
  running: { label: 'Running', icon: '…' },
  unknown: { label: 'No CI verdict', icon: '–' },
};

const RUN_ICON: Record<string, string> = { success: '✓', failed: '✕', running: '…', pending: '…', canceled: '–', skipped: '–', other: '·' };

export function VerdictPill({ v }: { v: BaseHealth['verdict'] }) {
  return (
    <span className={`verdict ${v}`}>
      <span className="icon">{VERDICT[v].icon}</span>
      {VERDICT[v].label}
    </span>
  );
}

function CiCard({ projectId, c, onSaved, notify }: { projectId:string; c: CiStatus; onSaved: () => void; notify: (m: string) => void }) {
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem,setProblem]=useState('');
  const save = async () => {
    setProblem('');
    setSaving(true);
    try {
      const saved=await api.saveCiToken(projectId,c.target.host,c.target.project,c.target.provider,token);
      if (!saved.ok) throw new Error('Access verified, but the Keychain could not save it. Try saving again.');
      setToken('');
      notify(`Token for ${c.target.host} saved in your Keychain`);
      onSaved();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setToken('');
      setSaving(false);
    }
  };
  return (
    <div className="card">
      <div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {c.label} <span className="muted mono">{c.target.host}/{c.target.project}</span>
        <span className="spacer" />
        {c.connected && <VerdictPill v={c.verdict} />}
      </div>
      {c.connected && !c.runs.length ? <p role="status">Connected · No pipeline found on this branch.</p> : c.connected ? (
        <>
          <div className="runs">
            {c.runs.slice(0, 20).map((r) => (
              <a key={r.id} className={`run ${r.status}`} href={r.url} target="_blank" rel="noreferrer" title={`${r.name ? r.name + ' · ' : ''}${r.status} · ${r.sha.slice(0, 8)} · ${ago(r.at)} ago`}>
                {RUN_ICON[r.status]}
              </a>
            ))}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            Newest on the left. {c.lastGreenAt ? `Last green for this revision ${ago(c.lastGreenAt)} ago.` : 'No green run for this revision in this window.'}
            {c.failingSince ? ` Red since ${ago(c.failingSince)} ago.` : ''}
          </div>
          {c.failedJobs.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div className="muted">Failing jobs</div>
              {c.failedJobs.slice(0, 12).map((j) => (
                <div key={j} className="mono" style={{ fontSize: 12 }}>
                  ✕ {j}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="ink2">{c.tokenSource ? c.error : 'Local Git works independently. No verified pipeline for this revision.'}</div>
          <details><summary>Connect directly for pipeline checks</summary>
          {!c.tokenSource && c.error && <p>{c.error}</p>}
          <div className="help">
            Health uses the forge API for commit checks. A chat connector alone cannot verify a pipeline.
            {c.tokenHelp} It is stored in your macOS Keychain and only sent to {c.target.host}; Nethos never puts it in anything it sends to a model.
          </div>
          {c.tokenSource==='env' ? <p role="status">An environment token takes precedence. Update it outside Nethos, then restart.</p> : <div className="fc-input">
            <input className="field" type="password" placeholder={`Token for ${c.target.host}`} value={token} onChange={(e) => setToken(e.target.value)} style={{ flex: 1 }} />
            <button className="btn small primary" disabled={!token.trim() || saving} onClick={save}>
              {saving ? 'Checking access…' : 'Verify and save'}
            </button>
          </div>}
          {problem && <p className="warn-text" role="alert">{problem}</p>}
          </details>
        </>
      )}
    </div>
  );
}

/** Pipelines on the branches waiting to merge, with failures base shares told apart from new ones. */
function BranchPipelines({ project, open, checkedAt }: { project: Project; open: (b: string) => void; checkedAt: number }) {
  const [rows, setRows] = useState<BranchCi[]>();
  useEffect(() => {
    let live = true;
    api.branchCi(project.id).then(
      (r) => live && setRows(r.filter((x) => !x.error)),
      () => live && setRows([]),
    );
    return () => {
      live = false;
    };
  }, [project.id, checkedAt]);
  if (!rows) {
    return (
      <div className="card muted">
        <Spinner /> Reading pipelines for open branches…
      </div>
    );
  }
  if (!rows.length) return <div className="card muted">No ready or in-progress branches with pipelines.</div>;
  const failing = rows.filter((r) => r.verdict === 'failing');
  const own = failing.filter((r) => r.newHere.length);
  return (
    <div className="card">
      <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
        {rows.filter((r) => r.verdict === 'passing').length} passing · {own.length} failing on their own · {failing.length - own.length} failing only what base fails ·{' '}
        {rows.filter((r) => !r.pushed).length} with commits not pushed
      </div>
      {rows.map((r) => (
        <div key={`${r.branch}:${r.label}`} className="bci-row" onClick={() => open(r.branch)}>
          <span className={`run ${r.verdict === 'passing' ? 'success' : r.verdict === 'failing' ? 'failed' : r.verdict === 'running' ? 'running' : 'other'}`}>
            {r.verdict === 'passing' ? '✓' : r.verdict === 'failing' ? '✕' : r.verdict === 'running' ? '…' : '·'}
          </span>
          <span className="mono bci-name">{r.branch}</span>
          <span className="muted">{r.label?.replace(/ Actions$/, '')}</span>
          <span className="bci-what">
            {r.verdict === 'failing'
              ? r.newHere.length
                ? `${r.newHere.length} new: ${r.newHere.slice(0, 2).join(', ')}${r.newHere.length > 2 ? ', …' : ''}${r.sameAsBase.length ? ` · ${r.sameAsBase.length} same as base` : ''}`
                : `same ${r.unit} as base: ${r.sameAsBase.slice(0, 2).join(', ')}`
              : r.verdict === 'none'
                ? r.pushed
                  ? 'no pipeline for this commit'
                  : 'not pushed'
                : r.verdict}
            {r.stale ? ' (older commit)' : ''}
          </span>
          {r.url && (
            <a className="muted" href={r.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              open
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

export function HealthView({
  sources,
  openThread,
  project,
  health,
  reload,
  v,
  open,
  notify,
}: {
  project: Project;
  sources?: SourceHealth[];
  openThread: (id: string) => void;
  health?: BaseHealth;
  reload: (force?: boolean) => void;
  v: ViewModel;
  open: (b: string) => void;
  notify: (m: string) => void;
}) {
  const affected = [...v.byId.values()].filter(s => !s.closed && s.kind === 'main' && s.status?.reason === 'Unrecognized thread records');
  const readers = sources?.filter(s => s.unknown) ?? [];
  const diagnostics = readers.length > 0 && <details className="health-reader-details">
    <summary>Reader diagnostics{affected.length > 0 && <span> · {affected.length} thread{affected.length === 1 ? '' : 's'} with uncertain status in this project</span>}</summary>
    {affected.length > 0 && <div className="health-reader-threads"><p>Open a conversation to see its last exchange.</p>
      {affected.map(s => <button key={s.id} className="link-quiet" onClick={() => openThread(s.id)}>{s.title || s.id}</button>)}</div>}
    {readers.map(s => <details key={s.tool}><summary>{s.label} · {s.unknown!.total.toLocaleString()} unrecognized records across projects</summary>
      <ul>{Object.entries(s.unknown!.kinds).map(([kind,count]) => <li key={kind}><code>{kind}</code> · {count.toLocaleString()}</li>)}</ul></details>)}
  </details>;
  if (!health) {
    return (
      <div className="empty">
        {diagnostics}<Spinner /> Checking {project.baseBranch}…
      </div>
    );
  }
  const h = health;
  return (
    <>{diagnostics}
      <div className={`health-hero ${h.verdict}`}>
        <VerdictPill v={h.verdict} />
        <div style={{ minWidth: 0 }}>
          <div className="t">
            <code>{h.branch}</code> · {h.summary}
          </div>
          {h.head && (
            <div className="muted" style={{ fontSize: 12 }}>
              Head {h.head.sha.slice(0, 9)} · {h.head.subject} · {since(h.head.at)}
            </div>
          )}
        </div>
        <span className="spacer" />
        <button className="btn small" onClick={() => reload(true)}>
          Check again
        </button>
      </div>

      <div className="health-grid">
        <div>
          <div className="section-title">Pipelines · Optional</div>
          {h.ci.length === 0 && <div className="card muted">No GitLab or GitHub remote found for this repository.</div>}
          {h.ci.map((c) => (
            <CiCard projectId={project.id} key={`${c.target.host}/${c.target.project}`} c={c} onSaved={() => reload(true)} notify={notify} />
          ))}
          {h.ci.some((c) => c.connected) && (
            <>
              <div className="section-title">Branches waiting to merge</div>
              <BranchPipelines project={project} open={open} checkedAt={h.checkedAt} />
            </>
          )}
        </div>
        <div>
          <div className="section-title">Local Git ·  {h.branch}</div>
          <div className="card">
            {h.sync.map((s) => (
              <div key={s.remote} className="kvrow">
                <span>vs {s.remote}</span>
                <span className="spacer" />
                {s.ahead === 0 && s.behind === 0 ? (
                  <span className="tag">matches last fetch</span>
                ) : (
                  <>
                    {s.ahead > 0 && <span className={`tag ${s.ahead > 50 ? 'warn' : ''}`}>{s.ahead.toLocaleString()} not pushed</span>}
                    {s.behind > 0 && <span className="tag warn">{s.behind.toLocaleString()} not pulled</span>}
                  </>
                )}
              </div>
            ))}
            <div className="kvrow">
              <span>Last fetch</span>
              <span className="spacer" />
              <span className={`tag ${h.fetchedAt && Date.now() - h.fetchedAt > 86_400_000 ? 'warn' : ''}`}>{h.fetchedAt ? since(h.fetchedAt) : 'never'}</span>
            </div>
            {h.checkout && (
              <div className="kvrow">
                <span>Main checkout</span>
                <span className="spacer" />
                <span className="tag">{h.checkout.branch ?? 'detached'}</span>
                {h.checkout.dirty > 0 && <span className="tag warn">{h.checkout.dirty} uncommitted</span>}
              </div>
            )}
            <div className="kvrow">
              <span>Direct commits · 7 days</span>
              <span className="spacer" />
              <span className="tag" title="Commits on base that did not come through a merge">
                {h.direct7}
              </span>
            </div>
          </div>

          <div className="section-title">Landed · 7 days</div>
          <div className="card">
            {h.landings.length === 0 && <div className="muted">No merges into {h.branch} this week.</div>}
            {h.landings.slice(0, 10).map((c) => (
              <div key={c.sha} className="commit">
                <span className="sha">{c.sha.slice(0, 8)}</span>
                <span className="s" title={c.subject}>
                  {c.subject}
                </span>
                <span className="muted">{ago(c.at)}</span>
              </div>
            ))}
          </div>

          {h.reverts.length > 0 && (
            <>
              <div className="section-title">Reverts · 14 days</div>
              <div className="card">
                {h.reverts.map((c) => (
                  <div key={c.sha} className="commit">
                    <span className="sha">{c.sha.slice(0, 8)}</span>
                    <span className="s" title={c.subject}>
                      {c.subject}
                    </span>
                    <span className="muted">{ago(c.at)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="section-title" style={{ marginTop: 22 }}>
        Branch risks <span className="hint">collisions and drift across open branches</span>
      </div>
      <SignalsView v={v} open={open} openThread={openThread} />
    </>
  );
}
