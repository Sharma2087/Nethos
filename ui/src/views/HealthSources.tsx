// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ConnectRepository, RepositoryContext, repositoryAddress } from './RepositoryCheck';
import { api, subscribe, type BaseHealth, type CiStatus, type Project } from '../api';
import type { Directory, HealthPreview, Option } from '../../../src/core/health/routes';
import { BrandMark } from '../BrandMark';
import { Icon } from '../icons';
import { since } from '../format';

import { connectionLabels as labels } from '../../../src/core/repository-choice';
type RepositoryProject = Pick<Project,'id'|'name'|'root'|'baseBranch'> & Partial<Pick<Project,'branches'>>;
type Host = 'codex' | 'claude';
type Sources = Partial<Record<Host, Directory | null>>;
const hosts: Host[] = ['claude', 'codex'];
export type RequestAccess = Awaited<ReturnType<typeof api.connectGitLab>>;
type Purpose = 'issues' | 'project';
const repoKey = (t: CiStatus['target']) => t.host + '/' + t.project;
type Probe = { source?: string; preview?: HealthPreview; error?: string };
const previewStatus = {
  passing: 'Passed',
  failing: 'Failed',
  none: 'No runs',
  unknown: 'No verdict',
  running: 'Running',
};

function unconfigured(c: CiStatus) {
  if (c.access?.implicit) return true;
  return !c.connected && !c.tokenSource && (!c.access || (c.access.via === 'direct' && c.access.implicit === true));
}

function listed(c: CiStatus, sources: Sources, host: Host) {
  const row = sources[host]?.find(
    ({ target }) => target.provider === c.target.provider && repoKey(target) === repoKey(c.target),
  );
  return row?.options.filter((o) => o.via === host) ?? [];
}

export function sourceOptions(c: CiStatus, sources: Sources) {
  const visible = hosts.flatMap((host) => {
    const options = listed(c, sources, host);
    const ready = options.filter((o) => o.state === 'available');
    return ready.length ? ready : options;
  });
  return visible.sort((a, b) => Number(b.state === 'available') - Number(a.state === 'available'));
}

// A saved plugin and an account connector can point at exactly the same
// server. Discovery can suggest a replacement, but never authorizes a switch.
export function savedSourceIssue(c: CiStatus, sources: Sources) {
  const host = c.access?.via;
  if ((host !== 'claude' && host !== 'codex') || sources[host] === undefined) return;
  if (sources[host] === null) return { message: 'Couldn’t check ' + labels[host] + ' connections' };
  const options = listed(c, sources, host);
  const selected = options.find((o) => o.id === c.access?.id);
  if (selected?.state === 'available') return;
  const name = selected ? methodLabel(selected) : labels[host] + ' source';
  return {
    message: 'Saved ' + name + (selected?.state === 'sign-in' ? ' signed out' : ' unavailable'),
    replacement: alternateSource(c, options),
  };
}

export function alternateSource(c: CiStatus, choices: Option[]) {
  // MCP availability alone does not guarantee repository access. Offer a
  // separate verified read if a selected tool answered but couldn't read CI.
  const directFailed = c.access?.via === 'direct' && !c.access.implicit && !!c.error;
  const others = choices.filter((o) => o.state === 'available' && (directFailed || o.via === c.access?.via) && o.id !== c.access?.id);
  return others.length === 1 ? others[0] : undefined;
}

export function refreshRoute(c: CiStatus, sources: Sources) {
  if (c.access?.noPipelines || savedSourceIssue(c, sources)) return;
  if (c.access?.via === 'claude' || c.access?.via === 'codex') return { ...c.access, preview: false };
  if (!unconfigured(c) || c.connected || c.tokenSource) return;
  const available = sourceOptions(c, sources).filter((o) => o.state === 'available' && !o.noPipelines);
  if (available.length === 1 && available[0].via === 'codex') return { ...available[0], preview: true };
}

function methodLabel(o: Option) {
  if (o.via === 'claude') {
    if (o.name.startsWith('claude.ai ')) return 'Claude connector';
    if (o.name.startsWith('plugin:')) return 'Claude plugin';
    return 'Claude server';
  }
  return labels[o.via];
}

export function syncText(s: BaseHealth['sync'][number]) {
  if (!s.ahead && !s.behind) return 'In sync';
  return [s.ahead && s.ahead.toLocaleString() + ' ahead', s.behind && s.behind.toLocaleString() + ' behind']
    .filter(Boolean)
    .join(' · ');
}

