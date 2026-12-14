// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { checkInBlock } from '../src/core/record/checkin';
import { TOOLS } from '../src/cli/mcp';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Branch, Project, Session, Worktree } from '../src/core/types';
import type { ThreadView } from '../src/core/coord/types';
import { ASK_MAX, RECORD_VERSION, TITLE_MAX, envelope, toBranch, toLanding, toThread } from '../src/core/record/schema';
import { relativeFiles, resolveProject, worktreeOf } from '../src/core/record/resolve';
import { allowed } from '../src/server/auth';
import { rankNeeds } from '../src/core/record/needs';
import { RULES, runRules } from '../src/core/drift';
import { isReady } from '../src/core/lifecycle';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { parseArgs } from '../src/cli/args';
import { cap, renderContext, TOOL_MAX } from '../src/cli/render';
import { Engine } from '../src/core/engine';
import { matchesReview } from '../ui/src/branchReview';

const NOW = Date.UTC(2026, 10, 15, 12);
const session = (id: string, extra: Partial<Session> = {}): Session => ({ id, tool: id.split(':')[0], nativeId: id.split(':')[1], kind: 'main', title: `Thread ${id}`, cwd: '/work/alpha', updatedAt: NOW - 60_000, ...extra });
const view = (id: string, extra: Partial<ThreadView> = {}): ThreadView => ({ id, tool: id.split(':')[0], title: id, cwd: '/work/alpha', live: false, phase: 'finished', since: NOW - 120_000, updatedAt: NOW - 60_000, waitsOn: [], send: { ok: false, why: '' }, ...extra });
const branch = (name: string, extra: Partial<Branch> = {}): Branch => ({ name, isBase: false, worktrees: [], sessionIds: [], tools: [], lastActivityAt: NOW, activity: 'active', features: [], exists: true, state: 'active', dirty: 0, ...extra });
const tree = (p: string, b?: string): Worktree => ({ path: p, head: 'a'.repeat(40), branch: b, detached: !b, isMain: false, owner: 'manual', exists: true });
const project = (id: string, root: string, extra: Partial<Project> = {}): Project => ({ id, name: path.basename(root), slug: `${path.basename(root)}-x`, root, commonDir: `${root}/.git`, baseBranch: 'main', remotes: [], worktrees: [tree(root, 'main')], branches: [], sessionIds: [], signals: [], lastActivityAt: NOW, ...extra });

test('a branch review requires both tips and the same configured base', async () => {
  const scoped = branch('feature/api', {sessionIds:['claude:one']});
  const active = project('alpha', '/work/alpha', {branches:[branch('main', {isBase:true, head:'base1'}), scoped]});
  const threads = ['claude:one','codex:two'].map(id => session(id, {branch:'feature/api'}));
  const engine = Object.create(Engine.prototype) as Engine;
  Object.assign(engine, { current: async () => ({}), project: () => ({project:active, sessions:threads}) });
  const detail = await engine.branchDetail('alpha','feature/api');
  assert.deepEqual(detail.sessions.map(s => s.id), ['claude:one']);
  const identity = {branch:'feature/api', base:'main', baseHead:'base1'};
  assert.equal(matchesReview(detail,identity), true);
  for (const changed of [{branch:'feature/b'}, {base:'release'}, {baseHead:'newer'}, {head:'first-commit'}]) {
    assert.equal(matchesReview(detail,{...identity,...changed}), false);
  }
});

test('record schema: a thread carries its title and the question it waits on, clipped, and nothing else of the conversation', () => {
  const s = session('claude:abcdef12', { title: 'T'.repeat(300), branch: 'feature/x', worktreePath: '/work/alpha', branches: ['claude/start', 'feature/x'], model: 'm1', live: true, firstPrompt: 'SECRET PROMPT', lastPrompt: 'SECRET LAST', transcriptPath: '/secret/path.jsonl' });
  const t = toThread(s, view(s.id, { phase: 'asked', reply: `Long report.\n\n${'Why? '.repeat(200)}`, since: NOW - 5000 }));
  assert.equal(t.title.length, TITLE_MAX);
  assert.equal(t.ask?.length, ASK_MAX);
  assert.deepEqual([t.id, t.tool, t.kind, t.branch, t.worktree, t.phase, t.live, t.model, t.since], ['claude:abcdef12', 'claude', 'main', 'feature/x', '/work/alpha', 'asked', true, 'm1', NOW - 5000]);
  assert.deepEqual(t.family, ['claude/start', 'feature/x']);
  assert.ok(!JSON.stringify(t).includes('SECRET'), 'no prompt or transcript path leaves the app');

  // A structured question wins over the reply; an approval says what it holds for; a thread nobody watches is quiet.
  assert.equal(toThread(s, view(s.id, { phase: 'asked', question: { text: 'Postgres or SQLite?', options: [] }, reply: 'x' })).ask, 'Postgres or SQLite?');
  assert.equal(toThread(s, view(s.id, { phase: 'approval', waiting: 'a permission prompt' })).ask, 'a permission prompt');
  const quiet = toThread(session('codex:x1234567'));
  assert.deepEqual([quiet.phase, quiet.ask, quiet.family, quiet.since], ['quiet', undefined, undefined, undefined]);
  assert.equal(toThread(s, view(s.id, { phase: 'finished', reply: 'Done?' })).ask, undefined, 'only a waiting thread has an ask');
});

