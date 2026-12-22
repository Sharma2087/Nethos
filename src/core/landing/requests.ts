// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readCiToken, type CiTarget } from '../health/ci';
import { gitLabUsername } from '../widget-sources/gitlab-intent';
import { object } from '../widget-sources/provider-schema';
import { commitId } from './git';

export type Get = { <T>(endpoint: string): Promise<T>; limited?: boolean };
export type RequestLink = { projectId: number; branch: string; request: number; head: string };
export interface RequestStep {
  branch: string;
  head?: string;
  previous?: RequestLink;
}
export interface RequestGate {
  branch: string;
  request?: number;
  url?: string;
  source?: string;
  mergeStatus?: string;
  state?: 'opened' | 'closed' | 'merged' | 'locked';
  draft?: boolean;
  head?: string;
  mergedSha?: string;
  basePipeline?: { id: number; sha: string; state: string };
  issue?: string;
}
export interface Discovery {
  base: string;
  forge: string;
  limited: boolean;
  rows: {
    branch: string;
    request: number;
    url: string;
    draft: boolean;
    match: 'exact' | 'different' | 'missing' | 'fork' | 'ambiguous' | 'unverified';
  }[];
}
interface MR {
  iid: number;
  source_branch: string;
  target_branch: string;
  sha: string;
  source_project_id: number;
  target_project_id: number;
  state: RequestGate['state'];
  draft?: boolean;
  detailed_merge_status?: string;
  head_pipeline?: { sha: string; status: string; project_id?: number };
  merge_commit_sha?: string | null;
  squash_commit_sha?: string | null;
}
interface Pipeline {
  tag?: boolean;
  project_id: number;
  id: number;
  ref: string;
  sha: string;
  source: string;
  status: string;
}
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const label = (v: unknown) => (typeof v === 'string' && /^[a-z_]{1,64}$/.test(v) ? v : undefined);
const url = (target: CiTarget, iid: number) =>
  'https://' + target.host + '/' + target.project + '/-/merge_requests/' + iid;

// Keep raw provider response bodies and transport errors out of saved evidence and agent context.
export class GitLabReadError extends Error {}

/** Retain only the authenticated account's stable identity, never profile data. */
export function gitLabAccount(raw: unknown) {
  if (!object(raw) || raw.error || raw.errors || raw.isError || raw.ok === false || raw.bot === true ||
      raw.state !== undefined && raw.state !== 'active' ||
      typeof raw.id !== 'number' || !positive(raw.id) ||
      typeof raw.username !== 'string' || !gitLabUsername.test(raw.username)) return;
  return { id: raw.id, username: raw.username };
}

function directAccessIssue(status: number, resource: string, hasToken: boolean) {
  if (!hasToken) return 'GitLab couldn’t show ' + resource + ' (' + status +
    '). Direct sent no token. Check the path or change source.';
  if (status === 401) return 'GitLab rejected the Direct token (401). Check the account and token expiration.';
  if (status === 404 && resource === 'this project')
    return 'GitLab couldn’t find this project or allow access (404). Verify the path and the Direct token’s project access.';
  return 'GitLab couldn’t show ' + resource + ' (' + status + '). Check the account’s project access and read_api scope.';
}

