// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { preferredRepository } from '../../repository-choice';
import type { TicketStatus } from '../ledger';
import { github, githubApi, parseRemote, readCiToken, type CiTarget } from '../../health/ci';
import { ciTargets, healthRoutes, type Access } from '../../health/routes';
import type { TrackerAccess } from './access';
import { connectedIssues } from './github-connected';
import { keyOf } from './tasks';
import type { Tracker, TrackerConfig, TrackerContext, TrackerFeature, TrackerTicket } from './types';

/**
 * GitHub Issues: milestones become features and their issues tickets (or each label with a prefix
 * you pick, or each issue that has sub-issues). Public repositories need no token. Read-only: GET.
 */

export interface Issue {
  number: number;
  title: string;
  html_url: string;
  state: 'open' | 'closed';
  state_reason?: string | null;
  closed_at?: string | null;
  updated_at: string;
  labels: (string | { name: string })[];
  assignees?: { login: string }[];
  milestone?: { number: number } | null;
  pull_request?: unknown;
  sub_issues_summary?: { total: number };
  repository_url?: string;
}

interface Milestone {
  number: number;
  title: string;
  html_url: string;
  state: 'open' | 'closed';
  updated_at: string;
}

const API = githubApi('github.com');
/** Issues read per repository; the newest come first. */
const CAP = 3000;

const apiBase = (c: TrackerConfig) => String(c.api || API).replace(/\/+$/, '');

/** owner/name from a GitHub remote: https://github.com/o/r.git, git@github.com:o/r.git, ssh://git@github.com/o/r. */
export function githubRepo(url: string, host = 'github.com'): string | undefined {
  const remote = parseRemote(url);
  return remote?.host === host && remote.path.split('/').length === 2 ? remote.path : undefined;
}

export interface GitHubSource {
  repo?: string;
  via?: Access['via'];
  choices: {repo:string; via:Access['via']; implicit?:boolean; address?:string}[];
  target?: CiTarget;
  route?: Access;
  shared?: boolean;
  version: number;
}

type Project = TrackerContext['project'];

/** Prefill the API host for a new tracker only. An existing tracker can
 * deliberately follow a repository on a different GitHub installation. */
export function suggestedGitHubApi(project: Project) {
  const targets = ciTargets(project).filter(t => t.provider === 'github');
  if (targets.every(t => t.host === 'github.com')) return;
  const chosen = preferredRepository(targets, t => healthRoutes.route(project,t));
  if (chosen && chosen.host !== 'github.com') return githubApi(chosen.host);
}

/** The tracker can explicitly follow a different repository. Otherwise only
 * an unambiguous repository on the configured host can be used. */
export function githubSource(project: Project, config: TrackerConfig, routes = healthRoutes): GitHubSource {
  const api = apiBase(config);
  const host = api === API ? 'github.com' : new URL(api).host;
  const repo = String(config.repo || '').trim();
  const rows = new Map<string, {repo:string; access:Access; target?:CiTarget}>();
  for (const remote of project.remotes ?? []) {
    const name = githubRepo(remote.url, host);
    if (!name) continue;
    const target = github.target(remote.name, remote.url);
    const access: Access = target ? routes.route(project,target) : {via:'direct', id:'direct', implicit:true};
    const existing = rows.get(name.toLowerCase());
    if (existing && (access.implicit || existing.access.id === access.id && !existing.access.implicit)) continue;
    if (existing && !existing.access.implicit) {
      // Two differently cased remotes with conflicting saved preferences.
      existing.access = {via:'local', id:'local'};
    } else rows.set(name.toLowerCase(), {repo:name, access, target});
  }
  const available = [...rows.values()];
  const selected = repo ? rows.get(repo.toLowerCase()) :
    preferredRepository(available, r => r.access) ?? (available.length === 1 ? available[0] : undefined);
  return {
    repo: selected?.repo ?? (repo || undefined),
    via: selected?.access.via ?? (repo ? 'direct' : undefined),
    route: selected?.access,
    choices: available.map(row=>({repo:row.repo,via:row.access.via,implicit:row.access.implicit,
      address:row.target && api===githubApi(host) ? row.target.host+'/'+row.target.project : undefined})),
    target: selected?.target && api === githubApi(host) ? selected.target : undefined,
    version: routes.version(project),
  };
}

/** Explicit tracker access takes precedence. A repository token must remain
 * on its exact API origin and is never used to enumerate the user's account. */
export async function githubTrackerAccess(
  source: GitHubSource, own: () => Promise<TrackerAccess>, read = readCiToken,
): Promise<TrackerAccess & { shared?:boolean }> {
  if (source.via && source.via !== 'direct') return {};
  const saved = await own();
  if (saved.value || !source.target) return saved;
  const {token, source:from} = await read(source.target);
  return token ? {value:token, source:from, shared:true} : {};
}