test('record schema: branches, landings and the envelope', () => {
  const sessions = new Map([session('claude:main0001'), session('claude:sub00001', { kind: 'subagent' }), session('codex:closed01', { closed: true })].map((s) => [s.id, s]));
  const b = toBranch(branch('feature/x', { head: 'h1', ahead: 3, behind: 1, dirty: 2, sessionIds: [...sessions.keys()], tools: ['claude'], state: 'ready' }), sessions);
  assert.deepEqual(b, { name: 'feature/x', isBase: false, state: 'ready', dirty: 2, threads: ['claude:main0001'], tools: ['claude'], lastActivityAt: NOW, head: 'h1', ahead: 3, behind: 1 });
  assert.deepEqual(toLanding({ branch: 'fix/y', at: 5, how: 'copy', deleted: true }), { branch: 'fix/y', at: 5, how: 'copy' });
  assert.deepEqual(envelope({ id: 'p', name: 'Alpha' }, 9), { v: RECORD_VERSION, at: 9, project: { id: 'p', name: 'Alpha' } });
});

test('resolveProject: by id, slug, name, or any path inside; the longest root wins', () => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-resolve-')));
  for (const d of ['alpha/src', 'alpha/vendor/beta/lib', 'elsewhere/alpha-wt/src', 'gamma']) mkdirSync(path.join(tmp, d), { recursive: true });
  const alpha = project('/a/.git', path.join(tmp, 'alpha'), { worktrees: [tree(path.join(tmp, 'alpha'), 'main'), tree(path.join(tmp, 'elsewhere/alpha-wt'), 'feature/x'), { ...tree(path.join(tmp, 'gone'), 'old'), exists: false }] });
  const beta = project('/b/.git', path.join(tmp, 'alpha/vendor/beta'));
  const mine = project('def:1', path.join(tmp, 'gamma'), { commonDir: '', worktrees: [], folders: [path.join(tmp, 'gamma')], name: 'My Notes' });
  const all = [alpha, beta, mine];
  assert.equal(resolveProject(all, '/a/.git'), alpha);
  assert.equal(resolveProject(all, 'alpha-x'), alpha);
  assert.equal(resolveProject(all, 'my notes'), mine);
  assert.equal(resolveProject(all, path.join(tmp, 'alpha/src')), alpha);
  assert.equal(resolveProject(all, path.join(tmp, 'elsewhere/alpha-wt/src')), alpha, 'a worktree kept outside the repository');
  assert.equal(resolveProject(all, path.join(tmp, 'alpha/vendor/beta/lib')), beta, 'a nested repository beats the one around it');
  assert.equal(resolveProject(all, path.join(tmp, 'gamma')), mine);
  assert.equal(resolveProject(all, path.join(tmp, 'alphabet')), undefined, 'a name that only starts the same is not inside');
  assert.equal(resolveProject(all, path.join(tmp, 'gone')), undefined, 'a checkout that no longer exists places nothing');
  assert.equal(resolveProject(all, ''), undefined);
  assert.equal(worktreeOf(alpha, path.join(tmp, 'elsewhere/alpha-wt/src'))?.branch, 'feature/x');
  assert.equal(worktreeOf(alpha, path.join(tmp, 'alpha/src'))?.branch, 'main');
});

