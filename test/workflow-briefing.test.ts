// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyLoop, type LoopView } from '../src/core/loops/preview';
import { workflowBriefing } from '../ui/src/workflowBriefing';
import { previewEnd } from '../ui/src/previewWindow';

const thread = {id:'claude:demo',title:'Compatibility',tool:'claude',branch:'release/api',cwd:'/fictional/harbor',feature:'API'};
const policy = {...emptyLoop('harbor'), revision: 3, goal:'Release the API', preview:true, check:'Contract tests pass', threads:[thread],
  scopes:[{key:JSON.stringify(['feature','API']),label:'API',goal:'Keep old clients working'}, {key:JSON.stringify(['feature','UI']),label:'UI',goal:'Unrelated UI scope'}],
  references:[{id:'note:compat',source:'Meeting note',label:'Team decision',detail:'Retain the legacy envelope',revision:'v2',note:{version:2,createdAt:10,updatedAt:20}}],
  rules:[{question:'Can I switch defaults?',answer:'Private proposed reply'}]};
const row = {id:thread.id,title:thread.title,tool:thread.tool,state:'needs' as const,label:'Question for you',reason:'A decision is pending',observedAt:42,question:'Can I switch defaults?',candidate:'Private proposed reply'};
const view: LoopView = {policy,rows:[row],history:[]};
const project = {id:'harbor',name:'Harbor'};

test('a CLI briefing identifies the enrolled thread and limits the copied material to the displayed scope', () => {
  const text = workflowBriefing(project, view, thread.id)!;
  assert.match(text,/Claude Code · claude:demo/);
  assert.match(text,/Enrolled branch: release\/api/);
  assert.match(text,/Keep old clients working/);
  assert.match(text,/Can I switch defaults/);
  assert.match(text,/Last observed:/);
  assert.doesNotMatch(text,/Team decision|Retain the legacy|Unrelated UI scope|Private proposed reply/);
  assert.match(workflowBriefing(project,view,thread.id,true)!,/Team decision · v2\nRetain the legacy envelope/);
  assert.equal(workflowBriefing({id:'other',name:'Other'},view,thread.id),undefined);
  assert.equal(workflowBriefing(project,view,'codex:other'),undefined);
});

test('a paused briefing uses the saved setup without resurfacing questions or verified heads from an earlier run', () => {
  const paused = {...view,policy:{...policy,preview:false},window:{since:1,endedAt:50,changedThreads:[],finalRows:[row]}};
  const text = workflowBriefing(project,paused,thread.id)!;
  assert.match(text,/Workflow paused/);
  assert.doesNotMatch(text,/Open question|Observation:|Private proposed reply/);
  const beforeFirstRun = {...paused, window: undefined};
  assert.match(workflowBriefing(project,beforeFirstRun,thread.id)!,/Workflow off/);
});

test('the morning window ends at the next local 7:30, including across a month boundary', () => {
  const early = new Date(2026,0,31,7,29,59);
  const boundary = new Date(2026,0,31,7,30);
  assert.equal(previewEnd('morning',early),boundary.getTime());
  assert.equal(previewEnd('morning',boundary),new Date(2026,1,1,7,30).getTime());
  assert.equal(previewEnd('hour',early),early.getTime()+3_600_000);
  assert.equal(previewEnd('open',early),undefined);
});
