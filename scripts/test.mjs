// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Compile the current test list in its own directory. Preserve module lookup for Vega,
// but keep the user's profile, Git settings and provider credentials out of fixtures.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const files = readdirSync('test').filter(f => f.endsWith('.test.ts')).sort();
if (!files.length) throw new Error('No desktop tests found');
mkdirSync('dist', {recursive: true});
const outdir = mkdtempSync(resolve('dist/test-'));
// Leave room for the private socket filename on macOS, including in nested CI temp roots.
const home = mkdtempSync(join(tmpdir(), 'nt-'));
try {
  await build({
    entryPoints: files.map(f => join('test', f)), platform: 'node', format: 'cjs',
    bundle: true, outdir, external: ['vega', 'vega-lite', 'vega-interpreter'],
  });
  // The fixtures use fake token environment variables. Make the fallback Keychain CLI
  // return "item not found" without looking in a developer's login keychain.
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'security'), '#!/bin/sh\nexit 44\n', {mode: 0o700});
  const result = spawnSync(process.execPath, [
    '--test', '--test-concurrency=4', ...files.map(f => join(outdir, f.replace(/\.ts$/, '.js'))),
  ], {
    stdio: 'inherit',
    env: {
      HOME: home, TMPDIR: home, LANG: 'en_US.UTF-8', PATH: bin + ':' + process.env.PATH,
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(outdir, {recursive:true, force:true});
  rmSync(home, {recursive:true, force:true});
}
