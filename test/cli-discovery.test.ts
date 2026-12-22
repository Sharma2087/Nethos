// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { locateCli } from '../src/core/agent/cli-discovery';
import type { SourceHealth } from '../src/core/types';
import { CliHint, CliSetup } from '../ui/src/CliSetup';

function fixture(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, 'bin');
  const marker = path.join(home, 'executed');
  const install = (relative: string, mode = 0o700) => {
    const file = path.join(home, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '#!/bin/sh\necho ran > "' + marker + '"\n', { mode });
    return file;
  };
  return { host: { home, path: bin, system: [] }, install, marker };
}

test('a sparse launcher PATH still finds common CLI installs without running them or changing PATH', t => {
  const { host, install, marker } = fixture(t);
  const before = process.env.PATH;
  assert.equal(locateCli('claude', '', host).source, 'missing');
  install('.nvm/versions/node/v9.0.0/bin/claude');
  const claude = install('.nvm/versions/node/v22.1.0/bin/claude');
  const codex = install('.npm-global/bin/codex');
  assert.deepEqual(locateCli('claude', '', host), { source: 'detected', binary: claude });
  assert.deepEqual(locateCli('codex', '', host), { source: 'detected', binary: codex });
  const preferred = install('bin/codex');
  assert.deepEqual(locateCli('codex', '', host), { source: 'path', binary: preferred });
  assert.deepEqual(locateCli('codex', '~/.npm-global/bin/codex', host), { source: 'configured', binary: codex });
  assert.equal(existsSync(marker), false);
  assert.equal(process.env.PATH, before);
});

test('an invalid explicit path fails closed, while automatic detection skips unusable candidates and generic agents', t => {
  const { host, install } = fixture(t);
  const bad = install('bin/claude', 0o600);
  assert.equal(locateCli('claude', '', host).source, 'unusable');
  install('.local/bin/claude');
  assert.equal(locateCli('claude', '', host).source, 'detected');
  for (const invalid of [bad, './claude', host.path, path.join(host.home, 'gone')]) {
    assert.deepEqual(locateCli('claude', invalid, host), { source: 'invalid' });
  }
  install('bin/agent');
  assert.equal(locateCli('cursor', '', host).source, 'missing');
  const cursor = install('cursor-agent/version/tool');
  symlinkSync(cursor, path.join(host.home, '.local/bin/agent'));
  assert.equal(locateCli('cursor', '', host).source, 'detected');
});

test('desktop Codex is found with a sparse PATH without running it or replacing a selected CLI', t => {
  const { host, install, marker } = fixture(t);
  const native = install('Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex');
  install('Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
  assert.deepEqual(locateCli('codex', '', host), { source: 'detected', binary: native });
  const global = install('SystemApps/Codex.app/Contents/Resources/codex');
  const separate = { ...host, home: path.join(host.home, 'empty'), applications: [path.join(host.home, 'SystemApps')] };
  assert.deepEqual(locateCli('codex', '', separate), { source: 'detected', binary: global });
  const selected = install('bin/selected-codex');
  assert.deepEqual(locateCli('codex', selected, host), { source: 'configured', binary: selected });
  assert.deepEqual(locateCli('codex', selected + '-missing', host), { source: 'invalid' });
  const inPath = install('bin/codex');
  assert.deepEqual(locateCli('codex', '', host), { source: 'path', binary: inPath });
  assert.equal(existsSync(marker), false);
});

test('failed provider probes do not count as ready or leak command output', async t => {
  const { host, install } = fixture(t);
  process.env.NETHOS_DATA = path.join(host.home, 'settings');
  const { saveSettings, DEFAULT_SETTINGS } = await import('../src/core/settings');
  const { claudeCliProvider, codexCliProvider } = await import('../src/core/agent/cli');
  const binary = install('bin/fixture');
  saveSettings({ ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, claudePath: binary, codexPath: binary } });
  writeFileSync(binary, '#!/bin/sh\necho private-diagnostic >&2\nexit 7\n');
  for (const provider of [claudeCliProvider, codexCliProvider]) {
    const state = await provider.available();
    assert.equal(state.ok, false);
    assert.equal(state.signIn, undefined);
    assert.doesNotMatch(state.detail, /private-diagnostic/);
  }
  writeFileSync(binary, '#!/bin/sh\necho \'{"loggedIn":false}\'\n');
  assert.equal((await claudeCliProvider.available()).signIn, true);
  writeFileSync(binary, '#!/bin/sh\necho \'{"loggedIn":true}\'\n');
  assert.equal((await claudeCliProvider.available()).ok, true);
});

test('the setup shortcut only highlights relevant missing providers and links to their guides', () => {
  const codex: SourceHealth = { tool: 'codex', label: 'Codex', cli: 'missing', ok: true, sessions: 1, durationMs: 0, detail: '' };
  const claude: SourceHealth = { ...codex, tool: 'claude', label: 'Claude', cli: 'detected' };
  const hint = (...sources: SourceHealth[]) => renderToStaticMarkup(createElement(CliHint, { sources, open() {} }));
  assert.equal(hint(claude, { ...codex, disabled: true }), '');
  assert.equal(hint(claude, { ...codex, ok: false, sessions: 0 }), '');
  assert.match(hint(claude, codex), /<button/);
  const html = renderToStaticMarkup(createElement(CliSetup, { sources: [claude, codex] }));
  assert.match(html, /href="https:\/\/developers.openai.com\/codex\/cli\/"/);
  assert.doesNotMatch(html, /code.claude.com/);
});