function current(ctx: TrackerContext) {
  const source = ctx.github ?? githubSource(ctx.project, ctx.config);
  if (source.version !== healthRoutes.version(ctx.project)) throw new Error('GitHub access changed. Refresh the tracker.');
  if (source.via === 'direct' && source.target && healthRoutes.route(ctx.project,source.target).via !== 'direct')
    throw new Error('GitHub access changed. Refresh the tracker.');
  if (source.via === 'local') throw new Error('This repository is local only. Choose a GitHub connection in Connected tools to read issues.');
  return source;
}

function repoOf(ctx: TrackerContext): string {
  const {repo, choices} = current(ctx);
  if (repo) return repo;
  if (choices.length > 1) throw new Error('Choose a repository in the GitHub Issues scope.');
  throw new Error('No GitHub remote in this repository. Enter owner/name.');
}

async function get<T>(ctx: TrackerContext, url: string): Promise<{ body: T; next?: string }> {
  const source = current(ctx);
  if (source.via && source.via !== 'direct') throw new Error('GitHub Direct is disabled for this repository.');
  if (source.shared && !new URL(url).href.startsWith(apiBase(ctx.config) + '/repos/' + source.repo + '/') && url !== apiBase(ctx.config) + '/repos/' + source.repo)
    throw new Error('GitHub returned a link outside the selected repository.');
  const res = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'Nethos',
      ...(ctx.secret ? { authorization: `Bearer ${ctx.secret}` } : {}),
    },
    signal: AbortSignal.timeout(20_000),
    // Never carry the token to another address.
    redirect: 'manual',
  });
  if (res.status >= 300 && res.status < 400) throw new Error(`GitHub redirected to ${res.headers.get('location') ?? 'another address'}; the repository may have moved.`);
  if (res.status === 401) throw new Error('GitHub didn’t accept the token.');
  if (res.status === 404) throw new Error(ctx.secret ? 'Not found, or the token can’t see it.' : 'Not found. A private repository needs a token.');
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const left = res.headers.get('x-ratelimit-remaining');
    if (left === '0' && reset) throw new Error(`GitHub’s rate limit is used up until ${new Date(reset * 1000).toLocaleTimeString()}.${ctx.secret ? '' : ' A token raises it.'}`);
    throw new Error('GitHub refused the request; the token may lack read access to Issues.');
  }
  if (!res.ok) throw new Error(`GitHub: ${res.status} ${res.statusText}`);
  const next = res.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
  const body = await res.json() as T;
  current(ctx);
  return { body, next };
}

async function all<T>(ctx: TrackerContext, url: string, cap = CAP): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = url;
  while (next && out.length < cap) {
    // Follow GitHub's own next links only while they stay on the API address.
    if (!next.startsWith(apiBase(ctx.config) + '/')) throw new Error('GitHub returned an unexpected page address.');
    const page: { body: T[]; next?: string } = await get<T[]>(ctx, next);
    out.push(...page.body);
    next = page.next;
  }
  return out.slice(0, cap);
}

const labelNames = (i: Issue) => i.labels.map((l) => (typeof l === 'string' ? l : l.name));

function statusOf(i: Issue): TicketStatus {
  if (i.state === 'closed') return i.state_reason === 'not_planned' || i.state_reason === 'duplicate' ? 'dropped' : 'done';
  const labels = labelNames(i).join(' ');
  if (/\bblocked\b/i.test(labels)) return 'blocked';
  if (/\breview\b/i.test(labels)) return 'review';
  if (/\b(in[ -]?progress|doing|wip|started)\b/i.test(labels)) return 'active';
  return 'todo';
}

function ticketOf(i: Issue, repo: string): TrackerTicket {
  const status = statusOf(i);
  const sp = labelNames(i)
    .map((l) => l.match(/^(?:sp|points?|estimate|size)\s*[:=\s-]\s*(\d+(?:\.\d+)?)$/i)?.[1])
    .find(Boolean);
  const from = i.repository_url?.split('/repos/')[1];
  return {
    id: from && from !== repo ? `${from}#${i.number}` : `#${i.number}`,
    title: i.title,
    sp: sp ? Number(sp) : undefined,
    depends: [],
    status,
    rawStatus: i.state === 'closed' ? `closed${i.state_reason ? ` (${i.state_reason.replace(/_/g, ' ')})` : ''}` : labelNames(i).join(', ') || 'open',
    url: i.html_url,
    doneAt: status === 'done' && i.closed_at ? Date.parse(i.closed_at) : undefined,
    assignee: i.assignees?.[0]?.login,
  };
}

