// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { preferredRepository } from '../../repository-choice';
import { parseRemote, type CiTarget } from '../../health/ci';
import { ciTargets, healthRoutes, type Access } from '../../health/routes';
import { GitLabReadError, type Get } from '../../landing/requests';
import { withGitLabSource } from '../../landing/source';
import { object } from '../../widget-sources/provider-schema';
import { keyOf } from './tasks';
import type { Tracker, TrackerConfig, TrackerContext, TrackerFeature, TrackerTicket } from './types';

export interface GitLabSource {
  repo?: string;
  via?: Access['via'];
  implicit?: boolean;
  choices: { repo: string; via: Access['via']; implicit?: boolean }[];
  target?: CiTarget;
  route?: Access;
  version: number;
}

/** A saved URL selects a current project remote. It never supplies an API endpoint. */
export function gitlabSource(project: TrackerContext['project'], config: TrackerConfig, routes = healthRoutes): GitLabSource {
  const rows = (project.remotes ? ciTargets(project) : []).filter(t => t.provider === 'gitlab').map(target => ({
    repo: 'https://' + target.host + '/' + target.project, target, route: routes.route(project, target),
  }));
  const selected = config.repository ? rows.find(r => r.repo === config.repository) :
    preferredRepository(rows, r => r.route) ?? (rows.length === 1 ? rows[0] : undefined);
  return {
    ...selected, via: selected?.route.via, implicit: selected?.route.implicit, version: routes.version(project),
    choices: rows.map(({ repo, route }) => ({ repo, via: route.via, implicit: route.implicit })),
  };
}

function invalid(): never {
  throw new GitLabReadError('GitLab Issues returned conflicting or incomplete records. Check the repository and refresh.');
}

