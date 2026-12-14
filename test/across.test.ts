// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Engine } from '../src/core/engine';
import type { Project, Session, Snapshot } from '../src/core/types';
import type { AgentEvent, AgentProvider, AskInput, ToolHost } from '../src/core/agent/types';
import { ACROSS, acrossContext, acrossDirs, acrossHistory, askAcross, cleanDeepRuns, selectAcrossProjects, type AcrossExtras } from '../src/core/agent/across';

// Every settings-backed import follows this override. No real app, credential or agent is used.
const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-across-test-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';
const DAY = 86_400_000;
const noop = () => {};
const project = (id: string, root: string, extra: Partial<Project> = {}): Project => ({ id, name: id, slug: 'same-slug', root, commonDir: `${root}/.git`, baseBranch: 'main', remotes: [], worktrees: [], branches: [{ name: 'main', isBase: true, worktrees: [], sessionIds: [], tools: [], lastActivityAt: 0, activity: 'idle', features: [], exists: true, state: 'active', dirty: 0 }], sessionIds: [], signals: [], lastActivityAt: Date.now(), ...extra });
const provider = (ask: AgentProvider['ask']): AgentProvider => ({ id: 'fixture', label: 'Fixture', description: 'No model is called.', available: async () => ({ ok: true, detail: 'fixture' }), ask });

function fixture(count = 2) {
  const root = realpathSync(mkdtempSync(path.join(DATA, 'scope-')));
  const projects = Array.from({ length: count }, (_, i) => { const folder = path.join(root, `project-${i}`); mkdirSync(folder); return project(`p${i}`, folder, { name: `Project ${i}`, lastActivityAt: Date.now() - i * 1000 }); });
  const sessions: Session[] = projects.flatMap((p) => Array.from({ length: 5 }, (_, i) => ({ id: `claude:${p.id}-thread-${i}`, nativeId: `${p.id}-thread-${i}`, tool: 'claude', kind: 'main' as const, title: `Fixture ${i}`, cwd: p.root, updatedAt: Date.now() - i * 1000, projectId: p.id })));
  for (const p of projects) p.sessionIds = sessions.filter((s) => s.projectId === p.id).map((s) => s.id);
  const snapshot: Snapshot = { projects, sessions, generatedAt: Date.now(), folders: [], unassigned: [], sources: [], durationMs: 1, windowDays: 30 };
  let excerptReads = 0;
  const engine = { current: async () => snapshot, work: async () => undefined, health: async () => undefined, sessionExcerpt: async (_id: string, chars: number) => { excerptReads++; assert.equal(chars, 4000); return 'x'.repeat(4500); } } as unknown as Engine;
  const selectedHostCalls: string[] = [];
  const extras: AcrossExtras = {
    visibleProjects: projects.map((p) => p.id),
    portfolio: async (ids) => `PORTFOLIO: ${ids.join(',')}`,
    digest: async (p) => `Digest for ${p.name} (${p.id})`,
    git: async (_cwd, args) => ({ code: 0, stdout: `Prepared fixture: ${args.join(' ')}`, stderr: '' }),
    host: (id) => { selectedHostCalls.push(id); return { branchDetail: async () => { throw new Error('Only prepared git facts should be exposed; no new git commands.'); }, sessionExcerpt: async () => { throw new Error('Only the bounded prepared excerpts should be exposed.'); }, searchSessions: async (q) => `${id}: ${q}` }; },
    threads: async (id) => sessions.filter((s) => s.projectId === id).map((s, i) => ({ id: s.id, phase: i === 0 ? 'asked' : 'finished' })),
  };
  return { root, projects, sessions, snapshot, engine, extras, selectedHostCalls, excerptReads: () => excerptReads };
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}

test('across scope: Home only, explicit choices, most recent eight, and no empty/unknown fallback', () => {
  const all = Array.from({ length: 12 }, (_, i) => project(`p${i}`, `/fixture/${i}`, { lastActivityAt: i }));
  const selected = selectAcrossProjects(all, all.slice(0, 11).map((p) => p.id));
  assert.equal(selected.total, 11);
  assert.deepEqual(selected.projects.map((p) => p.id), ['p10', 'p9', 'p8', 'p7', 'p6', 'p5', 'p4', 'p3']);
  assert.deepEqual(selectAcrossProjects(all, ['p0', 'p1'], ['p0']).projects.map((p) => p.id), ['p0']);
  assert.throws(() => selectAcrossProjects(all, ['p0'], []), /at least one/);
  assert.throws(() => selectAcrossProjects(all, ['p0'], ['p11']), /no longer on Home/);
  assert.throws(() => selectAcrossProjects(all, [], undefined), /No projects/);
});

