// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { CiTarget } from '../health/ci';
import { object } from '../widget-sources/provider-schema';
import { commitId } from './git';
import { gitLabAccount, GitLabReadError, type Get } from './requests';

type Fields = Record<string, unknown>;
export type Operation = 'get_project' | 'get_current_user' | 'list_branches' | 'list_merge_requests' | 'get_merge_request' |
  'list_pipelines' | 'get_pipeline' | 'list_work_items';
type HistoryWindow = { event: 'created' | 'merged'; since: string; author?: string; authorId?: number; signal: AbortSignal };
export type ReadTool = (name: Operation, args: Fields, history?: HistoryWindow) => Promise<unknown>;
export type HistoryGet = Get & { <T>(endpoint: '/merge_requests/history', history: HistoryWindow): Promise<T> };

function invalid(): never {
  throw new GitLabReadError('GitLab returned incomplete or mismatched records. Verify the project in Connected tools.');
}

function numberId(value: unknown, kind = '') {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const prefix = 'gid://gitlab/' + kind + '/';
  const raw = kind && String(value).startsWith(prefix) ? String(value).slice(prefix.length) : String(value);
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
}

function record(value: unknown): Fields {
  if (!object(value) || value.error || value.errors || value.isError || value.ok === false ||
    [value.status, value.statusCode, value.code].some(v => /^[45]\d\d$/.test(String(v)))) invalid();
  return value;
}

// The GitLab MCP server returns both REST records and GraphQL connections.
// Unwrap only recognized containers. Never interpret free text as an empty result.
function unwrap(raw: unknown, fields: string[], envelopes?: Fields[]) {
  let value = raw;
  for (let i = 0; i < 5 && object(value); i++) {
    const row = record(value);
    envelopes?.push(row);
    if (row.iid !== undefined || row.status !== undefined) break;
    const key = [...fields, 'data', 'result'].find(k => Object.hasOwn(row, k));
    if (!key) break;
    value = row[key];
  }
  return value;
}

function page(raw: unknown, ...fields: string[]) {
  const envelopes: Fields[] = [];
  const data = unwrap(raw, fields, envelopes);
  const rows = object(data) ? data.nodes ?? data.items : data;
  if (!Array.isArray(rows) || rows.length > 100) invalid();
  // A sibling pageInfo can occur at any level, including {data:{workItems:[],pageInfo}}.
  let more: boolean | undefined;
  let cursor: unknown;
  for (const obj of envelopes) {
    const meta = obj.pageInfo ?? obj.page_info ?? obj.metadata;
    if (!object(meta)) continue;
    const flag = meta.hasNextPage ?? meta.has_next_page ?? meta.has_more;
    if (flag === undefined) continue;
    if (typeof flag !== 'boolean' || (more !== undefined && flag !== more)) invalid();
    more = flag;
    cursor = meta.endCursor ?? meta.end_cursor;
  }
  return { rows: rows.map(record), limited: more ?? rows.length === 100, cursor };
}

