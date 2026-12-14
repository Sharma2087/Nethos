// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { jiraTracker } from '../src/core/work/trackers/jira';
import { linearTracker } from '../src/core/work/trackers/linear';
import { createTrackerTicket, trackerCreateOptions, updateTrackerConfig, previewTracker, TRACKERS, TrackerCreateNotSentError, TrackerCreateUnconfirmedError } from '../src/core/work/trackers';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';
import type { TrackerConfig, TrackerContext } from '../src/core/work/trackers/types';

process.env.NETHOS_NO_SECRETS = '1';
interface Request { url: string; method: string; body: any; auth?: string }
interface Reply { body?: unknown; status?: number; disconnect?: boolean; location?: string }
async function server(t: TestContext, handler: (r: Request) => Reply) {
  const requests: Request[] = [];
  const instance = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (part) => raw += part).on('end', () => {
      const request = { url: req.url ?? '', method: req.method ?? '', body: raw ? JSON.parse(raw) : undefined, auth: req.headers.authorization };
      requests.push(request);
      try {
        const reply = handler(request);
        if (reply.disconnect) { res.destroy(); return; }
        res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...(reply.location ? { location: reply.location } : {}) }).end(JSON.stringify(reply.body ?? {}));
      } catch (error) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ errorMessages: [String(error)] })); }
    });
  });
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => { instance.close(() => resolve()); instance.closeAllConnections(); }));
  return { site: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`, requests };
}
const base = { project: { id: 'scratch-action-fixture' } as Project, baseSha: '', open: [], settings: DEFAULT_SETTINGS };
const jiraIssue = (key: string, extra: Record<string, unknown> = {}) => ({ id: key === 'AE-1' ? '1' : '2', key, fields: { summary: key === 'AE-1' ? 'Parent epic' : 'Verify release', project: { key: 'AE', name: 'Fixture project' }, issuetype: { id: key === 'AE-1' ? '10000' : '10001', name: key === 'AE-1' ? 'Epic' : 'Task', hierarchyLevel: key === 'AE-1' ? 1 : 0 }, status: { name: 'To do', statusCategory: { key: 'new' } }, parent: key === 'AE-2' ? { key: 'AE-1' } : undefined, fixVersions: key === 'AE-2' ? [{ id: '7' }] : [], customfield_10008: key === 'AE-2' ? 'AE-1' : undefined, updated: '2026-11-22T20:00:00Z', ...extra } });
const fieldMetadata = { project: { required: true }, issuetype: { required: true }, summary: { required: true }, description: {}, parent: {}, fixVersions: {}, customfield_10008: {} };
async function jiraFixture(t: TestContext, mode: { dc?: boolean; missingRequired?: boolean; mismatch?: boolean; failRead?: boolean; disconnect?: boolean; roots?: number } = {}) {
  let mutations = 0;
  const mock = await server(t, (r) => {
    if (r.url.endsWith('/field')) return { body: [{ id: 'customfield_10008', name: 'Epic Link' }] };
    if (r.url.endsWith('/issuetype')) return { body: [{ id: '10000', name: 'Epic', hierarchyLevel: 1 }, { id: '10001', name: 'Task', hierarchyLevel: 0 }] };
    if (/\/project\/AE$/.test(r.url)) return { body: { id: 'project1', key: 'AE', name: 'Fixture project' } };
    if (r.url.endsWith('/versions')) return { body: [{ id: '7', name: 'v1.0' }, { id: '8', name: 'Archived', archived: true }] };
    if (r.url.includes('/createmeta?')) return { body: { projects: [{ key: 'AE', issuetypes: [{ id: '10001', name: 'Task', hierarchyLevel: 0, fields: fieldMetadata }] }] } };
    if (r.url.includes('/createmeta/AE/issuetypes/10001?')) return { body: { total: 7 + (mode.missingRequired ? 1 : 0), fields: [...Object.entries(fieldMetadata).map(([key, f]) => ({ fieldId: key, ...f })), ...(mode.missingRequired ? [{ fieldId: 'customfield_999', name: 'Business approval', required: true }] : [])] } };
    if (r.url.includes('/createmeta/AE/issuetypes?')) return { body: { total: 1, issueTypes: [{ id: '10001', name: 'Task', hierarchyLevel: 0, subtask: false }] } };
    if (/\/issue\/AE-1\?/.test(r.url)) return { body: jiraIssue('AE-1') };
    if (/\/issue\/AE-2\?/.test(r.url)) return mode.failRead ? { status: 503, body: {} } : { body: jiraIssue('AE-2', mode.mismatch ? { parent: { key: 'AE-999' }, customfield_10008: 'AE-999' } : {}) };
    if (/\/search(?:\/jql)?$/.test(r.url)) {
      const roots = r.body.jql.startsWith('project in ') ? Array.from({ length: mode.roots ?? 1 }, (_, n) => jiraIssue(`AE-${n + 1}`, { issuetype: { id: '10000', name: 'Epic', hierarchyLevel: 1 }, parent: undefined, customfield_10008: undefined })) : [];
      return { body: mode.dc ? { issues: roots, total: roots.length } : { issues: roots, isLast: true } };
    }
    if (r.method === 'POST' && /\/issue$/.test(r.url)) { mutations++; return mode.disconnect ? { disconnect: true } : { status: 201, body: { id: '2', key: 'AE-2' } }; }
    throw new Error(`Unexpected Jira route ${r.method} ${r.url}`);
  });
  const config = jiraTracker.validate!({ enabled: true, site: mock.site, email: mode.dc ? '' : 'fixture@example.test', projects: 'AE' });
  return { ...mock, config, ctx: { ...base, config, secret: 'fixture-jira-token' } as TrackerContext, mutations: () => mutations };
}

test('tracker actions: Jira Cloud discovers create choices, writes ADF once and verifies parent/fix version by reading the issue back', async (t) => {
  const f = await jiraFixture(t);
  const options = await jiraTracker.createOptions!(f.ctx, { externalProject: 'AE' });
  assert.deepEqual(options.issueTypes, [{ id: '10001', label: 'Task', subtask: false }]);
  assert.deepEqual(options.releases, [{ id: '7', label: 'v1.0', kind: 'version' }]);
  const receipt = await jiraTracker.createTicket!(f.ctx, { externalProject: 'AE', issueType: '10001', title: 'Verify release', description: 'First paragraph\nSecond paragraph', parent: 'AE-1', releaseVersion: '7' });
  assert.equal(receipt.verified, true);
  assert.equal(receipt.parent, 'AE-1'); assert.equal(receipt.releaseVersion, '7');
  assert.equal(receipt.status, 'To do'); assert.equal(receipt.externalProject, 'AE');
  assert.equal(receipt.url, `${f.site}/browse/AE-2`);
  assert.equal(f.mutations(), 1);
  const mutation = f.requests.find((r) => r.method === 'POST' && r.url === '/rest/api/3/issue')!;
  assert.deepEqual(mutation.body.fields.parent, { key: 'AE-1' });
  assert.deepEqual(mutation.body.fields.fixVersions, [{ id: '7' }]);
  assert.equal(mutation.body.fields.description.type, 'doc');
  assert.ok(f.requests.every((r) => r.auth === `Basic ${Buffer.from('fixture@example.test:fixture-jira-token').toString('base64')}`));
});

test('tracker actions: Jira Data Center uses legacy Epic Link and plain description', async (t) => {
  const f = await jiraFixture(t, { dc: true });
  const receipt = await jiraTracker.createTicket!(f.ctx, { externalProject: 'AE', issueType: '10001', title: 'Verify release', description: 'Plain text', parent: 'AE-1', releaseVersion: '7' });
  assert.equal(receipt.verified, true);
  const mutation = f.requests.find((r) => r.method === 'POST' && r.url === '/rest/api/2/issue')!;
  assert.equal(mutation.body.fields.customfield_10008, 'AE-1');
  assert.equal(mutation.body.fields.description, 'Plain text');
  assert.equal(mutation.body.fields.parent, undefined);
  assert.equal(f.mutations(), 1);
});

test('tracker actions: Jira rejects unconfigured projects, parents, versions, types and additional required fields before mutation', async (t) => {
  const f = await jiraFixture(t);
  const valid = { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1' };
  for (const input of [{ ...valid, externalProject: 'HIDDEN' }, { ...valid, parent: 'OPS-1' }, { ...valid, releaseVersion: '8' }, { ...valid, releaseVersion: '99' }, { ...valid, issueType: '999' }]) await assert.rejects(jiraTracker.createTicket!(f.ctx, input));
  assert.equal(f.mutations(), 0);
  const custom = await jiraFixture(t, { missingRequired: true });
  await assert.rejects(jiraTracker.createTicket!(custom.ctx, valid), /Business approval/);
  assert.equal(custom.mutations(), 0);
});

test('tracker actions: Jira returns a created-but-unverified receipt after mismatch/read failure and never retries an uncertain mutation', async (t) => {
  for (const mode of [{ mismatch: true }, { failRead: true }]) {
    const f = await jiraFixture(t, mode);
    const receipt = await jiraTracker.createTicket!(f.ctx, { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1' });
    assert.equal(receipt.verified, false); assert.ok(receipt.verificationError); assert.equal(receipt.key, 'AE-2'); assert.equal(f.mutations(), 1);
  }
  const f = await jiraFixture(t, { disconnect: true });
  await assert.rejects(jiraTracker.createTicket!(f.ctx, { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1' }), (error: unknown) => error instanceof TrackerCreateUnconfirmedError && error.attempted && /Do not retry automatically/.test(error.message));
  assert.equal(f.mutations(), 1);
});

test('tracker actions: draft preview uses normalized collectors, caps its sample and never persists config or forwards credentials to a new site', async (t) => {
  const f = await jiraFixture(t, { roots: 13 });
  const saved = { jira: { ...f.config, enabled: false } };
  const before = JSON.stringify(saved);
  const preview = await previewTracker('jira', base, saved, { groupBy: 'project' }, 'fixture-jira-token');
  assert.equal(preview.features, 13); assert.equal(preview.sample.length, 12); assert.equal(preview.complete, true);
  assert.ok(preview.diagnostics.some((d) => d.code === 'SAMPLE_CAPPED'));
  assert.equal(JSON.stringify(saved), before); assert.equal(f.mutations(), 0);
  assert.ok(!JSON.stringify(preview).includes('fixture-jira-token'));
  const calls = f.requests.length;
  const changed = await previewTracker('jira', base, { jira: { ...f.config, site: 'https://previous.example.test' } }, { site: f.site });
  assert.equal(changed.complete, false); assert.equal(changed.diagnostics[0].code, 'SOURCE_READ_FAILED');
  assert.equal(f.requests.length, calls, 'a new draft site receives no existing/env credential');
});

const P = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const I = '33333333-3333-4333-8333-333333333333';
const A = '44444444-4444-4444-8444-444444444444';
const B = '55555555-5555-4555-8555-555555555555';
const M = '66666666-6666-4666-8666-666666666666';
const page = <T>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false } });
const team = { id: T, key: 'ENG', name: 'Engineering', issueEstimationType: 'fibonacci' };
const project = { id: P, name: 'Fixture app', url: 'https://linear.app/acme/project/fixture', createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-22T20:00:00Z', teams: page([team]), initiatives: page([{ id: I, name: 'Fixture initiative' }]) };
const actionIssue = (id: string, parent?: string) => ({ id, identifier: id === A ? 'ENG-1' : 'ENG-2', title: id === A ? 'Parent task' : 'Verify release', url: `https://linear.app/acme/issue/${id === A ? 'ENG-1' : 'ENG-2'}`, updatedAt: '2026-11-22T20:00:00Z', state: { name: 'Todo' }, team, project: { id: P, name: project.name }, parent: parent ? { id: parent, identifier: 'ENG-1' } : null, projectMilestone: { id: M } });
async function linearFixture(t: TestContext, mode: { mismatch?: boolean; failRead?: boolean; disconnect?: boolean; partialEmpty?: boolean } = {}) {
  let mutations = 0;
  const f = await server(t, (r) => {
    const q = r.body.query as string;
    const vars = r.body.variables;
    let data: unknown;
    if (q.startsWith('query ProjectById')) data = { project: vars.id === P ? project : null };
    else if (q.startsWith('query Projects')) data = { projects: mode.partialEmpty ? { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'stuck' } } : page([project]) };
    else if (q.startsWith('query ProjectMilestones')) data = { project: { projectMilestones: page([{ id: M, name: 'v1.0 milestone' }]) } };
    else if (q.startsWith('query TicketById')) {
      if (vars.id === A || vars.id === 'ENG-1') data = { issue: actionIssue(A) };
      else if (vars.id === B || vars.id === 'ENG-2') { if (mode.failRead) return { status: 503, body: {} }; data = { issue: { ...actionIssue(B, A), ...(mode.mismatch ? { team: { ...team, id: I } } : {}) } }; }
      else data = { issue: null };
    } else if (q.startsWith('mutation CreateTicket')) { mutations++; if (mode.disconnect) return { disconnect: true }; data = { issueCreate: { success: true, issue: actionIssue(B, A) } }; }
    else throw new Error(`Unexpected Linear query ${q}`);
    return { body: { data } };
  });
  const previous = process.env.NETHOS_LINEAR_URL;
  process.env.NETHOS_LINEAR_URL = `${f.site}/graphql`;
  t.after(() => { if (previous === undefined) delete process.env.NETHOS_LINEAR_URL; else process.env.NETHOS_LINEAR_URL = previous; });
  const config = linearTracker.validate!({ enabled: true, projects: P, teams: 'ENG', initiatives: I });
  return { ...f, config, ctx: { ...base, config, secret: 'fixture-linear-token' } as TrackerContext, mutations: () => mutations };
}

