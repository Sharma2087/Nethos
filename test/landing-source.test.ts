// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { codexOptions, HealthRoutes, healthRoutes, type Access } from '../src/core/health/routes';
import { observeGitLab } from '../src/core/landing/gitlab';
import { landingBrief, landingFile } from '../src/core/landing/memory';
import { gitLabToolReader, type ReadTool } from '../src/core/landing/mcp';
import { emptyPolicy } from '../src/core/landing/plan';
import { discoverRequests, gitlabReader } from '../src/core/landing/requests';
import { codexGitLabRead, withGitLabSource } from '../src/core/landing/source';
import { LandingPlans } from '../src/core/landing/store';
import type { Project, Snapshot } from '../src/core/types';
import type { CheckTool } from '../src/core/widget-sources/providers';

const target = { provider: 'gitlab', host: 'gitlab.com', project: 'group/example', remote: 'origin' };
const forge = 'https://gitlab.com/group/example';
const base = 'main', branch = 'fix/one', sha = 'a'.repeat(40), landed = 'b'.repeat(40);
const project = {
  id: 'fixture', root: '/no-live-repository', commonDir: '/no-live-repository/.git', baseBranch: base,
  remotes: [{ name: target.remote, url: forge }],
} as Project;
const meta = { id: 5, web_url: forge, full_path: target.project };
const compact = {
  iid: '12', webUrl: forge + '/-/merge_requests/12', targetBranch: base, sourceBranch: branch, state: 'opened',
};
const full = { ...compact, sourceProject: { id: 'gid://gitlab/Project/5' }, diffHeadSha: sha, draft: false };
const pipeline = { id: 26, project_id: 5, source: 'push', ref: base, sha: landed, tag: false, status: 'success' };
const tools: ReadTool = async (name, args) => {
  assert.equal(args.project_id ?? args.id, target.project);
  switch (name) {
    case 'get_project': return meta;
    case 'list_branches': return [{ name: args.search, commit: { id: landed } }];
    case 'list_merge_requests': return { mergeRequests: { nodes: [full], pageInfo: { hasNextPage: false } } };
    case 'get_merge_request': return { mergeRequest: { ...full, detailedMergeStatus: 'mergeable' } };
    case 'list_pipelines': return { pipelines: [pipeline] };
    case 'get_pipeline': return pipeline;
  }
};
const discover = (read: ReadTool) => discoverRequests(target, base, new Map([[branch, sha]]), gitLabToolReader(target, read));
const observe = (read: ReadTool) => observeGitLab(target, base, [{ branch, head: sha }], '', '', gitLabToolReader(target, read));

test('GitLab tool reads are project scoped and distinguish verified MRs from compact, unverified or partial lists', async () => {
  assert.equal((await discover(tools)).rows[0].match, 'exact');
  const partial: ReadTool = (name, args) => name === 'list_merge_requests'
    ? Promise.resolve({ merge_requests: [compact, { ...compact, iid: '13', webUrl: forge + '/-/merge_requests/13', targetBranch: 'other' }], pageInfo: { hasNextPage: true } })
    : tools(name, args);
  const result = await discover(partial);
  assert.equal(result.limited, true);
  assert.deepEqual(result.rows.map(r => r.match), ['unverified']);
  assert.match((await observe(partial)).gates[0].issue!, /partial MR history/);
  for (const bad of [
    [full, full], [{ ...full, webUrl: 'https://other.invalid/-/merge_requests/12' }],
    { error: 'sensitive', data: [] }, { status: 404, data: [] }, [{ ...full, diffHeadSha: 'bad' }],
  ]) {
    await assert.rejects(discover((name, args) => name === 'list_merge_requests' ? Promise.resolve(bad) : tools(name, args)), /incomplete or mismatched/);
  }
  await assert.rejects(discover(async () => ({ ...meta, full_path: 'wrong/project' })), /mismatched/);
});

