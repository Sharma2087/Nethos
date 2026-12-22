// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { claudeOptions, codexOptions, HealthRoutes, ciTargets, healthRoutes } from '../src/core/health/routes';
import { checkArguments, checkRuns, claudeCheck, rawClaudeResult } from '../src/core/health/connector';
import { parseMcpList } from '../src/core/tools';
import { baseHealth, knownHealth } from '../src/core/health';
import { branchCi } from '../src/core/health/branches';
import { gitlab, saveVerifiedCiToken } from '../src/core/health/ci';
import type { Project } from '../src/core/types';

const lab = { provider: 'gitlab', host: 'gitlab.com', project: 'org/group/app', remote: 'gitlab' };
const hub = { provider: 'github', host: 'github.com', project: 'team/app', remote: 'origin' };
const sha = 'a'.repeat(40);
const pipeline = {
  id: 52,
  ref: 'release',
  sha,
  status: 'success',
  web_url: 'https://gitlab.com/org/group/app/-/pipelines/52',
  updated_at: '2026-10-03T13:00:00Z',
};
const action = {
  id: 223,
  head_branch: 'release',
  name: 'test',
  head_sha: sha,
  status: 'completed',
  conclusion: 'failure',
  html_url: 'https://github.com/team/app/actions/runs/223',
  updated_at: pipeline.updated_at,
};
const tool = 'mcp__plugin_gitlab_gitlab__list_pipelines';
const servers = parseMcpList('plugin:gitlab:gitlab: https://gitlab.com/api/v4/mcp (HTTP) - ! Needs authentication');
const args = checkArguments(lab, 'release', tool);

