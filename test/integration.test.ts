// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eligibility } from '../src/core/integration/eligibility';
import type { Project, Session, Snapshot } from '../src/core/types';
import type { LoopPolicy } from '../src/core/loops/preview';
import type { RecordReport } from '../src/core/record/schema';

const now = Date.now();
const policy = { revision: 1, threads: [], scopes: [], check: 'Keep both endpoints' } as unknown as LoopPolicy;
const pair = {
  project: 'harbor',
  left: { branch: 'feature/upload', head: '1'.repeat(40) },
  right: { branch: 'feature/import', head: '2'.repeat(40) },
  mergeFirst: 'feature/upload',
};
function fixture() {
  const sessions = [pair.left, pair.right].map((b, i) => ({
    id: 't' + i,
    branch: b.branch,
    reportedBranch: b.branch,
    projectId: pair.project,
    tool: i ? 'claude' : 'codex',
    kind: 'main',
    updatedAt: now,
    status: { status: 'handed-back', strength: 'single', seenAt: now },
  })) as Session[];
  const project = {
    id: pair.project,
    slug: 'demo',
    remotes: [],
    baseBranch: 'main',
    branches: [
      ...sessions.map((s, i) => ({
        name: s.branch,
        head: i ? pair.right.head : pair.left.head,
        sessionIds: [s.id],
        worktrees: [],
        dirty: 0,
      })),
      { name: 'main', head: 'a'.repeat(40), sessionIds: [], isBase: true },
    ],
  } as unknown as Project;
  const snap = {
    generatedAt: now,
    sessions,
    projects: [project],
    sources: sessions.map((s) => ({ tool: s.tool, ok: true })),
  } as Snapshot;
  const reports = sessions.map((s, i) => ({
    id: 'report-' + i,
    thread: s.id,
    branch: s.branch,
    verified: true,
    head: project.branches[i].head,
    at: now,
    summary: 'Done',
    checks: [{ command: 'tests', result: 'pass' }],
    open: [],
  })) as RecordReport[];
  return { snap, project, reports, read: () => eligibility(snap, project, pair, policy, reports, now) };
}
test('integration distinguishes the end of a turn from positive completion at both tips', () => {
  const f = fixture();
  assert.deepEqual(f.read().blockers, []);
  assert.deepEqual(f.read().needsConfirmation, []);
  f.reports[0].head = 'previous';
  assert.deepEqual(f.read().needsConfirmation, ['left']);
  f.reports[1].verified = false;
  assert.deepEqual(f.read().needsConfirmation, ['left', 'right']);
});
test('integration blocks on stale or busy owners, open reports, incomplete or ambiguous ownership and dirty inputs', () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => {
      f.snap.sessions[0].live = true;
    },
    (f: ReturnType<typeof fixture>) => {
      f.snap.sessions[1].status!.status = 'quiet';
    },
    (f: ReturnType<typeof fixture>) => {
      f.snap.sessions[0].status!.strength = 'stale';
    },
    (f: ReturnType<typeof fixture>) => {
      f.reports[0].open = ['Need approval'];
    },
    (f: ReturnType<typeof fixture>) => {
      f.reports[0].checks[0].result = 'fail';
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.branches[0].sessionIds = [];
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.branches[0].dirty = 1;
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.branches[1].sessionIds.push('t0');
    },
    (f: ReturnType<typeof fixture>) => {
      f.snap.sources[0].ok = false;
    },
  ]) {
    const f = fixture();
    change(f);
    assert.ok(f.read().blockers.length);
  }
});

import { parsePlan, contextPacket, decision, challenge } from '../src/core/integration/decision';
import type { Inspection } from '../src/core/integration/eligibility';
import type { MergeAdvice } from '../src/core/record/merge-review';

const plan = parsePlan({
  mode: 'auto',
  provider: 'codex-cli',
  goals: { left: 'Allow uploads', right: 'Allow imports' },
  check: 'Both endpoints work',
  tests: { left: 'tests/upload.test.js', right: 'tests/test_import.py' },
  confirmed: true,
});
test('locked scope, copied intent and a separate challenge require both branches', async () => {
  const f = fixture(),
    gate = f.read();
  const input = {
    gate,
    project: f.project,
    facts: {
      pair,
      files: [],
      sources: ['left', 'right'].flatMap((side, i) =>
        ['thread', 'patch'].map((kind) => ({
          id: side + kind,
          side,
          kind,
          text: side + ' sample',
          threadId: kind === 'thread' ? 't' + i : undefined,
        })),
      ),
    },
  } as unknown as Inspection;
  const packet = contextPacket(input, plan);
  assert.equal(packet.owners[1].threadSource, 'rightthread');
  assert.ok(!JSON.stringify(packet).includes('"threadId"'));
  const proof = {
    pass: true,
    left: 'upload',
    right: 'import',
    risk: 'test again',
    citations: ['leftthread#1', 'leftpatch#1', 'rightthread#1', 'rightpatch#1'],
  };
  const verify = () =>
    challenge(input, plan, 'changes', [], async () => JSON.stringify(proof), new AbortController().signal);
  assert.equal((await verify()).pass, true);
  proof.citations.pop();
  await assert.rejects(verify, /omitted evidence/);
  for (const file of [
    '../unsafe.test.js',
    '/tmp/test_file.py',
    'a.test.js && another',
    'fixture.ts',
    '--test/x.test.js',
  ])
    assert.throws(() => parsePlan({ ...plan, tests: { ...plan.tests, left: file } }));
  const advice = { kind: 'combine', files: [], reasoning: { text: 'ask owner' } } as unknown as MergeAdvice;
  assert.equal(decision(advice, input), undefined);
  for (const kind of ['adapt', 'decide', 'unknown'] as const)
    assert.equal(decision({ ...advice, kind }, input), 'ask owner');
});

import { existsSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { inspect } from '../src/core/integration/eligibility';
import { construct, combineInsertions, intact } from '../src/core/integration/candidate';
import { passedCount, verifyTests } from '../src/core/integration/checks';

import { appendRecord, recordFile } from '../src/core/record/store';
import { runIsolated } from '../src/core/integration/checks';
import { comparisonInputs } from '../src/core/git';

const pairedPlan = parsePlan({
  ...plan,
  goals: { left: 'Register upload once and return stored:<name>.', right: 'Register import once and return parsed:<name>.' },
  tests: { left: 'tests/upload.test.js', right: 'tests/import.test.js' },
  check: 'Each name must be listed exactly once and route to its own handler. Keep the status handler working.',
});

function registration(dir: string, feature?: 'upload' | 'import', end = false) {
  const name = feature ? '  "' + feature + '",\n' : '';
  const handler = feature ? "  " + feature + ": name => '" + (feature === 'upload' ? 'stored:' : 'parsed:') + "' + name,\n" : '';
  const insert = (base: string, line: string) => end ? base + line : line + base;
  writeFileSync(path.join(dir, 'items.js'), 'module.exports = [\n' + insert('  "status",\n', name) + '];\n');
  writeFileSync(path.join(dir, 'handlers.js'), "module.exports = {\n" + insert("  status: () => 'ok',\n", handler) + "};\n");
}
function repository(twoFiles = false) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nethos-pair-')),
    repo = path.join(root, 'repo'),
    parent = path.join(root, 'output');
  mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'user.email=test@example.org', '-c', 'user.name=Test', ...args],
      { cwd: repo, encoding: 'utf8' },
    ).trim();
  const write = (file: string, text: string) => writeFileSync(path.join(repo, file), text);
  git('init', '--quiet', '-b', 'main');
  const items = (item: string) => 'module.exports = [\n' + (item ? '  "' + item + '",\n' : '') + '  "base"\n];\n';
  if (twoFiles) registration(repo);
  else write('items.js', items(''));
  git('add', '.');
  git('commit', '-qm', 'base');
  const { snap, project } = fixture();
  project.root = repo;
  project.commonDir = path.join(repo, '.git');
  project.branches[2].head = git('rev-parse', 'HEAD');
  for (const i of [0, 1]) {
    git('checkout', '-qb', project.branches[i].name, 'main');
    if (!twoFiles) write('items.js', items(i ? 'import' : 'upload'));
    mkdirSync(path.join(repo, 'tests'), { recursive: true });
    if (twoFiles) {
      const name = i ? 'import' : 'upload';
      registration(repo, name, !!i);
      write(pairedPlan.tests[i ? 'right' : 'left'], [
        "const test = require('node:test'), assert = require('node:assert/strict');",
        "const items = require('../items'), handlers = require('../handlers');",
        "test('" + name + " registered once', () => assert.equal(items.filter(x => x === '" + name + "').length, 1));",
        "test('" + name + " dispatch', () => assert.equal(handlers." + name + "('demo'), '" + (i ? 'parsed' : 'stored') + ":demo'));",
        "test('status', () => assert.equal(handlers.status(), 'ok'));",
        '',
      ].join('\n'));
    } else if (!i)
      write(
        plan.tests.left,
        "require('node:test')('upload',()=>require('node:assert')(require('../items.js').includes('upload')));\n",
      );
    else {
      write('tests/__init__.py', '# test suite');
      write(
        plan.tests.right,
        'import unittest, pathlib\nclass TestImport(unittest.TestCase):\n    def test_import(self): self.assertIn(\'"import"\', pathlib.Path("items.js").read_text())\n',
      );
    }
    git('add', '.');
    git('commit', '-qm', 'added feature');
    project.branches[i].head = git('rev-parse', 'HEAD');
    const transcriptPath = path.join(root, 'thread' + i + '.jsonl');
    writeFileSync(
      transcriptPath,
      JSON.stringify(
        i
          ? { type: 'assistant', message: { content: [{ type: 'text', text: 'Imports complete' }] } }
          : {
              type: 'response_item',
              payload: {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Uploads complete' }],
              },
            },
      ) + '\n',
    );
    Object.assign(snap.sessions[i], {
      firstPrompt: twoFiles ? pairedPlan.goals[i ? 'right' : 'left'] : i ? 'Allow imports' : 'Allow uploads',
      title: i ? 'Import' : 'Upload',
      cwd: repo,
      transcriptPath,
    });
  }
  if (twoFiles) project.slug = path.basename(root);
  snap.generatedAt = Date.now();
  const pinned = {
    ...pair,
    left: { ...pair.left, head: project.branches[0].head! },
    right: { ...pair.right, head: project.branches[1].head! },
  };
  return { snap, root, repo, git, parent, pinned, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('diff3 refuses replacements, overlapping insertions, duplicate lines and incomplete results', () => {
  const mark = '<<<<<<< HEAD\nalpha\n||||||| base\n=======\nbeta\n>>>>>>> input/1\n';
  for (const text of [
    mark.replace('=======', 'old\n======='),
    mark.replace('beta', 'alpha'),
    mark.replace('alpha', 'lost'),
  ])
    assert.throws(() => combineInsertions(text, 'alpha\n', 'beta\n'));
  for (const [left, right] of [
    ['const quota = 3', 'const quota = 7'],
    ['"size": 2', '"size": 4'],
    ['route("key", first)', 'route("key", other)'],
  ])
    assert.throws(() =>
      combineInsertions(mark.replace('alpha', left).replace('beta', right), left + '\n', right + '\n'),
    );
  assert.equal(passedCount(false, '# tests 0\n# pass 0'), 0);
  assert.equal(passedCount(true, 'Ran 3 tests in 0.002s\n\nOK (skipped=1)'), 0);
});

test('two real conflicting tips survive an isolated merge in the chosen order with two source and two combined checks', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  const refs = f.git('show-ref'),
    signal = new AbortController().signal;
  const input = await inspect(f.snap, f.pinned, policy);
  assert.deepEqual(input.facts.limits, []);
  assert.deepEqual(input.gate.blockers, []);
  assert.equal(input.facts.git, 'conflict');
  assert.equal(input.facts.files[0].edits?.left.added, 1);
  const { candidate } = await construct(input, f.parent, 'example', signal);
  assert.match(readFileSync(path.join(candidate.path, 'items.js'), 'utf8'), /upload[\s\S]*import/);
  const results: boolean[] = [];
  await verifyTests(
    input,
    f.parent,
    plan,
    candidate,
    signal,
    async () => {},
    (r) => results.push(r.passed),
    process.env.NETHOS_TEST_MAC === '1' ? undefined : async () => 1,
  );
  assert.deepEqual(results, [true, true, true, true]);
  assert.equal(readdirSync(f.parent).length, 1);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(f.git('show-ref'), refs);
  assert.equal(await intact(candidate), true);
  writeFileSync(path.join(candidate.path, 'items.js'), 'modified');
  assert.equal(await intact(candidate), false);
});

