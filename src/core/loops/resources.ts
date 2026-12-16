// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from '../util';

/** Only a user-selected, preinstalled image and an explicit argument vector.
 * Never derive either of these from the repository, a thread or a model. */
export interface LoopTest { image: string; argv: string[] }
export interface ResourceEvent {
  run: string;
  project: string;
  thread: string;
  head: string;
  at: number;
  phase: 'waiting' | 'checking' | 'running' | 'passed' | 'failed' | 'blocked' | 'cancelled';
  detail: string;
  exitCode?: number;
}
export interface ResourceRequest {
  project: string;
  thread: string;
  cwd: string;
  branch: string;
  head: string;
  test: LoopTest;
  signal: AbortSignal;
  // Verify that this thread still has the same unanswered question after waiting.
  guard?: () => void;
  onState?: (event: ResourceEvent) => void;
}
type Publish = (phase: ResourceEvent['phase'], detail: string, exitCode?: number) => ResourceEvent;
type Docker = (args: string[], signal?: AbortSignal) => Promise<string>;
interface Host {
  capacity: (root: string) => Promise<{ disk: number; memory: number }>;
  localDocker: (dir: string) => Promise<Docker>;
}
class Blocked extends Error {}
class CleanupUnknown extends Blocked {}
const GiB = 1024 ** 3;
const timeout = 10 * 60_000;
const executablePath = (process.env.PATH ?? '').split(path.delimiter).filter(p => path.isAbsolute(p)).join(path.delimiter);

