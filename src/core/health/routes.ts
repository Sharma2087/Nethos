// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project } from '../types';
import { DATA_DIR } from '../settings';
import { productEnv } from '../product-env';
import { hiddenTools, listClaudeServers } from '../tools';
import { git } from '../util';
import { object, validateWidgetArguments } from '../widget-sources/provider-schema';
import { CheckReadError, withCodexChecks, type CheckTool } from '../widget-sources/providers';
import { CI_PROVIDERS, judgeCommit, type CiRun, type CiTarget } from './ci';
import { checkArguments, checkRuns, claudeCheck } from './connector';

type Host = 'claude' | 'codex';
export type Access = { via: Host | 'direct' | 'local'; id: string; implicit?: boolean; primary?: boolean; pushOnly?: boolean };
export interface Option extends Access {
  name: string;
  state: 'available' | 'sign-in' | 'unavailable' | 'metadata';
}
export type Directory = { target: CiTarget; options: Option[] }[];
export type HealthPreview = { sha: string; verdict: ReturnType<typeof judgeCommit>['verdict'] };
type Listed = Awaited<ReturnType<typeof listClaudeServers>>;
type Snapshot = { at: number; branch: string; sha: string; id: string; runs?: CiRun[]; error?: string };
const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const key = (p: Project, t: CiTarget) => hash(p.id, p.root, t.provider, t.host, t.project);
const direct: Access = { via: 'direct', id: 'direct', implicit: true };
export function ciTargets(project: Project) {
  const targets: CiTarget[] = [];
  for (const remote of project.remotes ?? []) {
    for (const provider of CI_PROVIDERS) {
      const t = provider.target(remote.name, remote.url);
      if (t && !targets.some((x) => x.host === t.host && x.project === t.project)) targets.push(t);
    }
  }
  return targets;
}

function matches(t: CiTarget, endpoint: string) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    if (t.provider === 'gitlab') return u.host === t.host && /^\/api\/v4\/mcp\/?$/.test(u.pathname);
    return (
      t.provider === 'github' &&
      (t.host === 'github.com' ? u.host === 'api.githubcopilot.com' : u.host === t.host) &&
      /^\/mcp(?:\/|$)/.test(u.pathname)
    );
  } catch {
    return false;
  }
}
const rank = { available: 0, metadata: 1, 'sign-in': 2, unavailable: 3 };
export function claudeOptions(t: CiTarget, servers: Listed, hidden: string[] = []): Option[] {
  return servers
    .filter(
      (s) =>
        matches(t, s.target) &&
        !hidden.includes(s.key) &&
        /^[\w .:@/-]{1,120}$/.test(s.name) &&
        servers.filter((other) => s.key === other.key).length === 1,
    )
    .map((s): Option => ({
      via: 'claude',
      id: hash('claude', t.host, s.name, s.target),
      name: s.name,
      state: s.state === 'connected' ? 'available' : s.state === 'needs-sign-in' ? 'sign-in' : 'unavailable',
    }))
    .sort(
      (a, b) =>
        rank[a.state] - rank[b.state] ||
        Number(b.name.startsWith('claude.ai ')) - Number(a.name.startsWith('claude.ai ')),
    );
}

