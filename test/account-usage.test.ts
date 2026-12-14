// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeUsage, codexUsage, usageReader, type AccountUsage } from '../src/core/account-usage';
import { allowanceView } from '../ui/src/accountAllowance';

const now = Date.UTC(2026, 11, 11);
const until = now + 3_600_000;
const weekly = { usedPercent: 27, windowDurationMins: 10080, resetsAt: until / 1000 };
const five = { usedPercent: 100, windowDurationMins: 300, resetsAt: until / 1000 };
const snapshot = { oauthAccount: { accountUuid: 'example', emailAddress: 'private' }, cachedUsageUtilization: {
  accountUuid: 'example', fetchedAtMs: now, utilization: { seven_day: { utilization: 18, resets_at: new Date(until).toISOString() },
    limits: [{ kind: 'weekly_scoped', group: 'weekly', scope: { model: { display_name: 'Example' } }, percent: 7, resets_at: new Date(until).toISOString() }] } } };

test('Claude uses the provider timestamp and matching account, exposing only normalized windows', () => {
  const parsed = claudeUsage(snapshot, now);
  assert.deepEqual(parsed, { observedAt: now, windows: [
    { label: 'Weekly', weekly: true, remaining: 82, resetsAt: until },
    { label: 'Example weekly', weekly: false, remaining: 93, resetsAt: until },
  ] });
  assert.deepEqual(claudeUsage({...snapshot,oauthAccount:{accountUuid:'other'}}, now),{windows:[]});
  assert.deepEqual(claudeUsage(snapshot, now-1),{windows:[]});
  assert.deepEqual(claudeUsage({}, now),{windows:[]});
});

test('Codex identifies its weekly window in either slot and preserves an exhausted short window', () => {
  for (const pair of [[five,weekly],[weekly,five]]) {
    const result = codexUsage({rateLimitsByLimitId:{codex:{primary:pair[0],secondary:pair[1]}},rateLimits:{limitId:'different'}},now);
    assert.equal(allowanceView(result, now).summary, 'Weekly · 73% left');
    assert.equal(result.windows.find(w=>w.label==='5 hours')?.remaining,0);
  }
  assert.equal(codexUsage({rateLimits:{primary:weekly}},now).windows[0].remaining,73);
  assert.equal(codexUsage({rateLimitsByLimitId:{other:{primary:weekly}},rateLimits:{primary:weekly}},now).windows.length,0);
  assert.equal(codexUsage({rateLimits:{limitId:'other',primary:weekly}},now).windows.length,0);
  for (const change of [{usedPercent:null},{windowDurationMins:undefined},{resetsAt:'tomorrow'},{usedPercent:-1}]) {
    assert.equal(codexUsage({rateLimits:{primary:{...weekly,...change}}},now).windows.length,0);
  }
});

test('old readings say last known, expired windows disappear and missing data never implies a full allowance', () => {
  const data=claudeUsage(snapshot,now);
  assert.match(allowanceView(data,now+600_000).summary,/Last known/);
  assert.deepEqual(allowanceView(data,until).windows,[]);
  const noReset=codexUsage({rateLimits:{primary:{...five,resetsAt:null}}},now);
  assert.equal(allowanceView(noReset,now).summary,'5 hours · 0% left');
  assert.equal(allowanceView(noReset,now+600_000).summary,'Usage unavailable');
  assert.equal(allowanceView(undefined,now).current,undefined);
});

test('concurrent views share a read, provider failures and refreshes remain independent', async () => {
  let clock=now;
  let calls=0;
  let fail=false;
  const read=usageReader(async (tool):Promise<AccountUsage> => {
    ++calls;
    if (tool==='codex' || fail) throw Error('private provider response');
    return claudeUsage(snapshot,clock);
  },()=>clock);
  const [a,b,c]=await Promise.all([read('claude'),read('claude',true),read('codex')]);
  assert.equal(a,b);
  assert.deepEqual(c,{windows:[]});
  assert.equal(calls,2);
  await read('claude',true);
  assert.equal(calls,2);
  clock+=5001;
  fail=true;
  assert.deepEqual(await read('claude',true),{windows:[]});
  assert.equal(calls,3);
});