test('Health maps a plugin to its host, project and sign-in state, never a display-name match', () => {
  assert.equal(claudeOptions(lab, servers)[0].state, 'sign-in');
  assert.equal(claudeOptions(lab, servers, [servers[0].key]).length, 0);
  assert.equal(claudeOptions({ ...lab, host: 'gitlab.internal' }, servers).length, 0);
  assert.equal(claudeOptions(lab, [{ ...servers[0], target: 'https://gitlab.com.example/api/v4/mcp' }]).length, 0);
  const remote = 'git@gitlab.com:org/group/app.git';
  assert.deepEqual(
    ciTargets({
      remotes: [
        { name: 'gitlab', url: remote },
        { name: 'copy', url: remote },
        { name: 'origin', url: 'https://github.com/team/app.git' },
      ],
    } as Project),
    [lab, hub],
  );
  assert.deepEqual(args, { id: 'org/group/app', ref: 'release', per_page: 20 });
  assert.deepEqual(checkArguments(hub, 'release', 'actions_list'), {
    owner: 'team',
    repo: 'app',
    method: 'list_workflow_runs',
    workflow_runs_filter: { branch: 'release' },
  });
});
test('Health accepts only provider runs for the requested ref and project, preserving full commit identity', () => {
  assert.equal(checkRuns(lab, 'release', { pipelines: [pipeline] })[0].sha, sha);
  assert.equal(
    checkRuns(hub, 'release', { method: 'list_workflow_runs', workflow_runs: [action] })[0].status,
    'failed',
  );
  for (const bad of [
    { ...pipeline, ref: 'other' },
    { ...pipeline, sha: 'aabbcc' },
    { ...pipeline, id: 8 },
    { ...pipeline, web_url: 'https://gitlab.com/other/app/-/pipelines/52' },
    { ...pipeline, web_url: 'https://gitlab.com.other/org/group/app/-/pipelines/52' },
  ]) {
    assert.throws(() => checkRuns(lab, 'release', [bad]));
  }
  assert.throws(() => checkRuns(lab, 'release', { error: 'forbidden', pipelines: [] }));
  assert.throws(() => checkRuns(lab, 'release', { status: 403, pipelines: [] }));
  assert.throws(() => checkRuns(hub, 'release', { data: { code: '401', workflow_runs: [] } }));
  assert.throws(() => checkRuns(lab, 'release', [pipeline, pipeline]));
  assert.throws(() => checkRuns(hub, 'release', { method: 'list_workflows', workflow_runs: [] }));
  assert.deepEqual(checkRuns(lab, 'release', []), []);
});
test('Claude results must come from the exact requested read and bypass assistant prose', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'read-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const event = (type: string, part: unknown) => JSON.stringify({ type, message: { content: [part] } });
  const call = event('assistant', { type: 'tool_use', name: tool, id: 'r', input: args });
  const result = event('user', {
    type: 'tool_result',
    tool_use_id: 'r',
    content: [{ type: 'text', text: JSON.stringify([pipeline]) }],
  });
  const output = call + '\n' + result;
  assert.throws(() => rawClaudeResult(result, tool, args));
  assert.throws(() => rawClaudeResult(output, tool, { ...args, ref: 'other' }));
  assert.throws(() => rawClaudeResult(JSON.stringify({ type: 'result', result: [pipeline] }), tool, args));
  const bin = path.join(root, 'fixture');
  writeFileSync(
    bin,
    [
      '#!/usr/bin/env node',
      'const argv=process.argv.slice(2);',
      'const cmd=JSON.parse(argv.find(a=>a.startsWith("--settings=")).slice(11)).hooks.PreToolUse[0].hooks[0].command;',
      'const run=(tool_name,tool_input)=>require("node:child_process").spawnSync(cmd,{shell:true,input:JSON.stringify({tool_name,tool_input})}).status;',
      'const args=' + JSON.stringify(args) + ', tool=' + JSON.stringify(tool) + ';',
      'if(run("Bash",args)!==2 || run(tool,{...args,ref:"other"})!==2 || run(tool,args)!==0 || run(tool,args)!==2)process.exit(1);',
      'console.log(' + JSON.stringify(output) + ');',
    ].join('\n'),
    { mode: 0o700 },
  );
  assert.deepEqual(await claudeCheck(root, tool, args, bin), [pipeline]);
});
test('Health remembers the source only for the right project and remote, drops stale checks and never retries through Direct', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'health-sources-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...a], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'release');
  git('commit', '--allow-empty', '-qm', 'first');
  const head = git('rev-parse', 'HEAD');
  const project = {
    id: root,
    root,
    commonDir: path.join(root, '.git'),
    baseBranch: 'release',
    worktrees: [],
    branches: [{ isBase: true, name: 'release', head }],
    remotes: [{ name: 'gitlab', url: 'git@gitlab.com:org/group/app.git' }],
  } as unknown as Project;
  const file = path.join(root, 'prefs.json');
  const option = claudeOptions(lab, [{ ...servers[0], state: 'connected' }])[0];
  let fail = false,
    move = false,
    reads = 0;
  const store = new HealthRoutes(
    file,
    async () => {
      reads++;
      if (fail) throw new Error('private details');
      if (move) git('commit', '--allow-empty', '-qm', 'second');
      return checkRuns(lab, 'release', [{ ...pipeline, sha: head }]);
    },
    async () => [{ target: lab, options: [option] }],
  );
  t.mock.method(healthRoutes, 'route', store.route.bind(store));
  t.mock.method(healthRoutes, 'snapshot', store.snapshot.bind(store));
  t.mock.method(healthRoutes, 'version', store.version.bind(store));
  const api = t.mock.method(gitlab, 'runs', async () => []);
  await store.catalog(project, 'claude');
  await assert.rejects(store.choose({ ...project, id: 'other' }, lab, option.id, 'claude'), /Refresh/);
  await store.choose(project, lab, option.id, 'claude');
  assert.equal(new HealthRoutes(file).route(project, lab).via, 'claude');
  assert.equal(store.route({ ...project, id: 'other' }, lab).via, 'direct');
  assert.equal(store.route(project, { ...lab, project: 'org/other' }).via, 'direct');
  assert.equal(readFileSync(file, 'utf8').includes('org/group'), false);
  assert.equal((await baseHealth(project)).verdict, 'healthy');
  assert.equal((await baseHealth(project, true)).verdict, 'healthy');
  assert.equal(reads, 1);
  assert.deepEqual(await branchCi(project, ['release']), []);
  assert.equal(store.snapshot({ ...project, baseBranch: 'other' }, lab, option, head), undefined);
  fail = true;
  await assert.rejects(store.choose(project, lab, option.id), /Claude could not verify/);
  assert.equal(knownHealth(project), undefined);
  const refused = await baseHealth(project);
  assert.equal(refused.verdict, 'unknown');
  assert.equal(refused.ci[0].connected, false);
  assert.match(refused.ci[0].error!, /MCP server or plugin can read GitLab pipelines/);
  assert.doesNotMatch(refused.ci[0].error!, /private details|token/);
  assert.equal(store.route(project, lab).via, 'claude');
  fail = false;
  move = true;
  await assert.rejects(store.choose(project, lab, option.id), /moved/);
  assert.equal((await baseHealth(project, true)).verdict, 'unknown');
  await store.choose(project, lab, 'local');
  assert.equal((await baseHealth(project)).ci[0].access?.via, 'local');
  assert.equal(api.mock.callCount(), 0);
});

