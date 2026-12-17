// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readSecret, saveSecret } from '../keychain';

/**
 * CI pipelines for the base branch, read from the forge's API. A provider maps
 * a git remote to a project on its host and lists recent runs for a branch.
 * Add a provider (Jenkins, Buildkite, …) by implementing CiProvider and listing it.
 */

export type RunStatus = 'success' | 'failed' | 'running' | 'pending' | 'canceled' | 'skipped' | 'other';

export interface CiRun {
  id: string;
  status: RunStatus;
  sha: string;
  at: number;
  url?: string;
  /** Workflow name (GitHub) or pipeline source (GitLab). */
  name?: string;
  failedJobs?: string[];
}

export interface CiTarget {
  provider: string;
  host: string;
  /** owner/repo or group/subgroup/project. */
  project: string;
  remote: string;
}

export interface CiProvider {
  id: string;
  label: string;
  tokenHelp: string;
  target(remote: string, url: string): CiTarget | undefined;
  runs(t: CiTarget, ref: string, token?: string): Promise<CiRun[]>;
  /** Runs for one commit, whatever ref started them (branch, merge request, pull request). */
  runsForSha(t: CiTarget, sha: string, token?: string): Promise<CiRun[]>;
  failedJobs(t: CiTarget, run: CiRun, token?: string): Promise<string[]>;
  /** Failed test names from the run's test reports, where the forge keeps them. */
  failedTests?(t: CiTarget, run: CiRun, token?: string): Promise<string[]>;
}

