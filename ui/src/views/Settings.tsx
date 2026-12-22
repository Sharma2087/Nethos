// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { UsageBadge } from '../AccountUsage';
import { CliSetup } from '../CliSetup';
import { ModelUsage } from './ModelUsage';
import { SKY_SCENES } from '../../../src/core/appearance-options';
import { Icon } from '../icons';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { BaseBranchSelect } from '../BaseBranchSelect';
import { IntegrationDesk } from './IntegrationDesk';
import { ModelPicker } from '../ModelPicker';
import { useModelCatalog } from '../useModelCatalog';
import { askDefaultLabels } from '../askChoices';
import { api, type Appearance, type MemoryView, type Overview, type Project, type ProviderInfo, type Settings, type TidyReport } from '../api';

const bytes = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
import { tildify } from '../format';

function SettingsDialog({ children, close, saving = false }: { children: ReactNode; close: () => void; saving?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={dialog} className="modal settings-dialog" aria-label="Settings"
      onCancel={event => { event.preventDefault(); if (!saving) close(); }}
      onClick={event => {
        if (saving || event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}>
      {children}
    </dialog>
  );
}

function BackgroundChecks({ overview, current, interval }: { overview: Overview; current?: Project; interval: number }) {
  const [selected, select] = useState(current?.id ?? '');
  const [loaded, setLoaded] = useState<Project>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    if (selected && selected !== current?.id) {
      void api.project(selected).then(({ project }) => {
        if (live) setLoaded(project);
      }, () => { if (live) setError('Couldn’t refresh this project.'); });
    }
    return () => { live = false; };
  }, [selected, current?.id, overview.generatedAt, retry]);
  const project = current?.id === selected ? current : loaded?.id === selected ? loaded : undefined;
  return <section className="ig-settings" aria-label="Background checks">
    <div className="section-title">Background checks</div>
    <div className="help">Choose two branches to check while you work. Watch permissions take effect immediately. Save and Cancel only apply to settings.</div>
    <label htmlFor="watch-project">Project</label>
    <select id="watch-project" className="field" value={selected} onChange={e => {
      setLoaded(undefined);
      setError('');
      select(e.target.value);
    }}>
      <option value="">Choose a project…</option>
      {overview.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    {selected && <div className="help">{interval ? 'Saved scan interval · ' + interval + ' seconds' : 'Manual scans · A watch refreshes local data every 3 minutes'} · Stop a watch here or in Plan → Merge order.</div>}
    {error ? <p role="alert">{error} <button type="button" className="btn small" onClick={() => setRetry(retry+1)}>Retry</button></p>
      : project ? <IntegrationDesk key={project.id} project={project} background />
        : selected && <span role="status">Reading branches…</span>}
  </section>;
}

export function SettingsModal({
  focusSources,
  focusAgent,
  overview,
  project,
  close,
  saved,
  openTools,
  customizeHome,
  openGuide,
  openAway,
  look,
  setLook,
}: {
  overview: Overview;
  focusSources?: boolean;
  focusAgent?: boolean;
  /** Set when Settings was opened from a project; its own settings show then. */
  project?: Project;
  close: () => void;
  saved: (branchChange?: { project: string; value: string }) => void;
  openTools: () => void;
  customizeHome: () => void;
  openGuide: (kind: 'tour' | 'enable' | 'settings-help') => void;
  openAway: () => void;
  look: Appearance;
  setLook: (patch: Partial<Appearance>) => void;
}) {
  const [s, setS] = useState<Settings>();
  const original = useRef<Settings>();
  const scanHeading = useRef<HTMLHeadingElement>(null);
  const providerSelect = useRef<HTMLSelectElement>(null);
  const loaded = !!s;
  useEffect(() => {
    if (!loaded) return;
    const target = focusAgent ? providerSelect.current : focusSources ? scanHeading.current : null;
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:focusAgent ? 'center' : 'start'});
  }, [focusAgent, focusSources, loaded]);
  const [pending, setPending] = useState<'loading' | 'saving'>();
  const [error, setError] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState('');
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [pinned, setPinned] = useState('');
  const [mem, setMem] = useState<MemoryView>();
  const [report, setReport] = useState<TidyReport>();
  const [tidying, setTidying] = useState(false);
  const { catalog, error: modelsError, retry: retryModels } = useModelCatalog(s?.agent.provider === 'claude-cli' || s?.agent.provider === 'codex-cli');

  const loadSettings = useCallback(async () => {
    setPending('loading');
    setError('');
    try {
      const r = await api.settings();
      original.current = r.settings;
      setS(r.settings);
      setHasKey(r.hasApiKey);
      setKey('');
      setPinned(r.settings.pinnedRepos.join('\n'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(undefined);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
    api.providers().then((r) => setProviders(r.providers), () => {});
    api.memoryUsage().then(setMem, () => {});
  }, [loadSettings]);

  const tidyNow = async () => {
    setTidying(true);
    try {
      const r = await api.memoryTidy();
      setMem(r);
      setReport(r.report);
    } finally {
      setTidying(false);
    }
  };

  if (!s) return (
    <SettingsDialog close={close}>
        <div className="modal-head"><h3>Settings</h3></div>
        <div className="modal-body" role={error ? 'alert' : 'status'}>{error || 'Loading settings…'}</div>
        <div className="modal-foot">
          <button className="btn" onClick={close}>Close</button>
          {error && <button className="btn primary" onClick={loadSettings}>Try again</button>}
        </div>
    </SettingsDialog>
  );
  const models = s.agent.provider === 'claude-cli' ? catalog?.claude : catalog?.codex;
  const agent = (patch: Partial<Settings['agent']>) => setS({ ...s, agent: { ...s.agent, ...patch } });
  const po = project ? s.projects[project.id] ?? {} : {};
  const setPo = (patch: Record<string, unknown>) => project && setS({ ...s, projects: { ...s.projects, [project.id]: { ...po, ...patch } } });
  const chosen = providers.find((p) => p.id === s.agent.provider);
  // A CLI provider that is ready reports the binary it found; otherwise `detail` says what is missing.
  const foundAt = (id: string) => {
    const p = providers.find((x) => x.id === id);
    return p?.ok ? p.detail : 'auto-detect';
  };

  const save = async () => {
    setPending('saving');
    setError('');
    const next = { ...s, pinnedRepos: pinned.split('\n').map((x) => x.trim()).filter(Boolean) };
    try {
      const base = project && original.current?.projects[project.id]?.baseBranch !== po.baseBranch
        ? { project: project.id, value: po.baseBranch ?? '' }
        : undefined;
      const result = await api.saveSettings(next, original.current);
      original.current = result.settings;
      if (key.trim() && !(await api.saveApiKey(key.trim())).ok) {
        throw new Error('Settings saved. The API key could not be saved. Try saving the key again.');
      }
      saved(base);
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(undefined);
    }
  };

  return (
    <SettingsDialog close={close} saving={!!pending}>
        <div className="modal-head">
          <h3>Settings</h3>
          <button type="button" className="btn ghost small" onClick={openAway} disabled={!!pending}
            title="Optional phone monitor. Requires a separate companion.">
            <Icon name="phone" size={14}/> Away access
          </button>
          <button className="btn ghost small" onClick={close} disabled={!!pending} aria-label="Close settings">
            ✕
          </button>
        </div>
        <div className="modal-body"><fieldset className="settings-form" disabled={!!pending}>
          <div className="settings-shortcuts">
            <div>
              <Icon name="plug" size={17}/>
              <span><b>Connected tools</b>Choose how each project reads messages, mail and issues.</span>
              <button className="btn small" onClick={openTools}>Open Connected tools</button>
            </div>
            <div>
              <Icon name="home" size={17}/>
              <span><b>Home</b>Add, reorder and resize sections.</span>
              <button className="btn small" onClick={customizeHome}>Customize Home</button>
            </div>
            <div>
              <Icon name="document" size={17}/>
              <span><b>Desktop guide</b>
                <button className="link-quiet" onClick={() => openGuide('settings-help')}>Settings handbook</button>
                <button className="link-quiet" onClick={() => openGuide('tour')}>Replay welcome tour</button>
              </span>
              <button className="btn small" onClick={() => openGuide('enable')}>Show guide</button>
            </div>
          </div>
          <div className="section-title">Appearance</div>
          <div className="form-grid">
            <label>Theme</label>
            <div>
              <div className="seg" role="group" aria-label="Theme">
                {(
                  [
                    ['light', 'Light'],
                    ['system', 'Match the system'],
                    ['dark', 'Dark'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} className={look.theme === id ? 'sel' : ''} aria-pressed={look.theme === id} onClick={() => setLook({ theme: id })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label>Glass</label>
            <label className="check">
              <input type="checkbox" checked={look.glass} onChange={(e) => setLook({ glass: e.target.checked })} />
              Translucent, blurred panels over a soft colour backdrop.
            </label>
            <span id="sky-label">Sky backdrop</span>
            <div role="radiogroup" aria-labelledby="sky-label" className="sky-picker">
              {([{ id: 'off', label: 'Off' }, { id: 'auto', label: 'Follow local time' }, ...SKY_SCENES] as const).map(scene => (
                <label key={scene.id} className="sky-choice">
                  <input type="radio" name="sky" value={scene.id} checked={(look.sky ?? 'off') === scene.id}
                    onChange={() => setLook({ sky: scene.id === 'off' ? undefined : scene.id })} />
                  <span aria-hidden="true" className="sky-swatch" data-scene={scene.id} />
                  <span className="sky-caption">{scene.label}</span>
                </label>
              ))}
            </div>
            {look.sky === 'auto' && <div className="help">Changes at 5 am, 9 am, 5 pm and 9 pm on your local clock.</div>}
          </div>

          <h3 className="section-title" tabIndex={-1} ref={scanHeading}>Scanning</h3>
          <div className="form-grid">
            <label>Look back</label>
            <select className="field" value={s.windowDays} onChange={(e) => setS({ ...s, windowDays: Number(e.target.value) })}>
              {[3, 7, 14, 30, 60, 90].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
            <label>Rescan every</label>
            <select className="field" value={s.refreshSeconds} onChange={(e) => setS({ ...s, refreshSeconds: Number(e.target.value) })}>
              {[[30, '30 seconds'], [90, '90 seconds'], [300, '5 minutes'], [0, 'Only when I click Rescan']].map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <label>Sources</label>
            <div style={{ display: 'flex', gap: 14 }}>
              {(['claude', 'codex', 'cursor'] as const).map((t) => (
                <label key={t} className="check">
                  <input type="checkbox" checked={s.sources[t]} onChange={(e) => setS({ ...s, sources: { ...s.sources, [t]: e.target.checked } })} />
                  {t[0].toUpperCase() + t.slice(1)}
                </label>
              ))}
            </div>
            <label className="check" style={{ marginTop: 6 }} title="Runs `claude agents --json` every half minute: the list of running sessions Anthropic documents for scripts. Where it and Claude Code’s internal session files disagree, its word is used.">
              <input type="checkbox" checked={!!s.sources.claudeAgents} onChange={(e) => setS({ ...s, sources: { ...s.sources, claudeAgents: e.target.checked } })} />
              Also ask Claude Code which sessions are running
            </label>
            {/* What each tool's store gave on the last scan: these stores are internal to their tools and can change shape. */}
            <div className="help">
              {overview.sources.map((x) => (
                <div key={x.tool} style={!x.ok && /format may have changed/i.test(x.detail) ? { color: 'var(--risk)' } : undefined}>
                  {x.label}: {x.disabled ? 'Off' : x.ok ? `${x.sessions} threads read` : x.detail}
                  {x.seenVersion ? ` · written by version ${x.seenVersion}` : ''}
                  {x.degraded?.length ? ` · could not read ${x.degraded.join(', ')} on the last scan` : ''}
                  {x.second ? ` · Claude Code’s own list agrees on ${x.second.checked - Math.min(x.second.differed, x.second.checked)} of ${x.second.checked} running sessions` : ''}
                  {x.unknown && <details><summary>Reader diagnostics</summary>{x.unknown.total.toLocaleString()} unrecognized records · {Object.keys(x.unknown.kinds).join(', ')}</details>}
                </div>
              ))}
            </div>
            <CliSetup sources={overview.sources} />
            <label>Always show repos</label>
            <textarea className="field" rows={2} placeholder="/path/to/repo (one per line)" value={pinned} onChange={(e) => setPinned(e.target.value)} />
            <div className="help">Repositories to list even when no session has touched them.</div>
          </div>

          <BackgroundChecks overview={overview} current={project} interval={original.current?.refreshSeconds ?? 0} />
          {!project && (
            <>
              <div className="section-title">Projects</div>
              <div className="help settings-note">A project’s own settings (its name, base branch, hiding it) show here when you open Settings from that project.</div>
            </>
          )}
          {project && (
            <>
              <div className="section-title">This project · {project.name}</div>
              <div className="form-grid">
                <label>Display name</label>
                <input className="field" value={po.name ?? ''} placeholder={project.name} onChange={(e) => setPo({ name: e.target.value || undefined })} />
                {project.commonDir && <>
                  <label htmlFor="project-base-branch">Base branch</label>
                  <BaseBranchSelect id="project-base-branch" project={project} value={po.baseBranch ?? ''}
                    choose={name => setPo({ baseBranch: name || undefined })} />
                  <div className="help" id="project-base-branch-help">Ahead, behind and merged status use this branch in {tildify(project.root)}. Automatic follows the repository’s detected base.
                    {project.sessionBaseBranch && <> Comparing against <code>{project.baseBranch}</code> this session. Changing the saved branch ends the temporary choice.</>}</div>
                </>}
                <label>Hide project</label>
                <label className="check">
                  <input type="checkbox" checked={!!po.hidden} onChange={(e) => setPo({ hidden: e.target.checked || undefined })} />
                  Don’t show this repository
                </label>
              </div>
            </>
          )}

          <div className="section-title">Drift thresholds</div>
          <div className="form-grid">
            <label>Behind base warning</label>
            <input className="field" type="number" min={1} value={s.drift.behindBaseWarn} onChange={(e) => setS({ ...s, drift: { ...s.drift, behindBaseWarn: Number(e.target.value) } })} />
            <div className="help">Flag an active branch once it is this many commits behind base.</div>
            <label>Idle uncommitted work</label>
            <input className="field" type="number" min={1} value={s.drift.staleDirtyDays} onChange={(e) => setS({ ...s, drift: { ...s.drift, staleDirtyDays: Number(e.target.value) } })} />
            <div className="help">Days without a session before uncommitted changes are flagged.</div>
          </div>

          <div className="section-title">Agent</div>
          <ModelUsage read={api.modelUsage} clear={api.clearModelUsage}/>
          <div className="form-grid">
            <label htmlFor="agent-provider">Default provider</label>
            <select ref={providerSelect} id="agent-provider" className="field" value={s.agent.provider} onChange={(e) => agent({ provider: e.target.value, model: '', effort: '' })}>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                  {p.ok ? '' : ' (unavailable)'}
                </option>
              ))}
            </select>
            {(s.agent.provider === 'claude-cli' || s.agent.provider === 'codex-cli') && <UsageBadge tool={s.agent.provider === 'claude-cli' ? 'claude' : 'codex'} named />}
            {chosen && !chosen.ok && <div className="help">{chosen.detail}</div>}
            <label>Model and effort</label>
            {s.agent.provider === 'claude-cli' || s.agent.provider === 'codex-cli' ? (
              <ModelPicker
                catalog={models}
                error={modelsError}
                retry={retryModels}
                model={s.agent.model}
                effort={s.agent.effort ?? ''}
                onChange={(model, effort) => agent({ model, effort })}
                keep={askDefaultLabels(models)}
              />
            ) : (
              <input className="field" value={s.agent.model} placeholder="Blank = the API model below" onChange={(e) => agent({ model: e.target.value })} />
            )}
            <div className="help">
              For Deep answers and drafted replies. Your own threads are untouched: a reply sent to a thread keeps the model and effort that thread is set to, unless you pick others in its reply box.
            </div>
            {s.agent.provider === 'codex-cli' && <div className="help">Quick answers and daily summaries use the default Codex model.</div>}
            <label htmlFor="agent-quick-model">{s.agent.provider === 'codex-cli' ? 'Claude tool discovery' : 'Quick answers'}</label>
            <select id="agent-quick-model" className="field" value={s.agent.quickModel || 'haiku'} onChange={(e) => agent({ quickModel: e.target.value })}>
              <option value="haiku">Haiku (fastest, cheapest)</option>
              <option value="sonnet">Sonnet</option>
              <option value="opus">Opus</option>
            </select>
            <div className="help">{s.agent.provider === 'codex-cli'
              ? 'Claude Code uses this model to find and check connected tools.'
              : 'Used for quick answers, daily summaries and tool discovery through Claude Code.'}</div>
            <label>Inbox checks</label>
            <select className="field" value={s.agent.checkModel ?? ''} onChange={(e) => agent({ checkModel: e.target.value })}>
              <option value="">Claude Code’s default</option>
              <option value="sonnet">Sonnet</option>
              <option value="haiku">Haiku (cheapest; may miss more)</option>
            </select>
            <div className="help">Mail and tracker sources read through Claude Code run this often, so a smaller model saves the most here.</div>
            <label htmlFor="claude-cli-path">Claude CLI path</label>
            <input id="claude-cli-path" className="field" value={s.agent.claudePath} placeholder={foundAt('claude-cli')} onChange={(e) => agent({ claudePath: e.target.value })} />
            <label htmlFor="codex-cli-path">Codex CLI path</label>
            <input id="codex-cli-path" className="field" value={s.agent.codexPath} placeholder={foundAt('codex-cli')} onChange={(e) => agent({ codexPath: e.target.value })} />
            <label>API model</label>
            <input className="field" value={s.agent.anthropicModel} onChange={(e) => agent({ anthropicModel: e.target.value })} />
            <label>API effort</label>
            <select className="field" value={s.agent.anthropicEffort} onChange={(e) => agent({ anthropicEffort: e.target.value as Settings['agent']['anthropicEffort'] })}>
              <option value="low">Low (cheapest)</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
            <label>Anthropic API key</label>
            <input className="field" type="password" value={key} placeholder={hasKey ? 'Saved in Keychain — type to replace' : 'sk-ant-… (stored in macOS Keychain)'} onChange={(e) => setKey(e.target.value)} />
          </div>

          <div className="section-title">
            Memory{' '}
            <span className="hint">
              plain files in <code>{tildify(overview.dataDir)}</code>
              {mem ? ` · ${bytes(mem.total)} in all` : ''}
            </span>
          </div>
          <div className="ink2" style={{ marginBottom: 8 }}>
            Nethos keeps what it remembers small. Each kind below has a rule; what you wrote or edited yourself is never removed.
          </div>
          {mem && (
            <table className="table compact mem-table">
              <tbody>
                {mem.stores.map((st) => (
                  <tr key={st.key} className="static">
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 550 }}>{st.label}</td>
                    <td className="r num" style={{ whiteSpace: 'nowrap' }}>
                      {bytes(st.bytes)}
                    </td>
                    <td className="muted">{st.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mem-actions">
            <label className="check">
              <input type="checkbox" checked={s.memory?.autoTidy !== false} onChange={(e) => setS({ ...s, memory: { ...s.memory, autoTidy: e.target.checked } })} />
              Tidy once a day
            </label>
            <button className="btn small" disabled={tidying} onClick={tidyNow}>
              {tidying ? 'Tidying…' : 'Tidy now'}
            </button>
            <button className="btn small ghost" onClick={() => api.open(overview.dataDir, 'reveal')}>
              Show in Finder
            </button>
            <span className="muted" style={{ fontSize: 12 }}>
              {mem?.last ? `Last tidied ${new Date(mem.last.at).toLocaleDateString()}${mem.last.actions.length ? ` · freed ${bytes(mem.last.freed)}` : ' · nothing needed removing'}` : 'Not tidied yet'}
            </span>
          </div>
          {report && (
            <div className="help" role="status">
              {report.actions.length ? report.actions.join(' · ') : 'Already lean: nothing was old enough to remove.'}
            </div>
          )}
        </fieldset></div>
        {error && <div role="alert" className="help" style={{ padding: '8px 18px' }}>{error}</div>}
        <div className="modal-foot">
          {error && <button className="btn" onClick={loadSettings} disabled={!!pending}>Discard edits and reload</button>}
          <button className="btn" onClick={close} disabled={!!pending}>
            Cancel
          </button>
          <button className="btn primary" onClick={save} disabled={!!pending}>
            {pending === 'saving' ? 'Saving…' : pending === 'loading' ? 'Loading…' : 'Save'}
          </button>
        </div>
    </SettingsDialog>
  );
}