const latest = (xs: Issue[]) => Math.max(0, ...xs.map((i) => Date.parse(i.updated_at) || 0));

export function connectedFeatures(ctx: TrackerContext, repo: string, issues: Issue[], partial: boolean): TrackerFeature[] {
  if (partial) ctx.scopeIncomplete?.('GitHub returned a partial list. Open the repository to see all issues.');
  const prefix = String(ctx.config.group || '').slice(6);
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const labels = prefix ? labelNames(issue).filter(l => l.startsWith(prefix)) : [''];
    for (const label of new Set(labels)) groups.set(label, [...(groups.get(label) ?? []), issue]);
  }
  return [...groups].map(([label, rows]) => {
    const title = label ? label.slice(prefix.length).trim() || label : 'GitHub Issues';
    const web = rows[0].html_url.replace(/\/issues\/\d+$/, '');
    const tickets = rows.map(issue => ({
      ...ticketOf(issue,repo), canonicalId:'github:' + issue.html_url, updatedAt:Date.parse(issue.updated_at) || undefined,
    }));
    const undated = tickets.some(t => t.status === 'done' && t.doneAt === undefined);
    return {
      id: 'github:' + repo + (label ? ':label:' + label : ':issues'),
      key: keyOf(label ? title : repo.split('/')[1]), title, area:repo,
      url: web + (label ? '/labels/' + encodeURIComponent(label) : '/issues'),
      tickets, hasStatus:true, liveStatus:true, open:rows.some(i => i.state === 'open'),
      updatedAt: latest(rows) || undefined, scopeComplete:!partial, historyComplete:!partial && !undated,
      dependencyLinksIncomplete:true,
      warnings:undated ? ['GitHub omitted some closing dates. Those issues cannot establish pace.'] : [],
    };
  });
}