function result(c: CiStatus) {
  if (c.access?.noPipelines) return 'No pipeline tool';
  if (!c.connected) return c.access?.via === 'local' ? 'Checks off' : c.error ? 'Check access' : 'Check runs';
  if (c.verdict === 'failing') return 'Failed';
  if (c.verdict === 'healthy') return 'Passed';
  if (c.verdict === 'running') return 'Running';
  if (!c.runs.length) return c.access?.pushOnly ? 'No push runs for this commit' : 'No runs on branch';
  return c.current.length ? 'No verdict' : 'No run for this commit';
}

function RunList({ c }: { c: CiStatus }) {
  const [show, expand] = useState(false);
  if (!c.runs.length) return null;
  return (
    <div className="health-runs">
      {c.jobDetailsUnavailable && (
        <p role="status">Some job details were unavailable. Check job read access or open the run.</p>
      )}
      {c.failedJobs.length > 0 && <p>Failed jobs · {c.failedJobs.join(', ')}</p>}
      {c.runs.slice(0, show ? 20 : 3).map((run) => (
        <div className="health-run" key={run.id}>
          <code>{run.sha.slice(0, 8)}</code>
          <span>{run.name || '#' + run.id}</span>
          <span data-result={run.status}>{run.status}</span>
          {run.url ? (
            <a target="_blank" rel="noreferrer" href={run.url}>
              {since(run.at)} <Icon name="arrowUpRight" size={12} />
            </a>
          ) : (
            since(run.at)
          )}
        </div>
      ))}
      {c.runs.length > 3 && (
        <button className="btn small ghost" onClick={() => expand(!show)}>
          {show ? 'Show less' : 'Show recent runs'}
        </button>
      )}
    </div>
  );
}

function BranchCheck({project,c}: {project: RepositoryProject; c: CiStatus}) {
  const [name, choose] = useState('');
  const [working, busy] = useState(false);
  const [result, show] = useState<{sha:string; text:string}>();
  const branches = (project.branches ?? []).filter(b => b.exists && !b.detached && b.name !== project.baseBranch && b.head);
  const selected = branches.find(b => b.name === name);
  const access = c.access;
  if (!branches.length || !access || access.noPipelines || (access.via !== 'codex' && access.via !== 'claude')) return null;
  const check = async () => {
    if (!selected?.head || working) return;
    busy(true);
    show(undefined);
    try {
      const check = await api.checkBranchSource(project.id,project.baseBranch,c.target,access.id,selected.name,selected.head);
      show({sha:check.sha,text:previewStatus[check.verdict] + ' · ' + check.sha.slice(0,8)});
    } catch (e) { show({sha:selected.head,text:(e as Error).message}); }
    finally { busy(false); }
  };
  return <details className="health-permissions">
    <summary>Check another branch</summary>
    <div className="health-actions">
      <select className="field" aria-label="Branch to check" value={selected?.name ?? ''} disabled={working}
        onChange={e=>{choose(e.target.value);show(undefined);}}>
        <option value="">Choose a branch</option>
        {branches.map(b=><option key={b.name} value={b.name}>{b.name}</option>)}
      </select>
      <button className="btn small" disabled={!selected || working} onClick={check}>
        {working ? 'Checking…' : 'Check with ' + labels[access.via]}
      </button>
      {access.via === 'claude' && <small>One Claude turn</small>}
      {result && result.sha === selected?.head && <span role="status">{result.text}</span>}
    </div>
  </details>;
}