test('tracker actions: Linear validates project/team/parent/milestone and verifies one mutation by separate read-back', async (t) => {
  const f = await linearFixture(t);
  const options = await linearTracker.createOptions!(f.ctx, { externalProject: P });
  assert.deepEqual(options.teams, [{ id: T, key: 'ENG', label: 'Engineering' }]);
  assert.deepEqual(options.releases, [{ id: M, label: 'v1.0 milestone', kind: 'milestone' }]);
  const receipt = await linearTracker.createTicket!(f.ctx, { externalProject: P, externalTeam: T, issueType: 'issue', title: 'Verify release', description: 'Markdown **context**', parent: 'ENG-1', releaseVersion: M });
  assert.equal(receipt.verified, true); assert.equal(receipt.parent, A); assert.equal(receipt.releaseVersion, M); assert.equal(f.mutations(), 1);
  assert.deepEqual(f.requests.find((r) => r.body.query.startsWith('mutation CreateTicket'))!.body.variables.input, { teamId: T, projectId: P, title: 'Verify release', description: 'Markdown **context**', parentId: A, projectMilestoneId: M });
  assert.ok(f.requests.every((r) => r.auth === 'fixture-linear-token'));
  const read = await linearTracker.readTicket!(f.ctx, 'ENG-2');
  assert.equal(read.id, B); assert.equal(read.verified, true);
});