function date(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

function issueTicket(row: unknown, repo: string, projectId?: number): TrackerTicket {
  if (!object(row) || row.error || row.errors || row.isError || row.ok === false ||
      (projectId !== undefined && row.project_id !== projectId)) invalid();
  const iid = row.iid;
  if ((typeof iid !== 'string' && typeof iid !== 'number') || !/^[1-9]\d*$/.test(String(iid)) ||
      !Number.isSafeInteger(Number(iid))) invalid();
  const url = row.web_url ?? row.webUrl;
  if (typeof url !== 'string' || !['/-/issues/', '/-/work_items/', '/issues/'].some(part => url === repo + part + iid))
    invalid();
  const kind = row.issue_type ?? row.workItemType ?? row.work_item_type;
  const type = object(kind) ? kind.name : kind;
  if (type === undefined ? url.includes('/-/work_items/') : typeof type !== 'string' || type.toLowerCase() !== 'issue')
    invalid();
  if (typeof row.title !== 'string' || !row.title.trim() || (row.state !== 'opened' && row.state !== 'closed')) invalid();
  const closed = row.state === 'closed';
  const updatedAt = date(row.updated_at ?? row.updatedAt);
  const createdAt = date(row.created_at ?? row.createdAt);
  const closedAt = closed ? date(row.closed_at ?? row.closedAt) : undefined;
  // Work item lists often omit closedAt. Last edit time is never a completion date.
  const doneAt = closedAt && closedAt <= Date.now() && (!createdAt || closedAt >= createdAt) &&
    (!updatedAt || closedAt <= updatedAt) ? closedAt : undefined;
  const labels = Array.isArray(row.labels) ? row.labels.filter((l): l is string => typeof l === 'string') : [];
  const state = labels.map(l => l.toLowerCase().replace(/^(?:workflow|status)::/, ''));
  const status = closed ? 'done' : state.includes('blocked') ? 'blocked' : state.includes('in review') ? 'review'
    : state.includes('in progress') ? 'active' : 'todo';
  const first = Array.isArray(row.assignees) ? row.assignees[0] : row.assignee;
  return {
    id: '#' + iid, canonicalId: 'gitlab:' + repo + '#' + iid, title: row.title.trim(), type: 'Issue',
    url, status, rawStatus: status === 'todo' || closed ? row.state : status, depends: [], updatedAt, doneAt,
    assignee: object(first) && typeof first.username === 'string' ? first.username : undefined,
    phase: object(row.milestone) && typeof row.milestone.title === 'string' ? row.milestone.title : undefined,
    sp: typeof row.weight === 'number' && Number.isSafeInteger(row.weight) && row.weight >= 0 ? row.weight : undefined,
    estimateUnit: 'GitLab weight',
  };
}

export async function readGitLabIssues(ctx: TrackerContext, target: CiTarget, via: Access['via'], get: Get): Promise<TrackerFeature[]> {
  const repo = 'https://' + target.host + '/' + target.project;
  const tickets: TrackerTicket[] = [];
  const ids = new Set<string>();
  let projectId: number | undefined;
  if (via === 'direct') {
    const meta = await get<Record<string, unknown>>('');
    if (!object(meta) || typeof meta.id !== 'number' || !Number.isSafeInteger(meta.id) || meta.id <= 0 ||
      meta.path_with_namespace !== target.project || meta.web_url !== repo) invalid();
    if (meta.issues_enabled === false || meta.issues_access_level === 'disabled')
      throw new GitLabReadError('Issues are turned off for this GitLab project.');
    projectId = meta.id;
  }
  let partial = false;
  for (let page = 1; page <= 10; page++) {
    const endpoint = via === 'direct'
      ? '/issues?scope=all&state=all&issue_type=issue&order_by=created_at&sort=desc&per_page=100&page=' + page
      : '/issues';
    const rows = await get<unknown>(endpoint);
    if (!Array.isArray(rows) || rows.length > (via === 'direct' ? 100 : 1000)) invalid();
    for (const row of rows) {
      const ticket = issueTicket(row, repo, projectId);
      if (ids.has(ticket.id)) invalid();
      ids.add(ticket.id);
      tickets.push(ticket);
    }
    partial = via === 'direct' ? rows.length === 100 : !!get.limited;
    if (!partial || via !== 'direct') break;
  }
  if (partial) ctx.scopeIncomplete?.('GitLab returned a partial issue list. Open the project for the full backlog.');
  if (!tickets.length) return [];
  const undated = tickets.some(t => t.status === 'done' && t.doneAt === undefined);
  return [{
    id: 'gitlab:' + repo, key: keyOf(target.project.split('/').at(-1)!), title: 'GitLab Issues', area: target.project,
    url: repo + '/-/issues', tickets, hasStatus: true, liveStatus: true,
    scopeComplete: !partial, historyComplete: !partial && !undated, dependencyLinksIncomplete: true,
    warnings: undated ? ['GitLab omitted some closing dates. Those issues count as closed but cannot establish pace.'] : [],
    updatedAt: Math.max(...tickets.map(t => t.updatedAt ?? 0)) || undefined,
  }];
}

async function collect(ctx: TrackerContext) {
  const current = gitlabSource(ctx.project, ctx.config);
  const { target, route } = current;
  if (!target || !route) throw new GitLabReadError(current.choices.length
    ? 'Choose a GitLab repository in Plan → Trackers.' : 'This project has no GitLab remote.');
  if (ctx.gitlab && (ctx.gitlab.version !== current.version || ctx.gitlab.repo !== current.repo ||
    ctx.gitlab.route?.id !== route.id)) throw new GitLabReadError('GitLab access changed. Refresh GitLab Issues.');
  if (route.implicit || route.via === 'local')
    throw new GitLabReadError('Choose a GitLab source in Trackers or Connected tools to read issues.');
  if (route.via === 'claude' && ctx.explicit !== true)
    throw new GitLabReadError('Refresh GitLab Issues to read this project through Claude.');
  return withGitLabSource(ctx.project, target, route, get => readGitLabIssues(ctx, target, route.via, get));
}

export const gitlabTracker: Tracker = {
  id: 'gitlab', label: 'GitLab Issues',
  description: 'Track open and closed issues from the GitLab repository selected in Connected tools.',
  defaultEnabled: false, ttlMs: 5 * 60_000,
  fields: [{ key: 'repository', label: 'Repository', placeholder: 'Use the connected repository' }],
  validate(config) {
    const repository = String(config.repository ?? '').trim();
    if (repository) {
      const parsed = parseRemote(repository);
      if (!parsed || repository !== 'https://' + parsed.host + '/' + parsed.path)
        throw new Error('Choose the exact GitLab repository URL for this project.');
    }
    return { enabled: config.enabled, repository };
  },
  async setupOptions(ctx) {
    const source = gitlabSource(ctx.project, ctx.config);
    return {
      projects: source.choices.map(({ repo }) => ({ id: repo, label: repo.slice('https://'.length) })),
      teams: [], versionsByProject: {}, complete: true, diagnostics: [],
    };
  },
  collect,
  async test(ctx) {
    let partial = false;
    const [feature] = await collect({ ...ctx, scopeIncomplete: message => {
      partial = true;
      ctx.scopeIncomplete?.(message);
    } });
    return 'Read ' + (feature?.tickets.length ?? 0) + ' GitLab issues' + (partial ? ' (partial list).' : '.');
  },
};
