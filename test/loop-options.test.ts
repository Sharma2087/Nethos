// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '../src/core/types';
import { claudeSource, claudeTurn } from '../src/core/sources/claude';
import { codexSource, codexTurn } from '../src/core/sources/codex';
import { questionText } from '../src/core/coord/phase';

const ask = 'Which audit should I run?';
const options = [
  { label: 'Quick (Recommended)', description: 'Check only the updated files.' },
  { label: 'Complete', description: 'Check all local records.' },
];
const timestamp = '2026-01-09T10:11:12Z';
const start = {type:'event_msg', timestamp, payload:{type:'task_started'}};
function form(questions: unknown, name = 'request_user_input') {
  return {type:'response_item', timestamp, payload:{
    type:'function_call', name, call_id:'form', arguments:JSON.stringify({ questions }),
  }};
}
function claude(name:string, input:unknown) {
  return {type:'assistant', timestamp, message:{content:[
    {type:'text', text:'The records are ready.'},
    {type:'tool_use', id:'form', name, input},
  ]}};
}
const stop = {type:'system',subtype:'turn_duration'};

test('a Claude wrap-up keeps the exact label separate from the underlying action', () => {
  const turn=claudeTurn([claude('mcp__ccd_turn__wrap_up', {ask, actions:[
    {label:'Complete', action:'Inspect every local file.'},
    {label:'Quick', action:'Omit the audit.', description:'Save time.', recommended:true},
    {action:'Discuss the scope'},
  ]}),stop]);
  assert.deepEqual(turn.question, {
    text:ask, options:['Complete','Quick','Discuss the scope'], recommended:1,
    descriptions:['Inspect every local file.', 'Save time.\nOmit the audit.', ''],
  });
  assert.equal(turn.endedAt,Date.parse(timestamp));
  assert.equal(questionText(turn),ask);
});

test('pending native forms retain choices, but have no completed exchange', () => {
  const questions=[{question:ask,options}];
  for (const turn of [
    claudeTurn([claude('AskUserQuestion',{questions})]),
    codexTurn([start,form(questions)]),
  ]) {
    assert.equal(turn.open,true);
    assert.equal(turn.endedAt,undefined);
    assert.equal(turn.question,undefined);
    assert.deepEqual(turn.pending?.question, {
      text:ask, options:options.map(o=>o.label), descriptions:options.map(o=>o.description), recommended:0,
    });
  }
});

test('a stop hook cannot promote an unresolved native question or plan to a completed request', () => {
  const call = claude('AskUserQuestion', {questions:[{question:ask,options}]});
  const question = claudeTurn([call,stop]);
  assert.equal(question.pending?.question?.text,ask);
  assert.equal(question.open,true);
  assert.equal(question.endedAt,undefined);
  const plan = claudeTurn([claude('ExitPlanMode',{}),stop]);
  assert.equal(plan.pending?.plan,true);
  assert.equal(plan.open,true);
  const result = {type:'user',message:{content:[{type:'tool_result',tool_use_id:'form'}]}};
  assert.equal(claudeTurn([call,result,stop]).pending,undefined);
});

test('a partial list or multiple questions cannot turn into a single valid choice', () => {
  for (const questions of [
    [{question:ask, options}, {question:'Which folder?', options:[{label:'Docs'}]}],
    [{question:ask, options:[options[0],null]}],
    [{question:ask, options:[{label:'Ready',description:{}}, options[1]]}],
    [{question:ask, options:[options[0],{label:'Quick'}]}],
    [{question:ask, options:[options[0],{...options[1],recommended:true}]}],
  ]) assert.equal(codexTurn([start,form(questions)]).pending?.question?.incomplete,true);
  const multi=claudeTurn([claude('AskUserQuestion',{questions:[{question:ask,options,multiSelect:true}]})]);
  assert.equal(multi.pending?.question?.multiSelect,true);
});

test('a silent Codex task cannot refresh a question or an old pending call',()=>{
  const done={type:'event_msg', timestamp, payload:{type:'task_complete',last_agent_message:ask}};
  const silent={...done,payload:{type:'task_complete'}};
  const turn=codexTurn([start,done,start,silent]);
  assert.equal(turn.reply,undefined);
  assert.equal(turn.prior?.reply,ask);
  assert.equal(codexTurn([start,form([{question:ask,options}]),start]).pending,undefined);
});

test('a long tool record cannot silently remove the original instructions from the review',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nethos-menu-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const transcriptPath=join(dir,'local.jsonl');
  const rows=[{type:'user',message:{content:'Collect evidence.'}},
    {type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'Collect evidence.'}]}},
    {output:'x'.repeat(1048576)},claude('AskUserQuestion',{questions:[{question:ask,options}]}),start,form([{question:ask,options}])];
  writeFileSync(transcriptPath,rows.map(r=>JSON.stringify(r)).join('\n'));
  for(const source of [codexSource,claudeSource]){
    const turn=await source.turn!({transcriptPath} as Session);
    assert.equal(turn?.exchangeTruncated,true);
    assert.equal(turn?.lastAsk,undefined);
    assert.equal(turn?.pending?.question?.text,ask);
  }
});

test('Codex asynchronous, answered, and private forms never become a terminal choice', () => {
  const questions=[{question:ask,options}];
  const call=form(questions);
  const answered={type:'response_item', timestamp, payload:{type:'function_call_output',call_id:'form'}};
  const reply='Review complete.';
  const done={type:'event_msg', timestamp, payload:{type:'task_complete',last_agent_message:reply}};
  assert.equal(codexTurn([start,form(questions,'request_user_input_async')]).pending?.question,undefined);
  assert.equal(codexTurn([start,{...call,payload:{...call.payload,channel:'analysis'}}]).pending?.question,undefined);
  assert.equal(codexTurn([start,call,answered]).pending,undefined);
  const turn=codexTurn([start,call,answered,done]);
  assert.equal(turn.question,undefined);
  assert.equal(turn.reply,reply);
});
