// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readCiToken, type CiTarget } from '../health/ci';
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
export async function gitlabReader(target: CiTarget): Promise<Get> {
  const { token } = await readCiToken(target).catch(() => {
    throw new GitLabReadError('Check direct GitLab access in Connected tools.');
  });
  const api = 'https://' + target.host + '/api/v4/projects/' + encodeURIComponent(target.project);
  return async <T>(endpoint: string) => {
    const response = await fetch(api + endpoint, {
      headers: token ? { 'PRIVATE-TOKEN': token } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    }).catch(() => {
      throw new GitLabReadError('Could not reach GitLab. Check your connection and try again.');
    });
    if (!response.ok) {
      const resource = endpoint.startsWith('/merge_requests') ? 'merge requests for ' :
        endpoint.startsWith('/repository/branches/') ? 'branches for ' : '';
      const help = [401, 403, 404].includes(response.status)
        ? 'Check the project path and read access in Connected tools.'
        : response.status === 429
          ? 'Wait for the rate limit to reset before checking again.'
          : 'Try again later.';
      throw new GitLabReadError('Direct couldn’t read ' + resource + target.project + ' (' + response.status + '). ' + help);
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new GitLabReadError('GitLab returned an unreadable response. Try again.');
    }
  };
}

// Only an explicit discovery request enumerates other branches. The periodic
// check reads selected branches and never stores unrelated MR descriptions.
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
        : !heads.has(branch) ? 'missing'
        : !commitId.test(m.sha) ? 'unverified'
        : valid.some(other => other !== m && other.source_branch === branch &&
          (other.source_project_id === id || !positive(other.source_project_id))) ? 'ambiguous'
        : heads.get(branch) === m.sha ? 'exact'
        : 'different';
      return { branch, request: m.iid, url: url(target, m.iid), draft: m.draft === true, match };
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
