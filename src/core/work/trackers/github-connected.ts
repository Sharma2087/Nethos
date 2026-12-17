// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { githubApi, type CiTarget } from '../../health/ci';
import { claudeCheck } from '../../health/connector';
import { claudeOptions, codexOptions, healthRoutes } from '../../health/routes';
import { productEnv } from '../../product-env';
import { hiddenTools, listClaudeServers } from '../../tools';
import { object } from '../../widget-sources/provider-schema';
import { withCodexChecks, type CheckTool } from '../../widget-sources/providers';
import type { GitHubSource, Issue } from './github';
import type { TrackerContext } from './types';

class IssueError extends Error {}
function invalid(): never {
  throw new IssueError('GitHub returned unexpected issue records. Check the repository in Connected tools.');
}

/** Read one bounded list. The official GitHub MCP omits issue URLs and
 * completion dates. Build links only from the exact request, never invent dates. */
export function issuePage(payload: unknown, target: CiTarget): { issues: Issue[]; partial: boolean } {
  if (!object(payload) || payload.isError || payload.error || payload.errors || payload.ok === false ||
      !Array.isArray(payload.issues) || payload.issues.length > 100) invalid();
  const { totalCount, pageInfo } = payload;
  if (totalCount !== undefined && (typeof totalCount !== 'number' || !Number.isSafeInteger(totalCount) ||
      totalCount < payload.issues.length)) invalid();
  const next = object(pageInfo) ? pageInfo.hasNextPage : undefined;
  const partial = next !== false || totalCount !== payload.issues.length;
  const seen = new Set<number>();
  const api = githubApi(target.host) + '/repos/' + target.project;
  const web = 'https://' + target.host + '/' + target.project;
  const issues: Issue[] = payload.issues.map((row: unknown) => {
    if (!object(row) || row.pull_request || row.error || row.isError || row.ok === false) invalid();
    const {number, title, labels, assignees} = row;
    const state = typeof row.state === 'string' ? row.state.toLowerCase() : '';
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0 || seen.has(number) ||
        typeof title !== 'string' || !title.trim() || (state !== 'open' && state !== 'closed')) invalid();
    seen.add(number);
    const url = web + '/issues/' + number;
    for (const link of [row.html_url, row.url]) {
      if (link !== undefined && (typeof link !== 'string' ||
        ![url, api + '/issues/' + number].some(expected => expected.toLowerCase() === link.toLowerCase()))) invalid();
    }
    if (row.repository_url !== undefined && (typeof row.repository_url !== 'string' ||
        row.repository_url.toLowerCase() !== api.toLowerCase())) invalid();
    if (labels != null && !Array.isArray(labels)) invalid();
    const updated = row.updated_at ?? row.updatedAt;
    const closed = row.closed_at ?? row.closedAt;
    const reason = row.state_reason ?? row.stateReason;
    const login = Array.isArray(assignees) ? (object(assignees[0]) ? assignees[0].login : assignees[0]) : undefined;
    return {
      number, title, html_url:url, state,
      state_reason: typeof reason === 'string' ? reason.toLowerCase() : undefined,
      updated_at: typeof updated === 'string' && Number.isFinite(Date.parse(updated)) ? updated : '',
      closed_at: state === 'closed' && typeof closed === 'string' && Date.parse(closed) <= Date.now() ? closed : undefined,
      assignees: typeof login === 'string' ? [{login}] : undefined,
      labels: (labels ?? []).map((l: unknown) => {
        const name = object(l) ? l.name : l;
        return typeof name === 'string' ? name : invalid();
      }),
    };
  });
  return {issues, partial};
}

function argumentsFor(target: CiTarget) {
  const [owner, repo] = target.project.split('/');
  return {owner, repo, perPage:100};
}

/** Match the selected Actions reader first, then its one repository-scoped
 * issue tool. A generic listing on another connector is never a substitute. */
export function codexIssueRead(ctx: TrackerContext, target: CiTarget, id: string, tools: CheckTool[]) {
  const selected = codexOptions(target, ctx.project.baseBranch, tools, ctx.baseSha)
    .find(({option}) => option.id === id && option.state === 'available')?.tool;
  if (!selected) throw new IssueError('Reconnect the selected GitHub source in Codex, then refresh Connected tools.');
  const matches = tools.filter(t => t.server === selected.server && t.origin === selected.origin &&
    (t.tool === 'github.list_issues' || t.tool === 'github_list_issues' || t.server !== 'codex_apps' && t.tool === 'list_issues'));
  const tool = matches[0], props = tool?.schema.properties;
  if (matches.length !== 1 || !object(props) || !Object.hasOwn(props,'owner') || !Object.hasOwn(props,'repo') ||
      !Object.hasOwn(props,'perPage')) throw new IssueError('This Codex connection needs the GitHub list_issues tool. Check GitHub in Connected tools.');
  const args: Record<string,unknown> = argumentsFor(target);
  if (Object.hasOwn(props,'fields')) args.fields = ['number','title','state','labels','assignees','updated_at'];
  return {tool, args};
}

export async function connectedIssues(ctx: TrackerContext, source: GitHubSource) {
  const {target, route} = source;
  if (!target || !route || target.provider !== 'github' || target.project !== source.repo ||
      (route.via !== 'codex' && route.via !== 'claude') || route.via !== source.via)
    throw new IssueError('Choose a GitHub repository in Connected tools.');
  const host = route.via === 'claude' ? 'Claude' : 'Codex';
  if (ctx.explicit !== true) throw new IssueError('Choose Read again in Trackers to update GitHub through ' + host + '.');
  if (productEnv('NO_SECRETS') === '1') throw new IssueError('GitHub connector reads are disabled in this workspace.');
  const check = () => {
    const current = healthRoutes.route(ctx.project, target);
    if (source.version !== healthRoutes.version(ctx.project) || current.id !== route.id || current.via !== route.via)
      throw new IssueError('GitHub access changed. Refresh GitHub Issues.');
  };
  check();
  try {
    let result: unknown;
    if (route.via === 'codex') {
      result = await withCodexChecks(ctx.project.root, (tools, call) => {
        const {tool, args} = codexIssueRead(ctx, target, route.id, tools);
        check();
        return call(tool, args);
      });
    } else {
      const servers = await listClaudeServers(ctx.project.root, true);
      const selected = claudeOptions(target, servers, hiddenTools()[ctx.project.id])
        .find(o => o.id === route.id && o.state === 'available');
      const server = selected && servers.find(s => s.name === selected.name);
      if (!server) throw new IssueError('Reconnect the selected GitHub source in Claude, then refresh Connected tools.');
      check();
      result = await claudeCheck(ctx.project.root, 'mcp__' + server.key + '__list_issues', argumentsFor(target),
        undefined, server.name.startsWith('claude.ai '));
    }
    check();
    return issuePage(result, target);
  } catch (error) {
    if (error instanceof IssueError) throw error;
    throw new IssueError(host + ' couldn’t list GitHub issues. Check access to list_issues in Connected tools.');
  }
}
