// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { CiTarget } from '../health/ci';
import { claudeCheck } from '../health/connector';
import { ciTargets, claudeOptions, codexOptions, healthRoutes, type Access } from '../health/routes';
import { productEnv } from '../product-env';
import { hiddenTools, listClaudeServers } from '../tools';
import type { Project } from '../types';
import { object } from '../widget-sources/provider-schema';
import { CheckReadError, withCodexChecks, type CheckTool } from '../widget-sources/providers';
import { gitLabToolReader, type ReadTool } from './mcp';
import { GitLabReadError, gitlabReader, type Get } from './requests';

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
    ({ option }) => option.id === route.id && option.state === 'available',
  )?.tool;
  if (!selected) throw new GitLabReadError('Reconnect the selected GitLab source in Codex, then refresh Connected tools.');
  return (name, args) => {
    const choices = tools.filter(t => t.server === selected.server && t.origin === selected.origin &&
      (t.tool === 'gitlab.' + name || t.tool === 'gitlab_' + name || t.server !== 'codex_apps' && t.tool === name));
    if (choices.length !== 1) throw new GitLabReadError('This Codex connection cannot read ' +
      name.replace(/^(get|list)_/, '').replaceAll('_', ' ') + '. Check GitLab in Connected tools.');
    const tool = choices[0];
    const props = tool.schema.properties;
    if (!object(props)) throw new GitLabReadError('Check the GitLab tool inputs in Codex.');
    const values = { ...args };
    for (const [key, alternate] of [['project_id', 'id'], ['id', 'project_id'], ['first', 'per_page'], ['merge_request_iid', 'iid']]) {
      if (Object.hasOwn(values, key) && !Object.hasOwn(props, key) && Object.hasOwn(props, alternate)) {
        values[alternate] = values[key];
        delete values[key];
      }
    }
    return call(tool, values);
  };
}

/** A check runs on one repository and one selected connection, including every secondary read. */
export async function withGitLabSource<T>(
  project: Project, target: CiTarget, route: Access, visit: (get: Get) => Promise<T>,
) {
  const check = () => {
    if (!sameSource(route, healthRoutes.route(project, target)))
      throw new GitLabReadError('The GitLab connection changed. Refresh the project and try again.');
  };
  if (route.via === 'local') throw new GitLabReadError('This repository uses local branches. Connect GitLab in Connected tools.');
  if (target.provider !== 'gitlab' || !ciTargets(project).some(t =>
    t.provider === target.provider && t.host === target.host && t.project === target.project))
    throw new GitLabReadError('Choose a GitLab repository for this project.');
  if (productEnv('NO_SECRETS') === '1') throw new GitLabReadError('GitLab reads are disabled in this workspace.');
  check();
  if (route.via === 'direct') {
    const get = await gitlabReader(target);
    const value = await visit(<R>(endpoint: string) => {
      check();
      return get<R>(endpoint);
    });
    check();
    return value;
  }
  const host = route.via === 'claude' ? 'Claude' : 'Codex';
  const run = async (read: ReadTool) => {
    const value = await visit(gitLabToolReader(target, async (name, args) => {
      check();
      try {
        return await read(name, args);
      } catch (error) {
        if (error instanceof GitLabReadError) throw error;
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
    return await run((name, args) => claudeCheck(project.root, 'mcp__' + server.key + '__' + name, args,
      undefined, server.name.startsWith('claude.ai ')));
  } catch (error) {
    if (error instanceof GitLabReadError) throw error;
    throw new GitLabReadError('Check the GitLab connection through ' + host + ' in Connected tools.');
  }
}