test('a connector checks the target twice and needs exact push evidence before accepting base CI', async () => {
  let reads = 0;
  const stable = await observe((name, args) => {
    if (name === 'list_branches') reads++;
    return tools(name, args);
  });
  assert.equal(reads, 2);
  assert.equal(stable.gates[0].mergeStatus, 'mergeable');
  assert.equal(stable.queue, undefined);
  assert.ok(stable.queueIssue);
  const merged = { ...full, state: 'merged', mergeCommitSha: landed };
  const read: ReadTool = async (name, args) => {
    if (name === 'list_merge_requests') return [merged];
    if (name === 'get_merge_request') return merged;
    return tools(name, args);
  };
  const gate = (await observe(read)).gates[0];
  assert.equal(gate.mergedSha, landed);
  assert.equal(gate.basePipeline?.state, 'success');
  for (const edit of [{ tag: true }, { ref: branch }, { source: 'merge_request_event' }, { sha }, { project_id: 9 }]) {
    const result = await observe(async (name, args) => name === 'get_pipeline' ? { ...pipeline, ...edit } : read(name, args));
    assert.equal(result.gates[0].basePipeline, undefined);
  }
  const fork = await observe(async (name, args) => name === 'get_merge_request'
    ? { ...merged, sourceProject: { id: 'gid://gitlab/Project/11' } } : read(name, args));
  assert.equal(fork.gates[0].request, undefined);
  assert.ok(fork.gates[0].issue);
});

test('older history outside a page can neither block verified active MRs nor certify a past merge', async () => {
  const list = (opened: unknown[]): ReadTool => async (name, args) => {
    if (name !== 'list_merge_requests') return tools(name, args);
    if (args.state === 'all') return { nodes: [], pageInfo: { hasNextPage: true } };
    return args.state === 'opened' ? opened : [];
  };
  assert.equal((await observe(list([full]))).gates[0].request, 12);
  assert.match((await observe(list([]))).gates[0].issue!, /partial MR history/);
  const compactOnly = await observe(async (name, args) =>
    name === 'get_merge_request' ? compact : list([compact])(name, args));
  assert.match(compactOnly.gates[0].issue!, /omitted the source project/);
});

const codexTool = (tool: string, properties: string[]): CheckTool => ({
  server: 'codex_apps', tool, origin: '', fingerprint: tool,
  schema: { type: 'object', properties: Object.fromEntries(properties.map(k => [k, {}])) },
});
const ci = codexTool('gitlab.list_pipelines', ['id', 'ref', 'per_page']);
const lookup = codexTool('gitlab.get_project', ['project_id']);
const list = codexTool('gitlab.list_merge_requests', ['project_id', 'state', 'first']);

test('Codex can only use read tools from the saved GitLab server and host', async () => {
  const route = codexOptions(target, base, [ci])[0].option;
  assert.equal(route.mergeRequests, false);
  const combined = codexOptions(target, base, [lookup, ci, list]);
  assert.equal(combined.length, 1);
  assert.equal(combined[0].option.id, route.id);
  assert.equal(combined[0].option.mergeRequests, true);
  assert.equal(combined[0].option.noPipelines, undefined);
  const use = (catalog: CheckTool[]) => codexGitLabRead(project, target, route, catalog,
    (tool, args) => tools(tool.tool.slice(7) as Parameters<ReadTool>[0], args));
  assert.equal((await discover(use([ci, lookup, list]))).rows[0].match, 'exact');
  for (const changed of [{ server: 'another' }, { origin: 'https://another.invalid' }, { tool: 'list_merge_requests' }]) {
    await assert.rejects(discover(use([ci, lookup, { ...list, ...changed }])), /cannot read/);
  }
  assert.throws(() => use([{ ...ci, fingerprint: 'changed' }, lookup, list]), /Reconnect/);
});

test('GitLab Issues can use a Codex reader with no pipeline or MR tool', async () => {
  const issues = codexTool('gitlab_list_work_items', ['project_id','types','state','first']);
  const [reader] = codexOptions(target, base, [lookup, issues]);
  assert.equal(reader.option.issues, true);
  assert.equal(reader.option.noPipelines, true);
  assert.equal(reader.option.mergeRequests, false);
  const read = codexGitLabRead(project, target, reader.option, [lookup, issues], async (tool, args) => {
    assert.equal(tool, issues);
    assert.equal(args.project_id, target.project);
    return [];
  });
  assert.deepEqual(await read('list_work_items', {project_id:target.project, types:['ISSUE'], state:'all', first:100}), []);
  assert.throws(() => read('list_merge_requests', {}), /cannot read/);
});

