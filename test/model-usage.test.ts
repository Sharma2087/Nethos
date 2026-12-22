// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { claudeReport, meterProvider, ModelUsageLedger } from '../src/core/agent/usage';
import type { AgentProvider, AskInput, ToolHost } from '../src/core/agent/types';

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(),'nethos-usage-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  let now = new Date(2026,11,31,23,59).getTime();
  return {dir,ledger:new ModelUsageLedger(dir,()=>now),next:()=>{ now += 60_000; }};
}
const attempt = {provider:'claude-cli',model:'haiku',purpose:'Daily summary',failed:false} as const;

test('usage aggregates locally by month, counts missing reports separately and clears just one month', t => {
  const {dir,ledger,next} = fixture(t);
  const usage = claudeReport({usage:{input_tokens:4,cache_read_input_tokens:12,cache_creation_input_tokens:1,output_tokens:3},total_cost_usd:0.02});
  ledger.record({...attempt,usage});
  ledger.record({...attempt,usage:claudeReport({total_cost_usd:0})});
  ledger.record({...attempt,failed:true,usage:{inputTokens:-1,outputTokens:4,costUsd:NaN}});
  ledger.record({...attempt,purpose:'Loop review'});
  assert.deepEqual(readdirSync(dir),['2026-12.json']);
  next();
  ledger.record({...attempt,provider:'codex-cli',model:'gpt-6',usage:{inputTokens:2,outputTokens:3}});
  assert.deepEqual(ledger.read().months,['2027-01','2026-12']);
  const previous = new ModelUsageLedger(dir).read('2026-12');
  assert.equal(previous.rows.length,2);
  assert.deepEqual(previous.rows[0],{...attempt,calls:3,failed:1,inputTokens:17,outputTokens:3,tokenReports:1,costUsd:0.02,costReports:2});
  for (const invalid of ['../settings','2026-13','2026-00','']) {
    assert.throws(()=>ledger.clear(invalid));
    assert.throws(()=>ledger.read(invalid));
  }
  const after = ledger.clear('2026-12');
  assert.deepEqual(after.months,['2027-01']);
  assert.equal(after.rows[0].costReports,0);
  assert.equal(ledger.read('2026-12').rows.length,0);
});

const input: AskInput = {purpose:'Thread Ask',system:'private instructions',context:'private context',history:[],
  question:'private question',cwd:'private path',model:'private text'};
const fake = (ask: AgentProvider['ask']): AgentProvider =>
  ({id:'anthropic-api',label:'Fake',description:'',available:async()=>({ok:true,detail:''}),ask});

test('one provider request counts once, preserving reported usage on late errors without saving any content', async t => {
  const {dir,ledger} = fixture(t);
  const invoke = (ask:AgentProvider['ask']) =>
    meterProvider(fake(ask),ledger).ask(input,()=>{},new AbortController().signal,{} as ToolHost);
  await invoke(async (i,emit)=>{
    i.reportUsage?.('claude-haiku',{inputTokens:1,outputTokens:2});
    emit({type:'text',text:'private reply'});
    emit({type:'done',usage:{inputTokens:4,outputTokens:5}});
    emit({type:'error',message:'private error'});
  });
  await assert.rejects(invoke(async i=>{
    i.reportUsage?.('claude-haiku',{inputTokens:2,outputTokens:1});
    throw Error('private message');
  }));
  await invoke(async (_i,emit)=>emit({type:'done'}));
  const [one,two] = ledger.read().rows;
  assert.deepEqual(one,{provider:'anthropic-api',purpose:'Thread Ask',model:'claude-haiku',calls:2,failed:2,
    inputTokens:6,outputTokens:6,tokenReports:2,costUsd:0,costReports:0});
  assert.equal(two.failed,0);
  assert.equal(two.tokenReports,0);
  assert.doesNotMatch(readFileSync(path.join(dir,'2026-12.json'),'utf8'),/private/);
});

test('monthly storage stays bounded and leaves unreadable files intact', t => {
  const {dir,ledger} = fixture(t);
  const file = path.join(dir,'2026-12.json');
  const rows = Array.from({length:255},(_,i)=>({...attempt,model:'model-'+i,calls:1,failed:0,inputTokens:0,
    outputTokens:0,tokenReports:0,costUsd:0,costReports:0}));
  writeFileSync(file,JSON.stringify(rows));
  ledger.record(attempt);
  ledger.record({...attempt,model:'other-id'});
  assert.equal(ledger.read().rows.length,256);
  assert.equal(ledger.read().rows.at(-1)?.calls,2);
  writeFileSync(file,'broken');
  ledger.record(attempt);
  assert.equal(readFileSync(file,'utf8'),'broken');
  assert.throws(()=>ledger.read());
});