test('relativeFiles: paths become repo-relative; anything outside the checkout is refused', () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-files-')));
  mkdirSync(path.join(root, 'src/api'), { recursive: true });
  const r = relativeFiles(root, path.join(root, 'src'), ['api/a.ts', './b.ts', path.join(root, 'README.md'), '../cfg.json', '../../etc/passwd', '/etc/hosts', 'api/a.ts', '', '..']);
  assert.deepEqual(r.ok, ['src/api/a.ts', 'src/b.ts', 'README.md', 'cfg.json']);
  assert.deepEqual(r.refused, ['../../etc/passwd', '/etc/hosts', '..']);
  assert.equal(relativeFiles(root, root, Array.from({ length: 80 }, (_, i) => `f${i}.ts`)).ok.length, 50);
  assert.deepEqual(relativeFiles(root, root, ['x'.repeat(300)]).ok, []);
});

test('the record token opens the record and nothing else', () => {
  const win = 'window-token-aaaaaaaaaaaa';
  const rec = 'record-token-bbbbbbbbbbbb';
  for (const p of ['/api/record/threads', '/api/record/claim', '/api/record/context']) assert.equal(allowed(p, rec, win, rec), true, p);
  for (const p of ['/api/settings', '/api/coord/send', '/api/thread/message', '/api/thread/queue', '/api/thread/queue/cancel', '/api/thread/context', '/api/apikey', '/api/session', '/api/follow', '/api/packet', '/api/record', '/api/recordx/threads', '/api/tools/sign-in', '/api/providers/sign-in', '/api/providers']) {
    assert.equal(allowed(p, rec, win, rec), false, `${p} must refuse the record token`);
    assert.equal(allowed(p, win, win, rec), true, `${p} takes the window token`);
  }
  assert.equal(allowed('/api/record/threads', win, win, rec), true);
  for (const bad of [undefined, '', 'nope', [rec], rec + 'x', rec.slice(1)]) assert.equal(allowed('/api/record/threads', bad, win, rec), false);
});

test('needs: blocking questions first, then live conflicts, other questions oldest first, then branches ready on evidence', () => {
  const sessions = new Map([session('claude:q-block01', { live: true }), session('codex:q-old0001'), session('cursor:q-new0001'), session('claude:live-a01', { live: true }), session('codex:live-b01', { live: true }), session('codex:waiter01')].map((s) => [s.id, s]));
  const p = project('/a/.git', '/work/alpha', {
    branches: [branch('done/x', { state: 'ready', evidence: { verdict: 'ready', summary: 'Ready to merge' }, lastActivityAt: NOW - 9000 }), branch('idle/y', { state: 'ready', evidence: { verdict: 'unverified', summary: 'Not verified: CI unknown (not pushed)' } }), branch('idle/z', { state: 'ready' })],
  });
  const feature = { id: 'F1', title: 'Auth', remaining: 2 };
  const views = [
    view('cursor:q-new0001', { phase: 'asked', since: NOW - 1000, question: { text: 'Newer question?', options: [] } }),
    view('codex:q-old0001', { phase: 'approval', since: NOW - 50_000, waiting: 'a plan to accept' }),
    view('claude:q-block01', { phase: 'asked', since: NOW - 10, feature, question: { text: 'Which token format?', options: [] } }),
    view('codex:waiter01', { phase: 'working', waitsOn: [{ id: 'F1', title: 'Auth', done: false, remaining: 2 }] }),
  ];
  const side = (b: string, threads: string[], tools: string[]) => ({ branch: b, threads, tools });
  const overlap = (a: ReturnType<typeof side>, b: ReturnType<typeof side>, severity: 'conflict' | 'same-files') => ({ a, b, files: [], fileCount: 2, merge: 'conflict' as const, conflictFiles: ['src/a.ts', 'src/b.ts'], crossTool: true, severity, firstSeenAt: NOW - 300 });
  const needs = rankNeeds([
    {
      project: p,
      sessions,
      views,
      overlaps: [overlap(side('f/a', ['claude:live-a01'], ['claude']), side('f/b', ['codex:live-b01'], ['codex']), 'conflict'), overlap(side('f/a', ['claude:live-a01'], ['claude']), side('f/c', ['codex:q-old0001'], ['codex']), 'conflict'), overlap(side('f/a', ['claude:live-a01'], ['claude']), side('f/b', ['codex:live-b01'], ['codex']), 'same-files')],
    },
  ]);
  assert.deepEqual(
    needs.map((x) => [x.rank, x.thread?.id ?? x.branch]),
    [['blocking', 'claude:q-block01'], ['conflict', 'f/a'], ['question', 'codex:q-old0001'], ['question', 'cursor:q-new0001'], ['ready', 'done/x']],
  );
  assert.equal(needs[0].detail, '1 other thread depends on Auth · feature link');
  assert.match(needs[1].detail ?? '', /2 files: src\/a\.ts, src\/b\.ts \(claude and codex\)/);
  assert.deepEqual([isReady(p.branches[0]), isReady(p.branches[1]), isReady(p.branches[2])], [true, false, false], 'only checked branches are ready to merge');
});