test('MR setup verifies the selected source once without CI, retains the old choice on failure and rejects stale evidence', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gitlab-mr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'preferences.json');
  const option = codexOptions(target, base, [lookup, list])[0].option;
  const ciRead = t.mock.fn(async () => { throw Error('Unexpected pipeline access'); });
  const routes = new HealthRoutes(file, ciRead, async () => [{target, options:[option]}]);
  await routes.choose(project, target, 'local');
  await routes.catalog(project, 'codex');
  const choose = (read: (candidate: Access) => Promise<void>) =>
    routes.choose(project, target, option.id, 'codex', false, {purpose:'requests', read});
  await assert.rejects(choose(async () => { throw Error('Denied'); }), /Denied/);
  await assert.rejects(choose(async () => { routes.invalidate(project); }), /changed/);
  assert.equal(routes.route(project, target).via, 'local');
  const check = t.mock.fn(async (candidate: Access) => {
    assert.equal(candidate.id, option.id);
    assert.equal(routes.route(project, target).via, 'local');
  });
  await choose(check);
  assert.equal(check.mock.callCount(), 1);
  assert.equal(ciRead.mock.callCount(), 0);
  assert.equal(routes.requestsVerified(project, target, option), true);
  assert.equal(new HealthRoutes(file).route(project,target).noPipelines, true);
  assert.equal(new HealthRoutes(file).requestsVerified(project,target,option), false);
  await assert.rejects(routes.checkBranch(project, target, branch, sha, option.id), /pipelines/);
  await routes.choose(project, target, 'direct');
  assert.equal(routes.requestsVerified(project, target, option), false);
});

test('a Codex project and MR list can be verified independently of pipeline access', async () => {
  const requests = codexTool('gitlab_list_merge_requests', ['id', 'state', 'per_page']);
  const [reader] = codexOptions(target, base, [requests, lookup]);
  assert.equal(reader.option.state, 'available');
  assert.equal(reader.option.noPipelines, true);
  assert.equal(reader.option.mergeRequests, true);
  assert.equal(reader.tool, lookup);
  const use = (catalog: CheckTool[]) => codexGitLabRead(project, target, reader.option, catalog,
    (tool, args) => {
      if (tool === requests) assert.deepEqual(args, { id: target.project, state: 'opened', per_page: 100 });
      return tools(tool.tool.slice(7) as Parameters<ReadTool>[0], args);
    });
  assert.equal((await discover(use([lookup, requests]))).rows[0].match, 'exact');
  for (const catalog of [[lookup], [lookup, { ...requests, fingerprint: 'changed' }], [requests, lookup, list]]) {
    assert.throws(() => use(catalog), /Reconnect/);
  }
  for (const candidate of [
    { ...requests, origin: 'https://elsewhere.invalid' }, { ...requests, server: 'other' },
    { ...requests, schema: { ...requests.schema, required: ['additional'] } },
  ]) {
    const option = codexOptions(target, base, [lookup, candidate])[0].option;
    assert.equal(option.state, 'metadata');
    assert.equal(option.mergeRequests, false);
  }
});

test('the same Codex pipeline alias and schema apply to Health and a landing check', async () => {
  const alias = codexTool('gitlab.list_project_pipelines', ['project_id', 'ref']);
  const [reader] = codexOptions(target, base, [alias]);
  const read = codexGitLabRead(project, target, reader.option, [alias], async (tool, args) => {
    assert.equal(tool, alias);
    assert.deepEqual(args, { project_id: target.project, ref: base });
    assert.deepEqual(args, reader.args);
    return [pipeline];
  });
  assert.deepEqual(await read('list_pipelines', { id: target.project, ref: base, per_page: 100 }), [pipeline]);
  for (const catalog of [[ci, alias], [alias, ci]]) {
    assert.deepEqual(codexOptions(target, base, catalog).map(x => x.tool), [ci]);
  }
});