/** Adapt only repository reads. The URL is an internal operation key, never forwarded. */
export function gitLabToolReader(target: CiTarget, call: ReadTool, paginate = false): HistoryGet {
  const path = target.project;
  const origin = 'https://' + target.host + '/' + path;
  let project: number | undefined;
  let currentUser: unknown;
  const requests = new Map<string, Promise<ReturnType<typeof page>>>();

  function requestIdentity(row: Fields, expected?: number) {
    const iid = numberId(row.iid);
    const url = row.web_url ?? row.webUrl;
    const targetId = row.target_project_id ?? row.targetProjectId ?? (object(row.targetProject) ? row.targetProject.id : undefined);
    if (!iid || expected && iid !== expected ||
      url !== undefined && url !== origin + '/-/merge_requests/' + iid ||
      targetId !== undefined && numberId(targetId, 'Project') !== project ||
      url === undefined && targetId === undefined) invalid();
    return iid;
  }
  function request(row: Fields, expected?: number) {
    const iid = requestIdentity(row, expected);
    const source = object(row.sourceProject) ? row.sourceProject : {};
    const identity = row.source_project_id ?? row.sourceProjectId ?? source.id;
    const sourceId = numberId(identity, 'Project');
    if (identity != null && !sourceId) invalid();
    if (source.fullPath && sourceId && (source.fullPath === path) !== (sourceId === project)) invalid();
    const state = row.state;
    if (typeof state !== 'string' || !['opened', 'closed', 'merged', 'locked'].includes(state)) invalid();
    const branch = row.source_branch ?? row.sourceBranch;
    const base = row.target_branch ?? row.targetBranch;
    if ([branch, base].some(b => typeof b !== 'string' || !b || b.length > 512 || /[\s\x00-\x1f]/.test(b))) invalid();
    const draft = row.draft ?? row.work_in_progress;
    if (draft !== undefined && typeof draft !== 'boolean') invalid();
    const sha = row.sha ?? row.diffHeadSha;
    const merge = row.merge_commit_sha ?? row.mergeCommitSha;
    const squash = row.squash_commit_sha ?? row.squashCommitSha;
    for (const id of [sha, merge, squash]) {
      if (id !== undefined && id !== null && (typeof id !== 'string' || !commitId.test(id))) invalid();
    }
    return {
      iid, state, draft, source_branch: branch, target_branch: base, target_project_id: project,
      source_project_id: sourceId ?? (source.fullPath === path ? project : undefined),
      sha, detailed_merge_status: row.detailed_merge_status ?? row.detailedMergeStatus,
      merge_commit_sha: merge,
      squash_commit_sha: squash,
      head_pipeline: row.head_pipeline,
    };
  }
  async function detail(iid: number) {
    const raw = await call('get_merge_request', { project_id: path, merge_request_iid: iid });
    return request(record(unwrap(raw, ['merge_request', 'mergeRequest', 'project'])), iid);
  }
  // GitLab's native list tool has no branch filters. Share one bounded page per state across the plan.
  function list(state: string) {
    let data = requests.get(state);
    if (!data) {
      data = call('list_merge_requests', { project_id: path, state, first: 100 })
        .then(raw => page(raw, 'merge_requests', 'mergeRequests', 'project'));
      requests.set(state, data);
    }
    return data;
  }
  async function read(endpoint: string, history?: HistoryWindow) {
    if (endpoint === '/issues' || history) {
      if (history && (!project || endpoint !== '/merge_requests/history')) invalid();
      // One explicit Claude invocation. Codex can page on the same read-only tool connection.
      const items: Fields[] = [];
      const cursors = new Set<string>();
      let after: string | undefined;
      do {
        history?.signal.throwIfAborted();
        const args = { project_id: path, state: 'all', first: 100, ...(after && { after }) };
        const {rows, limited, cursor} = history
          ? page(await call('list_merge_requests', args, history), 'mergeRequests', 'merge_requests', 'project')
          : page(await call('list_work_items', { ...args, types: ['ISSUE'] }), 'workItems', 'work_items', 'project');
        history?.signal.throwIfAborted();
        // A chart needs exact target identity and timestamps, never branch,
        // pipeline or per-MR detail calls. Leave plan discovery unchanged.
        if (history) items.push(...rows.map(row => ({
          iid: requestIdentity(row), target_project_id: project, state: row.state,
          created_at: row.created_at ?? row.createdAt, merged_at: row.merged_at ?? row.mergedAt,
          author: object(row.author) ? { username: row.author.username,
            ...(row.author.id !== undefined && { id: numberId(row.author.id, 'User') ?? null }) } : undefined,
        })));
        else items.push(...rows);
        get.limited = limited;
        if (!get.limited || !paginate || cursors.size >= 9) break;
        if (typeof cursor !== 'string' || !cursor || cursor.length > 2048 || cursors.has(cursor)) break;
        cursors.add(cursor);
        after = cursor;
      } while (after);
      return items;
    }
    if (!endpoint) {
      const raw = await call('get_project', { project_id: path });
      const row = record(unwrap(raw, ['project']));
      const id = numberId(row.id ?? row.project_id, 'Project');
      const fullPath = row.path_with_namespace ?? row.full_path ?? row.fullPath ?? row.pathWithNamespace;
      const url = row.web_url ?? row.webUrl;
      if (!id || fullPath === undefined && url === undefined || fullPath !== undefined && fullPath !== path ||
        url !== undefined && url !== origin) invalid();
      project = id;
      // Only an explicit sibling of the verified project can identify the viewer.
      // Repository owner, permissions, and authors do not establish identity.
      const data = object(raw) && object(raw.data) ? raw.data : raw;
      currentUser = object(data) && data.project === row ? data.currentUser ?? data.current_user : undefined;
      return { id };
    }
    if (!project) invalid();
    if (endpoint === '/user') {
      if (currentUser === undefined) {
        const profile = await call('get_current_user', {});
        try { currentUser = unwrap(profile, ['currentUser', 'current_user', 'user']); }
        catch { return; }
      }
      if (!object(currentUser)) return;
      return gitLabAccount({ ...currentUser, id: numberId(currentUser.id, 'User') });
    }
    const [resource, params] = endpoint.split('?');
    const query = new URLSearchParams(params);
    if (resource.startsWith('/repository/branches/')) {
      const name = decodeURIComponent(resource.slice('/repository/branches/'.length));
      const raw = await call('list_branches', { id: path, search: name, per_page: 100 });
      const matches = page(raw, 'branches').rows.filter(b => b.name === name);
      const commit = matches[0]?.commit;
      if (matches.length !== 1 || !object(commit) || typeof commit.id !== 'string' || !commitId.test(commit.id)) invalid();
      return { commit: { id: commit.id } };
    }
    if (resource === '/merge_requests') {
      const state = query.get('state');
      if (state !== 'all' && state !== 'opened') invalid();
      const branch = query.get('source_branch');
      let { rows, limited } = await list(state);
      get.limited = limited;
      const partial = () => new GitLabReadError('The GitLab connection returned partial MR history. Check this branch in GitLab.');
      if (branch && limited) {
        // On long-lived repositories an old merged request can be outside the page. Check only
        // current requests, and only when both active states are fully accounted for.
        const opened = await list('opened');
        if (opened.limited || opened.rows.some(m => m.state !== 'opened')) throw partial();
        const locked = await list('locked');
        if (locked.limited || locked.rows.some(m => m.state !== 'locked')) throw partial();
        rows = [...opened.rows, ...locked.rows];
      }
      const normalized = rows.map(row => request(row));
      if (new Set(normalized.map(m => m.iid)).size !== rows.length ||
        state === 'opened' && normalized.some(m => m.state !== 'opened')) invalid();
      if (!branch) return normalized;
      const selected = normalized.filter(m => m.source_branch === branch && m.target_branch === query.get('target_branch'));
      // A compact listing can omit the fork identity or commit. Never infer either from a name.
      if (selected.length > 8) invalid();
      const verified = [];
      for (const m of selected) {
        const full = m.source_project_id && m.sha ? m : await detail(m.iid);
        if (full.state !== m.state || full.source_branch !== branch || full.target_branch !== m.target_branch ||
            m.source_project_id && full.source_project_id !== m.source_project_id || m.sha && m.sha !== full.sha) invalid();
        if (!full.source_project_id || !full.sha)
          throw new GitLabReadError('Open !' + m.iid + ' in GitLab. The connection omitted the source project or revision.');
        verified.push(full);
      }
      if (limited && !verified.some(m => m.source_project_id === project)) throw partial();
      return verified;
    }
    if (/^\/merge_requests\/[1-9]\d*$/.test(resource)) return detail(Number(resource.split('/')[2]));
    if (resource === '/pipelines') {
      const ref = query.get('ref');
      const raw = await call('list_pipelines', { id: path, ref, per_page: 100 });
      return page(raw, 'pipelines').rows.filter(p => p.project_id === project && p.ref === ref &&
        p.sha === query.get('sha') && p.source === 'push').sort((a, b) => Number(b.id) - Number(a.id));
    }
    if (/^\/pipelines\/[1-9]\d*$/.test(resource)) {
      const raw = await call('get_pipeline', { id: path, pipeline_id: Number(resource.split('/')[2]) });
      return record(unwrap(raw, ['pipeline']));
    }
    // Merge train and deployment metadata are optional and unavailable on this route.
    throw new GitLabReadError('This GitLab connection does not expose that check.');
  }
  const get: HistoryGet = <T>(endpoint: string, history?: HistoryWindow) => read(endpoint, history) as Promise<T>;
  return get;
}