export const githubTracker: Tracker = {
  id: 'github',
  label: 'GitHub Issues',
  description: 'Milestones become features and their issues tickets; or labels with a prefix, or issues with sub-issues. Closed issues are done on the day they closed.',
  defaultEnabled: false,
  ttlMs: 5 * 60_000,
  fields: [
    { key: 'repo', label: 'Repository', placeholder: 'owner/name', help: 'Use owner/name for a different repository.' },
    { key: 'group', label: 'Group issues by', placeholder: 'Default', help: 'Use label:epic/ for labels starting with epic/. Direct also supports milestones (default) and parents. Claude and Codex group by repository by default.' },
    { key: 'api', advanced:true, label: 'API address (GitHub Enterprise only)', placeholder: API },
  ],
  secret: {
    label: 'Token (only for private repositories)',
    help: 'A fine-grained token with read-only access to Issues on the repository; public repositories work without one, at 60 requests an hour.',
    env: ['GITHUB_TOKEN', 'GH_TOKEN'],
    account: (c) => {
      try {
        return `github:${new URL(apiBase(c)).host}`;
      } catch {
        return undefined;
      }
    },
  },

  async setupOptions(ctx) {
    const names = new Set<string>();
    for (const r of ctx.project.remotes) {
      const name=githubRepo(r.url, ctx.config.api ? new URL(String(ctx.config.api)).host : 'github.com');
      if(name) names.add(name);
    }
    const source = ctx.github ?? githubSource(ctx.project,ctx.config);
    if(ctx.secret && !source.shared && (!source.via || source.via === 'direct')) {
      const repos = await all<{full_name:string}>(ctx,apiBase(ctx.config)+'/user/repos?per_page=100&sort=updated',500);
      for(const repo of repos) if(typeof repo.full_name==='string') names.add(repo.full_name);
    }
    return {projects:[...names].map(id=>({id,label:id})),teams:[],versionsByProject:{},complete:names.size<500,diagnostics:[]};
  },
  validate(config) {
    const repo = String(config.repo ?? '')
      .trim()
      .replace(/^https?:\/\/[^/]+\//, '')
      .replace(/\.git$/, '')
      .replace(/\/+$/, '');
    if (repo && (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(part => part === '.' || part === '..'))) throw new Error('Repository looks like owner/name.');
    const group = String(config.group ?? '').trim();
    if (group && group !== 'milestones' && group !== 'parents' && !/^label:.+/.test(group)) throw new Error('Features are: "milestones", "parents", or "label:" and a prefix.');
    const raw = String(config.api ?? '').trim();
    let api = '';
    if (raw) {
      let u: URL;
      try {
        u = new URL(raw);
      } catch {
        throw new Error('Enter the API address, like https://github.example.com/api/v3');
      }
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
      if (u.protocol !== 'https:' && !local) throw new Error('Use an https:// address.');
      api = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
      if (api === API) api = '';
    }
    if (/^https?:\/\//i.test(String(config.repo || '').trim()) &&
        !githubRepo(String(config.repo).trim(), api ? new URL(api).host : 'github.com'))
      throw new Error('Use a repository URL on the selected GitHub host.');
    return { ...config, repo, group, api };
  },

  async test(ctx) {
    const repo = repoOf(ctx);
    const source = current(ctx);
    if (source.via === 'codex' || source.via === 'claude') {
      const {issues,partial} = await connectedIssues(ctx,source);
      return 'Read ' + issues.length + ' GitHub issues from ' + repo + (partial ? ' (partial list).' : '.');
    }
    const { body } = await get<{ full_name: string; private: boolean; open_issues_count: number; has_issues: boolean }>(ctx, `${apiBase(ctx.config)}/repos/${repo}`);
    if (!body.has_issues) return `${body.full_name} has Issues turned off.`;
    const ms = await get<Milestone[]>(ctx, `${apiBase(ctx.config)}/repos/${repo}/milestones?state=all&per_page=100`);
    const none = !ms.body.length && String(ctx.config.group || 'milestones') === 'milestones' ? ' With no milestones, set Features are to "label:…" or "parents".' : '';
    return `Read ${body.full_name} (${body.private ? 'private' : 'public'}): ${ms.body.length}${ms.next ? '+' : ''} milestones, ${body.open_issues_count} open issues and pull requests.${none}`;
  },

  async collect(ctx: TrackerContext): Promise<TrackerFeature[]> {
    const repo = repoOf(ctx);
    const base = `${apiBase(ctx.config)}/repos/${repo}`;
    const group = String(ctx.config.group || 'milestones');
    const area = repo.split('/')[1];
    const source = current(ctx);
    if (source.via === 'codex' || source.via === 'claude') {
      if (ctx.config.group && !group.startsWith('label:'))
        throw new Error('This grouping requires Direct. Clear Group issues by to track the repository, or choose Direct in Connected tools.');
      const {issues,partial} = await connectedIssues(ctx,source);
      return connectedFeatures(ctx,repo,issues,partial);
    }

    if (group === 'milestones') {
      const [milestones, issues] = await Promise.all([
        all<Milestone>(ctx, `${base}/milestones?state=all&per_page=100`, 500),
        all<Issue>(ctx, `${base}/issues?state=all&milestone=*&per_page=100&sort=updated&direction=desc`),
      ]);
      return milestones.map((m) => {
        const mine = issues.filter((i) => !i.pull_request && i.milestone?.number === m.number);
        return {
          id: `github:${repo}:milestone:${m.number}`,
          key: keyOf(m.title),
          title: m.title,
          area,
          url: m.html_url,
          tickets: mine.map((i) => ticketOf(i, repo)),
          hasStatus: true,
          open: m.state === 'open',
          updatedAt: Math.max(Date.parse(m.updated_at), latest(mine)),
        };
      });
    }

    const issues = (await all<Issue>(ctx, `${base}/issues?state=all&per_page=100&sort=updated&direction=desc`)).filter((i) => !i.pull_request);

    if (group.startsWith('label:')) {
      const prefix = group.slice(6);
      const by = new Map<string, Issue[]>();
      for (const i of issues) for (const l of labelNames(i)) if (l.startsWith(prefix)) by.set(l, [...(by.get(l) ?? []), i]);
      const web = issues[0]?.html_url.replace(/\/issues\/\d+$/, '');
      return [...by].map(([label, mine]) => {
        const name = label.slice(prefix.length).trim() || label;
        return {
          id: `github:${repo}:label:${label}`,
          key: keyOf(name),
          title: name,
          area,
          url: web ? `${web}/labels/${encodeURIComponent(label)}` : undefined,
          tickets: mine.map((i) => ticketOf(i, repo)),
          hasStatus: true,
          open: mine.some((i) => i.state === 'open'),
          updatedAt: latest(mine),
        };
      });
    }

    // Parents: each issue with sub-issues is a feature; its sub-issues are the tickets.
    const parents = issues.filter((i) => (i.sub_issues_summary?.total ?? 0) > 0).slice(0, 200);
    const out: TrackerFeature[] = [];
    for (const p of parents) {
      const subs = await all<Issue>(ctx, `${base}/issues/${p.number}/sub_issues?per_page=100`, 500);
      out.push({
        id: `github:${repo}:issue:${p.number}`,
        key: keyOf(p.title),
        title: p.title,
        area,
        url: p.html_url,
        tickets: subs.map((i) => ticketOf(i, repo)),
        hasStatus: true,
        open: p.state === 'open',
        updatedAt: Math.max(Date.parse(p.updated_at), latest(subs)),
      });
    }
    return out;
  },
};
