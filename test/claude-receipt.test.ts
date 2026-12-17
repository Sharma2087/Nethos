// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { claudeReceipt, observedClaudeReceipt } from '../src/core/coord/claude-receipt';
import type { Session } from '../src/core/types';

const nativeId = 'aaaaaaaa-bbbb-4444-8888-111111111111';
const since = Date.parse('2026-12-16T15:00:00.000Z');
const answer = 'Keep the cache.\nRun both suites.';
const digest = claudeReceipt(answer);
const row = (content: unknown, patch: Record<string, unknown> = {}) => ({
  type: 'user', sessionId: nativeId, timestamp: new Date(since).toISOString(),
  message: { role: 'user', content }, ...patch,
});

function fixture(t: TestContext) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'claude-receipt-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const transcriptPath = path.join(cwd, nativeId + '.jsonl');
  const session: Session = { tool:'claude', kind:'main', id:'claude:' + nativeId, nativeId,
    title:'Cache review', updatedAt:since, cwd, transcriptPath };
  const write = (...records: unknown[]) => writeFileSync(transcriptPath,
    records.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n') + '\n');
  const observed = (overrides: Partial<Session> = {}) => observedClaudeReceipt({...session,...overrides}, since, digest);
  return { write, observed, session };
}

test('an exact new prompt or one Claude inbox envelope confirms the message', async t => {
  const { write, observed } = fixture(t);
  assert.equal(claudeReceipt('  abc\n'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const wrapped = '<cross-session-message from="Nethos">\n' + answer + '\n</cross-session-message>';
  for (const record of [
    row('  ' + answer + '\n'),
    row(answer, { isMeta:true }),
    row(answer.split('\n').map(text => ({type:'text',text}))),
    row(wrapped),
    row('Another Claude session sent a message:\n' + wrapped, { isMeta:true }),
    row([{type:'text', text:'A message from another session. ' + wrapped}], { isMeta:true }),
    row('This came from another Claude session — not typed by your user, but very likely working on their behalf.\n' + wrapped),
  ]) {
    write(record, row('A newer prompt'));
    assert.equal(await observed(),true);
  }
});

test('history, other sessions, assistant and tool copies never confirm a send', async t => {
  const { write, observed, session } = fixture(t);
  write(row(answer));
  for (const patch of [{tool:'codex'}, {kind:'side'}, {kind:'automation'}, {id:'claude:other'},
    {id:'claude:other',nativeId:'other'}, {transcriptPath:undefined}] as Partial<Session>[])
    assert.equal(await observed(patch),false);
  assert.equal(await observedClaudeReceipt(session, NaN, digest),false);
  write(...[
    {sessionId:'other'}, {sessionId:undefined}, {type:'assistant'}, {message:{role:'assistant',content:answer}},
    {isHistory:true}, {isReplay:true}, {isCompactSummary:true}, {isSidechain:true}, {agentId:'worker'},
    {timestamp:new Date(since - 1).toISOString()}, {timestamp:'2026-12-32T10:00:00Z'}, {timestamp:'invalid'},
  ].map(patch => row(answer, patch)), row([{type:'text',text:answer},{type:'tool_result',content:answer}]));
  assert.equal(await observed(),false);
});

test('embedded, partial, combined and oversized messages are not receipts', async t => {
  const { write, observed, session } = fixture(t);
  const wrapped = '<cross-session-message>' + answer + '</cross-session-message>';
  write(...['Quoted: ' + wrapped, wrapped + ' copied', wrapped + wrapped,
    '<cross-session-message>' + wrapped + '</cross-session-message>',
    '<cross-session-message>' + answer, '<cross-session-message ???>' + answer + '</cross-session-message>',
    answer + ' please', answer.toLowerCase(), answer + '\0'].map(text => row(text, {isMeta:true})));
  assert.equal(await observed(),false);
  const huge = 'a'.repeat(32 * 1024 + 1);
  write(row(huge));
  assert.equal(await observedClaudeReceipt(session,since,claudeReceipt(huge)),false);
});

test('only a bounded readable tail can confirm a message', async t => {
  const { write, observed } = fixture(t);
  assert.equal(await observed(),false);
  write(row(answer), 'x'.repeat(600 * 1024), '{"type":"user"');
  assert.equal(await observed(),false);
  write('x'.repeat(600 * 1024), row(answer), 'partial record');
  assert.equal(await observed(),true);
});