test('Codex binds host and schema and excludes unknown routing fields', () => {
  const check = {
    server: 'gitlab',
    origin: 'https://gitlab.com',
    tool: 'list_pipelines',
    fingerprint: 'f',
    schema: {
      type: 'object',
      properties: { id: { type: 'string' }, ref: { type: 'string' }, per_page: { type: 'integer' } },
    },
  };
  assert.deepEqual(codexOptions(lab, 'release', [check])[0].args, args);
  assert.equal(codexOptions(lab, 'release', [{ ...check, origin: 'https://other' }]).length, 0);
  assert.equal(codexOptions(lab, 'release', [{ ...check, tool: 'save_pipeline' }]).length, 0);
  assert.equal(
    codexOptions(lab, 'release', [{ ...check, schema: { ...check.schema, required: ['extra'] } }]).length,
    0,
  );
});

for (const target of [lab, hub]) {
  test(target.provider + ' verifies metadata and run reads separately, saves only after both succeed', async (t) => {
    const gitLab = target.provider === 'gitlab';
    const calls: string[] = [];
    const saved: string[] = [];
    let metadata = 200,
      runs = 403;
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      calls.push(options.method || 'GET');
      const list = url.includes(gitLab ? '/pipelines?' : '/actions/runs?');
      return list
        ? Response.json(gitLab ? [] : { workflow_runs: [] }, { status: runs })
        : Response.json({ [gitLab ? 'path_with_namespace' : 'full_name']: target.project }, { status: metadata });
    });
    const connect = () =>
      saveVerifiedCiToken(target, 'release', 'fixture', async (host) => {
        saved.push(host);
        return true;
      });
    await assert.rejects(connect(), gitLab ? /metadata verified.*read_api/ : /metadata verified.*Actions read access/);
    metadata = 403;
    await assert.rejects(connect(), /refused repository metadata/);
    assert.deepEqual(saved, []);
    assert.equal(calls.length, 3);
    metadata = 200;
    runs = 200;
    assert.equal(await connect(), true);
    assert.deepEqual(saved, [target.host]);
    assert.deepEqual(calls, Array(5).fill('GET'));
  });
}

test('Claude discovery and approved reads share account authentication without exposing unrelated secrets', async () => {
  const { childEnv } = await import('../src/core/agent/cli');
  const { quietEnv } = await import('../src/core/follow/claude');
  const { claudeConnectorEnv } = await import('../src/core/tools');
  const before = process.env;
  process.env = {
    PATH: '/usr/bin:/bin', HOME: tmpdir(), ANTHROPIC_API_KEY: 'fixture-api-key',
    NETHOS_TOKEN: 'fixture-window', CROSSOVER_TOKEN: 'fixture-record', GITLAB_TOKEN: 'fixture-unrelated',
    CLAUDECODE: 'fixture-parent', CLAUDE_CODE_SESSION_ID: 'fixture-session',
  };
  try {
    const ordinary = childEnv('/fixture/bin/claude');
    const listing = claudeConnectorEnv(ordinary);
    assert.deepEqual(quietEnv('/fixture/bin/claude'), listing);
    for (const key of ['ANTHROPIC_API_KEY', 'NETHOS_TOKEN', 'CROSSOVER_TOKEN', 'GITLAB_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID']) {
      assert.equal(listing[key], undefined, key);
    }
    assert.equal(ordinary.ANTHROPIC_API_KEY, 'fixture-api-key');
    assert.equal(ordinary.GITLAB_TOKEN, 'fixture-unrelated');
    assert.equal(process.env.ANTHROPIC_API_KEY, 'fixture-api-key');
    assert.equal(process.env.NETHOS_TOKEN, 'fixture-window');
  } finally { process.env = before; }
});

