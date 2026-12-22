// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project } from '../types';
import type { Discovery } from '../landing/requests';
import { DATA_DIR } from '../settings';
import { productEnv } from '../product-env';
import { hiddenTools, listClaudeServers } from '../tools';
import { git } from '../util';
import { object, validateWidgetArguments } from '../widget-sources/provider-schema';
import { CheckReadError, withCodexChecks, type CheckTool } from '../widget-sources/providers';
import { CI_PROVIDERS, judgeCommit, type CiRun, type CiTarget } from './ci';
import { checkArguments, checkRuns, claudeCheck } from './connector';

type Host = 'claude' | 'codex';
export type Access = {
  via: Host | 'direct' | 'local';
  id: string;
  implicit?: boolean;
  primary?: boolean;
  pushOnly?: boolean;
  noPipelines?: boolean;
  /** Authorization to spend Claude turns on this repository on project entry. */
  onOpen?: boolean;
};
export interface Option extends Access {
  name: string;
  state: 'available' | 'sign-in' | 'unavailable' | 'metadata';
  mergeRequests?: boolean;
  issues?: boolean;
}
export type Directory = { target: CiTarget; options: Option[] }[];
export type HealthPreview = { sha: string; verdict: ReturnType<typeof judgeCommit>['verdict'] };
type Listed = Awaited<ReturnType<typeof listClaudeServers>>;
type Snapshot = { at: number; branch: string; sha: string; id: string; runs?: CiRun[]; error?: string; requestsError?:boolean };
export const verificationLifetime = 15 * 60_000;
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

const sameConnector = (a: CheckTool, b: CheckTool) => a.server === b.server && a.origin === b.origin;
const gitLabOperation = (tool: CheckTool) => tool.tool.replace(/^gitlab[._]/, '');