import { IntegrationDesk, type Attempt } from '../src/core/integration/desk';
import type { Consult } from '../src/core/integration/decision';
function answer(kind = 'combine') {
  const cited = ['left-patch-0#1', 'right-patch-0#1'];
  const finding = { text: 'Both registration lists share an insertion point.', citations: cited };
  return JSON.stringify({
    kind,
    left: { text: 'Upload remains.', citations: [cited[0], 'left-thread-1#1'] },
    right: { text: 'Import remains.', citations: [cited[1], 'right-thread-1#1'] },
    reasoning: finding,
    files: [{ kind, path: 'items.js', finding }],
    checks: ['Try upload and import together.'],
  });
}
async function finish(desk: IntegrationDesk) {
  for (let i = 0; i < 300; i++) {
    const row = (await desk.request({ project: pair.project, action: 'list' })).items[0];
    if (!['reviewing', 'combining', 'testing', 'challenging'].includes(row.stage)) return row;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error('Integration timed out.');
}
function deskFor(f: ReturnType<typeof repository>, ask: Consult, runner = async () => 1) {
  const desk = new IntegrationDesk(f.parent, { snapshot: async () => f.snap, policy: () => policy, ask, runner });
  const request = { project: pair.project, pair: f.pinned };
  async function start(mode: Attempt['plan']['mode'] = 'auto', confirmed = true) {
    const view = await desk.request({ ...request, action: 'inspect' });
    return (
      await desk.request({
        ...request,
        action: 'start',
        guard: view.preview!.gate.guard,
        plan: { ...plan, mode, confirmed },
      })
    ).items[0];
  }
  return { desk, start, request };
}
test('automatic integration is pinned, audited, independently challenged and invalidated on branch movement', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  const calls: string[] = [];
  const { desk, start, request } = deskFor(f, async (provider, _, packet) => {
    assert.equal(provider, 'codex-cli');
    calls.push(packet);
    if (calls.length === 1) return answer();
    assert.equal(JSON.parse(packet).receipts.length, 4);
    assert.ok(!packet.includes('Both registration lists'));
    return JSON.stringify({
      pass: true,
      left: 'Upload is callable',
      right: 'Import is callable',
      risk: 'Check CI',
      citations: ['left-patch-0#1', 'right-patch-0#1', 'left-thread-1#1', 'right-thread-1#1'],
    });
  });
  await assert.rejects(start('auto', false), /Confirm/);
  await start();
  const result = await finish(desk);
  assert.equal(result.stage, 'verified', result.note);
  assert.equal(calls.length, 2);
  assert.equal(result.receipts.length, 4);
  assert.ok(result.candidate?.branch.startsWith('integration/nethos-'));
  assert.doesNotMatch(
    readFileSync(path.join(f.parent, 'history.json'), 'utf8'),
    /Initial request:|diff --git|Recent assistant message/,
  );
  f.git('commit', '--allow-empty', '-qm', 'branch moved');
  const after = await desk.request({ ...request, action: 'recheck', id: result.id });
  assert.equal(after.items[0].stage, 'stale');
  desk.close();
});
test('a watch, stop, and interrupted app never submit work. Human decisions and failed tests halt the loop', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  let calls = 0;
  const { desk, start, request } = deskFor(
    f,
    async () => {
      calls++;
      return answer(calls === 1 ? 'decide' : 'combine');
    },
    async () => 0,
  );
  const watch = await start('observe');
  assert.equal(watch.stage, 'watching');
  await assert.rejects(start(), /Finish or stop/);
  await desk.request({ ...request, action: 'stop', id: watch.id });
  assert.equal(calls, 0);
  await start();
  assert.equal((await finish(desk)).stage, 'decision');
  assert.equal(readdirSync(f.parent).includes('checkouts'), false);
  await start();
  const failed = await finish(desk);
  assert.deepEqual(
    failed.receipts.map((r) => r.passed),
    [false],
  );
  assert.equal(failed.stage, 'decision');
  assert.equal(calls, 2);
  await start('observe');
  desk.close();
  const next = deskFor(f, async () => {
    calls++;
    return answer();
  }).desk;
  assert.equal((await next.request({ ...request, action: 'list' })).items[0].stage, 'stopped');
  assert.equal(calls, 2);
  next.close();
});
test('a changing conversation invalidates the review and cannot produce a candidate', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  const { desk, start } = deskFor(f, async () => {
    writeFileSync(f.snap.sessions[0].transcriptPath!, 'activity\n');
    return answer();
  });
  await start();
  assert.equal((await finish(desk)).stage, 'stale');
  assert.ok(!readdirSync(f.parent).includes('checkouts'));
  desk.close();
});