test('Claude connector authentication preserves explicit gateways and the selected cloud provider', async () => {
  const { childEnv } = await import('../src/core/agent/cli');
  const { quietEnv } = await import('../src/core/follow/claude');
  const { claudeConnectorEnv } = await import('../src/core/tools');
  const before = process.env;
  const modes = [
    { ANTHROPIC_BASE_URL: 'https://gateway.invalid', ANTHROPIC_API_KEY: 'fixture-key' },
    { ANTHROPIC_PROFILE: 'fixture-profile', ANTHROPIC_API_KEY: 'fixture-key' },
    { ANTHROPIC_AUTH_TOKEN: 'fixture-gateway-token' },
    { CLAUDE_CODE_USE_BEDROCK: '1', AWS_ACCESS_KEY_ID: 'fixture-id', AWS_SECRET_ACCESS_KEY: 'fixture-secret', AWS_SESSION_TOKEN: 'fixture-session', AWS_BEARER_TOKEN_BEDROCK: 'fixture-bearer' },
    { CLAUDE_CODE_USE_VERTEX: '1', GOOGLE_APPLICATION_CREDENTIALS: '/fixture/adc.json', ANTHROPIC_VERTEX_PROJECT_ID: 'fixture-project', CLOUD_ML_REGION: 'us-east5' },
    { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_API_KEY: 'fixture-foundry-key', AZURE_CLIENT_SECRET: 'fixture-client-secret', AZURE_CLIENT_CERTIFICATE_PASSWORD: 'fixture-certificate-password' },
  ];
  try {
    for (const mode of modes) {
      process.env = { PATH: '/usr/bin:/bin', HOME: tmpdir(), NETHOS_API_KEY: 'fixture-app', SLACK_TOKEN: 'fixture-unrelated', ...mode };
      const listing = claudeConnectorEnv(childEnv('/fixture/bin/claude'));
      assert.deepEqual(quietEnv('/fixture/bin/claude'), listing);
      for (const [key, value] of Object.entries(mode)) assert.equal(listing[key], value, key);
      assert.equal(listing.NETHOS_API_KEY, undefined);
      assert.equal(listing.SLACK_TOKEN, undefined);
    }
    const bedrock = claudeConnectorEnv({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_SESSION_TOKEN: 'fixture-session', ANTHROPIC_FOUNDRY_API_KEY: 'fixture-other-provider' }, {});
    assert.equal(bedrock.AWS_SESSION_TOKEN, 'fixture-session');
    assert.equal(bedrock.ANTHROPIC_FOUNDRY_API_KEY, undefined);
  } finally { process.env = before; }
});

test('Claude account discovery preserves the working GitLab connector beside a signed-out plugin', async () => {
  const { claudeConnectorEnv } = await import('../src/core/tools');
  const env = { ANTHROPIC_API_KEY: 'fixture', PATH: 'test' };
  assert.equal(claudeConnectorEnv(env).ANTHROPIC_API_KEY, undefined);
  assert.equal(env.ANTHROPIC_API_KEY, 'fixture');
  assert.equal(
    claudeConnectorEnv({ ...env, ANTHROPIC_BASE_URL: 'https://gateway.invalid' }).ANTHROPIC_API_KEY,
    'fixture',
  );
  const both = [
    ...servers,
    ...parseMcpList('\x1b[1mclaude.ai gitlab\x1b[0m: https://gitlab.com/api/v4/mcp (HTTP) - ✔ Connected'),
  ];
  assert.deepEqual(
    claudeOptions(lab, both).map((o) => [o.name, o.state]),
    [
      ['claude.ai gitlab', 'available'],
      ['plugin:gitlab:gitlab', 'sign-in'],
    ],
  );
  assert.deepEqual(
    claudeOptions(lab, both, ['claude_ai_gitlab']).map((o) => o.state),
    ['sign-in'],
  );
  assert.deepEqual(
    checkRuns(lab, 'release', { items: [pipeline], metadata: {} }).map((r) => r.id),
    ['52'],
  );
});

