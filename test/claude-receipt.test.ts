// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { claudeReceipt, observedClaudeReceipt } from '../src/core/coord/claude-receipt';
import { claudeSource, readClaudeConversation } from '../src/core/sources/claude';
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

const pending = {at:since, digest};
const inbox = row('A message from another session. <cross-session-message>' + answer + '</cross-session-message>');
const stamp = (offset:number) => new Date(since + offset).toISOString();
const assistant = (offset:number, content:unknown[], stop_reason?:string|null) => ({
  type:'assistant', sessionId:nativeId, timestamp:stamp(offset), message:{role:'assistant', content, stop_reason},
});
const tool = (name:string, input:unknown = {}, id='call') => ({type:'tool_use', name, input, id});
const result = (offset:number, id='call') =>
  row([{type:'tool_result', tool_use_id:id, content:'hidden tool output'}], {timestamp:stamp(offset)});
const stop = (offset:number) => ({type:'system', subtype:'stop_hook_summary', sessionId:nativeId, timestamp:stamp(offset)});

test('only the scoped conversation renders a matched peer send and tracks public activity', async t => {
  const {session,write} = fixture(t);
  const read = () => readClaudeConversation(session,pending);
  write(inbox);
  assert.deepEqual(await claudeSource.messages!(session), []);
  assert.equal((await claudeSource.turn!(session))?.lastAsk, undefined);
  assert.deepEqual((await read())?.messages, [{who:'you',text:answer,at:since}]);
  assert.deepEqual((await read())?.progress, {state:'received', at:since});
  for (const [name,activity] of Object.entries({Read:'reading', Agent:'delegating', Grep:'filesearch',
    WebSearch:'search', Edit:'editing', Bash:'command', private_plugin_name:'tool'})) {
    const call = assistant(1,[tool(name,{command:'private command'})]);
    write(inbox,call,result(2,'unrelated'),assistant(3,[{type:'thinking',thinking:'private block'}]));
    const live = await read();
    assert.deepEqual(live?.progress,{state:'working',at:since+1,activity});
    assert.equal(live?.currentReply,false);
    assert.doesNotMatch(JSON.stringify(live), /private|hidden/);
    write(inbox,call,result(2));
    assert.deepEqual((await read())?.progress,{state:'working',at:since+2});
  }
});

test('receipt and live updates exclude unrelated, replayed, stale and future events', async t => {
  const {session,write,observed} = fixture(t);
  const future = new Date(Date.now()+60000).toISOString();
  write({...inbox,timestamp:future},assistant(1,[tool('Read')]));
  assert.equal(await observed(),false);
  const unrelated = await readClaudeConversation(session,pending);
  assert.equal(unrelated?.receiptAt,undefined);
  assert.equal(unrelated?.progress,undefined);
  assert.deepEqual(unrelated?.threadActivity,{state:'working',activity:'reading',at:since+1});
  const call = assistant(1,[tool('Bash')]);
  write(inbox, ...[{isReplay:true},{agentId:'other'},{sessionId:'other'},{sessionId:undefined},{isHistory:true},
    {isSidechain:true},{timestamp:stamp(-1)},{timestamp:future},{timestamp:'bad'}].map(patch => ({...call,...patch})),
    result(2), stop(3));
  assert.deepEqual((await readClaudeConversation(session,pending))?.progress,{state:'received',at:since});
  write(row(answer,{sessionId:undefined}), {...assistant(1,[{type:'text',text:'Older reply.'}]),timestamp:'invalid'});
  const legacy = await readClaudeConversation(session,pending);
  assert.deepEqual(legacy?.messages,[{who:'you',text:answer},{who:'thread',text:'Older reply.'}]);
  assert.equal(legacy?.currentReply,false);
  assert.equal(legacy?.receiptAt,undefined);
  assert.equal(legacy?.progress,undefined);
});

