// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTrackerAccessWithStore, saveTrackerAccessWithStore, trackerAccessKeys, trackerCredentialIdentity, type TrackerAccessStore } from '../src/core/work/trackers/access';
import type { TrackerConfig } from '../src/core/work/trackers/types';

const jira: TrackerConfig = { enabled: true, site: 'https://jira.example.test/context', email: 'fixture@example.test', projects: 'AE' };
const linear: TrackerConfig = { enabled: true, teams: 'ENG' };
function memoryStore(initial: Record<string, string> = {}, env: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const reads: { account: string; env: string[] }[] = [];
  const writes: { account: string; value: string }[] = [];
  const store: TrackerAccessStore = {
    async read(account, names = []) {
      reads.push({ account, env: names });
      for (const name of names) if (env[name]) return { value: env[name], source: 'env' };
      return values.has(account) ? { value: values.get(account), source: 'keychain' } : {};
    },
    async save(account, value) { writes.push({ account, value }); if (value) values.set(account, value); else values.delete(account); return true; },
  };
  return { store, values, reads, writes };
}
const keys = (project: string, config = jira) => trackerAccessKeys('jira', project, config, 'jira:jira.example.test', ['JIRA_API_TOKEN']);

test('tracker access: scoped identities separate local projects, full Jira paths, deployment modes and Cloud accounts', () => {
  const original = keys('local-a');
  assert.ok(original.scoped);
  assert.notEqual(original.scoped, keys('local-b').scoped);
  assert.notEqual(original.scoped, keys('local-a', { ...jira, site: 'https://jira.example.test/other' }).scoped);
  assert.notEqual(original.scoped, keys('local-a', { ...jira, email: 'another@example.test' }).scoped);
  assert.notEqual(original.scoped, keys('local-a', { ...jira, email: '' }).scoped);
  assert.equal(original.scoped, keys('local-a', { ...jira, projects: 'AE, OPS', groupBy: 'field', releaseVersions: 'AE=7' }).scoped, 'scope changes do not change the account');
  assert.equal(original.scoped, keys('local-a', { ...jira, site: 'https://JIRA.example.test/context/' }).scoped, 'normalized equivalent destinations keep the credential');
  assert.ok(!original.scoped!.includes('fixture@example.test'), 'account labels need not reveal the email');
  assert.throws(() => trackerCredentialIdentity('jira', { ...jira, site: 'https://fixture:password@jira.example.test/context' }), /verified tracker destination/);
});

test('tracker access: Linear credentials are isolated by local project, and fixture endpoints cannot inherit the production account or env token', async () => {
  const a = trackerAccessKeys('linear', 'local-a', linear, 'linear:api.linear.app', ['LINEAR_API_KEY']);
  const b = trackerAccessKeys('linear', 'local-b', linear, 'linear:api.linear.app', ['LINEAR_API_KEY']);
  assert.notEqual(a.scoped, b.scoped);
  const fixture = trackerAccessKeys('linear', 'local-a', linear, 'linear:api.linear.app', ['LINEAR_API_KEY'], 'http://127.0.0.1:43210/graphql');
  assert.notEqual(a.scoped, fixture.scoped);
  const memory = memoryStore({ 'linear:api.linear.app': 'fixture-legacy-token' }, { LINEAR_API_KEY: 'fixture-env-token' });
  assert.deepEqual(await readTrackerAccessWithStore(fixture, memory.store), {});
  assert.equal(memory.reads.length, 1); assert.deepEqual(memory.reads[0].env, []);
});

test('tracker access: installations without overrides keep env-first then legacy-Keychain fallback', async () => {
  const env = memoryStore({ 'jira:jira.example.test': 'fixture-legacy-token' }, { JIRA_API_TOKEN: 'fixture-env-token' });
  assert.deepEqual(await readTrackerAccessWithStore(keys('local-a'), env.store), { value: 'fixture-env-token', source: 'env' });
  assert.deepEqual(env.reads.map((read) => read.env), [[], ['JIRA_API_TOKEN']]);
  const legacy = memoryStore({ 'jira:jira.example.test': 'fixture-legacy-token' });
  assert.deepEqual(await readTrackerAccessWithStore(keys('local-a'), legacy.store), { value: 'fixture-legacy-token', source: 'keychain' });
  assert.equal(legacy.writes.length, 0, 'a fallback read does not migrate or edit credentials');
});

