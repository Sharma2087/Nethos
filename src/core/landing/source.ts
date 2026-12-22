// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { CiTarget } from '../health/ci';
import { claudeGitLabCheck } from '../health/connector';
import { ciTargets, claudeOptions, codexGitLabArgs, codexGitLabTool, codexOptions, healthRoutes, type Access } from '../health/routes';
import { productEnv } from '../product-env';
import { hiddenTools, listClaudeServers } from '../tools';
import type { Project } from '../types';
import { object } from '../widget-sources/provider-schema';
import { CheckReadError, withCodexChecks, type CheckTool } from '../widget-sources/providers';
import { gitLabToolReader, type ReadTool } from './mcp';
import { discoverRequests, GitLabReadError, gitlabReader, type Discovery, type Get } from './requests';
import { localHeads } from './git';

export const changedSource = 'The GitLab connection changed. Review the source in Edit plan and save again.';

export function sameSource(saved: Access | undefined, current: Access) {
  // Plans written before the source field existed only ever used Direct.
  return current.via !== 'local' && (saved ? saved.id === current.id && saved.via === current.via : current.via === 'direct');
}

export function codexGitLabRead(
  project: Project, target: CiTarget, route: Access, tools: CheckTool[],
  call: (tool: CheckTool, args: Record<string, unknown>) => Promise<unknown>,
): ReadTool {
  const selected = codexOptions(target, project.baseBranch, tools).find(
    ({ option }) => route.via === 'codex' && option.id === route.id && option.state === 'available',
  );
  if (!selected) throw new GitLabReadError('Reconnect the selected GitLab source in Codex, then refresh Connected tools.');
  return (name, args, history) => {
    const tool = codexGitLabTool(tools, selected.tool, name);
    let values = tool && codexGitLabArgs(tool, args);
    // Optional self lookup must use this same read-only server, with no inputs.
    if (name === 'get_current_user' && (!tool || !values || Object.keys(args).length || !selected.option.mergeRequests))
      return Promise.resolve(undefined);
    if (!tool || !values || (name === 'list_merge_requests' && !selected.option.mergeRequests))
      throw new GitLabReadError('This Codex connection cannot read ' +
      name.replace(/^(get|list)_/, '').replaceAll('_', ' ') + '. Check GitLab in Connected tools.');
    // Bind only filters supported by this saved server's current input schema.
    // The widget rechecks the actual timestamps and author regardless.
    if (history && name === 'list_merge_requests' && object(tool.schema.properties)) {
      const fields = tool.schema.properties;
      const bind = (keys: string[], value?: string | number) => {
        if (value === undefined) return false;
        for (const key of keys) {
          if (!Object.hasOwn(fields, key)) continue;
          const bounded = codexGitLabArgs(tool, { ...values, [key]: value });
          if (bounded) { values = bounded; return true; }
        }
        return false;
      };
      const dates = history.event === 'created' ? ['created_after', 'createdAfter']
        : ['merged_after', 'mergedAfter', 'updated_after', 'updatedAfter'];
      bind(dates, history.since);
      if (!bind(['author_id', 'authorId'], history.authorId))
        bind(['author_username', 'authorUsername'], history.author);
    }
    return call(tool, values);
  };
}

/** A check runs on one repository and one selected connection, including every secondary read. */
export async function withGitLabSource<T>(
  project: Project, target: CiTarget, route: Access, visit: (get: Get) => Promise<T>,
) {
  if (route.implicit) throw new GitLabReadError('Choose a GitLab source for this repository first.');
  const version = healthRoutes.version(project);
  const check = () => {
    if (version !== healthRoutes.version(project) || !sameSource(route, healthRoutes.route(project, target)))
      throw new GitLabReadError('The GitLab connection changed. Refresh the project and try again.');
  };
  return readGitLab(project, target, route, check, visit);
}

export async function readOpenRequests(project: Project, target: CiTarget, candidate: Access, check: () => void) {
  const heads = await localHeads(project);
  return readGitLab(project, target, candidate, check, get =>
    discoverRequests(target, project.baseBranch, heads, get));
}

/** A deliberate source choice in Merge order verifies MR access without a CI probe.
 * Reuse this read for the picker, including an empty or partial result. */
export async function connectGitLabReader(project: Project, target: CiTarget, source: string,
  purpose: 'requests' | 'issues' | 'project',
  host: 'claude' | 'codex' | undefined, stillCurrent: () => Promise<boolean>) {
  let discovery: Discovery | undefined;
  await healthRoutes.choose(project, target, source, host, false, {
    purpose,
    async read(candidate, check) {
      if (purpose === 'requests') {
        discovery = await readOpenRequests(project, target, candidate, check);
      } else {
        // Tracker setup checks identity only. Preview scope reads the issues separately.
        const row = await readGitLab(project, target, candidate, check, get => get<{id:number}>(''));
        if (!Number.isSafeInteger(row?.id) || row.id <= 0) throw new GitLabReadError('GitLab project identity unavailable.');
      }
      if (!await stillCurrent()) throw new GitLabReadError('This project changed. Refresh and choose the source again.');
    }
  });
  if (discovery) healthRoutes.recordRequests(project,target,healthRoutes.route(project,target),discovery);
  return { discovery, sourceVersion: healthRoutes.version(project), sourceId: source };
}

async function readGitLab<T>(project: Project, target: CiTarget, route: Access, check: () => void,
  visit: (get: Get) => Promise<T>) {
  if (route.via === 'local') throw new GitLabReadError('This repository uses local branches. Connect GitLab in Connected tools.');
  if (target.provider !== 'gitlab' || !ciTargets(project).some(t =>
    t.provider === target.provider && t.host === target.host && t.project === target.project))
    throw new GitLabReadError('Choose a GitLab repository for this project.');
  if (productEnv('NO_SECRETS') === '1') throw new GitLabReadError('GitLab reads are disabled in this workspace.');
  check();
  if (route.via === 'direct') {
    const get = await gitlabReader(target);
    const value = await visit(async <R>(endpoint: string) => {
      check();
      try { return await get<R>(endpoint); }
      finally { check(); }
    });
    check();
    return value;
  }
  const host = route.via === 'claude' ? 'Claude' : 'Codex';
  const run = async (read: ReadTool) => {
    const value = await visit(gitLabToolReader(target, async (name, args, history) => {
      check();
      try {
        return await read(name, args, history);
      } catch (error) {
        if (error instanceof GitLabReadError) throw error;
        if (name === 'get_current_user') return;
        const status = error instanceof CheckReadError ? ' (' + error.status + ')' : '';
        const item = name.replace(/^(get|list)_/, '').replaceAll('_', ' ');
        throw new GitLabReadError(host + ' couldn’t read GitLab ' + item + status + '. Check access in Connected tools.');
      }
    }, route.via === 'codex'));
    check();
    return value;
  };
  try {
    if (route.via === 'codex') {
      return await withCodexChecks(project.root, (tools, call) =>
        run(codexGitLabRead(project, target, route, tools, call)));
    }
    const servers = await listClaudeServers(project.root, true);
    const selected = claudeOptions(target, servers, hiddenTools()[project.id])
      .find(o => o.id === route.id && o.state === 'available');
    const server = selected && servers.find(s => s.name === selected.name);
    if (!server) throw new GitLabReadError('Reconnect the selected GitLab source in Claude, then refresh Connected tools.');
    return await run(claudeGitLabCheck(project.root, server.key, server.name.startsWith('claude.ai ')));
  } catch (error) {
    if (error instanceof GitLabReadError) throw error;
    throw new GitLabReadError('Check the GitLab connection through ' + host + ' in Connected tools.');
  }
}
