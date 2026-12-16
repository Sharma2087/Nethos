// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { execFile } from 'node:child_process';
import { existsSync, realpathSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { HOME, git } from '../util';
import { createCheckout } from '../landing/git';
import { checked, intact, regular, type Candidate } from './candidate';
import { testFile, type IntegrationPlan, type TestReceipt } from './decision';
import { sides, type Inspection } from './eligibility';

export type Runner = (dir: string, file: string, signal: AbortSignal) => Promise<number>;
export async function checkAssignments(input: Inspection, plan: IntegrationPlan) {
  const blobs: string[] = [];
  for (const side of sides) {
    const file = plan.tests[side],
      tip = input.facts.pair[side];
    const result = await git(input.project.root, [
      '--no-replace-objects',
      '--literal-pathspecs',
      'ls-tree',
      '-z',
      tip.head,
      '--',
      file,
    ]);
    const blob = /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t/.exec(result.stdout);
    if (result.code || !blob || result.stdout !== blob[0] + file + '\0')
      throw Error(
        'Choose a committed test file on ' +
          tip.branch +
          '. ' +
          file +
          ' is unavailable at ' +
          tip.head.slice(0, 8) +
          '.',
      );
    blobs.push(blob[1]);
  }
  return blobs;
}

export function passedCount(py: boolean, output: string) {
  if (py) return Number(output.match(/(?:^|\n)Ran (\d+) tests? in [\d.]+s\s+OK\s*$/)?.[1] ?? 0);
  const metric = (key: string) => {
    const lines = Array.from(output.matchAll(new RegExp('^# ' + key + ' (\\d+)$', 'gm')));
    return lines.length === 1 ? Number(lines[0][1]) : -1;
  };
  const count = metric('tests');
  return count > 0 &&
    metric('pass') === count &&
    ['fail', 'skipped', 'cancelled', 'todo'].every((k) => metric(k) === 0)
    ? count
    : 0;
}

function runtime(py: boolean) {
  if (py)
    return realpathSync(
      '/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/Current/Resources/Python.app/Contents/MacOS/Python',
    );
  if (!process.versions.electron) return realpathSync(process.execPath);
  const root = path.join(HOME, '.nvm', 'versions', 'node');
  const installed = existsSync(root)
    ? readdirSync(root)
        .filter((v) => /^v\d+\.\d+\.\d+$/.test(v))
        .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
        .map((v) => path.join(root, v, 'bin/node'))
    : [];
  const exe = [...installed, '/opt/homebrew/bin/node', '/usr/local/bin/node'].find(existsSync);
  if (!exe) throw Error('Node unavailable.');
  return realpathSync(exe);
}

// No shell, package manager, inherited credentials, installs or unconfined fallback.
// Local output is evidence from a trusted project. It is never an attestation of CI.
export const runIsolated: Runner = async (dir, file, signal) => {
  if (process.platform !== 'darwin' || !testFile(file)) throw Error('A supported local test runner is required.');
  const py = file.endsWith('.py'),
    cwd = realpathSync(dir);
  await regular(cwd, file);
  const binary = runtime(py);
  const brew = !py && /^(\/(?:opt\/homebrew|usr\/local))\/Cellar\//.exec(binary)?.[1];
  const profile = [
    '(version 1)(deny default)(import "system.sb")',
    '(allow file-map-executable)(allow process-exec (literal ' + JSON.stringify(binary) + '))',
    '(allow signal (target self))(allow sysctl-read)(allow mach-lookup (global-name "com.apple.system.logger"))',
    '(allow file-read-metadata)(allow file-read* (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share")',
    '(literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/dtracehelper") (subpath "/private/var/db/timezone")',
    py ? '(subpath "/Library/Developer/CommandLineTools")' : '',
    // Dynamically linked Homebrew Node needs its package libraries and OpenSSL config.
    brew
      ? '(regex #"^' + brew + '/(Cellar/[^/]+/[^/]+|opt/[^/]+)/lib/lib[^/]+[.]dylib$") ' +
        '(literal "' + brew + '/etc/openssl@3/openssl.cnf")'
      : '',
    '(literal ' +
      JSON.stringify(binary) +
      ') (subpath ' +
      JSON.stringify(cwd) +
      '))(allow file-write* (literal "/dev/null"))',
    '(deny network*)',
  ].join(' ');
  const args = py ? ['-B', '-E', '-s', '-m', 'unittest', file] : ['--test-reporter=tap', file];
  const result = await promisify(execFile)('/usr/bin/sandbox-exec', ['-p', profile, binary, ...args], {
    cwd,
    env: { PATH: '/usr/bin:/bin', HOME: cwd },
    encoding: 'utf8',
    signal,
    timeout: 20000,
    killSignal: 'SIGKILL',
    maxBuffer: 256000,
  });
  return passedCount(py, py ? result.stderr : result.stdout);
};

export async function verifyTests(
  input: Inspection,
  parent: string,
  plan: IntegrationPlan,
  candidate: Candidate,
  signal: AbortSignal,
  refresh: () => Promise<void>,
  receipt: (row: TestReceipt) => void,
  runner: Runner = runIsolated,
) {
  const baseline = { left: 0, right: 0 };
  for (const phase of ['source', 'combined'] as const)
    for (const side of sides) {
      await refresh();
      signal.throwIfAborted();
      const file = plan.tests[side],
        head = input.facts.pair[side].head;
      const sha = phase === 'source' ? head : candidate.sha;
      if (!testFile(file) || !(await intact(candidate)))
        throw Error('Check the selected tests and candidate before retrying.');
      const blob = (rev: string) => checked(candidate.path, 'rev-parse', '--verify', rev + ':' + file);
      if ((await blob(head)) !== (await blob(candidate.sha)))
        throw Error('The combined change modifies the test ' + file + '. Choose an unchanged regression file.');
      const dir =
        phase === 'source' ? (await createCheckout(input.project, parent, head, [])).path : candidate.path;
      let count = 0;
      try {
        signal.throwIfAborted();
        await regular(dir, file);
        count = await runner(dir, file, signal).catch(() => 0);
      } finally {
        if (phase === 'source') await rm(dir, { recursive: true, force: true });
      }
      signal.throwIfAborted();
      const passed = Number.isSafeInteger(count) && count > 0 && (phase === 'source' || count === baseline[side]);
      receipt({ phase, side, sha, file, count, passed });
      if (!passed)
        throw Error(
          'Could not verify ' +
            file +
            ' on the ' +
            phase +
            ' commit. Check the isolated runtime, test count and assertions.',
        );
      if (phase === 'source') baseline[side] = count;
    }
  if (!(await intact(candidate))) throw Error('The tested candidate changed.');
}