test('source assignments are suggested and checked before the reviewer or checkout runs', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  let calls = 0;
  const { desk, request } = deskFor(f, async () => {
    calls++;
    return answer();
  });
  const { preview } = await desk.request({ ...request, action: 'inspect' });
  assert.deepEqual(preview?.suggestions, { left: [plan.tests.left], right: [plan.tests.right] });
  await assert.rejects(
    desk.request({
      ...request,
      action: 'start',
      guard: preview?.gate.guard,
      plan: { ...plan, tests: { left: plan.tests.right, right: plan.tests.left } },
    }),
    /Choose a committed test file on feature\/upload/,
  );
  assert.equal(calls, 0);
  assert.equal(existsSync(f.parent), false);
  desk.close();
});

test('recommendation is advisory, and a stopped reviewer cannot resume into construction', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  let calls = 0;
  const { desk, request, start } = deskFor(f, async (_provider, _system, _packet, signal) => {
    if (calls++)
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    return answer();
  });
  await start('recommend');
  assert.equal((await finish(desk)).stage, 'recommended');
  const row = await start();
  await desk.request({ ...request, action: 'stop', id: row.id });
  assert.equal((await finish(desk)).stage, 'stopped');
  assert.equal(calls, 2);
  assert.ok(!readdirSync(f.parent).includes('checkouts'));
  desk.close();
});

test('a negative independent challenge overrides passing tests and cannot acquire a CI badge', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  const { desk, request, start } = deskFor(f, async (_provider, _system, packet) =>
    JSON.parse(packet).receipts
      ? JSON.stringify({
          pass: false,
          left: 'Upload tested',
          right: 'Import tested',
          risk: 'No assertion about ordering',
        })
      : answer(),
  );
  await start();
  const row = await finish(desk);
  assert.equal(row.receipts.length, 4);
  assert.equal(row.stage, 'decision');
  assert.equal(row.note, 'No assertion about ordering');
  assert.ok(row.candidate?.branch.startsWith('trial/'));
  await assert.rejects(desk.request({ ...request, action: 'ci', remote: 'origin', id: row.id }));
  desk.close();
});

import { handbookAnswer } from '../src/core/guide-handbook';
test('the local guide explains the integration actions and the separate CI step', () => {
  const result = handbookAnswer('How can I auto-integrate my two branches?', 'health');
  assert.equal(result.destination, 'plan');
  assert.ok(result.answer.includes('Plan → Merge order → Watch or test two branches'));
  for (const text of ['Check readiness', 'Recommend', 'Build and test locally', 'Check combined CI'])
    assert.ok(result.answer.includes(text));
});
test('the offline guide distinguishes background checks from agent review and approval', () => {
  const result = handbookAnswer('How can I watch for merge conflicts in the background?', 'health');
  assert.equal(result.destination, 'settings');
  for (const text of ['Background checks', 'Follow new commits', 'untested', 'Stop watching'])
    assert.ok(result.answer.includes(text));
});
test('a branch change between preview and submission cannot reuse a prior approval', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  let calls = 0;
  const { desk, request } = deskFor(f, async () => {
    calls++;
    return answer();
  });
  const preview = await desk.request({ ...request, action: 'inspect' });
  f.git('commit', '--allow-empty', '-qm', 'scope moved');
  await assert.rejects(
    desk.request({ ...request, action: 'start', guard: preview.preview?.gate.guard, plan }),
    /moved|changed/,
  );
  assert.equal(calls, 0);
  assert.equal(existsSync(f.parent), false);
  desk.close();
});

function cleanImport(f: ReturnType<typeof repository>) {
  f.git('restore', '--source=main', 'items.js');
  writeFileSync(path.join(f.repo, 'import.js'), 'module.exports = "import";\n');
  f.git('add', '.');
  f.git('commit', '-qm', 'Separate the importer');
  const head = f.git('rev-parse', 'HEAD');
  f.snap.projects[0].branches[1].head = head;
  f.snap.generatedAt = Date.now();
  return head;
}