export function parseRemote(url: string): { host: string; path: string } | undefined {
  // Ports on SSH URLs belong to SSH. In scp syntax everything after ":" is a path.
  let host = '', path = '';
  try {
    if (/^(ssh|https?):\/\//i.test(url)) {
      const remote = new URL(url);
      host = remote.protocol === 'ssh:' ? remote.hostname : remote.host;
      path = decodeURIComponent(remote.pathname.slice(1));
    } else {
      const parts = /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(url);
      if (!parts) return;
      [, host, path] = parts;
    }
  } catch { return; }
  path = path.replace(/\/$/, '').replace(/\.git$/, '');
  if (!/^[\w.-]+(?::\d+)?$/.test(host) || !path.includes('/') ||
    path.split('/').some(part => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) return;
  return { host:host.toLowerCase(), path };
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  // A redirect would carry the token to another address, so it is reported, never followed.
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Nethos', ...headers }, signal: AbortSignal.timeout(12_000), redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) throw new HttpError(res.status, 'The server redirected the request. Check the repository web address.');
  if (!res.ok) throw new HttpError(res.status, `${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export const GITLAB_STATUS: Record<string, RunStatus> = {
  success: 'success',
  failed: 'failed',
  running: 'running',
  pending: 'pending',
  created: 'pending',
  preparing: 'pending',
  waiting_for_resource: 'pending',
  scheduled: 'pending',
  canceled: 'canceled',
  skipped: 'skipped',
};

async function gitlabPipelines(t: CiTarget, query: string, token?: string): Promise<CiRun[]> {
  const api = `https://${t.host}/api/v4/projects/${encodeURIComponent(t.project)}`;
  const rows = await getJson<{ id: number; sha: string; status: string; web_url: string; source?: string; created_at: string; updated_at: string }[]>(
    `${api}/pipelines?${query}&order_by=id&sort=desc`,
    token ? { 'PRIVATE-TOKEN': token } : {},
  );
  return rows.map((p) => ({ id: String(p.id), status: GITLAB_STATUS[p.status] ?? 'other', sha: p.sha, at: Date.parse(p.updated_at || p.created_at), url: p.web_url, name: p.source }));
}

export const gitlab: CiProvider = {
  id: 'gitlab',
  label: 'GitLab',
  tokenHelp: 'Use a GitLab token with read_api and access to this project’s pipelines.',
  target(remote, url) {
    const r = parseRemote(url);
    if (r && (/gitlab/i.test(r.host) || (remote.toLowerCase()==='gitlab' && !/github/i.test(r.host)))) return { provider: 'gitlab', host: r.host, project: r.path, remote };
  },
  async runs(t, ref, token) {
    return gitlabPipelines(t, `ref=${encodeURIComponent(ref)}&per_page=20`, token);
  },
  async runsForSha(t, sha, token) {
    return gitlabPipelines(t, `sha=${encodeURIComponent(sha)}&per_page=10`, token);
  },
  async failedTests(t, run, token) {
    const api = `https://${t.host}/api/v4/projects/${encodeURIComponent(t.project)}`;
    const report = await getJson<{ total_count?: number; test_suites?: { name: string; test_cases?: { name: string; classname?: string; status: string }[] }[] }>(
      `${api}/pipelines/${run.id}/test_report`,
      token ? { 'PRIVATE-TOKEN': token } : {},
    );
    const out: string[] = [];
    for (const suite of report.test_suites ?? [])
      for (const c of suite.test_cases ?? []) if (c.status === 'failed' || c.status === 'error') out.push(c.classname ? `${c.classname}::${c.name}` : c.name);
    return [...new Set(out)].slice(0, 300);
  },
  async failedJobs(t, run, token) {
    const api = `https://${t.host}/api/v4/projects/${encodeURIComponent(t.project)}`;
    const jobs = await getJson<{ name: string; stage: string }[]>(`${api}/pipelines/${run.id}/jobs?scope[]=failed&per_page=50`, token ? { 'PRIVATE-TOKEN': token } : {});
    return jobs.map((j) => `${j.stage}: ${j.name}`);
  },
};

export function githubStatus(status: string, conclusion: string | null): RunStatus {
  if (status !== 'completed') return status === 'in_progress' ? 'running' : 'pending';
  if (conclusion === 'success') return 'success';
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'startup_failure') return 'failed';
  if (conclusion === 'cancelled') return 'canceled';
  if (conclusion === 'skipped' || conclusion === 'neutral') return 'skipped';
  return 'other';
}

export const githubApi = (host: string) => (host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`);

async function githubRuns(t: CiTarget, query: string, token?: string): Promise<CiRun[]> {
  const body = await getJson<{ workflow_runs: { id: number; head_sha: string; status: string; conclusion: string | null; html_url: string; name: string; updated_at: string }[] }>(
    `${githubApi(t.host)}/repos/${t.project}/actions/runs?${query}&per_page=30`,
    token ? { authorization: `Bearer ${token}` } : {},
  );
  if ('error' in body || 'errors' in body || !Array.isArray(body.workflow_runs)) throw new Error('Invalid Actions response');
  return body.workflow_runs.map((r) => ({ id: String(r.id), status: githubStatus(r.status, r.conclusion), sha: r.head_sha, at: Date.parse(r.updated_at), url: r.html_url, name: r.name }));
}

export const github: CiProvider = {
  id: 'github',
  label: 'GitHub Actions',
  tokenHelp: 'Select this repository and grant Actions read access. Metadata alone is insufficient.',
  target(remote, url) {
    const r = parseRemote(url);
    if (r && /github/i.test(r.host)) return { provider: 'github', host: r.host, project: r.path, remote };
  },
  async runs(t, ref, token) {
    return githubRuns(t, `branch=${encodeURIComponent(ref)}`, token);
  },
  async runsForSha(t, sha, token) {
    return githubRuns(t, `head_sha=${encodeURIComponent(sha)}`, token);
  },
  async failedJobs(t, run, token) {
    const body = await getJson<{ jobs: { name: string; conclusion: string | null }[] }>(
      `${githubApi(t.host)}/repos/${t.project}/actions/runs/${run.id}/jobs?per_page=100`,
      token ? { authorization: `Bearer ${token}` } : {},
    );
    return body.jobs.filter((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out').map((j) => j.name);
  },
};

export const CI_PROVIDERS: CiProvider[] = [gitlab, github];

// ---- Tokens: environment first, then the macOS Keychain ----

const account = (host: string) => `ci-token:${host}`;
/** Environment tokens are for the public hosts only: a self-hosted or aliased host gets its own Keychain token. */
const ENV: Record<string, { host: string; names: string[] }> = {
  gitlab: { host: 'gitlab.com', names: ['GITLAB_TOKEN', 'CI_JOB_TOKEN'] },
  github: { host: 'github.com', names: ['GITHUB_TOKEN', 'GH_TOKEN'] },
};

export async function readCiToken(t: CiTarget): Promise<{ token?: string; source?: 'env' | 'keychain' }> {
  const env = ENV[t.provider];
  const { value, source } = await readSecret(account(t.host), env && t.host.toLowerCase() === env.host ? env.names : []);
  return value ? { token: value, source } : {};
}

export async function verifyCiProject(t: CiTarget, token: string) {
  const gitlab = t.provider === 'gitlab';
  const url = gitlab ? `https://${t.host}/api/v4/projects/${encodeURIComponent(t.project)}` :
    `${githubApi(t.host)}/repos/${t.project}`;
  const result = await getJson<{path_with_namespace?:string; full_name?:string}>(url,
    gitlab ? {'PRIVATE-TOKEN':token} : {authorization:`Bearer ${token}`});
  if ((gitlab ? result.path_with_namespace : result.full_name)?.toLowerCase() !== t.project.toLowerCase())
    throw new Error('The returned project does not match the selected repository.');
}

const saveCiToken = (host: string, token: string): Promise<boolean> => saveSecret(account(host), token);

/** Only save after two successful reads. A visible project can have private CI. */
export async function saveVerifiedCiToken(t: CiTarget, branch: string, token: string, save = saveCiToken) {
  const provider = CI_PROVIDERS.find((p) => p.id === t.provider);
  if (!provider) throw new Error('Choose a supported repository.');
  try {
    await verifyCiProject(t, token);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403)
      throw new Error('The host refused repository metadata access. Check the selected repository and account.');
    throw new Error(explainCiError(e, true, t.provider));
  }
  try {
    await provider.runs(t, branch, token);
  } catch (e) {
    throw new Error('Repository metadata verified. ' + explainCiError(e, true, t.provider, true));
  }
  return save(t.host, token).catch(() => false);
}