test('Codex push reader uses only the current commit of the matching cloud repository', () => {
  const str = { type: 'string' };
  const tool = {
    server: 'codex_apps',
    origin: '',
    tool: 'github.fetch_commit_workflow_runs',
    fingerprint: 'push',
    schema: {
      type: 'object',
      properties: { repo_full_name: str, commit_sha: str, event: { ...str, default: 'pull_request' } },
      required: ['repo_full_name', 'commit_sha'],
    },
  };
  const metadata = {
    ...tool,
    tool: 'github.get_repo',
    fingerprint: 'metadata',
    schema: { type: 'object', properties: { repository_full_name: str }, required: [] },
  };
  assert.equal(codexOptions(hub, 'release', [metadata], sha)[0].option.state, 'metadata');
  const matches = codexOptions(hub, 'release', [metadata, tool], sha);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].option.pushOnly, true);
  assert.deepEqual(matches[0].args, { repo_full_name: hub.project, commit_sha: sha, event: 'push' });
  assert.equal(codexOptions(hub, 'release', [tool], sha.slice(0, 8)).length, 0);
  assert.equal(codexOptions({ ...hub, host: 'github.internal' }, 'release', [tool], sha).length, 0);
  assert.equal(codexOptions(lab, 'release', [tool], sha).length, 0);
  assert.equal(
    codexOptions(hub, 'release', [{ ...tool, tool: 'github.rerun_failed_workflow_run_jobs' }], sha).length,
    0,
  );
  assert.equal(
    codexOptions(hub, 'release', [{ ...tool, schema: { ...tool.schema, required: ['extra'] } }], sha).length,
    0,
  );
  const run = { ...action, event: 'push' };
  assert.equal(checkRuns(hub, 'release', { workflow_runs: [run] }, sha)[0].status, 'failed');
  for (const bad of [
    { ...run, event: 'pull_request' },
    { ...run, head_sha: 'b'.repeat(40) },
    { ...run, head_branch: 'main' },
  ])
    assert.throws(() => checkRuns(hub, 'release', { workflow_runs: [bad] }, sha));
});