export function codexOptions(t: CiTarget, branch: string, tools: CheckTool[], sha?: string) {
  const candidates = tools.flatMap((tool) => {
    const lab = t.provider === 'gitlab';
    const op = tool.tool.replace(new RegExp('^' + t.provider + '[._]'), '');
    const metadata = op === (lab ? 'get_project' : 'get_repo');
    const pushOnly = !lab && op === 'fetch_commit_workflow_runs';
    if (
      !metadata &&
      !pushOnly &&
      !(lab ? ['list_pipelines', 'list_project_pipelines'] : ['actions_list', 'list_workflow_runs']).includes(op)
    )
      return [];
    // Never send a self-managed project path to a similarly named cloud connector.
    if (tool.server === 'codex_apps') {
      if (t.host !== t.provider + '.com' || op === tool.tool) return [];
    } else {
      try {
        const url = new URL(tool.origin);
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.host !== (t.host === 'github.com' ? 'api.githubcopilot.com' : t.host)
        )
          return [];
      } catch {
        return [];
      }
    }
    const props = tool.schema.properties;
    if (!object(props)) return [];
    const field = Object.hasOwn(props, 'id') ? 'id' : 'project_id';
    if (pushOnly && (!sha || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))) return [];
    // Codex's GitHub connector defaults to pull_request. A base-branch check
    // must request pushes to the actual local commit, never a pull request tip.
    const args: Record<string, unknown> = pushOnly
      ? { repo_full_name: t.project, commit_sha: sha, event: 'push' }
      : metadata
        ? lab
          ? { [field]: t.project }
          : { repository_full_name: t.project }
        : checkArguments(t, branch, op, field);
    if (!Object.hasOwn(props, 'per_page')) delete args.per_page;
    try {
      validateWidgetArguments(args, tool.schema);
    } catch {
      return [];
    }
    const option: Option = {
      via: 'codex',
      id: hash('codex', tool.fingerprint),
      name: tool.server,
      state: metadata ? 'metadata' : 'available',
      ...(pushOnly ? { pushOnly: true } : {}),
    };
    return [{ option, tool, args }];
  });
  return candidates.filter(
    ({ option }) =>
      option.state !== 'metadata' ||
      !candidates.some(({ option: other }) => other.name === option.name && other.state === 'available'),
  );
}

async function discover(p: Project, host: Host, fresh: boolean): Promise<Directory> {
  const targets = ciTargets(p);
  if (!targets.length || productEnv('NO_SECRETS') === '1') return [];
  if (host === 'codex') {
    const sha = await tip(p);
    return withCodexChecks(p.root, async (tools) =>
      targets.map((target) => ({
        target,
        options: codexOptions(target, p.baseBranch, tools, sha).map((x) => x.option),
      })),
    );
  }
  const servers = await listClaudeServers(p.root, fresh);
  return targets.map((target) => ({ target, options: claudeOptions(target, servers, hiddenTools()[p.id]) }));
}

class SourceChanged extends Error {}

async function read(p: Project, t: CiTarget, route: Access, sha: string): Promise<CiRun[]> {
  if (productEnv('NO_SECRETS') === '1') throw new Error('Offline');
  if (route.via === 'codex')
    return withCodexChecks(p.root, async (tools, call) => {
      const current = codexOptions(t, p.baseBranch, tools, sha).find(
        (x) => x.option.id === route.id && x.option.state === 'available',
      );
      if (!current) throw new SourceChanged();
      return checkRuns(
        t,
        p.baseBranch,
        await call(current.tool, current.args),
        current.option.pushOnly ? sha : undefined,
      );
    });
  const servers = await listClaudeServers(p.root, true);
  const selected = claudeOptions(t, servers, hiddenTools()[p.id]).find(
    (o) => o.id === route.id && o.state === 'available',
  );
  if (!selected) throw new SourceChanged();
  const server = servers.find((s) => s.name === selected.name)!;
  const tool = 'mcp__' + server.key + '__' + (t.provider === 'gitlab' ? 'list_pipelines' : 'actions_list');
  const account = server.name.startsWith('claude.ai ');
  return checkRuns(
    t,
    p.baseBranch,
    await claudeCheck(p.root, tool, checkArguments(t, p.baseBranch, tool), undefined, account),
  );
}

const tip = async (p: Project) =>
  (await git(p.root, ['rev-parse', '--verify', '-q', 'refs/heads/' + p.baseBranch])).stdout.trim();

function checkFailure(t: CiTarget, access: Access, error: unknown) {
  const label = access.via === 'claude' ? 'Claude' : 'Codex';
  const service = t.provider === 'gitlab' ? 'GitLab' : 'GitHub';
  const runs = service === 'GitLab' ? 'GitLab pipelines' : 'GitHub Actions runs';
  if (error instanceof SourceChanged)
    return `The selected ${label} source is unavailable. Refresh connections to find another ${service} source.`;
  if (error instanceof CheckReadError) {
    if (error.status === 404)
      return `${service} returned 404 via ${label}. Check the path and the connection’s access to ${t.project}.`;
    if (error.status === 403) return `${service} denied access via ${label}. Check read permission for ${runs}.`;
    if (error.status === 401) return `Reconnect ${service} in ${label}, then refresh connections.`;
    if (error.status === 429) return `${service} rate limit reached. Try again later.`;
  }
  return `${label} could not verify runs for this branch. Check that the MCP server or plugin can read ${runs} for this repository, then retry.`;
}