test('drift: collisions become signals; a conflict or two-sided edit is a risk, the rest is information', () => {
  assert.ok(RULES.some((r) => r.id === 'overlap'));
  const side = (b: string, tools: string[]) => ({ branch: b, threads: [`${tools[0]}:t-${b.replace(/\W/g, '')}1`], tools });
  const base = { fileCount: 1, conflictFiles: [] as string[], crossTool: false, firstSeenAt: NOW };
  const overlaps = [
    { ...base, a: side('f/a', ['claude']), b: side('f/b', ['codex']), files: [{ path: 'src/a.ts', a: 'committed' as const, b: 'committed' as const }], merge: 'conflict' as const, conflictFiles: ['src/a.ts'], crossTool: true, severity: 'conflict' as const },
    { ...base, a: side('f/c', ['claude']), b: side('f/d', ['claude']), files: [{ path: 'cfg.json', a: 'uncommitted' as const, b: 'uncommitted' as const }], merge: 'unknown' as const, severity: 'both-editing' as const },
    { ...base, a: side('f/e', ['cursor']), b: side('f/f', ['claude']), files: [{ path: 'README.md', a: 'committed' as const, b: 'committed' as const }], merge: 'clean' as const, severity: 'same-files' as const },
  ];
  const p = project('/a/.git', '/work/alpha', { branches: [branch('main', { isBase: true })] });
  const signals = runRules({ project: p, sessions: new Map(), settings: DEFAULT_SETTINGS, now: NOW, overlaps }).filter((s) => s.rule === 'overlap');
  assert.deepEqual(signals.map((s) => [s.severity, s.title]), [
    ['risk', 'f/a and f/b conflict in 1 file'],
    ['risk', 'f/c and f/d are both editing cfg.json'],
    ['info', 'f/e and f/f change the same 1 file'],
  ]);
  assert.match(signals[0].detail, /f\/a \(claude\) and f\/b \(codex\), different tools: src\/a\.ts\. Merging them conflicts in src\/a\.ts\./);
  assert.deepEqual(signals.map(s => s.overlap), overlaps);
  assert.equal(runRules({ project: p, sessions: new Map(), settings: DEFAULT_SETTINGS, now: NOW }).filter((s) => s.rule === 'overlap').length, 0);
});

test('the command: arguments, and results that stay inside the cap', () => {
  const a = parseArgs(['report', 'All done', '--check', 'npm test=pass', '--check=tsc=fail', '--open', 'docs', '--json', 'now']);
  assert.deepEqual([a.verb, a.rest], ['report', ['All done', 'now']]);
  assert.deepEqual([a.flags.get('check'), a.flags.get('open'), a.flags.has('json')], [['npm test=pass', 'tsc=fail'], ['docs'], true]);
  assert.equal(parseArgs([]).verb, 'help');
  const long = Array.from({ length: 400 }, (_, i) => `line ${i} of a long answer`).join('\n');
  const cut = cap(long);
  assert.ok(cut.length <= TOOL_MAX);
  assert.match(cut, /\[cut: more than fits here/);
  assert.equal(cap('short'), 'short');
  const text = renderContext({ v: 1, at: NOW, project: { id: 'p', name: 'Alpha' }, cwd: '/work/alpha', branch: 'feature/x', base: 'main', ahead: 2, behind: 5, others: [], overlaps: [], landed: { count: 0, newest: [] }, decisions: [], notes: [], messages: [] });
  assert.equal(text, 'Project Alpha, branch feature/x (base main; 2 ahead, 5 behind).\nNo other agent thread is on this branch.\nNo other open work changes the same files.');
});


test('the check-in block names available tools and connect --instructions selects only the block', () => {
  const block = checkInBlock();
  assert.ok(block.length < 1500);
  assert.ok(block.startsWith('## Nethos\n'));
  const names = [...block.matchAll(/`(my_context|claim|note|report)`/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(names)].sort(), ['claim', 'my_context', 'note', 'report']);
  for (const name of names) assert.ok(TOOLS.some((t) => t.name === name), name);
  const args = parseArgs(['connect', '--instructions']);
  assert.equal(args.verb, 'connect');
  assert.ok(args.flags.has('instructions'));
  assert.deepEqual(args.rest, []);
});