function background(f: ReturnType<typeof repository>) {
  const calls: string[] = [], messages: string[] = [];
  const desk = new IntegrationDesk(f.parent, {
    snapshot: async () => f.snap, policy: () => policy,
    ask: async () => { calls.push('review'); return answer(); },
    runner: async () => { calls.push('test'); return 1; },
    changed: (_, message) => { if (message) messages.push(message); },
  });
  const request = { project: pair.project, pair: f.pinned };
  const start = async (watch: 'prepare' | 'follow' | 'pinned', confirmed = false) => {
    const guard = (await desk.request({ ...request, action: 'inspect' })).preview!.gate.guard;
    return (await desk.request({ ...request, action: 'start', guard, watch,
      plan: { ...plan, mode: 'observe', confirmed } })).items[0];
  };
  return { desk, request, start, calls, messages };
}

test('a read-only watch follows only the selected branches and reports changes without repeated alerts', async t => {
  const f = repository();
  t.after(f.cleanup);
  const { desk, start, calls, messages } = background(f);
  t.after(() => desk.close());
  await assert.rejects(start('prepare', true), /clean Git/);
  const row = await start('follow');
  assert.equal(row.comparison?.git, 'conflict');
  assert.equal(row.comparison?.conflictCount, 1);
  const head = cleanImport(f);
  await Promise.all([desk.tick(), desk.tick()]);
  assert.equal(row.stage, 'watching');
  assert.equal(row.pair.right.head, head);
  assert.equal(row.comparison?.git, 'clean');
  await desk.tick();
  assert.equal(messages.length, 1);
  f.git('branch', '-f', 'main', head);
  f.snap.projects[0].branches[2].head = head;
  await desk.tick();
  assert.equal(row.stage, 'stale');
  assert.equal(existsSync(path.join(f.parent, 'checkouts')), false);
  assert.deepEqual(calls, []);
});

test('one clean preparation uses the exact two parents once and never claims tests or CI passed', async t => {
  const f = repository();
  t.after(f.cleanup);
  f.pinned.right.head = cleanImport(f);
  const before = f.git('show-ref', '--heads');
  const { desk, start, request, calls, messages } = background(f);
  t.after(() => desk.close());
  await assert.rejects(start('prepare'), /Confirm/);
  const row = await start('prepare', true);
  assert.equal(row.stage, 'watching');
  await desk.tick();
  assert.equal(row.stage, 'watching', 'an earlier snapshot cannot consume the grant');
  assert.equal(existsSync(path.join(f.parent, 'checkouts')), false);
  f.snap.generatedAt = row.started + 1;
  await Promise.all([desk.tick(), desk.tick()]);
  const result = await finish(desk);
  assert.equal(result.stage, 'prepared', result.note);
  assert.ok(result.candidate);
  assert.equal(f.git('-C', result.candidate.path, 'show', '-s', '--format=%P', 'HEAD'),
    f.pinned.left.head + ' ' + f.pinned.right.head);
  assert.equal(result.receipts.length, 0);
  assert.equal(result.ci, undefined);
  await assert.rejects(desk.request({ ...request, action: 'ci', remote: 'origin', id: result.id }));
  await desk.tick();
  assert.equal(readdirSync(path.join(f.parent, 'checkouts')).length, 1);
  assert.equal(f.git('show-ref', '--heads'), before);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.deepEqual(calls, []);
  assert.equal(messages.length, 1);
  desk.close();
  const next = background(f);
  t.after(() => next.desk.close());
  assert.equal((await finish(next.desk)).stage, 'stale');
  const recheck = await next.desk.request({ ...request, action: 'recheck', id: row.id });
  assert.equal(recheck.items[0].stage, 'prepared');
  assert.deepEqual(next.calls, []);
});

test('stop, expiry, changed evidence, movement and restart cancel a one-time branch grant', async t => {
  const f = repository();
  t.after(f.cleanup);
  f.pinned.right.head = cleanImport(f);
  const { desk, request, start, calls } = background(f);
  t.after(() => desk.close());
  const stopped = await start('prepare', true);
  f.snap.generatedAt = stopped.started + 1;
  const tick = desk.tick();
  await desk.request({ ...request, action: 'stop', id: stopped.id });
  await tick;
  assert.equal(stopped.stage, 'stopped');
  const expired = await start('prepare', true);
  expired.expires = Date.now() - 1;
  await desk.tick();
  assert.equal(expired.stage, 'stopped');
  const changed = await start('prepare', true);
  f.snap.generatedAt = changed.started + 1;
  f.snap.sessions[0].busy = true;
  await desk.tick();
  assert.equal(changed.stage, 'stale');
  await assert.rejects(start('prepare', true), /Wait for all work/);
  f.snap.sessions[0].busy = false;
  const moved = await start('prepare', true);
  f.snap.generatedAt = moved.started + 1;
  f.git('commit', '--allow-empty', '-qm', 'more work');
  f.snap.projects[0].branches[1].head = f.git('rev-parse', 'HEAD');
  await desk.tick();
  assert.equal(moved.stage, 'stale');
  assert.notEqual(moved.pair.right.head, f.snap.projects[0].branches[1].head);
  f.pinned.right.head = f.snap.projects[0].branches[1].head!;
  await start('prepare', true);
  desk.close();
  const next = background(f);
  t.after(() => next.desk.close());
  await next.desk.tick();
  assert.equal((await finish(next.desk)).stage, 'stopped');
  assert.equal(existsSync(path.join(f.parent, 'checkouts')), false);
  assert.deepEqual([...calls, ...next.calls], []);
});

