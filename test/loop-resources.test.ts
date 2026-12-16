// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { darwinHeadroom, LoopResources, validateLoopTest, type ResourceEvent, type ResourceRequest } from '../src/core/loops/resources';

const image = 'registry.example.org/checks/python@sha256:' + 'a'.repeat(64);
const argv = ['/usr/bin/python3', '-m', 'unittest'];
const cid = '9'.repeat(64);
const GiB = 1024 ** 3;

/** Real Git, tiny temporary fixture. All Docker calls and host telemetry are simulated. */
function fixture(t: TestContext) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'loop-source-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Example',
    '-c', 'user.email=test@example.org', ...args], { cwd, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null' }, encoding: 'utf8' }).trim();
  git('init', '--quiet', '--template=', '--initial-branch=topic');
  writeFileSync(path.join(cwd, 'test.py'), 'committed');
  git('add', 'test.py');
  git('commit', '-qm', 'fixture');
  writeFileSync(path.join(cwd, 'test.py'), 'dirty');
  writeFileSync(path.join(cwd, '.env'), 'private');
  const events: ResourceEvent[] = [];
  const request: ResourceRequest = {
    project: 'p1', thread: 't1', branch: 'topic', cwd, head: git('rev-parse', 'HEAD'),
    test: { image, argv: [...argv] }, signal: new AbortController().signal, onState: event => events.push(event),
  };
  const calls: string[][] = [];
  const roots: string[] = [];
  const machine = {
    disk: 100 * GiB, memory: 8 * GiB, engine: 4 * GiB, volumes: 'null', wrongOwner: false,
    afterCreate: () => {},
    wait: async (_signal: AbortSignal) => '0',
  };
  const scheduler = new LoopResources({
    capacity: async () => machine,
    localDocker: async dir => {
      roots.push(dir);
      let labels = '';
      return async (args, signal) => {
        calls.push(args);
        switch (args[0]) {
          case 'info': return String(machine.engine);
          case 'image': return machine.volumes;
          case 'create':
            labels = args.filter(a => /^(aether.owner|nethos.run)=/.test(a)).map(a => a.split('=')[1]).join(' ');
            assert.equal(readFileSync(path.join(dir, 'work', 'test.py'), 'utf8'), 'committed');
            assert.ok(!existsSync(path.join(dir, 'work', '.git')));
            assert.ok(!existsSync(path.join(dir, 'work', '.env')));
            machine.afterCreate();
            return cid;
          case 'start': return cid;
          case 'wait': return machine.wait(signal!);
          case 'inspect': return cid + ' ' + (machine.wrongOwner ? 'other owner' : labels);
          case 'rm': return cid;
          default: throw Error('Unexpected Docker request');
        }
      };
    },
  });
  return { scheduler, request, events, machine, calls, roots, git };
}

test('accepts only pinned images and a bounded argument vector copied from the selection', () => {
  const raw = { image, argv: [...argv] };
  const selected = validateLoopTest(raw);
  raw.argv[0] = '/different';
  assert.deepEqual(selected, { image, argv });
  for (const value of [null, { image: 'python:3', argv }, { image: '--flag/' + image, argv },
    { image, argv: 'cmd' }, { image, argv: ['relative'] }, { image, argv: ['/bin/test', 'a\0b'] }])
    assert.throws(() => validateLoopTest(value));
});

test('five threads share one slot through cleanup, preserving FIFO after cancellation and expiry', async t => {
  const { scheduler, request, machine, events, calls, roots } = fixture(t);
  const controller = new AbortController();
  const deadline = new AbortController();
  let started!: () => void, release!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let attempt = 0;
  machine.wait = async () => {
    if (++attempt > 1) return '0';
    started();
    await gate;
    return '1';
  };
  const first = scheduler.run(request);
  const cancelled = scheduler.run({ ...request, thread: 't2', signal: controller.signal });
  const other = scheduler.run({ ...request, project: 'p2', thread: 't3' });
  const expired = scheduler.run({ ...request, thread: 't4', signal: deadline.signal });
  const last = scheduler.run({ ...request, project: 'p3', thread: 't5' });
  const duplicate = await scheduler.run(request);
  assert.match(duplicate.detail, /already/);
  assert.deepEqual(scheduler.active().map(e => e.phase), ['checking', 'waiting', 'waiting', 'waiting', 'waiting']);
  request.test.argv[0] = '/changed';
  assert.equal(await Promise.race([running.then(() => true), first.then(() => false)]), true);
  deadline.abort(new DOMException('Scope expired', 'TimeoutError'));
  controller.abort();
  assert.equal((await cancelled).phase, 'cancelled');
  assert.equal((await expired).phase, 'cancelled');
  assert.match((await expired).detail, /expired/);
  assert.deepEqual(scheduler.active().map(e => e.thread), ['t1', 't3', 't5']);
  assert.equal(roots.length, 1);
  release();
  assert.equal((await first).phase, 'failed');
  assert.equal((await other).phase, 'passed');
  assert.equal((await last).phase, 'passed');
  await scheduler.idle();
  assert.deepEqual(events.filter(e => e.phase === 'running').map(e => e.thread), ['t1', 't3', 't5']);
  assert.deepEqual(events.filter(e => e.exitCode !== undefined).map(e => e.exitCode), [1, 0, 0]);
  assert.deepEqual(calls.map(c => c[0]), Array(3).fill(['info', 'image', 'create', 'start', 'wait', 'inspect', 'rm']).flat());
  const args = calls[2];
  assert.deepEqual(args.slice(-5), ['--entrypoint', argv[0], image, ...argv.slice(1)]);
  for (const flag of ['--network=none', '--pull=never', '--memory=1g', '--cpus=1', '--read-only', '--cap-drop=ALL'])
    assert.ok(args.includes(flag), flag);
  assert.ok(args.includes('type=bind,src=' + roots[0] + '/work,dst=/work,readonly'));
  assert.deepEqual(scheduler.active(), []);
  assert.equal(roots.filter(existsSync).length, 0);
});