test('across folders: existing directories only, deduplicated across aliases, capped at sixteen', () => {
  const f = fixture();
  const dirs = Array.from({ length: 20 }, (_, i) => { const dir = path.join(f.root, `extra-${i}`); mkdirSync(dir); return dir; });
  const file = path.join(f.root, 'file.txt'); writeFileSync(file, 'not a directory');
  const alias = path.join(f.root, 'alias'); symlinkSync(dirs[0], alias);
  f.projects[0].folders = [dirs[0], alias, file, path.join(f.root, 'missing'), ...dirs];
  const selected = acrossDirs(f.projects);
  assert.equal(selected.length, 16);
  assert.equal(selected.filter((d) => d.path === dirs[0]).length, 1);
  assert.ok(selected.every((d) => lstatSync(d.path).isDirectory() && d.git));
  assert.deepEqual(acrossDirs([project('non-git', f.projects[1].root, { commonDir: '' })]), [{ path: f.projects[1].root, git: false }]);
});

test('across context names each project, its granted folder, base, digest, history and thread files', () => {
  const p = project('alpha-id', '/fixture/alpha', { name: 'Alpha' });
  const context = acrossContext('Portfolio comes first.', [{ project: p, dirs: [{ path: p.root, git: true }], digest: 'digests/alpha.md', history: 'history/alpha.md', threads: [{ id: 'claude:fixture', file: 'threads/alpha/fixture.md' }] }]);
  assert.ok(context.startsWith('Portfolio comes first.'));
  for (const word of ['Alpha', 'alpha-id', '/fixture/alpha', 'main', 'digests/alpha.md', 'history/alpha.md', 'threads/alpha/fixture.md']) assert.ok(context.includes(word), word);
  assert.match(ACROSS, /Read-only/);
  assert.match(ACROSS, /No connected tools, MCP servers, credentials/);
  assert.match(ACROSS, /Do not run shell commands/);
  assert.match(ACROSS, /Lookup-only providers use project_digest/);
});