/** Resolve secondary reads only on the exact connector that supplied the saved tool. */
export function codexGitLabTool(tools: CheckTool[], selected: CheckTool, name: string) {
  if (name === 'list_pipelines')
    return ['list_pipelines', 'list_project_pipelines'].includes(gitLabOperation(selected)) ? selected : undefined;
  const matches = tools.filter(tool => sameConnector(tool, selected) &&
    (tool.tool === 'gitlab.' + name || tool.tool === 'gitlab_' + name || tool.server !== 'codex_apps' && tool.tool === name));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Discovery must validate the same argument shapes the reader will actually send. */
export function codexGitLabArgs(tool: CheckTool, args: Record<string, unknown>) {
  const props = tool.schema.properties;
  if (!object(props)) return;
  const values = { ...args };
  for (const [key, alternate] of [['project_id', 'id'], ['id', 'project_id'], ['first', 'per_page'], ['merge_request_iid', 'iid']]) {
    if (Object.hasOwn(values, key) && !Object.hasOwn(props, key) && Object.hasOwn(props, alternate)) {
      values[alternate] = values[key];
      delete values[key];
    }
  }
  if (['list_pipelines', 'list_project_pipelines'].includes(gitLabOperation(tool)) && !Object.hasOwn(props, 'per_page'))
    delete values.per_page;
  try {
    validateWidgetArguments(values, tool.schema);
    return values;
  } catch {
    return;
  }
}

export function codexOptions(t: CiTarget, branch: string, tools: CheckTool[], sha?: string) {
  const lab = t.provider === 'gitlab';
  const candidates = tools.flatMap((tool) => {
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
    let args: Record<string, unknown> = pushOnly
      ? { repo_full_name: t.project, commit_sha: sha, event: 'push' }
      : metadata
        ? lab
          ? { project_id: t.project }
          : { repository_full_name: t.project }
        : checkArguments(t, branch, op, field);
    if (lab) {
      const values = codexGitLabArgs(tool, args);
      if (!values) return [];
      args = values;
    } else {
      if (!Object.hasOwn(props, 'per_page')) delete args.per_page;
      try {
        validateWidgetArguments(args, tool.schema);
      } catch {
        return [];
      }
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
  if (!lab) return candidates.filter(
    ({ option }) => option.state !== 'metadata' ||
      !candidates.some(({ option: other }) => other.name === option.name && other.state === 'available'),
  );
  // Keep a single choice per GitLab server. A CI reader retains its ID when MR tools appear.
  const readers = new Map<string, typeof candidates[number]>();
  const priority = (tool: CheckTool) =>
    ['list_pipelines', 'list_project_pipelines', 'get_project'].indexOf(gitLabOperation(tool));
  for (const reader of candidates) {
    const key = JSON.stringify([reader.tool.server, reader.tool.origin]);
    const current = readers.get(key);
    if (!current || priority(reader.tool) < priority(current.tool)) readers.set(key, reader);
  }
  return [...readers.values()].map(reader => {
    const { option, tool } = reader;
    const project = codexGitLabTool(tools, tool, 'get_project');
    const list = codexGitLabTool(tools, tool, 'list_merge_requests');
    const issues = codexGitLabTool(tools, tool, 'list_work_items');
    const args = { project_id: t.project };
    const lookup = project && codexGitLabArgs(project, args);
    option.mergeRequests = !!(lookup && list && codexGitLabArgs(list, { ...args, state: 'opened', first: 100 }));
    option.issues = !!(lookup && issues && codexGitLabArgs(issues, { ...args, types: ['ISSUE'], state: 'all', first: 100 }));
    if (option.state === 'metadata' && project && (option.mergeRequests || option.issues)) {
      option.state = 'available';
      option.noPipelines = true;
      option.id = hash('codex', project.fingerprint, option.mergeRequests ? list!.fingerprint : issues!.fingerprint);
    }
    return reader;
  });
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

async function read(p: Project, t: CiTarget, route: Access, sha: string, reuseListing = false): Promise<CiRun[]> {
  if (productEnv('NO_SECRETS') === '1') throw new Error('Offline');
  if (route.via === 'codex')
    return withCodexChecks(p.root, async (tools, call) => {
      const current = codexOptions(t, p.baseBranch, tools, sha).find(
        (x) => x.option.id === route.id && x.option.state === 'available' && !x.option.noPipelines,
      );
      if (!current) throw new SourceChanged();
      return checkRuns(
        t,
        p.baseBranch,
        await call(current.tool, current.args),
        current.option.pushOnly ? sha : undefined,
      );
    });
  const servers = await listClaudeServers(p.root, !reuseListing);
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

/** Only preferences persist. Runs and request lists stay in memory. */
export class HealthRoutes {
  private cache = new Map<string, Snapshot>();
  private pending = new Set<string>();
  private catalogs = new Map<string, { until: number; data: Promise<Directory> }>();
  private revisions = new Map<string, number>();
  constructor(
    private file = path.join(DATA_DIR, 'health-sources.json'),
    private reader = read,
    private listing = discover,
    private head = tip,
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
        return { via: x.via, id: x.id, ...preference,
          ...(x.via === 'claude' && x.onOpen === true ? { onOpen: true } : {}),
          ...(x.via === 'codex' && x.pushOnly === true ? { pushOnly: true } : {}),
          ...(x.via === 'codex' && x.noPipelines === true ? { noPipelines: true } : {}) };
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
    this.invalidate(p,true);
  }
  version(p: Project) {
    return this.revisions.get(p.id) ?? 0;
  }
  setOnOpen(p: Project, t: CiTarget, source: string, enabled: boolean) {
    const k = key(p,t);
    const current = this.route(p,t);
    if (current.via !== 'claude' || current.id !== source || this.pending.has(k))
      throw Error('The connection changed or is busy. Try again.');
    const prefs = this.load();
    prefs[k] = { ...current, onOpen: enabled || undefined };
    this.save(prefs);
    this.invalidate(p,true);
  }
  /** Explicit, single-branch reads only. A source switch invalidates a pending result. */
  async checkBranch(p: Project, target: CiTarget, branch: string, sha: string, expectedSource: string, includeOtherCommits = false) {
    const access = this.route(p, target);
    if (access.noPipelines) throw Error('Choose a source that can read pipelines.');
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
  // Share only the outcome of an explicit branch check, never the tool response.
  private branchChecks = new Map<string, { at: number; url?: string; verdict?: HealthPreview['verdict'] }>();
  private branchKey(p: Project, t: CiTarget, branch: string, sha: string, source: string) {
    return hash(key(p, t), t.remote, this.version(p), source, p.baseBranch, branch, sha);
  }
  branchSnapshot(p: Project, t: CiTarget, branch: string, sha: string, source: string) {
    const hit = this.branchChecks.get(this.branchKey(p, t, branch, sha, source));
    if (!hit?.verdict) return;
    const ttl = hit.verdict === 'passing' || hit.verdict === 'failing' ? 15 * 60_000 : 60_000;
    if (Date.now() - hit.at < ttl) return { ...hit, verdict: hit.verdict };
  }
  async previewBranch(p: Project, t: CiTarget, branch: string, sha: string, source: string): Promise<HealthPreview> {
    const tip = p.branches.find(b => b.exists && !b.detached && b.name === branch);
    if (!tip || tip.head !== sha) throw Error('The branch changed. Refresh Health and choose it again.');
    const k = this.branchKey(p, t, branch, sha, source);
    // Retrying withdraws any old pass, including if this read fails.
    if (this.branchChecks.size >= 256) this.branchChecks.clear();
    const pending = { at: Date.now() };
    this.branchChecks.set(k, pending);
    const runs = await this.checkBranch(p, t, branch, sha, source);
    const { verdict, decisive } = judgeCommit(t.provider, runs);
    if (this.branchChecks.get(k) !== pending) throw Error('A newer branch check replaced this result.');
    this.branchChecks.set(k, { at: Date.now(), verdict, url: decisive[0]?.url });
    return { sha, verdict };
  }
  invalidate(p: Project, preserveEvidence = false) {
    if (!preserveEvidence) for (const target of ciTargets(p)) {
      this.clearRequests(p,target);
      this.cache.delete(key(p,target));
    }
    this.revisions.set(p.id, this.version(p) + 1);
  }
  snapshot(p: Project, t: CiTarget, route: Access, sha: string) {
    const hit = this.cache.get(key(p, t));
    if (hit?.id === route.id && hit.sha === sha && hit.branch === p.baseBranch && Date.now() - hit.at < verificationLifetime)
      return hit;
  }
  revoke(p:Project,t:CiTarget,source:string) {
    const k = key(p,t);
    if (this.route(p,t).id !== source) return;
    if (this.verifiedRequests.has(k) || this.cache.has(k) || this.pending.has(k)) {
      this.clearRequests(p,t);
      this.cache.delete(k);
      this.invalidate(p,true);
    }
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
      if (this.catalogs.get(k)?.data === data && this.version(p) === revision) {
        for (const target of ciTargets(p)) {
          const id = key(p, target);
          const options = rows.find(row=>key(p,row.target)===id)?.options ?? [];
          if (this.pending.has(id)) continue;
          const saved = this.route(p, target);
          if (saved.via !== host) continue;
          const selected = options.find(o => o.via === host && o.id === saved.id && o.state === 'available');
          if (!selected) this.revoke(p,target,saved.id);
          else if (selected.mergeRequests === false) this.clearRequests(p,target);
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
  private readonly verifiedRequests = new Map<string, { id: string; at: number; branch: string; discovery?: Discovery }>();
  clearRequests(p: Project, t: CiTarget) {
    this.verifiedRequests.delete(key(p, t));
  }
  recordRequests(p: Project, t: CiTarget, route: Access, discovery?: Discovery) {
    if (this.verifiedRequests.size >= 256) this.verifiedRequests.clear();
    this.verifiedRequests.set(key(p, t), { id: route.id, at: Date.now(), branch: p.baseBranch, discovery });
  }
  requestsVerified(p: Project, t: CiTarget, route: Access) {
    const hit = this.verifiedRequests.get(key(p, t));
    return !!hit && hit.id === route.id && hit.branch === p.baseBranch && Date.now() - hit.at < verificationLifetime;
  }
  requestsExpire(p:Project,t:CiTarget) {
    const hit = this.verifiedRequests.get(key(p,t));
    return hit && hit.at + verificationLifetime;
  }
  requestSnapshot(p: Project, t: CiTarget, route: Access) {
    if (!this.requestsVerified(p,t,route)) return;
    return this.verifiedRequests.get(key(p,t))?.discovery;
  }
  async choose(p: Project, t: CiTarget, source: string, host?: Host, preview = false,
    verification?: { purpose: 'requests' | 'issues' | 'project'; read: (candidate: Access, check: () => void) => Promise<void> } |
      { purpose: 'overview'; onOpen: boolean; sha: string; current: () => Promise<boolean>;
        requests?: (candidate: Access, check: () => void) => Promise<Discovery> }) {
    const k = key(p, t);
    const version = this.version(p);
    const previous = this.route(p, t);
    const check = () => {
      if (version !== this.version(p) || previous.id !== this.route(p, t).id ||
          previous.onOpen !== this.route(p,t).onOpen)
        throw Error('The repository connection changed. Choose the source again.');
    };
    if (verification && (preview || (t.provider !== 'gitlab' && verification.purpose !== 'overview') || source === 'local' ||
        !ciTargets(p).some(row => key(p, row) === k))) throw Error('Choose a current GitLab repository.');
    if (this.pending.has(k)) throw new Error('A check is already running.');
    this.pending.add(k);
    try {
      let next: Access;
      let snapshot: Snapshot | undefined;
      let discovery: Discovery | undefined;
      if (preview && (host !== 'codex' || source === 'direct' || source === 'local' || !this.route(p, t).implicit))
        throw new Error('Refresh the selected connection instead.');
      if (source === 'direct' || source === 'local') next = { id: source, via: source };
      else {
        if (previous.id === source) next = previous;
        else {
          // Discovery in another project cannot grant access, even for the same server.
          if (!host || !this.catalogs.has(this.catalogKey(p, host)))
            throw new Error('Refresh connections for this project before choosing a source.');
          const entry = (await this.catalog(p, host)).find((row) => key(p, row.target) === k);
          const selected = entry && entry.options.find((o) => o.via === host && o.id === source && o.state === 'available');
          if (!selected) throw new Error('Refresh connections and choose an available source.');
          if (verification?.purpose === 'requests' && selected.mergeRequests === false)
            throw Error('This connection can’t list merge requests. Choose another GitLab source.');
          if (verification?.purpose === 'issues' && selected.issues === false)
            throw Error('This connection can’t list issues. Choose another GitLab source.');
          next = { id: selected.id, via: selected.via, ...(selected.pushOnly ? { pushOnly: true } : {}),
            ...(selected.noPipelines ? { noPipelines: true } : {}) };
        }
      }
      if (verification?.purpose === 'overview') {
        if (next.via !== 'claude' && next.via !== 'codex') throw Error('Check the repository connection.');
        check();
        const sha = verification.sha;
        const guard = async () => {
          if (!await verification.current() || (await this.head(p)) !== sha)
            throw Error('The project changed during verification.');
          check();
        };
        await guard();
        if (verification.requests) {
          this.clearRequests(p,t);
          // Permission to list MRs and permission to read pipelines are independent.
          try { discovery = await verification.requests(next, check); } catch { /* try CI */ }
          await guard();
        }
        if (!next.noPipelines && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) {
          if (previous.id === next.id) this.cache.delete(k);
          try {
            const runs = await this.reader(p,t,next,sha,!!verification.requests);
            snapshot = { id: next.id, branch:p.baseBranch, sha, runs, at:Date.now(),
              requestsError: !!verification.requests && !discovery };
          } catch (error) {
            snapshot = { id:next.id, branch:p.baseBranch, sha, error:checkFailure(t,next,error), at:Date.now() };
          }
          await guard();
        }
        if (!discovery && !snapshot?.runs) {
          if (previous.id === next.id) {
            if (snapshot) this.cache.set(k,snapshot);
            this.invalidate(p,true);
          }
          throw Error('Could not verify repository access.');
        }
        next = { ...next, onOpen: next.via === 'claude' && verification.onOpen || undefined };
      } else if (verification) {
        // The project and the requested operation must succeed before changing a preference.
        check();
        if (verification.purpose === 'requests' && next.id === previous.id) this.clearRequests(p, t);
        await verification.read(next, check);
        check();
      } else if (next.via === 'claude' || next.via === 'codex') {
        if (next.noPipelines) throw Error('Choose a source that can read pipelines.');
        const sha = await this.head(p);
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))
          throw new Error('Select a local branch before checking runs.');
        try {
          const runs = await this.reader(p, t, next, sha);
          snapshot = { id: next.id, at: Date.now(), branch: p.baseBranch, sha, runs };
        } catch (error) {
          const failure = checkFailure(t, next, error);
          if (previous.id === source) {
            this.cache.set(k, { id: next.id, at: Date.now(), branch: p.baseBranch, sha, error: failure });
            this.invalidate(p,true);
          }
          throw new Error(failure);
        }
        if ((await this.head(p)) !== sha) throw new Error('The branch moved. Check the new commit.');
        // A manual refresh can test a new Codex reader without replacing the
        // project's preferences, enabling writes or starting a model turn.
        if (preview) {
          const current = (snapshot.runs ?? []).filter((run) => run.sha === sha);
          return { sha, verdict: judgeCommit(t.provider, current).verdict };
        }
      }
      check();
      const prefs = this.load();
      prefs[k] = { ...next, primary: next.via !== 'local' && prefs[k]?.primary ? true : undefined };
      if (next.id !== previous.id || previous.implicit || previous.onOpen !== next.onOpen) this.save(prefs);
      if (next.id !== previous.id || previous.implicit) {
        this.cache.delete(k);
        this.clearRequests(p,t);
      }
      if (snapshot) this.cache.set(k, snapshot);
      this.invalidate(p,true);
      if (verification?.purpose === 'requests') this.recordRequests(p, t, next);
      if (discovery) this.recordRequests(p,t,next,discovery);
    } finally {
      this.pending.delete(k);
    }
  }
}
export const healthRoutes = new HealthRoutes();