export function explainCiError(e: unknown, hasToken: boolean, provider?: string, verifiedProject = false): string {
  const what = provider === 'github' ? 'Actions runs' : 'pipelines';
  if (e instanceof HttpError) {
    if (e.status === 401) return hasToken ? 'This token was rejected. Check the account and its expiration.' : 'Choose a source with read access to ' + what + '.';
    if (e.status === 403 || (verifiedProject && e.status === 404))
      return 'Couldn’t read ' + what + '. Check ' + (provider === 'github' ? 'Actions read access for this repository.' : 'pipeline visibility and GitLab read_api access.');
    if (e.status === 404) return 'Couldn’t verify this project. Check the host, repository path and account access.';
    if (e.status === 429) return 'The host rate limit was reached. Try again later.';
    if (e.status >= 300 && e.status < 400) return e.message;
    return 'The CI API returned HTTP ' + e.status + '. Try again later.';
  }
  return 'Couldn’t verify the CI response. Check the repository address and connection.';
}

/** One commit's runs to a verdict: GitHub runs one per workflow, GitLab one pipeline (the newest). */
export function judgeCommit(provider: string, runs: CiRun[]): { verdict: 'passing' | 'failing' | 'running' | 'none' | 'unknown'; decisive: CiRun[] } {
  if (!runs.length) return { verdict: 'none', decisive: [] };
  let latest: CiRun[];
  if (provider === 'github') {
    const seen = new Set<string>();
    latest = runs.filter((r) => !seen.has(r.name ?? '') && seen.add(r.name ?? ''));
  } else latest = [runs[0]];
  if (latest.some((r) => r.status === 'failed')) return { verdict: 'failing', decisive: latest.filter((r) => r.status === 'failed') };
  if (latest.some((r) => r.status === 'running' || r.status === 'pending')) return { verdict: 'running', decisive: latest };
  if (latest.some(r=>r.status==='success') && latest.every((r) => r.status === 'success' || r.status === 'skipped')) return { verdict: 'passing', decisive: latest };
  return { verdict: 'unknown', decisive: latest };
}
