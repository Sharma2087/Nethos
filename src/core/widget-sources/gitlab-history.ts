// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { ciTargets, healthRoutes } from '../health/routes';
import type { HistoryGet } from '../landing/mcp';
import { gitLabAccount, GitLabReadError } from '../landing/requests';
import { withGitLabSource } from '../landing/source';
import { preferredRepository } from '../repository-choice';
import type { Project } from '../types';
import type { ActivityEvent } from './activity';
import { gitLabIdentityPrompt, type GitLabFilter, type GitLabSource } from './gitlab-intent';
import { object } from './provider-schema';

const fingerprint = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Only project remotes and saved routes can supply a target. The picker never
// probes the host, spends a model turn, or supplies an endpoint for a read.
function repositories(project: Project) {
  const rows = ciTargets(project).filter(t => t.provider === 'gitlab').map(target => ({
    target, route: healthRoutes.route(project, target),
  }));
  const preferred = preferredRepository(rows, row => row.route);
  return rows.map(row => {
    const { target, route } = row;
    const repository = target.host + '/' + target.project;
    const available = !route.implicit && route.via !== 'local';
    const source: GitLabSource = {
      id: fingerprint('gitlab', project.id, project.root, repository, route.via, route.id),
      repository, via: route.via, available, preferred: row === preferred,
      ...(!available && { reason: 'Choose a source for '+repository+' in Connected tools → Repositories.' }),
    };
    return { source, target, route };
  });
}

export function gitLabSources(project: Project): GitLabSource[] {
  return repositories(project).map(row => row.source);
}

function invalid(): never {
  throw new GitLabReadError('GitLab returned incomplete or conflicting merge requests. Check the repository and refresh.');
}

function timestamp(raw: unknown, event: GitLabFilter['event']) {
  if (typeof raw === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(raw)) {
    const time = Date.parse(raw);
    if (Number.isFinite(time) && new Date(raw.slice(0, 10)).toISOString().slice(0, 10) === raw.slice(0, 10)) return time;
  }
  throw new GitLabReadError('GitLab omitted a valid ' + (event === 'merged' ? 'merge' : 'creation') +
    ' date. Choose another GitLab source in Connected tools.');
}

/** Consume only verified project records. Keep branch names, titles and authors out of widget storage. */
export async function gitLabHistoryEvents(get: HistoryGet, source: GitLabSource, filter: GitLabFilter, since: number,
  pin: string | undefined, signal: AbortSignal) {
  signal.throwIfAborted();
  const project = await get<unknown>('');
  signal.throwIfAborted();
  if (!object(project) || typeof project.id !== 'number' || !Number.isSafeInteger(project.id) || project.id < 1) invalid();
  if (project.merge_requests_enabled === false || project.merge_requests_access_level === 'disabled')
    throw new GitLabReadError('Merge requests are disabled for this GitLab project.');
  const self = filter.mine ? gitLabAccount(await get<unknown>('/user')) : undefined;
  signal.throwIfAborted();
  if (filter.mine && !self) throw new GitLabReadError(gitLabIdentityPrompt);
  const identity = self ? fingerprint(source.id, project.id, self.id) : fingerprint(source.id, project.id);
  if (pin !== undefined && pin !== identity)
    throw new GitLabReadError('The GitLab project or account changed. Review the source and preview the widget again.');

  const merged = filter.event === 'merged';
  const author = (self?.username ?? filter.author)?.toLowerCase();
  const from = new Date(since - 1).toISOString();
  // Older MRs may have merged recently. updated_after narrows the direct
  // listing, but only merged_at establishes the actual merge date.
  const query = new URLSearchParams({
    scope: 'all', state: 'all', per_page: '100', sort: 'desc', order_by: merged ? 'updated_at' : 'created_at',
    [merged ? 'updated_after' : 'created_after']: from,
    ...(self ? { author_id: String(self.id) } : author && { author_username: author }),
  });
  const direct = source.via === 'direct';
  const seen = new Set<number>();
  const events: ActivityEvent[] = [];
  let complete = false;
  for (let page = 1; page <= 10; page++) {
    signal.throwIfAborted();
    const rows = direct ? await get<unknown>('/merge_requests?' + query + '&page=' + page)
      : await get<unknown>('/merge_requests/history', { event: filter.event, since: from, author, authorId:self?.id, signal });
    signal.throwIfAborted();
    if (!Array.isArray(rows) || rows.length > (direct ? 100 : 1000)) invalid();
    for (const row of rows) {
      if (!object(row) || row.error || row.errors || row.isError || row.ok === false ||
          row.target_project_id !== project.id || typeof row.iid !== 'number' || !Number.isSafeInteger(row.iid) ||
          row.iid <= 0 || seen.has(row.iid) || typeof row.state !== 'string' || !['opened', 'closed', 'merged', 'locked'].includes(row.state) ||
          row.web_url !== undefined && row.web_url !== 'https://' + source.repository + '/-/merge_requests/' + row.iid) invalid();
      seen.add(row.iid);
      if (merged && row.state !== 'merged') continue;
      if (author) {
        const person = object(row.author) ? row.author : {};
        const username = typeof person.username === 'string' ? person.username.toLowerCase() : '';
        if (self && (direct || person.id !== undefined)) {
          if (typeof person.id !== 'number' || !Number.isSafeInteger(person.id) || person.id < 1 ||
              username && (username === author) !== (person.id === self.id)) invalid();
          if (person.id !== self.id) continue;
        } else if (!username.trim()) {
          throw new GitLabReadError('GitLab omitted an author username. Choose another source or count all authors.');
        } else if (username !== author) continue;
      }
      const at = timestamp(merged ? row.merged_at : row.created_at, filter.event);
      if (at >= since) events.push({ id: String(row.iid), at });
    }
    complete = direct ? rows.length < 100 : !get.limited;
    if (complete || !direct) break;
  }
  return { events, complete, pin: identity };
}

export async function readGitLabHistory(project: Project, route: string, filter: GitLabFilter, since: number,
  pin: string | undefined, signal: AbortSignal) {
  signal.throwIfAborted();
  const row = repositories(project).find(item => item.source.id === route);
  if (!row?.source.available)
    throw new GitLabReadError('Review this repository in Connected tools, then preview the GitLab source again.');
  try {
    return await withGitLabSource(project, row.target, row.route, get =>
      gitLabHistoryEvents(get, row.source, filter, since, pin, signal));
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof GitLabReadError) throw error;
    throw new GitLabReadError('Could not read merge requests. Check GitLab access in Connected tools.');
  }
}