function Remote({
  project,
  c,
  sources,
  refresh,
  check,
  checking,
  searching,
  probe,
  sha,
  expanded,
  toggle,
  sync,
  reload,
  notify,
  compact,
  onRequests,
  suggest,
  purpose,
}: {
  compact?: boolean;
  onRequests?: (result: RequestAccess) => void;
  suggest?: boolean;
  purpose?: Purpose;
  project: RepositoryProject;
  c: CiStatus & {sourceVersion?: number};
  sources: Sources;
  refresh: () => void;
  check: () => void;
  checking: boolean;
  searching: boolean;
  probe?: Probe;
  sha?: string;
  expanded: boolean;
  toggle: (show: boolean) => void;
  sync?: BaseHealth['sync'][number];
  reload: (via?: string) => void;
  notify: (m: string) => void;
}) {
  const t = c.target;
  const name = t.provider === 'github' ? 'GitHub' : 'GitLab';
  const runs = t.provider === 'github' ? 'Actions runs' : 'pipelines';
  const address = repoKey(t);
  const via = c.access?.via ?? 'direct';
  const inspection = useContext(RepositoryContext);
  const found = inspection?.result;
  const matches = found && repositoryAddress(found)===address;
  const [direct, setDirect] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [error, report] = useState('');
  const [signing, sign] = useState(false);
  const options = sourceOptions(c, sources);
  const gitLabPurpose = t.provider === 'gitlab' ? purpose : undefined;
  const choices = options.filter(o => o.state === 'available' &&
    (onRequests ? o.mergeRequests !== false : gitLabPurpose === 'issues' ? o.issues !== false :
      gitLabPurpose === 'project' || !o.noPipelines));
  const available = choices.length === 1 ? choices[0] : undefined;
  const metadata = options.find((o) => o.state === 'metadata');
  const loading = hosts.some((h) => sources[h] === undefined);
  const unlinked = unconfigured(c);
  const quickCheck = unlinked && matches && (found.state==='available' || found.state==='failed') &&
    choices.some(o=>o.id===found.id);
  const disconnected = savedSourceIssue(c, sources);
  const pluginOnly =
    options.some((o) => o.via === 'claude' && o.name.startsWith('plugin:') && o.state === 'sign-in') &&
    !options.some((o) => o.via === 'claude' && o.name.startsWith('claude.ai '));
  const tested = unlinked && available && probe?.source === available.id ? probe : undefined;
  const preview = !error && tested?.preview?.sha === sha ? tested?.preview : undefined;
  const savedError = (probe?.source === c.access?.id && probe?.error) || (!onRequests && !unlinked && c.error);
  const problem = error || tested?.error || (!disconnected && savedError) || '';
  const alternate = savedError && !error ? alternateSource(c, choices) : undefined;
  const suggested = unlinked ? available : disconnected?.replacement ?? alternate;
  const locked = !!busy || checking;
  const recent = c.current.find((r) => r.status === 'failed') ?? c.current[0];
  const base = 'https://' + address;
  const requests =
    t.provider === 'gitlab'
      ? base + '/-/merge_requests?state=opened&target_branch=' + encodeURIComponent(project.baseBranch)
      : base + '/pulls?q=' + encodeURIComponent('is:open is:pr base:' + project.baseBranch);
  const active = via === 'claude' || via === 'codex';
  useEffect(() => {
    if (!expanded) {
      setToken('');
      setDirect(false);
      report('');
    }
  }, [expanded]);
  useEffect(() => {
    if (!signing) return;
    if (sources.claude && !options.some((o) => o.via === 'claude' && o.state === 'sign-in')) {
      sign(false);
      return;
    }
    const timer = setTimeout(() => {
      sign(false);
      refresh();
    }, 300_000);
    return () => clearTimeout(timer);
  }, [signing, refresh, sources.claude]);
  useEffect(() => {
    report('');
  }, [suggested?.id]);
  useEffect(() => {
    if (checking) report('');
  }, [checking]);
  async function action(message: string, work: () => Promise<void>) {
    if (locked) return;
    setBusy(message);
    report('');
    try {
      await work();
    } catch (e) {
      report((e as Error).message);
      toggle(true);
    } finally {
      setBusy('');
    }
  }
  function login(o: Option) {
    void action('Opening Claude…', async () => {
      sign(true);
      try {
        const res = await api.toolSignIn(o.name, project.root);
        if (res.state !== 'signing-in') {
          sign(false);
          refresh();
        }
      } catch {
        sign(false);
        throw new Error('Couldn’t open sign-in for this ' + methodLabel(o) + '. Refresh connections to try again.');
      }
    });
  }
  function select(id: string, host?: string) {
    const option = options.find(o => o.id === id);
    const purpose = onRequests ? 'requests' : gitLabPurpose;
    const checkPipeline = purpose === 'project' && option?.via === 'codex' && !option.mergeRequests && !option.issues;
    if (purpose && !checkPipeline && id !== 'local' && (host || onRequests)) {
      void action(onRequests ? 'Checking open MRs…' : 'Checking project access…', async () => {
        const version = c.sourceVersion ?? (await api.repositoryStatus(project.id, project.baseBranch, address)).sourceVersion;
        const result = await api.connectGitLab(project.id, project.baseBranch, t, id, host ?? 'direct', version, purpose);
        onRequests?.(result);
        reload(host ?? id);
        toggle(false);
      });
      return;
    }
    void action(
      host === 'claude' ? 'Reading with Claude…' : host === 'codex' ? 'Reading with Codex…' : 'Updating…',
      async () => {
        try {
          await api.chooseHealthSource(project.id, project.baseBranch, t, id, host);
        } catch (e) {
          if (id === c.access?.id) reload();
          throw e;
        }
        reload(host ?? id);
        toggle(false);
      },
    );
  }
  function save() {
    void action('Verifying…', async () => {
      try {
        const saved = await api.saveCiToken(project.id, t.host, t.project, t.provider, token);
        if (!saved.ok) throw new Error('Read access verified. Keychain could not save the token.');
        await api.chooseHealthSource(project.id, project.baseBranch, t, 'direct');
        notify('Read access verified for ' + address);
        reload('direct');
        toggle(false);
      } finally {
        setToken('');
      }
    });
  }
  function methodDetail(o: Option) {
    if (o.state === 'metadata') return 'Repository lookup only.';
    if (o.state === 'sign-in') return o.name.startsWith('plugin:') && pluginOnly
      ? 'Sign in to the plugin in Claude Code.' : 'This source needs sign-in.';
    if (o.state === 'unavailable') return 'Check this connection in ' + labels[o.via];
    if (o.via === 'claude') {
      if (onRequests) return 'Uses Claude turns to check MRs.';
      if (gitLabPurpose) return 'Checks the project in one Claude turn.';
      return 'Reads ' + runs + ' for this branch in one Claude turn.';
    }
    if (t.provider === 'gitlab') {
      if (gitLabPurpose === 'issues' && o.issues === false) return 'No issue reader available.';
      if (onRequests && o.mergeRequests === false) return 'No MR lookup tool available.';
      const features = [o.mergeRequests && 'Merge requests', o.issues && 'Issues', !o.noPipelines && 'Pipelines'];
      return features.filter(Boolean).join(' · ') + (o.noPipelines ? ' · No pipeline tool' : '');
    }
    return o.pushOnly ? 'Reads GitHub Actions push runs for this commit.' : 'Reads ' + runs + ' for this branch.';
  }
  function hint() {
    if (preview) return previewStatus[preview.verdict];
    if (suggested) return methodLabel(suggested) + ' found';
    if (disconnected) return disconnected.message;
    if (!unlinked) return result(c);
    if (loading) return 'Finding connections…';
    if (choices.length) return 'Choose a source';
    if (unlinked && c.tokenSource) return 'Direct token available';
    if (options.some(o => o.noPipelines)) return 'No pipeline tool';
    if (metadata) return 'Repository tool only';
    if (pluginOnly) return 'Claude plugin signed out';
    if (hosts.every((h) => sources[h] === null)) return 'Couldn’t check connections';
    return 'No checks set up';
  }
  const add = unlinked && !choices.length && !loading && hosts.some((h) => sources[h] !== null);
  const actionLabel = expanded
    ? 'Close'
    : unlinked ? 'Choose source' : 'Change source';
  const current =
    via === 'direct' && c.tokenSource
      ? c.tokenSource === 'env'
        ? 'Environment token'
        : 'Keychain token'
      : labels[via];
  const readStatus = preview
    ? 'Codex · Read access verified'
    : via === 'local'
      ? 'Remote checks off'
      : c.connected && !disconnected
        ? current + ' · Read access verified'
        : 'Read access unverified for ' + runs;
  if (suggest && onRequests) {
    if (unlinked && inspection?.busy && !found) return <small role="status">Checking GitLab…</small>;
    if (quickCheck) return <div className="landing-readers">
      <span role="status">{found.state==='failed' ? 'Couldn’t verify GitLab access.' :
        'GitLab via ' + (found.via==='claude' ? 'Claude Code' : 'Codex')}</span>
      <ConnectRepository key={found.id} check={inspection!}/>
    </div>;
    const readers = choices.filter(o => o.id !== c.access?.id);
    const claude = readers.some(o => o.via === 'claude');
    return <div className="landing-readers">
      <div>
        <BrandMark name="gitlab" size={17}/>
        <span role="status">{busy || (readers.length ? unlinked ? 'Find open MRs' : 'Try another source' :
          loading ? 'Looking for GitLab connections…' : c.tokenSource && unlinked ? 'GitLab token available' :
          options.some(o=>o.state==='sign-in') ? 'GitLab needs sign-in' :
          options.some(o=>o.mergeRequests===false) ? 'No MR tool available' :
          hosts.every(h=>sources[h]===null) ? 'Couldn’t check GitLab connections' :
          unlinked ? 'Connect GitLab to find open MRs' : 'No other MR source found')}</span>
        {readers.map(o => <button type="button" className="btn small" key={o.id} disabled={locked}
          onClick={()=>select(o.id, o.via)}>
          <BrandMark name={o.via} size={14}/>Use {readers.filter(r=>r.via===o.via).length>1 ? o.name : labels[o.via]}
        </button>)}
        {unlinked && c.tokenSource && <button type="button" className="btn small" disabled={locked}
          onClick={()=>select('direct')}>Use Direct</button>}
      </div>
      {error ? <small role="alert">{error}</small> : !!(readers.length || (unlinked && c.tokenSource)) &&
        <small>Nethos saves your choice for {t.project}.{claude && ' Claude uses model turns.'}</small>}
    </div>;
  }
  return (
    <article className="health-remote" aria-label={address}>
      {!compact && <div className="health-repo">
        <button type="button" className="health-identity" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={16} />
          <BrandMark name={t.provider} size={20} />
          <span>
            <strong>{name}</strong> {t.remote.toLowerCase() !== t.provider && <span>{t.remote}</span>}
            <small title={address}>{address}</small>
          </span>
        </button>
        <span
          className="health-sync"
          title={'Local ' + project.baseBranch + ' vs ' + t.remote + '/' + project.baseBranch + ' at last fetch'}
        >
          {sync && syncText(sync)}
        </span>
        <span className="health-status" role="status" data-result={disconnected ? 'unknown' : c.verdict}>
          {busy ||
            (signing
              ? 'Finish sign-in in Claude'
              : problem
                ? 'Check ' + name + ' access'
                : hint())}
          {problem && !expanded && !busy && !alternate && (
            <small title={problem}>
              {problem.includes('404') ? 'Repository unavailable · 404' : 'Open for details'}
            </small>
          )}
          {!busy && !problem && preview && (
            <small>
              Codex · {available?.pushOnly ? 'Push runs · ' : ''}
              {preview.sha.slice(0, 8)}
            </small>
          )}
          {!busy && quickCheck && found.via==='claude' ?
            <small>{t.provider==='gitlab'?'Up to 3 Claude turns':'1 Claude turn'}</small> :
            !busy && (!problem || alternate) && suggested?.via === 'claude' && <small>One Claude turn per check</small>}
          {unlinked && !quickCheck && !busy && !preview && !problem && available?.via === 'codex' && (
            <small>Refresh to test read access</small>
          )}
          {!unlinked && !disconnected && !busy && !problem && via !== 'local' && (
            <small>
              {active && <BrandMark name={via} size={12} />}
              {current}
              {c.access?.pushOnly ? ' · Push runs' : ''}
              {c.readAt ? ' · ' + since(c.readAt) : ''}
            </small>
          )}
        </span>
        <div className="health-actions">
          {recent?.url && !disconnected && (
            <a className="btn small ghost" href={recent.url} target="_blank" rel="noreferrer">
              {c.verdict === 'failing' ? 'Inspect failure' : 'View run'} <Icon name="arrowUpRight" size={14} />
            </a>
          )}
          {!expanded && quickCheck ? <ConnectRepository key={found.id} check={inspection!} compact/> :
            !expanded && suggested && (!problem || alternate) && !loading && (
            <button className="btn small" disabled={locked} onClick={() => select(suggested.id, suggested.via)}>
              Use {methodLabel(suggested)}
            </button>
          )}
          {!expanded && active && !c.access?.noPipelines && !disconnected && !c.connected && !problem && (
            <button className="btn small" disabled={locked} onClick={() => select(c.access!.id, via)}>
              Check
            </button>
          )}
          <button
            className="btn small ghost"
            aria-expanded={expanded}
            aria-label={actionLabel + ' for ' + address}
            onClick={() => toggle(!expanded)}
          >
            {actionLabel}
            <Icon name="chevronDown" size={14} />
          </button>
        </div>
      </div>}
      {expanded && (
        <div className="health-source">
          {compact && busy && <span role="status">{busy}</span>}
          <div className="health-options-head">
            <strong>{onRequests ? 'GitLab for ' + project.name : compact ? 'Connection for ' + project.name : 'Read-only checks · ' + project.baseBranch}</strong>
            <a href={requests} target="_blank" rel="noreferrer">
              {t.provider === 'gitlab' ? 'Merge requests' : 'Pull requests'} <Icon name="arrowUpRight" size={12} />
            </a>
          </div>
          {problem && <p role="alert">{problem}</p>}
          {compact && disconnected && !disconnected.replacement && <p role="status">{disconnected.message}</p>}
          {disconnected?.replacement && (
            <p className="health-setup">{disconnected.message}. Switching requires a successful read.</p>
          )}
          {add && (
            <p className="health-setup">
              Enable {name} in Codex Plugins or{' '}
              <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">
                Claude connectors <Icon name="arrowUpRight" size={12} />
              </a>
              , then refresh connections.
            </p>
          )}
          {problem && t.host === 'github.com' && (
            <p className="health-setup">
              <a href={base} target="_blank" rel="noreferrer">
                Open repository <Icon name="arrowUpRight" size={12} />
              </a>
              <a href="https://github.com/settings/installations" target="_blank" rel="noreferrer">
                GitHub app access <Icon name="arrowUpRight" size={12} />
              </a>
            </p>
          )}
          {onRequests ? <p className="health-setup">Find open MRs and save the connection for this repository.</p> :
          gitLabPurpose ? <p className="health-setup">{gitLabPurpose === 'issues'
            ? 'Connect the repository, then preview which issues to include.'
            : 'Use this connection for GitLab in this project. Each tool needs access to the data it reads.'}</p> :
          <details className="health-permissions">
            <summary>Permissions · {readStatus}</summary>
            <p>
              {name} checks {runs} on {project.baseBranch}. Plan uses the same connection. Reading issues{name === 'GitLab' && ' or merge requests'} requires separate permission from {name}.
            </p>
            <p>Publishing a branch or changing a draft requires separate write access and your confirmation.</p>
          </details>}
          {via === 'claude' && c.access && <label className="health-setup">
            <input type="checkbox" disabled={locked} checked={!!c.access.onOpen}
              onChange={e=>{
                const enabled=e.target.checked;
                void action('Updating…',async()=>{
                  await api.refreshRepositoryOnOpen(project.id,project.baseBranch,address,c.access!.id,enabled);
                  reload('claude');
                });
              }}/> Refresh on open · {t.provider==='gitlab'?'Up to 3 Claude turns for open MRs and pipelines':'1 Claude turn for Actions'}
          </label>}
          {options.map((o) => (
            <div className="health-method" key={o.id}>
              <BrandMark name={o.via} size={16} />
              <span>
                <strong>{methodLabel(o)}</strong>
                {options.filter((x) => methodLabel(x) === methodLabel(o)).length > 1 ? ' · ' + o.name : ''}
                {o.id === c.access?.id && ' · Selected'}
                <small>
                  {methodDetail(o)}
                </small>
              </span>
              {o.state === 'sign-in' &&
                (o.name.startsWith('claude.ai ') ? (
                  <a
                    className="btn small"
                    href="https://claude.ai/customize/connectors"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Claude <Icon name="arrowUpRight" size={12} />
                  </a>
                ) : (
                  <button className="btn small" disabled={locked || signing} onClick={() => login(o)}>
                    Sign in to {o.name.startsWith('plugin:') ? 'plugin' : 'source'}
                  </button>
                ))}
              {choices.includes(o) && o.id !== c.access?.id && (
                <button className="btn small" disabled={locked} onClick={() => select(o.id, o.via)}>
                  Use {methodLabel(o)}
                </button>
              )}
            </div>
          ))}
          <details className="health-permissions" open={!unlinked && via==='direct' || undefined}>
          <summary>Direct API access{!unlinked && via==='direct' && ' · Selected'}</summary>
          <div className="health-method">
            <Icon name="plug" size={16} />
            <span>
              <strong>{t.host}</strong>
              <small>
                {c.tokenSource === 'env'
                  ? 'Uses the environment token'
                  : c.tokenSource
                    ? 'Saved in Keychain'
                    : via === 'direct'
                      ? 'Public access or a token for ' + t.host
                      : 'Use the API at ' + t.host}
              </small>
            </span>
            <div className="health-actions">
              {(via !== 'direct' || c.access?.implicit) && (
                <button className="btn small" disabled={locked} onClick={() => select('direct')}>
                  Use Direct
                </button>
              )}
              {via === 'direct' && c.tokenSource !== 'env' && (
                <button
                  className="btn small ghost"
                  disabled={locked}
                  aria-expanded={direct}
                  onClick={() => {
                    setDirect(!direct);
                    setToken('');
                  }}
                >
                  {direct ? 'Cancel' : c.tokenSource ? 'Replace token' : 'Add token'}
                </button>
              )}
            </div>
          </div>
          {direct && (
            <form
              className="health-token"
              onSubmit={(e) => {
                e.preventDefault();
                if (token.trim()) save();
              }}
            >
              <span>
                {c.tokenHelp} Nethos saves one token per host in Keychain. Other projects using Direct on {t.host} share
                it.
              </span>
              <input
                className="field"
                type="password"
                autoComplete="off"
                aria-label={'Token for ' + t.host}
                placeholder={'Token for ' + t.host}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <button className="btn small" disabled={!token.trim() || locked}>
                Verify and save
              </button>
            </form>
          )}
          </details>
          <div className="health-foot">
            <span>
              {searching
                ? 'Looking for connections…'
                : hosts
                    .filter((h) => sources[h] === null)
                    .map((h) => labels[h] + ' unavailable')
                    .join(' · ')}
            </span>
            <button
              className="btn small ghost"
              disabled={locked}
              onClick={compact ? refresh : check}
              title={compact ? 'Look for available connections' :
                via === 'claude'
                  ? 'Includes one Claude turn for this repository'
                  : 'Find connections and recheck this repository'
              }
            >
              {checking ? 'Checking…' : 'Refresh connections'}
            </button>
            {via !== 'local' && (
              <button className="btn small ghost" disabled={locked} onClick={() => select('local')}>
                Use local Git only
              </button>
            )}
          </div>
          {!compact && !disconnected && <>
            <BranchCheck key={c.access?.id} project={project} c={c}/>
            <RunList c={c} />
          </>}
        </div>
      )}
    </article>
  );
}

