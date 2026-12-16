// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Project } from '../src/core/types';

test('a window can change a project base across restarts, without overwriting newer choices', async t => {
  const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-base-api-')));
  const data = path.join(scratch, 'data');
  process.env.NETHOS_DATA = data;
  process.env.NETHOS_NO_SECRETS = '1';

  const git = (root: string, ...args: string[]) => execFileSync('git', [
    '-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=engineer@example.invalid', ...args,
  ], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  const [harbor, grove] = ['Harbor', 'Grove'].map(name => {
    const root = path.join(scratch, name);
    mkdirSync(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'Initial commit');
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    return root;
  });
  git(harbor, 'checkout', '-qb', 'team/integration');
  git(harbor, 'commit', '-q', '--allow-empty', '-m', 'Integrate first feature');
  git(harbor, 'branch', 'feature/landed');
  git(harbor, 'checkout', '-q', 'main');
  const originalRefs = git(harbor, 'show-ref');
  const { startServer } = await import('../src/server');
  const { Follower } = await import('../src/core/follow');
  const { Coordinator } = await import('../src/core/coord');
  const { WorkRecord } = await import('../src/core/record');
  const { DEFAULT_SETTINGS, saveSettings } = await import('../src/core/settings');
  t.mock.method(Follower.prototype, 'start', () => {});
  t.mock.method(Coordinator.prototype, 'start', () => {});
  t.mock.method(WorkRecord.prototype, 'start', () => {});
  saveSettings({ ...DEFAULT_SETTINGS, refreshSeconds: 0, sources: { codex: false, claude: false, cursor: false },
    pinnedRepos: [harbor, grove], memory: { autoTidy: false } });
  const start = () => startServer({ port: 0, uiDir: scratch });
  let server = await start();
  t.after(() => { server.close(); rmSync(scratch, { recursive: true, force: true }); });
  const req = (route: string, body?: unknown, token = server.token) => fetch(
    'http://127.0.0.1:' + server.port + '/api/' + route,
    { method: body === undefined ? 'GET' : 'PUT', headers: { 'x-nethos-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body) },
  );
  const prefs = async () => (await (await req('settings')).json()).settings;
  const before = await prefs();
  const projects: Project[] = (await (await req('overview')).json()).projects;
  const id = projects.find(p => p.root === harbor)!.id;
  const other = projects.find(p => p.root === grove)!.id;
  const detail = async (key: string): Promise<Project> => (await (await req('project?id=' + encodeURIComponent(key))).json()).project;
  const route = 'project/base-branch';
  const choice = { project: id, expected: null, baseBranch: 'team/integration' };
  const record = JSON.parse(readFileSync(path.join(data, 'run.json'), 'utf8')).recordToken;
  assert.equal((await detail(id)).baseBranch, 'main');
  assert.equal((await req(route, choice, record)).status, 401);
  assert.equal((await req(route, { ...choice, baseBranch: 'origin/main' })).status, 400);
  assert.equal((await req(route, { ...choice, project: 'unknown' })).status, 404);
  assert.equal((await req(route, { project: id, baseBranch: 'main' })).status, 400);
  assert.deepEqual(await (await req(route, choice)).json(), { baseBranch: 'team/integration', baseBranchOverride: 'team/integration' });
  assert.equal((await detail(id)).branches.find(b => b.name === 'feature/landed')?.ahead, 0);
  assert.equal((await detail(other)).baseBranch, 'main');
  assert.equal((await req(route, { ...choice, baseBranch: 'main' })).status, 409);
  assert.equal((await req('settings', { expected: before, settings: { ...before, windowDays: 60 } })).status, 409);
  const temp = { project: id, scope: 'session', baseBranch: 'main', expected: choice.baseBranch };
  assert.equal((await req(route, { ...temp, scope: 'global' })).status, 400);
  assert.equal((await req(route, { ...temp, baseBranch: 'missing' })).status, 400);
  assert.equal((await req(route, temp)).status, 200);
  assert.equal((await detail(id)).baseBranch, 'main');
  assert.equal((await detail(id)).sessionBaseBranch, 'main');
  assert.equal((await detail(id)).branches.find(b => b.name === 'feature/landed')?.ahead, 1);
  assert.equal((await detail(other)).sessionBaseBranch, undefined);
  assert.equal((await prefs()).projects[id].baseBranch, choice.baseBranch);
  assert.equal((await req(route, { ...temp, scope: 'project' })).status, 409);
  assert.equal((await req(route, { ...temp, expectedSession: 'main', baseBranch: null })).status, 200);
  assert.equal((await detail(id)).baseBranch, choice.baseBranch);
  assert.equal((await req(route, temp)).status, 200);
  server.close();
  server = await start();
  assert.equal((await detail(id)).baseBranch, choice.baseBranch);
  assert.equal((await detail(id)).sessionBaseBranch, undefined);
  assert.equal((await detail(id)).baseBranchOverride, choice.baseBranch);
  const saved = await prefs();
  const unknownBranch = { ...saved, projects: { ...saved.projects, [id]: { baseBranch: 'missing-branch' } } };
  assert.equal((await req('settings', { expected: saved, settings: unknownBranch })).status, 400);
  const projectsWithNames = { ...saved.projects, [id]: { ...saved.projects[id], name: 'Harbor Product' } };
  assert.equal((await req('settings', { expected: saved, settings: { ...saved, projects: projectsWithNames } })).status, 200);
  assert.deepEqual(await (await req(route, { project: id, expected: choice.baseBranch, baseBranch: null })).json(), { baseBranch: 'main' });
  assert.deepEqual((await prefs()).projects[id], { name: 'Harbor Product' });
  assert.equal((await detail(id)).branches.find(b => b.name === 'feature/landed')?.ahead, 1);
  const competing = await Promise.all([req(route, choice), req(route, { ...choice, baseBranch: 'main' })]);
  assert.deepEqual(competing.map(r => r.status).sort(), [200, 409]);
  const latest = await prefs();
  assert.equal(latest.projects[id].baseBranch, competing[0].ok ? choice.baseBranch : 'main');
  const next = { ...latest, projects: { ...latest.projects, [id]: { ...latest.projects[id], baseBranch: 'feature/landed' } } };
  assert.equal((await req('settings', { expected: latest, settings: next })).status, 200);
  assert.equal((await detail(id)).baseBranch, 'feature/landed');
  assert.equal(git(harbor, 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.equal(git(harbor, 'symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main');
  assert.equal(git(harbor, 'show-ref'), originalRefs);
});
