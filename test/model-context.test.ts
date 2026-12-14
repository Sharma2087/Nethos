// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { claudeModels, parseCodexCatalog, parseCodexConfig } from '../src/core/models';
import { contextWindowChoices, supportsContextWindow } from '../src/core/modelContext';

test('Codex windows follow the published model limits, separately from usable-token percentages', () => {
  const parse = (data: object) => parseCodexCatalog([{ slug: 'fixture', ...data }])[0];
  const model = parse({ context_window: 272000, max_context_window: 872000, effective_context_window_percent: 95 });
  assert.deepEqual(model.contextWindow, { defaultTokens: 272000, maxTokens: 872000 });
  assert.deepEqual(contextWindowChoices(model), [100000, 200000, 272000, 300000, 400000, 500000, 872000]);
  for (const invalid of [undefined, 1_000_000, '400000', 400001, NaN, -1]) {
    assert.equal(supportsContextWindow(model, invalid), false);
  }
  assert.equal(supportsContextWindow(model, 400000), true);
  assert.deepEqual(contextWindowChoices(parse({ context_window: 128000 })), [100000, 128000]);
  assert.deepEqual(contextWindowChoices(parse({ max_context_window: 512000 })), [100000, 200000, 300000, 400000, 500000, 512000]);
  for (const bad of [{}, { context_window: 0 }, { context_window: '1000000' }, { max_context_window: 0, context_window: 400000 },
    { max_context_window: Number.MAX_SAFE_INTEGER + 1 }, { max_context_window: 400000, context_window: 500000 }]) {
    assert.deepEqual(contextWindowChoices(parse(bad)), []);
  }
});

test('a configured Codex window is distinguishable from the catalog’s model default', () => {
  assert.equal(parseCodexConfig('model_context_window = 400_000 # local\n[profile.test]\nmodel_context_window = 3').contextWindow, 400000);
  for (const invalid of ['[profile.test]\nmodel_context_window = 500000', 'model_context_window = "400000"', 'model_context_window = -5']) {
    assert.equal(parseCodexConfig(invalid).contextWindow, undefined);
  }
});

test('Claude offers numeric compaction only on known windows with an installed launch flag and enabled compaction', async t => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'context-options-'));
  const keys = ['NETHOS_CLAUDE_HOME', 'CLAUDE_CODE_DISABLE_1M_CONTEXT', 'DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT', 'ANTHROPIC_BASE_URL'];
  const original = keys.map(key => process.env[key]);
  t.after(async () => {
    keys.forEach((key, i) => {
      if (original[i] === undefined) delete process.env[key];
      else process.env[key] = original[i];
    });
    await fs.rm(scratch, {recursive: true, force: true});
  });
  for (const key of keys) delete process.env[key];
  process.env.NETHOS_CLAUDE_HOME = scratch;
  const ids = ['claude-fable-5-1[1m]', 'claude-opus-5', 'claude-sonnet-4-6', 'claude-example-8', 'opus'];
  const account = {additionalModelOptionsCache: ids.map(value => ({value}))};
  const metadata = path.join(scratch, '.claude.json');
  await fs.writeFile(metadata, JSON.stringify(account));
  const makeCli = async (name: string, flag: string) => {
    const bin = path.join(scratch, name);
    await fs.writeFile(bin, `#!/bin/sh\n[ "$1" = "--help" ] || exit 1\nprintf '%s\\n' '--effort <level> Choices (low, high)' '${flag}'\n`, {mode: 0o700});
    return bin;
  };
  const olderCli = await makeCli('old', '');
  assert.ok((await claudeModels([], undefined, olderCli)).models.every(model => !model.contextWindow));
  const bin = await makeCli('new', '--autocompact <auto|tokens>  Auto-compact window');
  const options = async (projectRoot?: string) => (await claudeModels([], projectRoot, bin)).models;
  const models = await options();
  assert.deepEqual(contextWindowChoices(models.find(m => m.id === ids[0])), [100000, 200000, 300000, 400000, 500000, 1000000]);
  assert.equal(models.find(m => m.id === ids[1])?.contextWindow?.maxTokens, 1000000);
  assert.deepEqual(contextWindowChoices(models.find(m => m.id === ids[2])), [100000, 200000]);
  assert.equal(models.find(m => m.id === ids[3])?.contextWindow, undefined);
  assert.equal(models.find(m => m.id === 'opus'), undefined);
  process.env.CLAUDE_CODE_DISABLE_1M_CONTEXT = '1';
  assert.equal((await options()).find(m => m.id === ids[0])?.contextWindow?.maxTokens, 200000);
  delete process.env.CLAUDE_CODE_DISABLE_1M_CONTEXT;
  for (const key of ['DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT', 'ANTHROPIC_BASE_URL']) {
    process.env[key] = key === 'ANTHROPIC_BASE_URL' ? 'https://gateway.example' : '1';
    assert.ok((await options()).every(model => !model.contextWindow));
    delete process.env[key];
  }
  await fs.writeFile(metadata, JSON.stringify({...account, autoCompactEnabled: false}));
  assert.ok((await options()).every(model => !model.contextWindow));
  await fs.writeFile(metadata, JSON.stringify(account));

  const project = path.join(scratch, 'fictional-project');
  const localDir = path.join(project, '.claude');
  await fs.mkdir(localDir, {recursive: true});
  const cap = (value: string) => JSON.stringify({env: {CLAUDE_CODE_AUTO_COMPACT_WINDOW: value}});
  await fs.writeFile(path.join(scratch, 'settings.json'), cap('200000'));
  await fs.writeFile(path.join(localDir, 'settings.json'), cap('300000'));
  const windows = async (root?: string) => contextWindowChoices((await options(root)).find(model => model.id === ids[0]));
  assert.deepEqual(await windows(), [200000]);
  assert.deepEqual(await windows(project), [300000]);
  await fs.writeFile(path.join(localDir, 'settings.local.json'), cap('400000'));
  assert.deepEqual(await windows(project), [400000]);
  await fs.writeFile(path.join(localDir, 'settings.local.json'), JSON.stringify({autoCompactWindow: 500000}));
  assert.deepEqual(await windows(project), [300000], 'a normal saved window does not preempt a launch flag');
  await fs.writeFile(path.join(localDir, 'settings.local.json'), cap('not-a-token-count'));
  assert.deepEqual(await windows(project), []);
  await fs.writeFile(path.join(localDir, 'settings.local.json'), '{');
  assert.deepEqual(await windows(project), [], 'unreadable settings cannot verify an override');
});