/** The same repository picker in Connected tools and Merge order. Only load the
 * selected repository. Opening the picker must never start a model turn. */
export function RepositoryEditor({project, address, close, changed, notify, onRequests, suggest, purpose}: {
  project: RepositoryProject;
  address: string;
  close: () => void;
  changed: (via?: string) => void;
  notify: (message: string) => void;
  onRequests?: (result: RequestAccess) => void;
  suggest?: boolean;
  purpose?: Purpose;
}) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.repositoryStatus>>>();
  const [error, setError] = useState('');
  const [sources, setSources] = useState<Sources>({});
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    let active = true;
    setError('');
    setSources({});
    api.repositoryStatus(project.id, project.baseBranch, address)
      .then(c => { if (active) setStatus(c); }, e => { if (active) setError(e.message); });
    for (const host of hosts) {
      api.healthSources(project.id, project.baseBranch, host, revision > 0).catch(() => null)
        .then(rows => { if (active) setSources(prev => ({ ...prev, [host]: rows })); });
    }
    const stop = subscribe(e => { if (e.type === 'tools' || (e.type === 'repository-source' && e.project === project.id)) refresh(); });
    return () => { active = false; stop(); };
  }, [project.id, project.baseBranch, address, revision, refresh]);
  return <div className="repository-editor">
    {error ? <p role="alert">{error} <button className="btn small" onClick={refresh}>Retry</button></p>
      : !status || repoKey(status.target) !== address ? <span role="status">Checking connections…</span>
      : <Remote compact project={project} c={status} sources={sources} expanded onRequests={onRequests} suggest={suggest} purpose={purpose}
          searching={hosts.some(host => sources[host] === undefined)} checking={false}
          check={refresh} refresh={refresh} reload={changed} notify={notify}
          toggle={expanded => { if (!expanded) close(); }} />}
  </div>;
}