type Repo = ReturnType<typeof repository>;
async function arm(f: Repo, desk: IntegrationDesk) {
  const scope = { project: pair.project, pair: f.pinned };
  const preview = (await desk.request({ ...scope, action: 'inspect' })).preview!;
  assert.equal(preview.facts.git, 'clean', 'same files at different insertion points');
  return (await desk.request({
    ...scope, action: 'start', watch: 'integrate', guard: preview.gate.guard, plan: pairedPlan,
  })).items[0];
}
function advance(f: Repo, row: Attempt) {
  const project = f.snap.projects[0];
  const before = comparisonInputs(project);
  registration(f.repo, 'import');
  f.git('commit', '-qam', 'Move import registration to the shared insertion point');
  project.branches[1].head = f.git('rev-parse', 'HEAD');
  f.snap.generatedAt = Math.max(Date.now(), row.started + 1);
  assert.notEqual(comparisonInputs(project), before, 'a moved feature invalidates the comparison with a fixed base');
}
function report(f: Repo, i: number) {
  const project = f.snap.projects[0], branch = project.branches[i];
  const dir = path.dirname(recordFile(project.slug, 'reports'));
  assert.ok(dir.startsWith(path.resolve(os.tmpdir()) + path.sep));
  appendRecord(project.slug, 'reports', {
    id: 'fixture-' + i, thread: f.snap.sessions[i].id, branch: branch.name, head: branch.head,
    verified: true, at: Date.now(), summary: pairedPlan.goals[i ? 'right' : 'left'],
    checks: [{ command: pairedPlan.tests[i ? 'right' : 'left'], result: 'pass' }], open: [],
  } satisfies RecordReport);
}
function reviewBoth(packet: string) {
  const { comparison, diff, receipts } = JSON.parse(packet);
  assert.deepEqual(comparison.files.map((file: { path: string }) => file.path), ['handlers.js', 'items.js']);
  const citations = ['left-thread-1#1', 'right-thread-1#1'];
  const files = ['handlers.js', 'items.js'].map((file, i) => {
    const keys = ['left-patch-' + i + '#1', 'right-patch-' + i + '#1'];
    citations.push(...keys);
    return { kind: 'combine', path: file, finding: { text: 'Distinct registrations in ' + file, citations: keys } };
  });
  if (!diff) return JSON.stringify({ ...JSON.parse(answer()), files });
  assert.match(diff, /stored:/);
  assert.match(diff, /parsed:/);
  assert.equal(receipts.length, 4);
  return JSON.stringify({ pass: true, citations, left: 'Upload still stores.', right: 'Import still parses.', risk: 'Check CI.' });
}

async function runFixture(dir: string, file: string, signal: AbortSignal) {
  if (process.env.NETHOS_TEST_MAC === '1') return runIsolated(dir, file, signal);
  // Only this self-authored fixture runs cross-platform in CI.
  return passedCount(false, execFileSync(process.execPath, ['--test-reporter=tap', file], {
    cwd: dir, encoding: 'utf8', env: { HOME: dir }, timeout: 5000, stdio: 'pipe',
  }));
}

test('one authorized change creates two Git conflicts, preserves both behaviors and never replays', async t => {
  const f = repository(true);
  t.after(f.cleanup);
  let reviews = 0, checks = 0;
  const desk = new IntegrationDesk(f.parent, {
    snapshot: async () => f.snap, policy: () => policy,
    ask: async (_provider, _system, packet) => { reviews++; return reviewBoth(packet); },
    runner: async (dir, file, signal) => {
      checks++;
      return runFixture(dir, file, signal);
    },
  });
  t.after(() => desk.close());
  const row = await arm(f, desk);
  assert.equal(row.plan.confirmed, false);
  f.snap.generatedAt = row.started + 1;
  await desk.tick();
  await desk.tick();
  assert.equal(row.stage, 'watching');
  assert.equal(reviews, 0);
  report(f, 0);
  report(f, 1); // about to become obsolete
  advance(f, row);
  const refs = f.git('show-ref');
  await desk.tick();
  assert.equal(row.comparison?.conflictCount, 2);
  assert.match(row.note, /passing completion reports on feature\/import/);
  assert.equal(reviews, 0);
  assert.equal(checks, 0);
  report(f, 1);
  await Promise.all([desk.tick(), desk.tick()]);
  const run = await finish(desk);
  assert.equal(run.stage, 'verified', run.note);
  assert.ok(run.candidate);
  assert.deepEqual(run.receipts.map(r => [r.phase, r.side, r.count, r.passed]), [
    ['source', 'left', 3, true], ['source', 'right', 3, true],
    ['combined', 'left', 3, true], ['combined', 'right', 3, true],
  ]);
  assert.deepEqual(run.receipts.map(r => r.sha), [row.pair.left.head, row.pair.right.head, run.candidate.sha, run.candidate.sha]);
  assert.equal(f.git('-C', run.candidate.path, 'show', '-s', '--format=%P', 'HEAD'), row.pair.left.head + ' ' + row.pair.right.head);
  assert.equal(f.git('show-ref'), refs);
  assert.equal(f.git('status', '--porcelain'), '');
  await desk.tick();
  row.expires = Date.now() - 1;
  f.git('commit', '--allow-empty', '-qm', 'advance after verification');
  f.snap.projects[0].branches[1].head = f.git('rev-parse', 'HEAD');
  await desk.tick();
  assert.equal(row.stage, 'stale');
  assert.equal(reviews, 2);
  assert.equal(checks, 4);
  assert.equal(readdirSync(path.join(f.parent, 'checkouts')).length, 1);
});