export async function gitlabReader(target: CiTarget): Promise<Get> {
  const { token } = await readCiToken(target).catch(() => {
    throw new GitLabReadError('Check direct GitLab access in Connected tools.');
  });
  const api = 'https://' + target.host + '/api/v4';
  const project = api + '/projects/' + encodeURIComponent(target.project);
  let verified = false;
  return async <T>(endpoint: string) => {
    // A single same-host profile read, only after verifying the selected project.
    const self = endpoint === '/user';
    if (self && (!verified || !token)) return undefined as T;
    const response = await fetch(self ? api + '/user' : project + endpoint, {
      headers: token ? { 'PRIVATE-TOKEN': token } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    }).catch(() => {
      throw new GitLabReadError('Could not reach GitLab. Check your connection and try again.');
    });
    if (!response.ok) {
      if (self && [401, 403, 404].includes(response.status)) return undefined as T;
      const resource = endpoint.startsWith('/merge_requests') ? 'merge requests' :
        endpoint.startsWith('/repository/branches/') ? 'branches' : endpoint.startsWith('/pipelines') ? 'pipelines' :
        endpoint ? 'this result' : 'this project';
      if ([401, 403, 404].includes(response.status))
        throw new GitLabReadError(directAccessIssue(response.status, resource, !!token));
      const help = response.status === 429 ? 'Wait for the rate limit to reset.' : 'Try again later.';
      throw new GitLabReadError('GitLab couldn’t show ' + resource + ' (' + response.status + '). ' + help);
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new GitLabReadError('GitLab returned an unreadable response. Try again.');
    }
    if (self) return gitLabAccount(data) as T;
    if (!endpoint) {
      const path = (data as { path_with_namespace?: unknown } | null)?.path_with_namespace;
      if (typeof path !== 'string' || path.toLowerCase() !== target.project.toLowerCase())
        throw new GitLabReadError('GitLab returned a different or incomplete project. Check the selected repository.');
      verified = true;
    }
    return data as T;
  };
}

// Keep revision evidence server-side. The renderer needs only eligibility.
const revisions = new WeakMap<Discovery['rows'][number], string>();
export function recheckLocalMatches(list: Discovery, heads: Map<string,string>): Discovery {
  return {...list, rows:list.rows.map(row => {
    if (row.match === 'ambiguous' || row.match === 'fork' || row.match === 'unverified') return row;
    const head = revisions.get(row);
    const updated: Discovery['rows'][number] = {...row, match: !head ? 'unverified' : !heads.has(row.branch) ? 'missing' :
      heads.get(row.branch) === head ? 'exact' : 'different'};
    if (head) revisions.set(updated,head);
    return updated;
  })};
}

// Only the bounded project overview and MR picker enumerate other branches.
export async function discoverRequests(
  target: CiTarget,
  base: string,
  heads: Map<string, string>,
  get: Get,
): Promise<Discovery> {
  const id = (await get<{ id: number }>(''))?.id;
  if (!positive(id)) throw Error('GitLab project identity unavailable.');
  const candidates = await get<MR[]>(
    '/merge_requests?' +
      new URLSearchParams({
        state: 'opened',
        scope: 'all',
        target_branch: base,
        order_by: 'updated_at',
        sort: 'desc',
        per_page: '100',
      }),
  );
  if (!Array.isArray(candidates)) throw Error('GitLab could not list merge requests.');
  const valid = candidates
    .slice(0, 100)
    .filter(
      (m) =>
        m &&
        positive(m.iid) &&
        m.target_project_id === id &&
        m.state === 'opened' &&
        m.target_branch === base &&
        typeof m.source_branch === 'string' &&
        m.source_branch.length > 0,
    );
  return {
    base,
    forge: 'https://' + target.host + '/' + target.project,
    limited: candidates.length >= 100 || get.limited === true,
    rows: valid.map((m) => {
      const branch = m.source_branch;
      const match = !positive(m.source_project_id) ? 'unverified'
        : m.source_project_id !== id ? 'fork'
        : !commitId.test(m.sha) ? 'unverified'
        : valid.some(other => other !== m && other.source_branch === branch &&
          (other.source_project_id === id || !positive(other.source_project_id))) ? 'ambiguous'
        : !heads.has(branch) ? 'missing'
        : heads.get(branch) === m.sha ? 'exact'
        : 'different';
      const row: Discovery['rows'][number] = {branch, request:m.iid, url:url(target,m.iid), draft:m.draft===true,match};
      if (commitId.test(m.sha)) revisions.set(row,m.sha);
      return row;
    }),
  };
}