test('a verified send survives a rolling transcript without guessing from older or unrelated activity', async t => {
  const {session,write} = fixture(t);
  const verified = {...pending,receiptAt:since};
  const call = assistant(2,[tool('Read')]);
  const padding = 'x'.repeat(1024*1024);
  write(inbox,padding,call);
  assert.equal((await readClaudeConversation(session,pending))?.receiptAt,undefined);
  assert.deepEqual((await readClaudeConversation(session,verified))?.progress,{state:'working',activity:'reading',at:since+2});
  write(padding,assistant(-1,[tool('Edit')]),call);
  assert.equal((await readClaudeConversation(session,verified))?.progress,undefined);
  write(inbox,row('Separate request',{timestamp:stamp(1)}),call);
  assert.equal((await readClaudeConversation(session,verified))?.superseded,true);
  write(row('Separate request',{timestamp:stamp(1)}),assistant(2,[{type:'text',text:'Which tests?'}]));
  const other=await readClaudeConversation(session,pending);
  assert.equal(other?.superseded,true);
  assert.equal(other?.receiptAt,undefined);
  assert.equal(other?.progress?.state,'completed');
});

test('a genuine new response supersedes a desktop wrap-up without inventing a typed prompt', async t => {
  const {session,write} = fixture(t);
  const ask = assistant(-1,[tool('mcp__ccd_turn__wrap_up',{ask:'Which suite?'})]);
  const user = row('Run tests.',{timestamp:stamp(-2)});
  write(user,ask,inbox);
  assert.equal((await claudeSource.turn!(session))?.question?.text,'Which suite?');
  const reply = assistant(1,[{type:'text',text:'Running both suites.'}],null);
  write(user,ask,inbox,reply);
  const turn = await claudeSource.turn!(session);
  assert.equal(turn?.question,undefined);
  assert.equal(turn?.lastAsk,'Run tests.');
  assert.equal((await readClaudeConversation(session))?.structuredAt,undefined);
  assert.deepEqual((await readClaudeConversation(session,pending))?.progress,{state:'working',activity:'reply',at:since+1});
  write(user,ask,inbox,reply,stop(2));
  assert.deepEqual((await readClaudeConversation(session,pending))?.progress,{state:'completed',at:since+2});
  const next = assistant(3,[tool('mcp__ccd_turn__wrap_up',{ask:'Publish results?'})]);
  for (const records of [[user,ask,inbox,reply,next],[user,next]]) {
    write(...records,result(4),stop(5));
    const detail = await readClaudeConversation(session,pending);
    assert.equal(detail?.progress,undefined);
    assert.equal(detail?.structuredAt,since+3);
    assert.equal(detail?.structuredQuestion?.text,'Publish results?');
    assert.equal(detail?.nativePrompt,false);
  }
});

test('an outstanding Claude form survives a peer receipt, other tools and stop hooks until its result', async t => {
  const {session,write} = fixture(t);
  for (const name of ['AskUserQuestion','ExitPlanMode']) {
    const form = assistant(-1,[tool(name,{questions:[{question:'Which suite?'}]})]);
    const records = [form,inbox,assistant(1,[tool('Read',{},'other')]),result(2,'other'),stop(3)];
    write(...records);
    const detail = await readClaudeConversation(session,pending);
    assert.equal(detail?.nativePrompt,true);
    assert.equal(detail?.structuredAt,since-1);
    assert.equal(detail?.progress,undefined);
    assert.equal((await claudeSource.turn!(session))?.pending?.tool,name);
    write(...records,result(4));
    assert.deepEqual((await readClaudeConversation(session,pending))?.progress,{state:'working',at:since+4});
  }
});

test('terminal reply, failure and interruption cannot leave the conversation working', async t => {
  const {session,write} = fixture(t);
  const read = () => readClaudeConversation(session,pending);
  const call = assistant(1,[tool('Read')]);
  write(inbox,call,assistant(2,[{type:'text',text:'Want details?'}],'end_turn'),result(3));
  const completed = await read();
  assert.equal(completed?.currentReply,true);
  assert.deepEqual(completed?.progress,{state:'completed',at:since+2});
  write(inbox,call,{...assistant(2,[]),isApiErrorMessage:true},stop(3));
  assert.deepEqual((await read())?.progress,{state:'failed',at:since+2});
  write(inbox,call,row([{type:'text',text:'[Request interrupted by user for tool use]'}],{timestamp:stamp(2)}),stop(3));
  const interrupted = await read();
  assert.deepEqual(interrupted?.progress,{state:'interrupted',at:since+2});
  assert.deepEqual(interrupted?.messages,[{who:'you',text:answer,at:since}]);
});