export function HealthSources({
  project,
  health,
  reload,
  notify,
  initialSource,
}: {
  initialSource?: string;
  project: Project;
  health: BaseHealth;
  reload: () => void;
  notify: (m: string) => void;
}) {
  const h = health;
  const [open, setOpen] = useState(initialSource || '');
  const [sources, setSources] = useState<Sources>({});
  const [checks, setChecks] = useState<Record<string, Probe>>({});
  const expiry = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [checking, setChecking] = useState(false);
  const [searching, setSearching] = useState(false);
  const generation = useRef(0);
  const running = useRef(false);
  const shouldDiscover = !!open || h.ci.some((c) => c.access?.via !== 'local');
  const agents = h.ci.filter((c) => c.access?.via === 'claude' || c.access?.via === 'codex');
  useEffect(() => {
    const timers = expiry.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  // Discovery never invokes a model. Keep usable rows while refreshing. A slow
  // response from before a sign-in must not overwrite the newer directory.
  const discover = useCallback(
    async (fresh: boolean) => {
      const round = ++generation.current;
      const found: Sources = {};
      setSearching(true);
      await Promise.all(
        hosts.map(async (host) => {
          const rows = await api.healthSources(project.id, h.branch, host, fresh).catch(() => null);
          found[host] = rows;
          if (round === generation.current) setSources((s) => ({ ...s, [host]: rows }));
        }),
      );
      if (round === generation.current) {
        setSearching(false);
        return found;
      }
    },
    [project.id, h.branch],
  );
  const refresh = useCallback(() => {
    if (!running.current) {
      setChecks({});
      void discover(true);
    }
  }, [discover]);
  const lookForChanges = !!open || h.ci.some((c) => !c.connected && c.access?.via !== 'local');
  useEffect(() => {
    if (!shouldDiscover || !h.ci.length) return;
    // A connection may have been added in another tab while Health was closed.
    void discover(lookForChanges);
    return () => {
      generation.current++;
    };
  }, [discover, shouldDiscover, h.ci.length, lookForChanges]);
  useEffect(() => {
    if (!shouldDiscover || !h.ci.length) return;
    const stop = subscribe((e) => {
      if (e.type === 'tools') refresh();
    });
    // Codex does not emit Nethos tool events when a plugin is added in another app.
    let timer: ReturnType<typeof setTimeout>;
    function focus() {
      clearTimeout(timer);
      const round = generation.current;
      timer = setTimeout(() => {
        if (generation.current === round) refresh();
      }, 400);
    }
    if (lookForChanges) window.addEventListener('focus', focus);
    return () => {
      stop();
      clearTimeout(timer);
      window.removeEventListener('focus', focus);
    };
  }, [refresh, lookForChanges, shouldDiscover, h.ci.length]);
  async function check(only?: string) {
    if (running.current) return;
    running.current = true;
    setChecking(true);
    try {
      const found = shouldDiscover && h.ci.length ? await discover(true) : {};
      if (!found) return;
      const round = generation.current;
      await Promise.all(
        h.ci.map(async (c) => {
          const key = repoKey(c.target);
          if (only && key !== only) return;
          const route = refreshRoute(c, found);
          let outcome: Probe = {};
          if (route) {
            try {
              const result = await api.chooseHealthSource(
                project.id,
                h.branch,
                c.target,
                route.id,
                route.via,
                route.preview,
              );
              outcome = { source: route.id, preview: result.preview };
            } catch (e) {
              outcome = { source: route.id, error: (e as Error).message };
            }
          }
          if (round !== generation.current) return;
          clearTimeout(expiry.current.get(key));
          if (outcome.preview) {
            expiry.current.set(
              key,
              setTimeout(() => {
                setChecks((prev) => ({ ...prev, [key]: {} }));
              }, 15 * 60_000),
            );
          }
          setChecks((prev) => ({ ...prev, [key]: outcome }));
        }),
      );
      if (round === generation.current) await reload();
    } finally {
      running.current = false;
      setChecking(false);
    }
  }
  const others = h.sync.filter((s) => !h.ci.some((c) => c.target.remote === s.remote));
  return (
    <>
      <header className="health-heading">
        <div>
          <h2>
            <Icon name="branch" size={16} />
            {h.branch}
          </h2>
          {h.head ? (
            <span title={h.head.subject}>
              <code>{h.head.sha.slice(0, 8)}</code> · {h.head.subject}
            </span>
          ) : (
            <span>Choose a local branch to see its history</span>
          )}
        </div>
        <button
          className="btn small"
          disabled={checking}
          title={
            agents.some((c) => c.access?.via === 'claude')
              ? 'Includes one Claude turn per selected Claude source'
              : 'Find connections and check this branch'
          }
          onClick={() => void check()}
        >
          <Icon name="refresh" size={14} />
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </header>
      {(h.ci.length > 0 || others.length > 0) && (
        <section aria-label="Repositories" className="health-remotes">
          {h.ci.map((c) => {
            const key = repoKey(c.target);
            return (
              <Remote
                key={key}
                project={project}
                c={c}
                sources={sources}
                searching={searching}
                checking={checking}
                check={() => void check(key)}
                probe={checks[key]}
                sha={h.head?.sha}
                refresh={refresh}
                sync={h.sync.find((s) => s.remote === c.target.remote)}
                expanded={open === key}
                toggle={(show) => setOpen((current) => (show ? key : current === key ? '' : current))}
                reload={()=>reload()}
                notify={notify}
              />
            );
          })}
          {others.map((s) => (
            <div className="health-method" key={s.remote}>
              <Icon name="branch" size={16} />
              <strong>{s.remote}</strong>
              {syncText(s)}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