test('changing a selected regression cancels the one-use rule before any external call', async t => {
  const f = repository(true);
  t.after(f.cleanup);
  const { desk, calls } = background(f);
  t.after(() => desk.close());
  const row = await arm(f, desk);
  writeFileSync(path.join(f.repo, pairedPlan.tests.right), '// test removed\n');
  advance(f, row);
  await desk.tick();
  assert.equal(row.stage, 'stale');
  assert.deepEqual(calls, []);
  assert.equal(existsSync(path.join(f.parent, 'checkouts')), false);
});

test('the second review must cover both sides of every conflict even when all tests passed', async t => {
  const f = repository(true);
  t.after(f.cleanup);
  registration(f.repo, 'import');
  f.git('commit', '-qam', 'same insertion points');
  f.pinned.right.head = f.snap.projects[0].branches[1].head = f.git('rev-parse', 'HEAD');
  const input = await inspect(f.snap, f.pinned, policy);
  const proof = { pass: true, left: 'stored', right: 'parsed', risk: 'CI',
    citations: ['left-patch-0#1', 'right-patch-0#1', 'left-thread-1#1', 'right-thread-1#1'] };
  await assert.rejects(challenge(input, pairedPlan, 'diff', [], async () => JSON.stringify(proof),
    new AbortController().signal), /omitted evidence/);
});

test('a real ordering regression vetoes a compatible-looking two-file merge even after model approval', async t => {
  const f = repository(true);
  t.after(f.cleanup);
  // The importer requires the first slot. Its own branch passes, but the
  // requested upload-first order cannot satisfy that additional constraint.
  const file = path.join(f.repo, pairedPlan.tests.right);
  writeFileSync(file, readFileSync(file, 'utf8') + "test('priority', () => assert.equal(items[0], 'import'));\n");
  f.git('commit', '-qam', 'Require import priority');
  f.pinned.right.head = f.snap.projects[0].branches[1].head = f.git('rev-parse', 'HEAD');
  const calls: string[] = [];
  const desk = new IntegrationDesk(f.parent, {
    snapshot: async () => f.snap, policy: () => policy,
    ask: async (_, __, packet) => { calls.push('review'); return reviewBoth(packet); },
    runner: runFixture,
  });
  t.after(() => desk.close());
  const row = await arm(f, desk);
  advance(f, row);
  report(f, 0);
  report(f, 1);
  await desk.tick();
  const run = await finish(desk);
  assert.equal(run.stage, 'decision', run.note);
  assert.deepEqual(run.receipts.map(r => [r.phase, r.side, r.passed]), [
    ['source', 'left', true], ['source', 'right', true],
    ['combined', 'left', true], ['combined', 'right', false],
  ]);
  assert.equal(run.challenge, undefined);
  await desk.tick();
  assert.deepEqual(calls, ['review']);
});

test('explicit read-only monitoring persists beyond an hour and restart with no write permission', async (t) => {
  const f = repository();
  t.after(f.cleanup);
  const first = background(f);
  const guard = (await first.desk.request({ ...first.request, action: 'inspect' })).preview!.gate.guard;
  const grant = {
    ...first.request,
    action: 'start' as const,
    guard,
    continuous: true,
    plan: { ...plan, mode: 'observe' as const },
  };
  const row = (await first.desk.request({ ...grant, watch: 'follow' })).items[0];
  assert.ok(row.expires > row.started + 3_600_000);
  first.desk.close();
  const { desk, request, calls, messages } = background(f);
  t.after(() => desk.close());
  const resumed = (await desk.request({ ...request, action: 'list' })).items[0];
  assert.equal(resumed.stage, 'watching');
  let scans = 0;
  const scan = async () => {
    scans++;
    cleanImport(f);
  };
  await desk.heartbeat(scan, row.started + 60_000);
  assert.equal(scans, 0);
  await Promise.all([
    desk.heartbeat(scan, row.started + 3_700_000),
    desk.heartbeat(scan, row.started + 3_700_000),
  ]);
  assert.equal(scans, 1);
  assert.equal(resumed.comparison?.git, 'clean');
  assert.equal(messages.length, 1);
  await desk.request({ ...request, action: 'stop', id: row.id });
  await desk.heartbeat(scan, row.started + 7_200_000);
  assert.equal(scans, 1);
  assert.deepEqual(calls, []);
  assert.equal(existsSync(path.join(f.parent, 'checkouts')), false);
  const latest = { ...request, pair: resumed.pair };
  const current = (await desk.request({ ...latest, action: 'inspect' })).preview!.gate.guard;
  await assert.rejects(
    desk.request({
      ...grant,
      ...latest,
      watch: 'prepare',
      guard: current,
      plan: { ...grant.plan, confirmed: true },
    }),
    /read-only/,
  );
});