export function validateLoopTest(input: unknown): LoopTest {
  const { image, argv } = (input ?? {}) as Partial<LoopTest>;
  if (typeof image !== 'string' || image.length > 330 ||
      !/^(?:[a-z0-9][a-z0-9.-]*(?::\d{1,5})?\/)?[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*@sha256:[a-f0-9]{64}$/.test(image))
    throw new Blocked('Choose a local image by digest, such as registry/team/checks@sha256:…');
  if (!Array.isArray(argv) || !argv.length || argv.length > 64 ||
      Array.from(argv).some(arg => typeof arg !== 'string' || !arg.length || /[\x00-\x1f\x7f]/.test(arg)) ||
      argv.join(' ').length > 4096 || !/^\/(?:[\w.-]+\/)*[\w.-]+$/.test(argv[0]) || path.posix.normalize(argv[0]) !== argv[0])
    throw new Blocked('Enter an absolute executable path followed by its arguments.');
  return { image, argv: [...argv] };
}

// On macOS "free" excludes inactive file cache. Credit at most half of
// the smaller pool, and only when the OS reports adequate headroom.
export function darwinHeadroom(free: number, total: number, pressure: string, stats: string) {
  const percent = Number(/System-wide memory free percentage:\s*(\d+)%/.exec(pressure)?.[1]);
  const page = Number(/page size of (\d+) bytes/.exec(stats)?.[1]);
  const inactive = Number(/Pages inactive:\s*(\d+)/.exec(stats)?.[1]);
  const backed = Number(/File-backed pages:\s*(\d+)/.exec(stats)?.[1]);
  if (!(percent >= 0 && percent <= 100)) return free;
  const extra = Math.min(inactive, backed) * page / 2;
  return Math.max(0, Math.min(total * (percent - 15) / 100, free + (Number.isFinite(extra) ? extra : 0)));
}

const host: Host = {
  async capacity(root) {
    const fs = await statfs(root);
    let memory = os.freemem();
    if (process.platform === 'darwin') {
      const [pressure, stats] = await Promise.all([
        run('/usr/bin/memory_pressure', ['-Q'], {timeoutMs: 3000}),
        run('/usr/bin/vm_stat', [], {timeoutMs: 3000}),
      ]);
      memory = darwinHeadroom(memory, os.totalmem(), pressure.stdout, stats.stdout);
    }
    return { disk: fs.bavail * fs.bsize, memory };
  },
  // A fresh Docker config keeps proxy credentials and remote contexts out of the check.
  async localDocker(dir) {
    const socket = ['/var/run/docker.sock', path.join(os.homedir(), '.docker/run/docker.sock')];
    const local = (await Promise.all(socket.map(async file => (await stat(file).catch(() => null))?.isSocket() && file))).find(Boolean);
    if (!local) throw new Blocked('Start a local Docker engine to run this check.');
    return async (args, signal) => {
      const result = await run('docker', ['--host', 'unix://' + local, '--config', dir, ...args], {
        cwd: dir, env: { PATH: executablePath, HOME: dir }, signal,
        timeoutMs: args[0] === 'wait' ? timeout : 30_000, maxBuffer: 16 * 1024,
      });
      if (result.code) throw new Blocked('Docker could not verify the local check. Check the engine and installed image.');
      return result.stdout.trim();
    };
  },
};

async function checkSpace(root: string, system: Host, reserve: number) {
  const { disk, memory } = await system.capacity(root);
  const floor = Math.max(40, Number(process.env.AETHER_SPACE_FLOOR_GB) || 40);
  if (!(disk >= floor * GiB + reserve))
    throw new Blocked(`Free up disk space. This check must leave ${floor} GiB free.`);
  if (!(memory >= 1.5 * GiB)) throw new Blocked('Allow 1.5 GiB of free memory before retrying.');
}

/** New Git metadata and an alternate object store avoid checkout hooks,
 * repository-specific filters, local edits and copying Git history. */
async function snapshot(job: ResourceRequest, dir: string, system: Host) {
  const { cwd, head, branch, signal } = job;
  if (!path.isAbsolute(cwd) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) || !branch)
    throw new Blocked('Choose a checked-out branch and a full commit ID.');
  const work = path.join(dir, 'work');
  if (/[,"\r\n]/.test(work)) throw new Blocked('Choose a temporary directory without commas or quotes.');
  const git = async (location: string, args: string[], objects?: string) => {
    const result = await run('git', ['--no-replace-objects', '--no-optional-locks', '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.fsmonitor=false', ...args], {
      cwd: location, signal, maxBuffer: 8 * 1024 ** 2,
      env: { PATH: executablePath, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
        GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', ...(objects && { GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) }) },
    });
    if (result.code) throw new Blocked('Git could not verify the committed snapshot. Check this branch locally.');
    return result.stdout.trimEnd();
  };
  const verify = async () => {
    if (await git(cwd, ['symbolic-ref', '--quiet', 'HEAD']) !== 'refs/heads/' + branch ||
        await git(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']) !== head)
      throw new Blocked('The branch or commit changed. Review the new revision before testing.');
  };
  await verify();
  const objects = await git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
  await mkdir(work, { mode: 0o755 });
  await git(dir, ['init', '--quiet', '--template=', '--object-format=' + (head.length === 64 ? 'sha256' : 'sha1')]);
  const gitHere = (args: string[]) => git(dir, ['--work-tree=' + work, ...args], objects);
  const files = await gitHere(['ls-tree', '--long', '-r', '-z', head]);
  let size = 0;
  for (const file of files.split('\0')) {
    if (!file) continue;
    const entry = /^(?:100644|100755|120000) blob [a-f0-9]+ +(\d+)\t/.exec(file);
    if (!entry) throw new Blocked('This snapshot has unsupported files or submodules. Run the check manually.');
    size += Number(entry[1]) + 4096;
    if (size > GiB) throw new Blocked('The committed snapshot exceeds the 1 GiB local check limit.');
  }
  await checkSpace(dir, system, size);
  await gitHere(['read-tree', head]);
  await gitHere(['checkout-index', '--all']);
  return { work, verify };
}

function verifyRequest(job: ResourceRequest) {
  job.signal.throwIfAborted();
  try { job.guard?.(); }
  catch { throw new Blocked('The question or thread changed. Check the conversation before starting another test.'); }
}

async function execute(job: ResourceRequest, id: string, system: Host, publish: Publish) {
  const { test, signal } = job;
  const root = process.env.AETHER_TMP || os.tmpdir();
  await mkdir(root, { recursive: true, mode: 0o700 });
  await checkSpace(root, system, 0);
  const dir = await mkdtemp(path.join(await realpath(root), 'nethos-check-'));
  try {
    const docker = await system.localDocker(dir);
    const engineMemory = Number(await docker(['info', '--format', '{{.MemTotal}}'], signal));
    if (!(engineMemory >= 1.5 * GiB)) throw new Blocked('The local Docker engine needs at least 1.5 GiB of memory.');
    const volumes = await docker(['image', 'inspect', '--format', '{{json .Config.Volumes}}', test.image], signal);
    if (volumes !== 'null' && volumes !== '{}') throw new Blocked('Use an image without persistent volumes.');
    const { work, verify } = await snapshot(job, dir, system);
    await checkSpace(dir, system, 0);
    const owner = process.env.AETHER_OWNER || 'nethos-' + id;
    if (!/^[a-z0-9][a-z0-9_-]{2,59}$/.test(owner)) throw new Blocked('A valid resource owner is required.');
    const name = owner + '-check-' + id;
    const [binary, ...args] = test.argv;
    verifyRequest(job);
    // Let create and start settle before cancellation so removal cannot race
    // the engine. Neither invokes a shell or accepts model-selected flags.
    let cid: string | undefined;
    try {
      cid = await docker(['create', '--pull=never', '--name', name,
        '--label', 'aether.owner=' + owner, '--label', 'nethos.run=' + id,
        '--network=none', '--read-only', '--user', '65534:65534', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--memory=1g', '--memory-swap=1g', '--cpus=1', '--pids-limit=128',
        '--log-driver=none', '--no-healthcheck', '--tmpfs', '/tmp:rw,nosuid,nodev,size=512m,mode=1777',
        '--workdir', '/work', '--mount', 'type=bind,src=' + work + ',dst=/work,readonly',
        '--entrypoint', binary, test.image, ...args]);
      if (!/^[a-f0-9]{64}$/.test(cid)) throw new Blocked('Docker did not confirm a container ID.');
      await verify();
      await checkSpace(dir, system, 0);
      verifyRequest(job);
      await docker(['start', cid]);
      publish('running', 'Running the approved command on committed files. Limit 10 minutes.');
      signal.throwIfAborted();
      const status = await docker(['wait', cid], signal);
      if (!/^\d{1,3}$/.test(status) || Number(status) > 255) throw new Blocked('Docker returned no verified exit code.');
      await verify();
      return Number(status);
    } finally {
      try {
        const record = await docker(['inspect', '--type', 'container', '--format',
          '{{.Id}} {{index .Config.Labels "aether.owner"}} {{index .Config.Labels "nethos.run"}}', name]);
        const [actual, actualOwner, actualRun] = record.split(' ');
        if (!/^[a-f0-9]{64}$/.test(actual) || (cid && actual !== cid) || actualOwner !== owner || actualRun !== id) throw new Error();
        await docker(['rm', '--force', actual]);
      } catch { throw new CleanupUnknown('Check Docker before continuing. Removal could not be verified for ' + name + '.'); }
    }
  } finally {
    try { await rm(dir, { recursive: true, force: true }); }
    catch { throw new CleanupUnknown('Temporary check files could not be removed. Inspect local storage.'); }
  }
}

/** One FIFO slot across projects. Keep the slot until cleanup finishes. */
export class LoopResources {
  private queue = new Map<string, ResourceEvent>();
  private tail = Promise.resolve();
  private closed = new AbortController();
  private hold = '';
  constructor(private readonly system = host) {}
  active() { return Array.from(this.queue.values(), event => ({ ...event })); }
  stop() { this.closed.abort(); }
  idle(): Promise<void> { return this.tail; }

  async run(request: ResourceRequest): Promise<ResourceEvent> {
    const id = randomUUID();
    const { project, thread, head, onState } = request;
    const signal = AbortSignal.any([request.signal, this.closed.signal]);
    const publish: Publish = (phase, detail, exitCode) => {
      const event = { run: id, project, thread, head, at: Date.now(), phase, detail,
        ...(exitCode !== undefined && { exitCode }) };
      if (phase === 'waiting' || phase === 'checking' || phase === 'running') this.queue.set(id, event);
      else this.queue.delete(id);
      onState?.({ ...event });
      return event;
    };
    let job: ResourceRequest;
    try { job = { ...request, test: validateLoopTest(request.test) }; }
    catch { return publish('blocked', 'Choose an image digest and an explicit test command.'); }
    if (Array.from(this.queue.values()).some(event => event.project === project && event.thread === thread))
      return publish('blocked', 'This thread already has a check in progress.');
    const previous = this.tail;
    let release!: () => void;
    const done = new Promise<void>(resolve => { release = resolve; });
    this.tail = previous.then(() => done);
    let deadline: AbortSignal | undefined;
    try {
      signal.throwIfAborted();
      if (this.queue.size) {
        publish('waiting', `Waiting for Docker. ${this.queue.size} ahead. Other work can continue.`);
        signal.throwIfAborted();
        let cancel!: () => void;
        const cancelled = new Promise<void>(resolve => { cancel = resolve; });
        signal.addEventListener('abort', cancel, { once: true });
        try { await Promise.race([previous, cancelled]); }
        finally { signal.removeEventListener('abort', cancel); }
      }
      signal.throwIfAborted();
      if (this.hold) return publish('blocked', this.hold);
      verifyRequest(job);
      publish('checking', 'Checking free space, memory, Docker and the branch.');
      signal.throwIfAborted();
      deadline = AbortSignal.timeout(timeout);
      const code = await execute({ ...job, signal: AbortSignal.any([signal, deadline]) }, id, this.system, publish);
      signal.throwIfAborted();
      if (deadline.aborted) throw new Blocked('The check reached its 10-minute limit.');
      return publish(code === 0 ? 'passed' : 'failed', 'The command exited with code ' + code + '.', code);
    } catch (error) {
      if (error instanceof CleanupUnknown) this.hold = error.message;
      if (!this.hold && signal.aborted) return publish('cancelled',
        signal.reason?.name === 'TimeoutError' ? 'The time allowed for this check expired.' : 'Check cancelled.');
      if (!this.hold && deadline?.aborted) return publish('blocked', 'The check reached its 10-minute limit.');
      return publish('blocked', error instanceof Blocked ? error.message : 'Could not confirm this isolated check.');
    } finally {
      this.queue.delete(id);
      release();
    }
  }
}