// A green branch, MR or train job is not a post-merge push pipeline. Query
// the exact landing revision, even after the target has advanced again.
async function basePipeline(get: Get, project: number, base: string, sha: string) {
  const rows = await get<Pipeline[]>(
    '/pipelines?' +
      new URLSearchParams({
        ref: base,
        sha,
        source: 'push',
        order_by: 'id',
        sort: 'desc',
        per_page: '1',
      }),
  );
  const p = rows?.[0];
  const valid = (p: Pipeline) =>
    !!p && p.ref === base && p.sha === sha && p.project_id === project && p.source === 'push' && positive(p.id);
  if (!Array.isArray(rows) || !valid(p)) return;
  // List results omit the tag flag. Tags can have the same name as a branch.
  const detail = await get<Pipeline>('/pipelines/' + p.id);
  if (!valid(detail) || detail.id !== p.id || detail.tag !== false) return;
  return { id: p.id, sha, state: label(detail.status) ?? 'unknown' };
}

export async function readRequest(
  get: Get,
  target: CiTarget,
  project: number,
  base: string,
  step: RequestStep,
): Promise<RequestGate> {
  const { branch, head, previous } = step;
  const missing = { branch, issue: 'No matching merge request. Check the source branch and target in GitLab.' };
  const ambiguous = { branch, issue: 'Several MRs may match. Review the source and target in GitLab.' };
  const changed = { branch, issue: 'The merge request changed. Check again before proceeding.' };
  const matches = (m: MR) =>
    m.source_project_id === project &&
    m.target_project_id === project &&
    m.source_branch === branch &&
    m.target_branch === base &&
    positive(m.iid);
  let candidate: Pick<MR, 'iid' | 'sha' | 'state'>;
  if (!head) {
    if (
      !previous ||
      previous.projectId !== project ||
      previous.branch !== branch ||
      !positive(previous.request) ||
      !commitId.test(previous.head)
    )
      return missing;
    candidate = { iid: previous.request, sha: previous.head, state: undefined };
  } else {
    const all = await get<MR[]>(
      '/merge_requests?' +
        new URLSearchParams({
          state: 'all',
          scope: 'all',
          source_branch: branch,
          target_branch: base,
          order_by: 'updated_at',
          sort: 'desc',
          per_page: '100',
        }),
    );
    if (!Array.isArray(all) || all.length >= 100)
      return { branch, issue: 'MR history is incomplete. Check this branch in GitLab.' };
    const exact = all.filter(matches);
    const active = exact.filter((m) => m.state === 'opened' || m.state === 'locked');
    // Never silently substitute a prior merge for a newer open request on a reused branch.
    const candidates = active.length ? active : exact.filter((m) => m.sha === head);
    if (candidates.length !== 1) return candidates.length ? ambiguous : missing;
    candidate = candidates[0];
  }
  const mr = await get<MR>('/merge_requests/' + candidate.iid);
  if (
    !mr ||
    !matches(mr) ||
    mr.iid !== candidate.iid ||
    !commitId.test(mr.sha) ||
    mr.sha !== candidate.sha ||
    !mr.state ||
    !['opened', 'closed', 'merged', 'locked'].includes(mr.state) ||
    (candidate.state && candidate.state !== mr.state)
  )
    return changed;
  if (mr.sha !== (head ?? previous?.head))
    return {
      branch,
      issue: 'Merge request and local branch revisions differ. Compare the GitLab and local tips.',
    };
  const gate: RequestGate = {
    branch,
    request: mr.iid,
    head: mr.sha,
    url: url(target, mr.iid),
    state: mr.state,
    draft: mr.draft === true,
    mergeStatus: label(mr.detailed_merge_status),
  };
  if (
    mr.head_pipeline?.sha === mr.sha &&
    (mr.head_pipeline.project_id === undefined || mr.head_pipeline.project_id === project)
  )
    gate.source = label(mr.head_pipeline.status);
  if (mr.state === 'merged') {
    const sha = mr.merge_commit_sha ?? mr.squash_commit_sha;
    if (!sha || !commitId.test(sha))
      return { ...gate, issue: 'GitLab has not confirmed the resulting commit. Check again.' };
    gate.mergedSha = sha;
    try {
      gate.basePipeline = await basePipeline(get, project, base, sha);
    } catch {
      /* A missing pipeline is never a pass. */
    }
  }
  return gate;
}
