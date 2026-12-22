// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelUsageRow } from '../src/core/agent/usage';
import { ModelUsage, UsageTable } from '../ui/src/views/ModelUsage';

const row: ModelUsageRow = {
  provider: 'claude-cli', model: 'haiku', purpose: 'Daily summary', calls: 2, failed: 0,
  inputTokens: 210, outputTokens: 51, tokenReports: 2, costUsd: 0, costReports: 2,
};
const render = (...rows: ModelUsageRow[]) => renderToStaticMarkup(createElement(UsageTable, {
  view: { month: '2026-12', months: ['2026-12'], rows },
}));

test('usage stays folded until opened and an empty month never looks like free calls', () => {
  const idle = renderToStaticMarkup(createElement(ModelUsage, {
    read: () => assert.fail('unexpected read'), clear: () => assert.fail('unexpected clear'),
  }));
  assert.doesNotMatch(idle, /<details[^>]* open|<table|<select|<button/);
  assert.match(render(), /role="status"/);
  assert.doesNotMatch(render(), /<table|\$0\.00/);
});

test('monthly totals combine providers and distinguish missing telemetry, reported zero and partial coverage', () => {
  const html = render(row, { ...row, provider: 'codex-cli', model: 'Default', purpose: 'Loop review',
    calls: 1, failed: 1, inputTokens: 0, outputTokens: 0, tokenReports: 0, costReports: 0 });
  const totals = html.slice(html.indexOf('<tfoot>'));
  assert.match(html, /Daily summary.*Claude CLI.*haiku/);
  assert.match(html, /Loop review.*Codex CLI.*Default/);
  assert.equal(html.match(/—/g)?.length, 3);
  assert.match(totals, /3<small.*1 failed/);
  assert.match(totals, /210.*51.*\$0\.00/);
  assert.equal(totals.match(/2 of 3 calls/g)?.length, 3);
  assert.match(render({ ...row, costUsd: 0.000001 }), /&lt;\$0\.0001/);
});