test('a changed or local route blocks stale UI requests, saved schedules, and direct fallback', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'landing-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const api = t.mock.method(globalThis, 'fetch', async () => { throw Error('No API calls'); });
  let route: Access = { via: 'local', id: 'local' };
  t.mock.method(healthRoutes, 'route', () => route);
  const check = t.mock.fn(async () => undefined);
  const plans = new LandingPlans(dir, {
    current: async () => ({ projects: [project], sessions: [] } as unknown as Snapshot),
    observedWork: check,
  });
  const policy = { ...emptyPolicy, base, order: [branch], forge, watch: true, share: true };
  const file = landingFile(dir, project.id);
  mkdirSync(path.dirname(file));
  const saved = { revision: 1, policy, source: { via: 'direct', id: 'direct' } };
  writeFileSync(file, JSON.stringify(saved));
  assert.equal((await plans.view(project.id)).sources?.[forge].via, 'local');
  await assert.rejects(withGitLabSource(project, target, route, async () => ({})), /local branches/);
  await assert.rejects(plans.act(project.id, { action: 'discover', base, forge, revision: 1 }), /local branches/);
  await plans.tick();
  route = { via: 'claude', id: 'a'.repeat(64) };
  assert.match((await plans.view(project.id)).error!, /connection changed/);
  assert.match(landingBrief(project, dir)!, /need refreshing/);
  await assert.rejects(plans.act(project.id, { action: 'discover', base, forge, revision: 1, sourceId: 'direct' }), /connection changed/);
  await assert.rejects(plans.act(project.id, { action: 'refresh', revision: 1 }), /connection changed/);
  await plans.tick();
  writeFileSync(file, JSON.stringify({ ...saved, source: route }));
  await plans.tick();
  assert.equal(check.mock.callCount(), 0);
  assert.equal(api.mock.callCount(), 0);
});

test('Direct distinguishes project and MR lookup failures without including response contents', async t => {
  // Synthetic token keeps the fixture away from any account or system keychain.
  const token = process.env.GITLAB_TOKEN;
  process.env.GITLAB_TOKEN = 'fixture';
  t.after(() => { if (token === undefined) delete process.env.GITLAB_TOKEN; else process.env.GITLAB_TOKEN = token; });
  let status = 404;
  const sent: boolean[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).has('PRIVATE-TOKEN'));
    return new Response('private provider error', { status });
  });
  const read = await gitlabReader(target);
  await assert.rejects(read(''), /project.*404.*token/);
  await assert.rejects(read('/merge_requests?state=opened'), /merge requests.*404.*read_api/);
  for (const [code, pattern] of [[401, /rejected.*401/], [403, /403.*read_api/], [429, /429.*rate limit/]] as const) {
    status = code;
    await assert.rejects(read(''), error => error instanceof Error && pattern.test(error.message) &&
      !error.message.includes('private provider error'));
  }
  assert.ok(sent.every(Boolean));
  const previous = process.env.NETHOS_NO_SECRETS;
  process.env.NETHOS_NO_SECRETS = '1';
  t.after(() => { if (previous === undefined) delete process.env.NETHOS_NO_SECRETS; else process.env.NETHOS_NO_SECRETS = previous; });
  sent.length = 0;
  status = 404;
  const anonymous = await gitlabReader(target);
  await assert.rejects(discoverRequests(target, base, new Map(), anonymous), /project.*404.*no token/);
  assert.deepEqual(sent, [false]);
});

test('Direct only lists MRs for the verified repository and the same connection generation', async t => {
  const token = process.env.GITLAB_TOKEN;
  process.env.GITLAB_TOKEN = 'fixture';
  t.after(() => { if (token === undefined) delete process.env.GITLAB_TOKEN; else process.env.GITLAB_TOKEN = token; });
  const route = { via: 'direct', id: 'direct' } as const;
  t.mock.method(healthRoutes, 'route', () => route);
  let path = target.project, replace = false, lists = 0;
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    if (String(url).includes('/merge_requests?')) {
      lists++;
      return Response.json([{ iid: 12, source_project_id: 5, target_project_id: 5, state: 'opened',
        source_branch: branch, target_branch: base, sha }]);
    }
    if (replace) healthRoutes.invalidate(project);
    return Response.json({ id: 5, path_with_namespace: path });
  });
  const lookup = () => withGitLabSource(project, target, route, get =>
    discoverRequests(target, base, new Map([[branch, sha]]), get));
  assert.equal((await lookup()).rows[0].match, 'exact');
  path = 'other/example';
  await assert.rejects(lookup(), /different or incomplete project/);
  path = target.project;
  replace = true;
  await assert.rejects(lookup(), /connection changed/);
  assert.equal(lists, 1);
});
