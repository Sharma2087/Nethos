// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexModels, parseCodexCatalog } from '../src/core/models';

const cache = (slug: string, label: string, identity: string, fetched_at: string) => ({
  identity, fetched_at,
  models: [{slug, display_name: label, visibility: 'list', supported_reasoning_levels: [{effort: 'medium'}], default_reasoning_level: 'medium'}],
});

test('Codex preserves its display names, deduplicates choices, and omits models without picker visibility', () => {
  const options = parseCodexCatalog([
    {slug: 'test-current', display_name: 'Test Current', visibility: 'list', priority: 2, supported_reasoning_levels: ['low', {effort: 'low'}, 'high'], default_reasoning_level: 'unlisted'},
    {slug: 'test-current', display_name: 'Duplicate', visibility: 'list', priority: 5},
    {slug: 'test-hidden', visibility: 'hide'},
    {slug: 'test-private', visibility: 'internal'},
    {slug: 'test-legacy', display_name: '  ', supported_reasoning_levels: {}},
    {slug: 'test-description', description: {text: 'invalid'}},
  ]);
  assert.deepEqual(options.map(o => o.label), ['Test Current', 'test-legacy', 'test-description']);
  assert.deepEqual(options[0].efforts, ['low', 'high']);
  assert.equal(options[0].defaultEffort, undefined);
  assert.equal(options[2].note, undefined);
});

test('CLI choices stay scoped to its catalog identity when Desktop checks another catalog more recently', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-options-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const cli = path.join(dir, 'models_cache.json');
  const desktop = path.join(dir, 'models_cache.codex_work_desktop.json');
  const base = cache('test-cli', 'Test CLI', 'cli-identity', '2026-02-10T12:00:00Z');
  const newer = cache('test-next', 'Test Next', 'desktop-identity', '2026-02-11T12:00:00Z');
  await fs.writeFile(cli, JSON.stringify(base));
  await fs.writeFile(desktop, JSON.stringify(newer));
  const fromCli = await codexModels([], dir);
  assert.deepEqual(fromCli.models.map(o => o.label), ['Test CLI']);
  assert.equal(fromCli.updatedAt, Date.parse(base.fetched_at));
  assert.match(fromCli.source, /Codex CLI/);

  await fs.writeFile(desktop, JSON.stringify({...newer, identity: base.identity}));
  const refreshed = await codexModels([], dir);
  assert.deepEqual(refreshed.models.map(o => o.label), ['Test Next']);
  assert.equal(refreshed.updatedAt, Date.parse(newer.fetched_at));
});

test('Codex distinguishes an empty CLI catalog, an identified Desktop fallback, and no local catalog', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-options-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const cli = path.join(dir, 'models_cache.json');
  const desktop = path.join(dir, 'models_cache.codex_work_desktop.json');
  assert.deepEqual((await codexModels([], dir)).models, []);
  assert.deepEqual(await fs.readdir(dir), []);

  await fs.writeFile(desktop, JSON.stringify({models: [{slug: 'test-desktop', display_name: 'Desktop Test', visibility: 'list'}]}));
  await fs.writeFile(cli, '{incomplete');
  const fallback = await codexModels([], dir);
  assert.deepEqual(fallback.models.map(o => o.label), ['Desktop Test']);
  assert.match(fallback.source, /Codex Desktop/);
  assert.ok(fallback.updatedAt);

  await fs.writeFile(cli, JSON.stringify({models: [{slug: 'internal', visibility: 'hide'}]}));
  const empty = await codexModels([], dir);
  assert.deepEqual(empty.models, []);
  assert.match(empty.error ?? '', /no selectable models/);
});