/** Only source IDs persist. Runs are short lived and never trigger a model in a passive refresh. */
export class HealthRoutes {
  private cache = new Map<string, Snapshot>();
  private pending = new Set<string>();
  private catalogs = new Map<string, { until: number; data: Promise<Directory> }>();
  private revisions = new Map<string, number>();
  constructor(
    private file = path.join(DATA_DIR, 'health-sources.json'),
    private reader = read,
    private listing = discover,
  ) {}
  private load(): Record<string, Access> {
    try {
      const prefs = JSON.parse(readFileSync(this.file, 'utf8'));
      if (object(prefs)) return prefs as Record<string, Access>;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    }
    throw new Error('Could not read saved Health sources.');
  }
  route(p: Project, t: CiTarget): Access {
    try {
      const x = this.load()[key(p, t)];
      if (x === undefined) return direct;
      const preference = x?.primary === true ? { primary: true } : {};
      if (x?.via === 'direct' && x.id === 'direct') return { via: 'direct', id: 'direct', ...preference };
      if (x && (x.via === 'claude' || x.via === 'codex') && /^[a-f0-9]{64}$/.test(x.id))
        return { via: x.via, id: x.id, ...preference, ...(x.via === 'codex' && x.pushOnly === true ? { pushOnly: true } : {}) };
    } catch {
      /* Never fall back to API access when preferences are unreadable. */
    }
    return { via: 'local', id: 'local' };
  }
  private save(prefs: Record<string, Access>) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.' + process.pid + '.tmp';
    writeFileSync(temp, JSON.stringify(prefs), { mode: 0o600 });
    renameSync(temp, this.file);
  }
  prefer(p: Project, target: CiTarget, sourceId: string) {
    const rows = ciTargets(p).filter(t => t.provider === target.provider);
    const source = this.route(p, target);
    if (source.via === 'local' || source.implicit || source.id !== sourceId ||
        !rows.some(t => key(p,t) === key(p,target))) throw Error('Check the repository connection before choosing a default.');
    const prefs = this.load();
    for (const t of rows) {
      const row = prefs[key(p,t)];
      if (row?.primary) delete row.primary;
    }
    prefs[key(p,target)] = { ...source, primary: true };
    this.save(prefs);
    this.invalidate(p);
  }
  version(p: Project) {
    return this.revisions.get(p.id) ?? 0;
  }
  /** Explicit, single-branch reads only. A source switch invalidates a pending result. */
  async checkBranch(p: Project, target: CiTarget, branch: string, sha: string, expectedSource: string, includeOtherCommits = false) {
    const access = this.route(p, target);
    const version = this.version(p);
    if ((access.via !== 'claude' && access.via !== 'codex') || access.id !== expectedSource ||
        !ciTargets(p).some(t => key(p, t) === key(p, target)) ||
        !branch || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))
      throw new Error('Check the selected repository and source in Connected tools.');
    let runs: CiRun[];
    try {
      runs = await this.reader({ ...p, baseBranch: branch }, target, access, sha);
    } catch (e) {
      throw new Error(checkFailure(target, access, e));
    }
    if (this.version(p) !== version || this.route(p, target).id !== expectedSource) throw new Error('Connection changed. Check again.');
    return includeOtherCommits ? runs : runs.filter(run => run.sha === sha);
  }
  async previewBranch(p: Project, t: CiTarget, branch: string, sha: string, source: string): Promise<HealthPreview> {
    const tip = p.branches.find(b => b.exists && !b.detached && b.name === branch);
    if (!tip || tip.head !== sha) throw Error('The branch changed. Refresh Health and choose it again.');
    const runs = await this.checkBranch(p, t, branch, sha, source);
    return { sha, verdict: judgeCommit(t.provider, runs).verdict };
  }
  invalidate(p: Project) {
    this.revisions.set(p.id, this.version(p) + 1);
  }
  snapshot(p: Project, t: CiTarget, route: Access, sha: string) {
    const hit = this.cache.get(key(p, t));
    if (hit?.id === route.id && hit.sha === sha && hit.branch === p.baseBranch && Date.now() - hit.at < 15 * 60_000)
      return hit;
  }
  private catalogKey(p: Project, host: Host) {
    return hash(p.id, p.root, p.baseBranch, ciTargets(p), host, hiddenTools()[p.id]);
  }
  catalog(p: Project, host: Host, refresh = false) {
    const k = this.catalogKey(p, host);
    const hit = this.catalogs.get(k);
    if (!refresh && hit && hit.until > Date.now()) return hit.data;
    const revision = this.version(p);
    const data: Promise<Directory> = this.listing(p, host, refresh).then((rows) => {
      // A refreshed directory can revoke a cached check, never grant access.
      // Ignore an older listing that finished after a newer sign-in or read.
      if (refresh && this.catalogs.get(k)?.data === data && this.version(p) === revision) {
        for (const { target, options } of rows) {
          const id = key(p, target);
          const snap = this.cache.get(id);
          if (!snap || snap.branch !== p.baseBranch || this.pending.has(id)) continue;
          const saved = this.route(p, target);
          if (saved.via !== host || saved.id !== snap.id) continue;
          if (!options.some((o) => o.via === host && o.id === saved.id && o.state === 'available')) {
            this.cache.delete(id);
            this.invalidate(p);
          }
        }
      }
      return rows;
    });
    if (this.catalogs.size >= 32) this.catalogs.delete(this.catalogs.keys().next().value!);
    this.catalogs.set(k, { until: Date.now() + 90_000, data });
    data.catch(() => {
      if (this.catalogs.get(k)?.data === data) this.catalogs.delete(k);
    });
    return data;
  }
  async choose(p: Project, t: CiTarget, source: string, host?: Host, preview = false) {
    const k = key(p, t);
    if (this.pending.has(k)) throw new Error('A check is already running.');
    this.pending.add(k);
    try {
      let next: Access;
      let snapshot: Snapshot | undefined;
      if (preview && (host !== 'codex' || source === 'direct' || source === 'local' || !this.route(p, t).implicit))
        throw new Error('Refresh the selected connection instead.');
      if (source === 'direct' || source === 'local') next = { id: source, via: source };
      else {
        const previous = this.route(p, t);
        if (previous.id === source) next = previous;
        else {
          // Discovery in another project cannot grant access, even for the same server.
          if (!host || !this.catalogs.has(this.catalogKey(p, host)))
            throw new Error('Refresh connections for this project before choosing a source.');
          const entry = (await this.catalog(p, host)).find((row) => key(p, row.target) === k);
          const selected = entry && entry.options.find((o) => o.via === host && o.id === source && o.state === 'available');
          if (!selected) throw new Error('Refresh connections and choose an available source.');
          next = { id: selected.id, via: selected.via, ...(selected.pushOnly ? { pushOnly: true } : {}) };
        }
        const sha = await tip(p);
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))
          throw new Error('Select a local branch before checking runs.');
        try {
          const runs = await this.reader(p, t, next, sha);
          snapshot = { id: next.id, at: Date.now(), branch: p.baseBranch, sha, runs };
        } catch (error) {
          const failure = checkFailure(t, next, error);
          if (previous.id === source) {
            this.cache.set(k, { id: next.id, at: Date.now(), branch: p.baseBranch, sha, error: failure });
            this.invalidate(p);
          }
          throw new Error(failure);
        }
        if ((await tip(p)) !== sha) throw new Error('The branch moved. Check the new commit.');
        // A manual refresh can test a new Codex reader without replacing the
        // project's preferences, enabling writes or starting a model turn.
        if (preview) {
          const current = (snapshot.runs ?? []).filter((run) => run.sha === sha);
          return { sha, verdict: judgeCommit(t.provider, current).verdict };
        }
      }
      const prefs = this.load();
      prefs[k] = { ...next, primary: next.via !== 'local' && prefs[k]?.primary ? true : undefined };
      this.save(prefs);
      this.cache.delete(k);
      if (snapshot) this.cache.set(k, snapshot);
      this.invalidate(p);
    } finally {
      this.pending.delete(k);
    }
  }
}
export const healthRoutes = new HealthRoutes();
