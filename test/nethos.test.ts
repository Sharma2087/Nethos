// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveProfile } from '../src/core/profile';
import { productEnv } from '../src/core/product-env';
import { parseRecipe } from '../src/core/widgets/recipe';
import { upgradePreferences } from '../ui/src/upgrade';

test('Nethos selects one profile without creating a second copy on upgrade', () => {
  const root = '/test/Library/Application Support';
  const fresh = root + '/Nethos/data';
  const old = root + '/CrossOver/data';
  const checkout = '/test/CrossOver/data';
  const files = new Set([old, checkout]);
  const resolve = (env = {}) => resolveProfile('/test', env, path => files.has(path));
  assert.equal(resolve().data, fresh);
  assert.equal(resolve().service, 'Nethos');
  files.add(old + '/settings.json');
  files.add(root + '/CrossOver/Local Storage');
  assert.equal(resolve().data, old);
  assert.equal(resolve().service, 'CrossOver');
  assert.equal(resolve().reuseDesktop, true);
  files.add(checkout + '/coord');
  files.add(checkout + '/memory/projects');
  assert.equal(resolve().data, checkout);
  files.add(fresh + '/settings.json');
  assert.equal(resolve().data, fresh);
  assert.equal(resolve().reuseDesktop, false);
  assert.equal(resolve({CROSSOVER_DATA:'/a'}).service, 'CrossOver');
  assert.equal(resolve({CROSSOVER_DATA:'/a', NETHOS_DATA:'/b'}).data, '/b');
  assert.equal(resolve({CROSSOVER_DATA:'/a', NETHOS_DATA:'/b'}).service, 'Nethos');
});

test('both prefixes respect disabled secrets and prefer explicit Nethos settings', () => {
  assert.equal(productEnv('NO_SECRETS', {NETHOS_NO_SECRETS:'0', CROSSOVER_NO_SECRETS:'1'}), '1');
  assert.equal(productEnv('NO_SECRETS', {NETHOS_NO_SECRETS:'1', CROSSOVER_NO_SECRETS:'0'}), '1');
  assert.equal(productEnv('CLAUDE_HOME', {CROSSOVER_CLAUDE_HOME:'a'}), 'a');
  assert.equal(productEnv('CLAUDE_HOME', {CROSSOVER_CLAUDE_HOME:'a', NETHOS_CLAUDE_HOME:'b'}), 'b');
});

test('old and new widget files yield the same validated Nethos recipe', () => {
  const json = readFileSync('docs/examples/waiting-vs-running.nethos-widget.json', 'utf8');
  const legacy = json.replace('nethos.widget', 'crossover.widget');
  assert.notEqual(legacy, json);
  assert.equal(parseRecipe(legacy, []).format, 'nethos.widget');
  assert.deepEqual(parseRecipe(legacy, []), parseRecipe(json, []));
  assert.throws(() => parseRecipe(JSON.stringify({...JSON.parse(legacy), unexpected: true}), []));
  assert.throws(() => parseRecipe(json.replace('nethos.widget','other.widget'), []));
});

test('a preference upgrade skips session data and respects later changes', () => {
  const values = new Map(Object.entries({
    'crossover-side': '1', 'crossover-token': 'ignored', 'crossover-appearance': 'old',
    'nethos-appearance': 'new', 'crossover-workflow-layout:harbor': 'layout',
  }));
  const store: Storage = {
    get length() { return values.size; },
    key: i => [...values.keys()][i] ?? null,
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: k => values.delete(k),
    clear: () => values.clear(),
  };
  upgradePreferences(store);
  assert.equal(values.get('nethos-side'), '1');
  assert.equal(values.get('nethos-workflow-layout:harbor'), 'layout');
  assert.equal(values.get('nethos-appearance'), 'new');
  assert.equal(values.has('nethos-token'), false);
  store.removeItem('nethos-side');
  upgradePreferences(store);
  assert.equal(values.has('nethos-side'), false);
});