test('tracker access: explicitly saving one local project leaves every other project and the legacy token unchanged', async () => {
  const memory = memoryStore({ 'jira:jira.example.test': 'fixture-legacy-token' }, { JIRA_API_TOKEN: 'fixture-env-token' });
  const a = keys('local-a'); const b = keys('local-b');
  assert.equal(await saveTrackerAccessWithStore(a, 'fixture-project-a-token', memory.store), true);
  assert.deepEqual(await readTrackerAccessWithStore(a, memory.store), { value: 'fixture-project-a-token', source: 'keychain' }, 'explicit override wins over env');
  assert.deepEqual(await readTrackerAccessWithStore(b, memory.store), { value: 'fixture-env-token', source: 'env' });
  assert.equal(memory.values.get('jira:jira.example.test'), 'fixture-legacy-token');
  assert.equal(memory.writes.length, 1);
  assert.equal(memory.writes[0].account, a.scoped);
});

test('tracker access: explicitly clearing an override suppresses legacy/env fallback atomically', async () => {
  const memory = memoryStore({ 'jira:jira.example.test': 'fixture-legacy-token' }, { JIRA_API_TOKEN: 'fixture-env-token' });
  const a = keys('local-a');
  await saveTrackerAccessWithStore(a, 'fixture-project-token', memory.store);
  await saveTrackerAccessWithStore(a, '', memory.store);
  memory.reads.length = 0;
  assert.deepEqual(await readTrackerAccessWithStore(a, memory.store), {});
  assert.equal(memory.reads.length, 1, 'the clear marker does not consult global credentials');
  assert.ok(memory.values.has(a.scoped!), 'a non-secret explicit-clear marker remains in the scoped entry');
  assert.equal(memory.values.get('jira:jira.example.test'), 'fixture-legacy-token');
});

test('tracker access: failed scoped save preserves the previous override, and non-scoped providers keep their legacy behavior', async () => {
  const memory = memoryStore();
  const a = keys('local-a');
  await saveTrackerAccessWithStore(a, 'fixture-project-token', memory.store);
  const failure: TrackerAccessStore = { ...memory.store, save: async () => false };
  assert.equal(await saveTrackerAccessWithStore(a, '', failure), false);
  assert.deepEqual(await readTrackerAccessWithStore(a, memory.store), { value: 'fixture-project-token', source: 'keychain' });
  const github = trackerAccessKeys('github', 'local-a', { enabled: true }, 'github:github.com', ['GITHUB_TOKEN']);
  assert.equal(github.scoped, undefined);
  await saveTrackerAccessWithStore(github, 'fixture-github-token', memory.store);
  assert.equal(memory.values.get('github:github.com'), 'fixture-github-token');
});

test('tracker access: Jira scoped-token mode has its own identity and never inherits classic, env or legacy access', async () => {
  const config: TrackerConfig = { ...jira, site: 'https://tenant-fixture.atlassian.net' };
  const classic = keys('local-a', config);
  const scoped = keys('local-a', { ...config, scopedToken: true });
  assert.equal(trackerCredentialIdentity('jira', config), JSON.stringify(['jira', config.site, 'cloud', config.email]), 'classic identity remains compatible with existing scoped-to-project credentials');
  assert.notEqual(classic.scoped, scoped.scoped);
  assert.equal(scoped.allowLegacy, false);
  const memory = memoryStore({ 'jira:jira.example.test': 'fixture-legacy-token' }, { JIRA_API_TOKEN: 'fixture-env-token' });
  await saveTrackerAccessWithStore(classic, 'fixture-classic-token', memory.store);
  assert.deepEqual(await readTrackerAccessWithStore(scoped, memory.store), {});
  await saveTrackerAccessWithStore(scoped, 'fixture-scoped-token', memory.store);
  assert.deepEqual(await readTrackerAccessWithStore(scoped, memory.store), { value: 'fixture-scoped-token', source: 'keychain' });
  assert.deepEqual(await readTrackerAccessWithStore(classic, memory.store), { value: 'fixture-classic-token', source: 'keychain' });
  await assert.rejects(saveTrackerAccessWithStore({ ...scoped, scoped: undefined }, 'fixture-token', memory.store), /local project/);
});