test('tracker actions: Linear rejects unrelated projects, teams, parents, milestone IDs and issue types before mutation', async (t) => {
  const f = await linearFixture(t);
  const valid = { externalProject: P, externalTeam: T, title: 'Verify release' };
  for (const input of [{ ...valid, externalProject: I }, { ...valid, externalTeam: I }, { ...valid, parent: 'ENG-999' }, { ...valid, releaseVersion: I }, { ...valid, issueType: 'epic' }]) await assert.rejects(linearTracker.createTicket!(f.ctx, input));
  assert.equal(f.mutations(), 0);
  await assert.rejects(linearTracker.readTicket!({ ...f.ctx, config: { ...f.config, teams: 'OPS' } }, 'ENG-1'), /outside the configured Linear scope/);
});

test('tracker actions: Linear preserves receipts when read-back fails or differs and never retries uncertain writes', async (t) => {
  for (const mode of [{ mismatch: true }, { failRead: true }]) {
    const f = await linearFixture(t, mode);
    const receipt = await linearTracker.createTicket!(f.ctx, { externalProject: P, externalTeam: T, title: 'Verify release', parent: A });
    assert.equal(receipt.verified, false); assert.ok(receipt.verificationError); assert.equal(receipt.id, B); assert.equal(f.mutations(), 1);
  }
  const f = await linearFixture(t, { disconnect: true });
  await assert.rejects(linearTracker.createTicket!(f.ctx, { externalProject: P, externalTeam: T, title: 'Verify release' }), (error: unknown) => error instanceof TrackerCreateUnconfirmedError && error.attempted && /Do not retry automatically/.test(error.message));
  assert.equal(f.mutations(), 1);
});