test('prepared git facts use fixed read-only arguments and disclose caps, missing facts and cancellation', async () => {
  const f = fixture(1);
  const p = { ...f.projects[0], baseBranch: '--output=/must-never-write' };
  const calls: { cwd: string; args: string[]; timeout: number }[] = [];
  const output = await acrossHistory(p, [{ path: p.root, git: true }, { path: '/not-git', git: false }], new AbortController().signal, async (cwd, args, timeout) => {
    calls.push({ cwd, args, timeout });
    return { code: calls.length === 2 ? 1 : 0, stdout: calls.length === 1 ? 'x'.repeat(9000) : 'fixture fact', stderr: 'never disclose arbitrary stderr' };
  });
  assert.equal(calls.length, 4);
  assert.ok(calls.every((c) => c.cwd === p.root && c.timeout === 5000));
  for (const { args } of calls) {
    for (const safe of ['--no-optional-locks', '--no-lazy-fetch', '--no-pager', 'core.hooksPath=/dev/null', 'core.fsmonitor=false', 'protocol.allow=never']) assert.ok(args.includes(safe), safe);
    assert.ok(!args.some((arg) => arg.includes('--output') || /^(fetch|checkout|switch|reset|commit|branch)$/.test(arg)));
  }
  assert.ok(calls[0].args.includes('--all') && calls[0].args.includes('200'));
  assert.ok(calls[1].args.includes('for-each-ref') && calls[1].args.includes('--count=200'));
  assert.ok(calls[3].args.includes('--no-ext-diff') && calls[3].args.includes('--no-textconv'));
  assert.ok(output.includes('Truncated at 8,000') && output.includes('Unavailable:') && !output.includes('arbitrary stderr'));
  assert.match(await acrossHistory(p, [], new AbortController().signal, async () => { throw new Error('No command expected'); }), /No granted git folder/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(acrossHistory(p, [{ path: p.root, git: true }], controller.signal, async () => { throw new Error('No command expected'); }), /abort/i);
});

test('prepared git process disables lazy fetch, inherited git redirects, hooks, prompts and large output', async (t) => {
  const f = fixture(1);
  const child = createRequire(__filename)('node:child_process') as typeof import('node:child_process');
  const calls: { args: string[]; opts: { env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number } }[] = [];
  t.mock.method(child, 'execFile', ((cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number }, callback: (error: null, stdout: string, stderr: string) => void) => {
    assert.equal(cmd, 'git'); calls.push({ args, opts }); callback(null, 'fixture only', ''); return {};
  }) as typeof child.execFile);
  const previous = process.env.GIT_DIR;
  process.env.GIT_DIR = '/must-never-read';
  try {
    await acrossHistory(f.projects[0], [{ path: f.projects[0].root, git: true }], new AbortController().signal);
    assert.equal(calls.length, 4);
    for (const { args, opts } of calls) {
      assert.deepEqual(args.slice(0, 2), ['-C', f.projects[0].root]);
      assert.ok(args.includes('--no-lazy-fetch') && args.includes('--no-optional-locks'));
      assert.equal(opts.env.GIT_DIR, undefined);
      assert.equal(opts.env.GIT_NO_LAZY_FETCH, '1'); assert.equal(opts.env.GIT_OPTIONAL_LOCKS, '0');
      assert.equal(opts.env.GIT_TERMINAL_PROMPT, '0'); assert.equal(opts.env.GIT_CONFIG_GLOBAL, '/dev/null');
      assert.equal(opts.env.GIT_CONFIG_NOSYSTEM, '1'); assert.equal(opts.timeout, 5000); assert.equal(opts.maxBuffer, 256 * 1024);
    }
  } finally { if (previous === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = previous; }
});

test('across run prepares bounded files, keeps colliding slugs separate, and scopes every API lookup', async () => {
  const f = fixture(5);
  const outside = project('outside', path.join(f.root, 'outside')); mkdirSync(outside.root);
  f.snapshot.projects.push(outside);
  f.snapshot.sessions.push({ id: 'codex:outside-01', nativeId: 'outside-01', tool: 'codex', kind: 'main', title: 'Outside scope', cwd: outside.root, updatedAt: Date.now(), projectId: outside.id });
  let run = '';
  const events: AgentEvent[] = [];
  const model = provider(async (input, emit, _signal, host) => {
    run = input.cwd;
    assert.ok(run.startsWith(path.join(os.tmpdir(), 'nethos-deep') + path.sep));
    assert.equal(input.model, 'fixture-model');
    assert.equal(input.effort, 'high');
    assert.equal(input.quick, undefined);
    assert.equal(input.dirs?.length, 5);
    assert.ok(input.context.startsWith('PORTFOLIO: p0,p1,p2,p3,p4'));
    assert.ok(!input.context.includes('outside-01'));
    assert.equal(files(path.join(run, 'digests')).length, 5, 'identical project slugs cannot overwrite digests');
    const historyFiles = files(path.join(run, 'history'));
    assert.equal(historyFiles.length, 5, 'identical project slugs cannot overwrite history');
    assert.ok(historyFiles.every((file) => readFileSync(file, 'utf8').includes('Prepared fixture:')));
    assert.ok(historyFiles.every((file) => input.context.includes(path.relative(run, file))));
    const threadFiles = files(path.join(run, 'threads'));
    assert.equal(threadFiles.length, 16);
    for (const folder of readdirSync(path.join(run, 'threads'))) assert.ok(files(path.join(run, 'threads', folder)).length <= 4);
    assert.ok(threadFiles.every((file) => readFileSync(file, 'utf8').length <= 4000));
    await assert.rejects(host.branchDetail('main'), /Name a project/);
    const detail = await host.branchDetail('main', 'p0');
    assert.match(detail, /Branch snapshot:.*"name":"main"/);
    assert.match(detail, /Prepared git facts for Project 0/);
    await assert.rejects(host.branchDetail('--output=/must-never-write', 'p0'), /not in the selected project snapshot/);
    await assert.rejects(host.branchDetail('main', 'outside'), /outside the selected scope/);
    assert.equal((await host.sessionExcerpt('claude:p0-thread-0', 'p0')).length, 4018);
    await assert.rejects(host.sessionExcerpt('codex:outside-01'), /outside the selected project scope/);
    await assert.rejects(host.sessionExcerpt('claude:p0-thread-0', 'p1'), /outside the selected project scope/);
    await assert.rejects(host.sessionExcerpt('claude:p0-thread-4'), /No excerpt is prepared/);
    assert.match(await host.projectDigest!('p1'), /Digest for Project 1/);
    assert.match(await host.projectDigest!('p1'), /Prepared git facts for Project 1/);
    await assert.rejects(host.projectDigest!('outside'), /outside the selected scope/);
    const search = await host.searchSessions('parser');
    assert.ok(search.includes('Project 0') && search.includes('Project 4') && !search.includes('Outside'));
    assert.ok(f.selectedHostCalls.every((id) => f.extras.visibleProjects.includes(id)));
    emit({ type: 'text', text: 'A scoped answer.' });
    emit({ type: 'done' });
  });
  const answer = await askAcross(f.engine, model, { question: 'What changed?', model: 'fixture-model', effort: 'high' }, (e) => events.push(e), new AbortController().signal, f.extras);
  assert.equal(answer, 'A scoped answer.');
  assert.equal(f.excerptReads(), 16);
  assert.equal(existsSync(run), false, 'temporary transcript copies disappear after completion');
  assert.ok(events.some((e) => e.type === 'status' && /Reading Project 0/.test(e.text)));
});

test('across run cleans up after preparation errors, provider errors and cancellation', async () => {
  const f = fixture();
  let failedRun = '';
  await assert.rejects(askAcross(f.engine, provider(async (input) => { failedRun = input.cwd; assert.equal(files(path.join(input.cwd, 'history')).length, 2); throw new Error('Fixture provider failed'); }), { question: 'Read only' }, noop, new AbortController().signal, f.extras), /Fixture provider failed/);
  assert.equal(existsSync(failedRun), false);
  const before = new Set(readdirSync(path.join(os.tmpdir(), 'nethos-deep')));
  await assert.rejects(askAcross(f.engine, provider(async () => { throw new Error('must not be reached'); }), { question: 'Read only' }, noop, new AbortController().signal, { ...f.extras, digest: async () => { throw new Error('Fixture digest failed'); } }), /Fixture digest failed/);
  assert.deepEqual(new Set(readdirSync(path.join(os.tmpdir(), 'nethos-deep'))), before);
  const preparing = new AbortController();
  await assert.rejects(askAcross(f.engine, provider(async () => { throw new Error('must not be reached'); }), { question: 'Read only' }, noop, preparing.signal, { ...f.extras, git: async () => { preparing.abort(); return { code: 0, stdout: '', stderr: '' }; } }), /abort/i);
  assert.deepEqual(new Set(readdirSync(path.join(os.tmpdir(), 'nethos-deep'))), before, 'cancellation during history preparation also removes every copied file');
  const controller = new AbortController();
  let cancelledRun = '';
  await assert.rejects(askAcross(f.engine, provider(async (input, _emit, signal) => { cancelledRun = input.cwd; controller.abort(); signal.throwIfAborted(); }), { question: 'Read only' }, noop, controller.signal, f.extras), /abort/i);
  assert.equal(existsSync(cancelledRun), false);
  let calls = 0;
  const preAborted = new AbortController(); preAborted.abort();
  await assert.rejects(askAcross({ current: async () => { calls++; return f.snapshot; } } as unknown as Engine, provider(async () => { calls++; }), { question: 'Read only' }, noop, preAborted.signal, f.extras), /abort/i);
  assert.equal(calls, 0, 'a cancelled request never starts reading or running a provider');
});

test('Deep scratch cleanup removes only its own old directories and never follows links', () => {
  const root = path.join(DATA, 'cleanup'); mkdirSync(root);
  const old = path.join(root, 'run-old'); const fresh = path.join(root, 'run-fresh'); const manual = path.join(root, 'manual');
  for (const dir of [old, fresh, manual]) mkdirSync(dir);
  const ago = new Date(Date.now() - 2 * DAY); utimesSync(old, ago, ago); utimesSync(manual, ago, ago);
  const external = path.join(DATA, 'keep-external'); mkdirSync(external); writeFileSync(path.join(external, 'keep.txt'), 'keep');
  symlinkSync(external, path.join(root, 'run-link'));
  cleanDeepRuns(Date.now(), root);
  assert.equal(existsSync(old), false);
  assert.ok(existsSync(fresh) && existsSync(manual) && existsSync(path.join(external, 'keep.txt')));
  const rootAlias = path.join(DATA, 'cleanup-link'); symlinkSync(root, rootAlias);
  utimesSync(fresh, ago, ago); cleanDeepRuns(Date.now(), rootAlias);
  assert.ok(existsSync(fresh), 'a symlink root is never traversed');
});

test('API tool schemas and dispatch add project scope only for the across host', async () => {
  const { apiTools, runApiTool } = await import('../src/core/agent/api');
  const calls: unknown[] = [];
  const host: ToolHost = { branchDetail: async (...args) => { calls.push(args); return 'branch'; }, sessionExcerpt: async (...args) => { calls.push(args); return 'thread'; }, searchSessions: async (...args) => { calls.push(args); return 'search'; } };
  assert.deepEqual(apiTools(host).map((t) => t.name), ['branch_detail', 'session_excerpt', 'search_sessions']);
  assert.ok(apiTools(host).every((t) => !(t.input_schema.properties as Record<string, unknown>).project));
  host.projectDigest = async (...args) => { calls.push(args); return 'digest'; };
  assert.deepEqual(apiTools(host).map((t) => t.name), ['branch_detail', 'session_excerpt', 'search_sessions', 'project_digest']);
  assert.ok(apiTools(host).every((t) => !!(t.input_schema.properties as Record<string, unknown>).project));
  for (const [name, input] of [['branch_detail', { branch: 'main', project: 'Alpha' }], ['session_excerpt', { session_id: 'claude:fixture', project: 'Alpha' }], ['search_sessions', { query: 'cache', project: 'Alpha' }], ['project_digest', { project: 'Alpha' }]] as const) await runApiTool(host, name, input, noop);
  assert.deepEqual(calls, [['main', 'Alpha'], ['claude:fixture', 'Alpha'], ['cache', 'Alpha'], ['Alpha']]);
});

test('Home Quick remains digest-only by default; Deep respects the selected model and scope', async () => {
  const { ask, PROVIDERS } = await import('../src/core/agent');
  const f = fixture(2);
  let inputs: AskInput[] = [];
  const stub = provider(async (input, emit) => { inputs.push(input); emit({ type: 'text', text: 'Fixture answer' }); });
  stub.id = 'across-fixture'; PROVIDERS.push(stub);
  const engine = Object.assign(f.engine, { settings: { agent: { provider: stub.id, quickModel: 'fixture-fast', model: 'fixture-deep', effort: 'medium' } } });
  const extras = { portfolio: async (ids?: string[]) => `PORTFOLIO ${ids?.join(',') ?? 'all'}`, visibleProjects: async () => f.projects.map((p) => p.id) };
  try {
    for (const mode of [undefined, 'quick'] as const) {
      const answer = await ask(engine, { projectId: '~everywhere', question: 'Quick fixture', mode, model: 'ignored' }, noop, new AbortController().signal, extras);
      assert.equal(answer, 'Fixture answer');
      const input = inputs.at(-1)!;
      assert.equal(input.quick, true); assert.equal(input.model, 'fixture-fast'); assert.equal(input.effort, 'low'); assert.equal(input.dirs, undefined);
    }
    const answer = await ask(engine, { projectId: '~everywhere', question: 'Deep fixture', mode: 'deep', projects: ['p1'], model: 'fixture-picked', effort: 'high' }, noop, new AbortController().signal, extras);
    assert.equal(answer, 'Fixture answer');
    const input = inputs.at(-1)!;
    assert.equal(input.quick, undefined); assert.equal(input.model, 'fixture-picked'); assert.equal(input.effort, 'high');
    assert.ok(input.context.startsWith('PORTFOLIO p1')); assert.ok(!input.context.includes('Project 0'));
    assert.equal(input.dirs?.length, 1); assert.equal(existsSync(input.cwd), false);
  } finally { PROVIDERS.splice(PROVIDERS.indexOf(stub), 1); }
});

test('Codex across Deep fails closed before starting any process or reading its configured servers', async (t) => {
  const child = createRequire(__filename)('node:child_process') as typeof import('node:child_process');
  t.mock.method(child, 'spawn', () => { throw new Error('No process may start in this test.'); });
  const { codexCliProvider } = await import('../src/core/agent/cli');
  const events: AgentEvent[] = [];
  await codexCliProvider.ask({ system: 'Fixture', context: '', history: [], question: 'No external tools', cwd: DATA, dirs: [] }, (e) => events.push(e), new AbortController().signal, { branchDetail: async () => '', sessionExcerpt: async () => '', searchSessions: async () => '' });
  assert.equal(events.length, 1);
  assert.ok(events[0].type === 'error' && /no verified way to disable every connected tool server/.test(events[0].message));
});

test('Claude across local-policy guard detects hooks, helpers and unreadable policy without showing values', async (t) => {
  const { claudeAcrossPolicyError } = await import('../src/core/agent/cli');
  const root = path.join(DATA, 'managed-policy-fixture'); mkdirSync(root);
  const file = path.join(root, 'managed-settings.json');
  const missing = path.join(root, 'missing.json');
  const paths = { files: [file, missing] };
  assert.equal(claudeAcrossPolicyError(paths), undefined);
  writeFileSync(file, JSON.stringify({ hooks: {}, permissions: { deny: ['Write'] } }));
  assert.equal(claudeAcrossPolicyError(paths), undefined);
  for (const doc of [{ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'DO_NOT_SHOW_FIXTURE_VALUE' }] }] } }, { cached: { settings: { policyHelper: 'DO_NOT_SHOW_FIXTURE_VALUE' } } }]) {
    writeFileSync(file, JSON.stringify(doc));
    const error = claudeAcrossPolicyError(paths);
    assert.match(error!, /managed policy can run hooks or a policy helper/);
    assert.ok(!error?.includes('DO_NOT_SHOW_FIXTURE_VALUE'));
  }
  for (const doc of ['not JSON', '[]']) {
    writeFileSync(file, doc); assert.match(claudeAcrossPolicyError(paths)!, /cannot verify/);
  }
  assert.match(claudeAcrossPolicyError({ files: [root] })!, /cannot verify/);
  const broken = path.join(root, 'broken.json'); symlinkSync(missing, broken);
  assert.match(claudeAcrossPolicyError({ files: [broken] })!, /cannot verify/);
  const linked = path.join(root, 'linked.json');
  writeFileSync(file, '{}'); symlinkSync(file, linked);
  const fs = createRequire(__filename)('node:fs') as typeof import('node:fs');
  const reads = t.mock.method(fs, 'readFileSync');
  assert.match(claudeAcrossPolicyError({ files: [linked] })!, /cannot verify/, 'even a valid target is refused before any policy is read through its link');
  assert.equal(reads.mock.callCount(), 0, 'a policy symlink target is never opened');
  reads.mock.restore();
  const dropins = path.join(root, 'managed-settings.d'); mkdirSync(dropins);
  writeFileSync(path.join(dropins, '10-fixture.json'), JSON.stringify({ policyHelper: 'DO_NOT_SHOW_FIXTURE_VALUE' }));
  assert.match(claudeAcrossPolicyError({ files: [], directories: [dropins] })!, /managed policy can run/);
  const linkedDropins = path.join(root, 'linked-settings.d'); symlinkSync(dropins, linkedDropins);
  const directoryReads = t.mock.method(fs, 'readdirSync');
  assert.match(claudeAcrossPolicyError({ files: [], directories: [linkedDropins] })!, /cannot verify/, 'directory links are refused before traversing their policy files');
  assert.equal(directoryReads.mock.callCount(), 0, 'a drop-in symlink target is never traversed');
  directoryReads.mock.restore();
  const plist = path.join(root, 'opaque.plist'); writeFileSync(plist, 'fixture only');
  assert.match(claudeAcrossPolicyError({ files: [], opaqueFiles: [plist] })!, /cannot verify/);
});