test('low disk, host or engine memory, unsafe volumes and stale branches block creation', async t => {
  const { scheduler, request, machine, calls } = fixture(t);
  machine.disk = 39 * GiB;
  assert.match((await scheduler.run(request)).detail, /disk/);
  machine.disk = 100 * GiB;
  machine.memory = GiB;
  assert.match((await scheduler.run(request)).detail, /memory/);
  assert.equal(calls.length, 0);
  machine.memory = 8 * GiB;
  machine.engine = GiB;
  assert.match((await scheduler.run(request)).detail, /Docker engine/);
  machine.engine = 4 * GiB;
  machine.volumes = '{"/data":{}}';
  assert.match((await scheduler.run(request)).detail, /volumes/);
  machine.volumes = 'null';
  assert.match((await scheduler.run({ ...request, branch: 'other' })).detail, /changed/);
  assert.equal(calls.some(a => a[0] === 'create'), false);
});

test('rechecks both RAM and disk just before starting, removing the unstarted container if capacity changed', async t => {
  const { scheduler, request, machine, calls } = fixture(t);
  machine.afterCreate = () => { machine.disk = 39 * GiB; };
  assert.match((await scheduler.run(request)).detail, /disk/);
  machine.disk = 100 * GiB;
  machine.afterCreate = () => { machine.memory = GiB; };
  assert.match((await scheduler.run(request)).detail, /memory/);
  assert.equal(calls.some(a => a[0] === 'start'), false);
  assert.equal(calls.filter(a => a[0] === 'rm').length, 2);
});

test('an owner answering while Docker prepares the container prevents it from starting', async t => {
  const { scheduler, request, machine, calls } = fixture(t);
  let waiting = true;
  request.guard = () => { if (!waiting) throw Error('answered'); };
  machine.afterCreate = () => { waiting = false; };
  const result = await scheduler.run(request);
  assert.equal(result.phase, 'blocked');
  assert.match(result.detail, /question or thread changed/);
  assert.equal(calls.some(a => a[0] === 'start'), false);
  assert.deepEqual(calls.at(-1), ['rm', '--force', cid]);
});

test('a zero exit on a moved branch cannot authorize a continuation', async t => {
  const { scheduler, request, machine, git, calls } = fixture(t);
  machine.wait = async () => { git('commit', '-am', 'new work', '-q'); return '0'; };
  const result = await scheduler.run(request);
  assert.equal(result.phase, 'blocked');
  assert.match(result.detail, /changed/);
  assert.deepEqual(calls.at(-1), ['rm', '--force', cid]);
});

test('shutdown cancels active and queued checks without disclosing command output', async t => {
  const { scheduler, request, machine, calls, roots, events } = fixture(t);
  machine.wait = async signal => {
    scheduler.stop();
    if (signal.aborted) throw Error('sensitive output');
    return '0';
  };
  const results = await Promise.all([scheduler.run(request), scheduler.run({ ...request, thread: 't2' })]);
  assert.deepEqual(results.map(result => result.phase), ['cancelled', 'cancelled']);
  assert.equal(calls.filter(a => a[0] === 'rm').length, 1);
  assert.equal(roots.filter(existsSync).length, 0);
  assert.doesNotMatch(JSON.stringify(events), /sensitive/);
});

test('cleanup refuses unrelated containers and holds the queue when ownership is uncertain', async t => {
  const { scheduler, request, machine, calls } = fixture(t);
  machine.wrongOwner = true;
  const results = await Promise.all([scheduler.run(request), scheduler.run({ ...request, thread: 't2' })]);
  assert.ok(results.every(event => event.phase === 'blocked' && /Removal/.test(event.detail)));
  assert.equal(calls.filter(a => a[0] === 'create').length, 1);
  assert.equal(calls.some(a => a[0] === 'rm'), false);
});

test('Mac memory preflight accounts for inactive cache and holds under pressure',()=>{
  const vm = 'page size of 16384 bytes\nPages inactive: 600000.\nFile-backed pages: 500000.';
  const measure=(percent:number)=>darwinHeadroom(1024,48*GiB,'System-wide memory free percentage: '+percent+'%',vm);
  assert.ok(measure(53)>1.5*GiB);
  assert.equal(measure(12),0);
  assert.equal(darwinHeadroom(1024,48*GiB,'',''),1024);
});
