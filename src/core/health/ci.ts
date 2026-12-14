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

function parseRemote(url: string): { host: string; path: string } | undefined {
  const ssh = url.match(/^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/);
  if (ssh) return { host: ssh[1], path: ssh[2] };
  const http = url.match(/^https?:\/\/(?:[^@/]+@)?([^/]+)\/(.+?)(?:\.git)?\/?$/);
  if (http) return { host: http[1], path: http[2] };
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  // A redirect would carry the token to another address, so it is reported, never followed.
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Nethos', ...headers }, signal: AbortSignal.timeout(12_000), redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) throw new HttpError(res.status, `redirected to ${res.headers.get('location') ?? 'another address'}`);
  if (!res.ok) throw new HttpError(res.status, `${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

const GITLAB_STATUS: Record<string, RunStatus> = {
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
  tokenHelp: 'A personal access token with the read_api scope (GitLab → Preferences → Access tokens).',
  target(remote, url) {
    const r = parseRemote(url);
    if (r && (/gitlab/i.test(r.host) || remote.toLowerCase()==='gitlab')) return { provider: 'gitlab', host: r.host, project: r.path, remote };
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

function githubStatus(status: string, conclusion: string | null): RunStatus {
  if (status !== 'completed') return status === 'in_progress' ? 'running' : 'pending';
  if (conclusion === 'success') return 'success';
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'startup_failure') return 'failed';
  if (conclusion === 'cancelled') return 'canceled';
  if (conclusion === 'skipped' || conclusion === 'neutral') return 'skipped';
  return 'other';
}

const githubApi = (host: string) => (host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`);

async function githubRuns(t: CiTarget, query: string, token?: string): Promise<CiRun[]> {
  const body = await getJson<{ workflow_runs: { id: number; head_sha: string; status: string; conclusion: string | null; html_url: string; name: string; updated_at: string }[] }>(
    `${githubApi(t.host)}/repos/${t.project}/actions/runs?${query}&per_page=30`,
    token ? { authorization: `Bearer ${token}` } : {},
  );
  return body.workflow_runs.map((r) => ({ id: String(r.id), status: githubStatus(r.status, r.conclusion), sha: r.head_sha, at: Date.parse(r.updated_at), url: r.html_url, name: r.name }));
}

export const github: CiProvider = {
  id: 'github',
  label: 'GitHub Actions',
  tokenHelp: 'A token that can read Actions (fine-grained: Actions read-only). Public repositories work without one.',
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

export const saveCiToken = (host: string, token: string): Promise<boolean> => saveSecret(account(host), token);

export function explainCiError(e: unknown, hasToken: boolean): string {
  if (e instanceof HttpError) {
    if (e.status === 401) return hasToken ? 'The saved token was rejected. Save a new one.' : 'Needs a token to read pipelines.';
    if (e.status === 403) return hasToken ? 'The token can’t read pipelines for this project.' : 'Needs a token to read pipelines.';
    if (e.status === 404) return hasToken ? 'Project not found with this token.' : 'Private project: needs a token to read pipelines.';
    return `CI API error: ${e.message}`;
  }
  return `Couldn’t reach the CI API: ${(e as Error).message}`;
}