test('a manual refresh discovers newly added Codex tools and checks access without changing preferences', async (t) => {
  const { CheckReadError } = await import('../src/core/widget-sources/providers');
  const root = mkdtempSync(path.join(tmpdir(), 'health-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'release');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'start');
  const head = git('rev-parse', 'HEAD');
  const p = {
    id: 'p',
    root,
    baseBranch: 'release',
    remotes: [{ name: 'origin', url: 'https://github.com/team/app.git' }],
  } as Project;
  const file = path.join(root, 'prefs.json');
  const option = { via: 'codex', state: 'available', pushOnly: true, id: 'a'.repeat(64), name: 'codex_apps' } as const;
  const calls: boolean[] = [];
  let status = 404;
  const store = new HealthRoutes(
    file,
    async (_p, _t, _route, sha) => {
      assert.equal(sha, head);
      if (status) throw new CheckReadError(status);
      return checkRuns(hub, 'release', [{ ...action, head_sha: head }], head);
    },
    async (_p, host, fresh) => {
      calls.push(fresh);
      return [{ target: hub, options: host === 'codex' && fresh ? [option] : [] }];
    },
  );
  assert.equal((await store.catalog(p, 'codex'))[0].options.length, 0);
  assert.deepEqual((await store.catalog(p, 'codex', true))[0].options, [option]);
  assert.deepEqual(calls, [false, true]);
  const preview = () => store.choose(p, hub, option.id, 'codex', true);
  await assert.rejects(preview(), /GitHub returned 404 via Codex.*team\/app/);
  status = 403;
  await assert.rejects(preview(), /denied access.*GitHub Actions/);
  status = 0;
  assert.deepEqual(await preview(), { sha: head, verdict: 'failing' });
  assert.equal(store.route(p, hub).implicit, true);
  assert.throws(() => readFileSync(file), { code: 'ENOENT' });
  await assert.rejects(store.choose(p, hub, option.id, 'claude', true));
  await store.choose(p, hub, option.id, 'codex');
  assert.equal(store.route(p, hub).pushOnly, true);
  await store.choose(p, hub, 'local');
  await assert.rejects(preview());
  assert.equal(store.route(p, hub).via, 'local');
});

test('Health presents working choices first, never auto-starts Claude or switches a saved connection', async (t) => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { sourceOptions, refreshRoute } = await import('../ui/src/views/HealthSources');
  const c = {
    target: lab,
    connected: false,
    access: { via: 'direct', id: 'direct', implicit: true },
  } as import('../src/core/health').CiStatus;
  const plugin = claudeOptions(lab, servers)[0];
  const connector = { ...plugin, id: 'new', state: 'available' as const, name: 'claude.ai gitlab' };
  const codex = { ...connector, id: 'codex-id', via: 'codex' as const, name: 'codex_apps' };
  const found = { claude: [{ target: lab, options: [plugin, connector] }], codex: [] };
  assert.deepEqual(sourceOptions(c, found), [connector]);
  assert.equal(refreshRoute(c, found), undefined);
  const other = { codex: [{ target: lab, options: [codex] }] };
  assert.equal(refreshRoute(c, { ...found, ...other }), undefined);
  assert.equal(refreshRoute(c, other)?.preview, true);
  assert.equal(refreshRoute({ ...c, tokenSource: 'keychain' }, other), undefined);
  assert.equal(refreshRoute({ ...c, connected: true }, other), undefined);
  for (const via of ['direct', 'local'] as const)
    assert.equal(refreshRoute({ ...c, access: { via, id: via } }, other), undefined);
  assert.deepEqual(refreshRoute({ ...c, access: plugin }, other), { ...plugin, preview: false });
  assert.equal(sourceOptions({ ...c, target: hub }, found).length, 0);
});

test('Refresh distinguishes an unavailable saved Claude plugin from a usable account connector', async (t) => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { sourceOptions, refreshRoute, savedSourceIssue, alternateSource } = await import('../ui/src/views/HealthSources');
  const root = mkdtempSync(path.join(tmpdir(), 'health-account-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'release');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'start');
  const head = git('rev-parse', 'HEAD');
  const project = {
    id: 'p',
    root,
    baseBranch: 'release',
    remotes: [{ name: 'gitlab', url: 'git@gitlab.com:org/group/app.git' }],
  } as Project;
  const [connector, plugin] = claudeOptions(lab, [
    ...servers,
    ...parseMcpList('claude.ai GitLab: https://gitlab.com/api/v4/mcp (HTTP) - ✔ Connected'),
  ]);
  const reads: string[] = [];
  let denied = true;
  const store = new HealthRoutes(
    path.join(root, 'prefs.json'),
    async (_p, _t, route) => {
      reads.push(route.id);
      if (route.id === connector.id && denied) throw new Error('access denied');
      return checkRuns(lab, 'release', [{ ...pipeline, sha: head }]);
    },
    async (_p, host, fresh) => [
      { target: lab, options: host === 'codex' ? [] : fresh ? [plugin, connector] : [{ ...plugin, state: 'available' }] },
    ],
  );
  await store.catalog(project, 'claude');
  await store.choose(project, lab, plugin.id, 'claude');
  const c = { target: lab, connected: true, access: store.route(project, lab) } as import('../src/core/health').CiStatus;
  const codex = await store.catalog(project, 'codex', true);
  assert.ok(store.snapshot(project, lab, plugin, head));
  const sources = { codex, claude: await store.catalog(project, 'claude', true) };
  assert.equal(store.snapshot(project, lab, plugin, head), undefined);
  assert.deepEqual(sourceOptions(c, sources), [connector]);
  assert.equal(savedSourceIssue(c, sources)?.replacement?.id, connector.id);
  assert.equal(refreshRoute(c, sources), undefined);
  assert.equal(refreshRoute(c, { claude: null }), undefined);
  assert.equal(refreshRoute(c, { claude: [] }), undefined);
  const both = { claude: [{ target: lab, options: [{ ...plugin, state: 'available' as const }, connector] }] };
  const deniedPlugin = { ...c, connected: false, error: 'GitLab denied access' };
  const directFailure = { ...deniedPlugin,access:{via:'direct' as const,id:'direct'},error:'404' };
  assert.equal(alternateSource(directFailure,sourceOptions(directFailure,sources))?.id,connector.id);
  assert.equal(alternateSource(directFailure,sourceOptions(directFailure,both)),undefined);
  assert.equal(alternateSource(deniedPlugin, sourceOptions(deniedPlugin, both))?.id, connector.id);
  assert.equal(refreshRoute(deniedPlugin, both)?.id, plugin.id);
  assert.equal(alternateSource(deniedPlugin, [{ ...connector, via: 'codex' }]), undefined);
  assert.equal(alternateSource(deniedPlugin, [connector, { ...connector, id: 'other' }]), undefined);
  assert.deepEqual(reads, [plugin.id]);
  await assert.rejects(store.choose(project, lab, connector.id, 'claude'), /Claude could not verify/);
  assert.equal(store.route(project, lab).id, plugin.id);
  denied = false;
  await store.choose(project, lab, connector.id, 'claude');
  const access = store.route(project, lab);
  assert.deepEqual(reads, [plugin.id, connector.id, connector.id]);
  assert.equal(access.id, connector.id);
  assert.deepEqual(refreshRoute({ ...c, access }, sources), { ...access, preview: false });
  assert.equal(savedSourceIssue({ ...c, access }, sources), undefined);
  assert.equal(savedSourceIssue({ ...c, access: { via: 'local', id: 'local' } }, sources), undefined);
});
