// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelPicker } from '../ui/src/ModelPicker';
import type { ToolModels } from '../src/core/models';

const codex: ToolModels = {
  tool: 'codex', efforts: ['low', 'high'], source: 'Fixture',
  models: [
    { id: 'wide', label: 'Wide', from: 'catalog', efforts: [], contextWindow: { maxTokens: 872_000, defaultTokens: 272_000 } },
    { id: 'compact', label: 'Compact', from: 'catalog', efforts: [], contextWindow: { maxTokens: 384_000 } },
  ],
};
const props = { showContext: true, catalog: codex, keep: { model: 'Provider default', effort: 'Default' }, model: 'wide', effort: '', onChange: () => {} };
function picker(settings: Partial<Parameters<typeof ModelPicker>[0]> = {}) {
  return renderToStaticMarkup(createElement(ModelPicker, { ...props, ...settings }));
}
function windowSelect(markup: string) {
  return markup.match(/class="model-pick-context">[\s\S]*?<\/label>/)?.[0] ?? '';
}

test('context windows are opt-in and sized to the chosen model', () => {
  const wide = windowSelect(picker());
  assert.match(wide, /value="" selected="">Provider default</);
  for (const size of [300, 400, 500, 872]) assert.match(wide, new RegExp(`value="${size}000">${size}K tokens`));
  assert.doesNotMatch(wide, /1M tokens/);
  const compact = windowSelect(picker({ model: 'compact' }));
  assert.match(compact, /384K tokens/);
  assert.doesNotMatch(compact, /400K|500K|872K/);
  assert.equal(windowSelect(picker({ showContext: false })), '');
});

test('unavailable and unknown context requests remain intelligible and recoverable', () => {
  const unresolved = windowSelect(picker({ model: '' }));
  assert.match(unresolved, /<select[^>]* disabled/);
  assert.match(unresolved, /Choose a model/);
  const changed = picker({ model: 'compact', contextWindow: 500_000 });
  assert.match(changed, /500K tokens \(unavailable\)/);
  assert.match(changed, /Choose a listed window or Provider default/);
  const empty = windowSelect(picker({ catalog: { ...codex, models: [] }, contextWindow: 500_000 }));
  assert.match(empty, /value="">Provider default</);
  assert.doesNotMatch(empty, /<select[^>]* disabled/);
  assert.match(picker({ catalog: undefined, error: 'Catalog unavailable', contextWindow: 500_000 }), /Use provider default window/);
});

test('Claude labels the auto-compaction threshold while preserving its exact model selection', () => {
  const id = 'claude-fixture-1[1m]';
  const catalog: ToolModels = {
    tool: 'claude', source: 'Fixture', efforts: [],
    models: [{ id, label: 'Fixture 1 · 1M context', from: 'account', efforts: [], contextWindow: { maxTokens: 1_000_000 } }],
  };
  const markup = picker({ catalog, model: id, contextWindow: 300_000 });
  assert.match(markup, /<option value="claude-fixture-1\[1m\]"[^>]* selected/);
  assert.match(windowSelect(markup), /Auto-compact window/);
  assert.match(windowSelect(markup), /value="300000" selected="">300K tokens/);
  assert.match(windowSelect(markup), /value="1000000">1M tokens/);
  assert.match(markup, /summarizes earlier messages/);
});