test('tracker actions: an empty partial Linear preview retains source-level incomplete diagnostics', async (t) => {
  const f = await linearFixture(t, { partialEmpty: true });
  const result = await previewTracker('linear', base, { linear: { ...f.config, projects: '' } }, {}, 'fixture-linear-token');
  assert.equal(result.features, 0); assert.equal(result.complete, false);
  assert.ok(result.diagnostics.some((d) => d.code === 'SCOPE_INCOMPLETE'));
  assert.ok(result.diagnostics.some((d) => d.code === 'NO_MATCHES'));
  assert.equal(f.mutations(), 0);
});

test('tracker actions: injected Jira and Linear transports receive only vetted create payloads, with independent verified reads', async (t) => {
  const jira = await jiraFixture(t);
  let jiraCreates = 0; let jiraReads = 0;
  const jiraContext = { ...jira.ctx, ticketTransport: {
    createJira: async (input: { fields: Record<string, unknown>; typeName: string }) => { jiraCreates++; assert.equal(input.typeName, 'Task'); assert.deepEqual(input.fields.project, { key: 'AE' }); assert.deepEqual(input.fields.fixVersions, [{ id: '7' }]); return { id: '2', key: 'AE-2' }; },
    readJira: async (reference: string) => { jiraReads++; assert.equal(reference, 'AE-2'); return jiraIssue('AE-2'); },
  } };
  const j = await jiraTracker.createTicket!(jiraContext, { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1', releaseVersion: '7' });
  assert.equal(j.verified, true); assert.equal(jiraCreates, 1); assert.equal(jiraReads, 1); assert.equal(jira.mutations(), 0);
  await assert.rejects(jiraTracker.createTicket!(jiraContext, { externalProject: 'HIDDEN', issueType: '10001', title: 'Rejected' }));
  assert.equal(jiraCreates, 1, 'out-of-scope requests never reach a transport');
  const linear = await linearFixture(t);
  let linearCreates = 0; let linearReads = 0;
  const linearContext = { ...linear.ctx, ticketTransport: {
    createLinear: async (input: { teamId: string; projectId: string; title: string }) => { linearCreates++; assert.equal(input.teamId, T); assert.equal(input.projectId, P); return { id: B, identifier: 'ENG-2', url: 'https://linear.app/acme/issue/ENG-2' }; },
    readLinear: async (reference: string) => { linearReads++; assert.equal(reference, B); return actionIssue(B, A); },
  } };
  const l = await linearTracker.createTicket!(linearContext, { externalProject: P, externalTeam: T, title: 'Verify release', parent: A, releaseVersion: M });
  assert.equal(l.verified, true); assert.equal(linearCreates, 1); assert.equal(linearReads, 1); assert.equal(linear.mutations(), 0);
});

test('tracker actions: document preview is supported without a token; document mutation remains unsupported', async () => {
  const result = await previewTracker('docs', base, undefined, {});
  assert.equal(result.provider, 'docs');
  assert.ok(!result.diagnostics.some((d) => /Choose a supported source/.test(d.message)));
  await assert.rejects(previewTracker('docs', base, undefined, {}, 'fixture-not-used'), /do not use a token/);
  await assert.rejects(previewTracker('jira', base, undefined, { site: 'https://jira.example.test', projects: 'AE', email: 'fixture@example.test' }, 'fixture-not-used'), /Scratch mode cannot send a draft token/);
});

test('tracker actions: a committed local ledger previews successfully from the base branch without changing the repository', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'nethos-doc-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (args: string[]) => promisify(execFile)('git', args, { cwd: root });
  await git(['init', '-q']);
  await mkdir(path.join(root, 'docs', 'Fixture'), { recursive: true });
  const ledger = '# Fixture — JIRA Implementation Breakdown\n\n| ID | Title | SP | Status |\n|---|---|---|---|\n| FX-1 | One | 3 | DONE |\n| FX-2 | Two | 5 | TODO |\n';
  await writeFile(path.join(root, 'docs', 'Fixture', 'FIXTURE_JIRA_BREAKDOWN.md'), ledger);
  await git(['add', '.']);
  await git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Fixture ledger']);
  const sha = (await git(['rev-parse', 'HEAD'])).stdout.trim();
  const preview = await previewTracker('docs', { ...base, project: { id: 'scratch-doc-preview', root } as Project, baseSha: sha }, undefined, { pattern: 'JIRA_BREAKDOWN\\.md$' });
  assert.equal(preview.complete, true); assert.equal(preview.features, 1); assert.equal(preview.tickets, 2);
  assert.equal(preview.sample[0].id, 'docs/Fixture/FIXTURE_JIRA_BREAKDOWN.md');
  assert.equal((await git(['status', '--porcelain'])).stdout, '', 'preview leaves the scratch repository unchanged');
  assert.ok(!preview.diagnostics.some((d) => d.code === 'SOURCE_READ_FAILED'));
});

test('tracker actions: selected Jira release scope restricts create choices and can create the first versioned story under an unversioned epic', async (t) => {
  const f = await jiraFixture(t);
  const ctx = { ...f.ctx, config: { ...f.config, releaseVersions: 'AE=7' } };
  const options = await jiraTracker.createOptions!(ctx, { externalProject: 'AE' });
  assert.deepEqual(options.releases.map((v) => v.id), ['7']);
  await assert.rejects(jiraTracker.createTicket!(ctx, { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1' }), /configured release scope/);
  assert.equal(f.mutations(), 0);
  const receipt = await jiraTracker.createTicket!(ctx, { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1', releaseVersion: '7' });
  assert.equal(receipt.verified, true); assert.equal(f.mutations(), 1);
});

test('tracker actions: a transport can prove a capability rejection was not sent; unknown transport errors stay unconfirmed without fallback', async (t) => {
  const f = await jiraFixture(t);
  const input = { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1' };
  await assert.rejects(jiraTracker.createTicket!({ ...f.ctx, ticketTransport: { createJira: async () => { throw new TrackerCreateNotSentError('This capability cannot set fix versions.'); } } }, input), (error: unknown) => error instanceof TrackerCreateNotSentError && !error.attempted);
  await assert.rejects(jiraTracker.createTicket!({ ...f.ctx, ticketTransport: { createJira: async () => { throw new Error('Connection lost after invoking the tool.'); } } }, input), (error: unknown) => error instanceof TrackerCreateUnconfirmedError && error.attempted);
  assert.equal(f.mutations(), 0, 'there is no fallback API mutation after a transport error');
});

test('tracker actions: the exported wrapper preserves mutation error classes while redacting secrets', async () => {
  const index = TRACKERS.findIndex((tracker) => tracker.id === 'jira');
  const original = TRACKERS[index];
  try {
    for (const Kind of [TrackerCreateUnconfirmedError, TrackerCreateNotSentError]) {
      TRACKERS[index] = { ...original, secret: undefined, validate: (config) => config, createTicket: async (ctx) => { ctx.secret = 'fixture-only-secret'; throw new Kind('Fixture error fixture-only-secret'); } };
      await assert.rejects(createTrackerTicket('jira', base, { jira: { enabled: true } }, { externalProject: 'AE', title: 'Fixture' }), (error: unknown) => error instanceof Kind && error.message === 'Fixture error [redacted]');
    }
  } finally { TRACKERS[index] = original; }
});

test('Track only blocks ticket creation and creation metadata for both providers', async () => {
  for (const id of ['jira', 'linear']) {
    const cfg: TrackerConfig = { enabled: true, ticketAccess: 'read', ...(id === 'jira'
      ? { site: 'https://example.atlassian.net', email: 'test@example.invalid', projects: 'AE' } : {}) };
    const saved = { [id]: cfg };
    const legacy = { ...cfg };
    delete legacy.ticketAccess;
    assert.equal(updateTrackerConfig(id, undefined, legacy).ticketAccess, 'read');
    assert.equal(updateTrackerConfig(id, { [id]: legacy }, {enabled:false}).ticketAccess, 'create');
    await assert.rejects(trackerCreateOptions(id, base, saved), /Track only/);
    await assert.rejects(createTrackerTicket(id, base, saved, { externalProject: 'AE', title: 'Fixture' }),
      (error: unknown) => error instanceof TrackerCreateNotSentError && /Track only/.test(error.message));
    assert.equal(updateTrackerConfig(id, saved, {enabled:false}).ticketAccess, 'read');
  }
});

test('an explicitly selected Jira epic can accept its first ticket before a sprint contains work', async t => {
  const f = await jiraFixture(t);
  const input = { externalProject: 'AE', issueType: '10001', title: 'Verify release', parent: 'AE-1' };
  const config = { ...f.config, featureKeys: 'AE-1', periods: 'current', issueKeys: 'AE-7', ticketAccess: 'create' };
  const wrong = { ...config, featureKeys: 'AE-9' };
  await assert.rejects(jiraTracker.createTicket!({ ...f.ctx, config: wrong }, input), /unavailable|scope/);
  assert.equal(f.mutations(), 0);
  const receipt = await jiraTracker.createTicket!({ ...f.ctx, config }, input);
  assert.equal(receipt.key, 'AE-2');
  assert.equal(f.mutations(), 1);
  assert.equal(config.periods, 'current');
  assert.equal(config.issueKeys, 'AE-7');
});