for (const provider of ['github', 'gitlab'])
  test(
    provider + ' draft is opt-in, tied to the tested SHA, retryable and independently closable',
    async (t) => {
      const f = repository();
      t.after(f.cleanup);
      const gitlab = provider === 'gitlab';
      const url = 'https://' + provider + '.com/team/project.git';
      f.snap.projects[0].remotes = [{ name: 'origin', url }];
      const remote = path.join(f.repo, '..', 'fixture.git');
      f.git('init', '--bare', remote);
      f.git('push', remote, 'main');
      let row: Attempt;
      let canWrite = false;
      let creates = 0,
        closed = false,
        exists = false,
        moved = false;
      const commands: string[][] = [];
      const desk = new IntegrationDesk(f.parent, {
        snapshot: async () => f.snap,
        policy: () => policy,
        ask: async (_, __, packet) =>
          JSON.parse(packet).receipts
            ? JSON.stringify({
                pass: true,
                left: 'Upload passed',
                right: 'Import passed',
                risk: 'Review CI',
                citations: ['left-patch-0#1', 'right-patch-0#1', 'left-thread-1#1', 'right-thread-1#1'],
              })
            : answer(),
        runner: async () => 1,
        draftCommand: async (cmd, args, cwd) => {
          commands.push(args);
          if (cmd === 'git') {
            if (args.includes('get-url') || args.includes('--get-url')) return url;
            assert.ok(args.includes(url));
            assert.ok(
              args.includes('ls-remote') ||
                args.includes('--force-with-lease=refs/heads/' + row.candidate!.branch + ':'),
            );
            return f.git('-C', cwd, ...args.map((v) => (v === url ? remote : v)));
          }
          assert.equal(cmd, gitlab ? 'glab' : 'gh');
          assert.deepEqual(args.slice(0, 3), ['api', '--hostname', provider + '.com']);
          const c = row.candidate!;
          if (args[4] === 'POST') {
            assert.ok(args.includes(gitlab ? 'source_branch=' + c.branch : 'head=' + c.branch));
            assert.ok(gitlab ? args.some((a) => a.startsWith('title=Draft: ')) : args.includes('draft=true'));
            assert.equal(f.git('--git-dir=' + remote, 'rev-parse', c.branch), c.sha);
            creates++;
            exists = true;
            if (!gitlab) throw Error('Response interrupted');
          } else if (args[4] !== 'GET') {
            assert.equal(args[4], gitlab ? 'PUT' : 'PATCH');
            if (!canWrite) throw Error('Write access denied');
            assert.ok(args.includes(gitlab ? 'state_event=close' : 'state=closed'));
            closed = true;
          }
          const value = gitlab
            ? {
                iid: 3,
                source_project_id: 4,
                target_project_id: 4,
                source_branch: c.branch,
                target_branch: row.base,
                sha: moved ? row.baseHead : c.sha,
                state: closed ? 'closed' : 'opened',
                draft: true,
              }
            : {
                number: 3,
                head: { repo: { full_name: 'team/project' }, ref: c.branch, sha: moved ? row.baseHead : c.sha },
                base: { repo: { full_name: 'team/project' }, ref: row.base },
                state: closed ? 'closed' : 'open',
                draft: true,
              };
          return JSON.stringify(args[5].includes('?') ? (exists ? [value] : []) : value);
        },
      });
      t.after(() => desk.close());
      const request = { project: pair.project, pair: f.pinned };
      const guard = (await desk.request({ ...request, action: 'inspect' })).preview!.gate.guard;
      await desk.request({ ...request, action: 'start', guard, plan: { ...plan, confirmed: true } });
      row = await finish(desk);
      assert.equal(row.stage, 'verified', row.note);
      const scope = { project: pair.project, id: row.id, remote: 'origin' };
      await assert.rejects(desk.request({ ...scope, action: 'publish' }), /Preview/);
      const approve = async (intent: 'publish' | 'close-draft') =>
        (await desk.request({ ...scope, action: 'preview-draft', intent })).approval!.id;
      const wrongHost = await approve('publish');
      f.snap.projects[0].remotes[0].url = 'https://' + provider + '.com/team/another.git';
      await assert.rejects(desk.request({ ...scope, action: 'publish', approval: wrongHost }), /Preview/);
      f.snap.projects[0].remotes[0].url = url;
      const approval = await approve('publish');
      assert.equal(commands.length, 0);
      if (gitlab) {
        await desk.request({ ...scope, action: 'publish', approval });
        assert.equal(row.publication?.state, 'draft');
      } else {
        await assert.rejects(desk.request({ ...scope, action: 'publish', approval }), /Response interrupted/);
        assert.equal(row.publication?.state, 'pushed');
      }
      await assert.rejects(desk.request({ ...scope, action: 'publish', approval }), /Preview/);
      await desk.request({ ...scope, action: 'refresh-draft' });
      assert.equal(row.publication?.number, 3);
      assert.equal(creates, 1);
      await assert.rejects(approve('publish'));
      await assert.rejects(desk.request({ ...scope, action: 'close-draft' }), /Preview/);
      moved = true;
      await assert.rejects(
        desk.request({ ...scope, action: 'close-draft', approval: await approve('close-draft') }),
        /changed/,
      );
      assert.equal(closed, false);
      moved = false;
      const denied = await approve('close-draft');
      await assert.rejects(desk.request({ ...scope, action: 'close-draft', approval: denied }), /Write access denied/);
      assert.equal(row.publication?.state, 'draft');
      assert.equal(closed, false);
      canWrite = true;
      await assert.rejects(desk.request({ ...scope, action: 'close-draft', approval: denied }), /Preview/);
      await desk.request({ ...scope, action: 'close-draft', approval: await approve('close-draft') });
      assert.equal(closed, true);
      assert.equal(row.publication?.state, 'closed');
      assert.equal(f.git('--git-dir=' + remote, 'rev-parse', 'main'), row.baseHead);
      assert.equal(f.git('--git-dir=' + remote, 'rev-parse', row.candidate!.branch), row.candidate!.sha);
    },
  );
