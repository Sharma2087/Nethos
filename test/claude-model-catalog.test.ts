// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeCatalogOptions, claudeLabel } from '../src/core/models';
import type { Session } from '../src/core/types';

function thread(model: string, observedModel?: string): Session {
  return {
    id: 'claude:test', tool: 'claude', nativeId: 'test', kind: 'main', title: 'Sample',
    cwd: '/fictional', updatedAt: 1, model, meta: { observedModel },
  };
}

test('Claude choices use version evidence and preserve provenance, exact IDs and context variants', () => {
  const account = {
    additionalModelOptionsCache: [
      {value: 'claude-fable-5-1[1m]', label: 'Fable', description: 'The greatest model.'},
      {value: 'claude-fable-5-1[1m]'}, {value: 'opus'}, {value: 'claude-opus-latest'}, null,
    ],
    additionalModelCostsCache: {'claude-opus-99-1': {}},
  };
  const found = claudeCatalogOptions(account, [
    thread('opus', 'claude-opus-5-9'), thread('claude-opus-5-10'), thread('opus'),
    thread('claude-fable-5-1[1m]'), thread('fable', 'claude-fable-5-1[1m]'),
    {...thread('claude-test-3'), kind: 'automation'}, {...thread('claude-test-4'), tool: 'codex'},
  ]);
  assert.deepEqual(found.map(m => [m.id, m.label, m.from, m.threads]), [
    ['claude-fable-5-1[1m]', 'Fable 5.1 · 1M context', 'account', 2],
    ['claude-opus-5-10', 'Opus 5.10', 'threads', 1],
    ['claude-opus-5-9', 'Opus 5.9', 'threads', 1],
  ]);
  assert.doesNotMatch(JSON.stringify(found), /greatest|latest|99-1/);
});

test('without version evidence Claude defers to its default; dated releases keep their exact IDs', () => {
  for (const raw of [undefined, null, true, {additionalModelOptionsCache: 'invalid'}]) {
    assert.deepEqual(claudeCatalogOptions(raw, [thread('opus'), thread('claude-haiku-4-latest'), thread('claude-opus-4', '')]), []);
  }
  assert.equal(claudeLabel('claude-3-5-sonnet-20241022'), 'Sonnet 3.5');
  const snapshots = ['claude-3-5-sonnet-20241022', 'claude-3-5-sonnet-20240620'];
  assert.deepEqual(claudeCatalogOptions(undefined, snapshots.map(id => thread(id))).map(m => m.id), snapshots);
});
