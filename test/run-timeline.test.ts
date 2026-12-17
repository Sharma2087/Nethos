// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunEvent, RunLog, SavedRunRule } from '../src/core/loops/run-types';
import { runTimeline } from '../ui/src/runTimeline';
import { GoalExample, RunDecision, RunTimeline } from '../ui/src/views/RunTimeline';

const question = 'Which fixture should I reuse?';
const answer = 'Use the shared CSV fixture.';
function step(id:string,kind:RunEvent['kind'],patch:Partial<RunEvent>={}): RunEvent {
  return {id,kind,at:42,thread:'api',turn:'one',title:id,detail:'Observe the thread.',question,...patch};
}
const suggestion = {question:'Which fixture?',answer};
const decision = step('choice','owner',{answer,context:'The importer needs test data.',confidence:92,suggestion});
function render(events:RunEvent[], savedRules:SavedRunRule[] = [], view:'timeline'|'detail'='detail') {
  const run:RunLog = {
    id:'a', started:41, until:43, state:'running', events, reviews:1, sends:0,
    members:[{id:'api',project:'harbor',projectName:'Harbor',branch:'csv',tool:'codex',
      title:'Import invoices',phase:'asked',identity:'main'}],
    draft:{scope:'selected',ids:['api'],minutes:15,goal:'Add import tests',mode:'assist',
      rules:[],reviewer:'codex',share:false}
  };
  const fail = () => assert.fail('Rendering must not take action.');
  const props = {
    run, data:{candidates:run.members,runs:[run],sending:true,statuses:[],savedRules},
    openThread:fail, busy:false, change:fail,
  };
  return renderToStaticMarkup(view==='timeline' ? createElement(RunTimeline, props) :
    createElement(RunDecision, {history:props,row:runTimeline(run).rows[0],member:run.members[0],back:fail}));
}

test('one entry per turn in observation order preserves its evidence across concurrent threads',()=>{
  const events = [
    step('confirmed','confirmed',{answer,question:undefined}),
    step('queued','send',{answer}),
    step('choice','owner',{thread:'web'}),
    step('checked','review',{confidence:95,basis:'rule',ruleIndex:0}),
    step('start','watch',{thread:undefined,question:undefined}),
  ];
  const {rows,background}=runTimeline({events,state:'running'});
  assert.deepEqual(rows.map(row=>row.first.thread), ['api','web']);
  assert.deepEqual(rows[0].steps.map(s=>s.id),['checked','queued','confirmed']);
  assert.equal(rows[0].reviewed?.confidence,95);
  assert.equal(rows[0].confirmed,true);
  assert.equal(rows[0].question,question);
  assert.equal(rows[0].needs,false);
  assert.equal(rows[1].needs,true);
  assert.equal(background[0].id,'start');
  assert.equal(events[0].id,'confirmed');
});

test('repeated wording and legacy events without turn identifiers stay separate',()=>{
  const {rows}=runTimeline({events:[step('a','owner'),step('b','owner',{turn:'two'}),
    step('c','owner',{turn:undefined}), step('d','owner',{turn:undefined})],state:'paused'});
  assert.equal(rows.length,4);
});

test('a slow transport acknowledgement cannot override the transcript',()=>{
  const {rows}=runTimeline({state:'expired',events:[step('Queued in Codex','send'),step('visible','confirmed',{answer})]});
  assert.equal(rows[0].label,'Reply confirmed');
  assert.equal(rows[0].needs,false);
});

test('a delayed delivery error stays in history after the transcript confirms the reply',()=>{
  const events = [
    step('Delivery unconfirmed','error',{answer,detail:'Check before sending again.'}),
    step('visible','confirmed',{answer,detail:'The transcript contains the matching message.'}),
  ];
  const [main,audit] = render(events).split('<details class="rlt-audit">');
  assert.match(main,/Reply in thread/);
  assert.match(main,/The transcript contains the matching message/);
  assert.doesNotMatch(main,/Check before sending again/);
  assert.match(audit,/Check before sending again/);
});

test('pending and unconfirmed deliveries cannot become reply rules',()=>{
  const review = step('Reply reserved','review',{answer,ruleIndex:0,basis:'rule'});
  for (const events of [[review],[step('Turn requested','send',{answer}),review],
      [step('Delivery unconfirmed','error',{answer}),review]]) {
    const html = render(events);
    assert.match(html,/Open thread/);
    assert.doesNotMatch(html,/Copy reply|Add rule|Refine rule|Reply in thread/);
  }
  assert.match(render([step('visible','confirmed',{answer}),review]),/Add rule/);
});

test('a queued message is never a confirmed answer and expired reviews cannot look active',()=>{
  const events=[step('Queued in Codex','send'),step('Checking','review',{turn:'another'})];
  assert.equal(runTimeline({events,state:'running'}).rows[1].label,'Queued in Codex');
  const {rows}=runTimeline({events,state:'expired'});
  assert.equal(rows[1].label,'Delivery unconfirmed');
  assert.equal(rows[1].needs,true);
  assert.equal(rows[1].confirmed,false);
  assert.equal(rows[0].label,'Check thread');
  assert.equal(rows[0].needs,true);
});

test('draft, rationale and opt-in saving appear in one place without activating a loop',()=>{
  const list=render([decision,step('check','review')],[],'timeline');
  for (const text of ['1 question','Needs you (1)','Draft ready',question,'rlt-open']) assert.ok(list.includes(text),text);
  assert.doesNotMatch(list,/The importer needs test data|Copy reply|Add rule/);
  const html=render([decision,step('check','review')]);
  for(const text of ['Back to activity','Draft ready',answer,'92% reviewer confidence',
    'The importer needs test data.','Open thread','Copy reply','Add rule','Dismiss suggestion']) assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/Reply confirmed|Save rule|<form/);
  const closed=render([{...decision,resolved:true}]);
  assert.match(closed,/No longer waiting/);
  assert.doesNotMatch(closed,/Needs you|Copy reply/);
});

test('the transcript confirms the goal choice while history keeps the original recommendation and reasons',()=>{
  const events=[
    step('visible','confirmed',{answer}),
    step('sent','send',{answer}),
    step('choice','review',{basis:'goal',confidence:92,answer,detail:'The shared data covers all formats.',
      decision:{options:['Create minimal data',answer],descriptions:['One format only','Includes legacy imports'],
        selected:1,recommended:0,reviewer:'claude',verification:'The existing fixture satisfies both constraints.',
        goalQuote:'Cover every supported format.',outcome:'verified'}}),
  ];
  const list=render(events,[],'timeline');
  assert.equal(list.match(/rlt-open/g)?.length,1);
  assert.match(list,/Reply confirmed.*Goal.*Import invoices/);
  assert.doesNotMatch(list,/Includes legacy imports|Cover every supported format/);
  const html=render(events);
  for (const label of ['Reply in thread','Option 2',answer,'Includes legacy imports','The shared data covers all formats.',
    'Cover every supported format.','Claude recheck','The existing fixture satisfies both constraints.',
    'Other options','Create minimal data','Recommended by the thread','Open thread','Add rule'])
    assert.ok(html.includes(label),label);
  assert.doesNotMatch(html,/Copy reply|Rule saved/);
});

test('the goal example explains a choice without suggesting a live delivery or action',()=>{
  const example=renderToStaticMarkup(createElement(GoalExample,{reviewer:'codex',back:()=>{}}));
  for (const label of ['Example','Both reviews agree','Option 2','Save the full local audit report',
    'Keep local evidence of every retry','Recommended by the thread']) assert.ok(example.includes(label),label);
  assert.doesNotMatch(example,/Check thread|Copy reply|Open thread|Add rule|Reply in thread|Review history/);
});

test('withheld option proposals are never shown as decisions, copyable replies or saved learning',()=>{
  for (const outcome of ['pending','held'] as const) {
    const events = [step('check',outcome==='held'?'owner':'review',{answer:'Uncleared draft',basis:'goal',suggestion,
      decision:{options:['Reuse a fixture','Ask the owner'],selected:0,reviewer:'codex',outcome}})];
    const html=render(events);
    assert.doesNotMatch(html,/Uncleared draft|Reply confirmed|Draft ready|Option 1|Copy reply|Add rule/);
    assert.match(html,/Options offered/);
    assert.match(html,/Open thread/);
    if (outcome==='held') assert.match(html,/Needs you.*Proposed only · No reply sent/);
    else assert.doesNotMatch(html,/Proposed only/);
  }
});

test('only a rule in the source project can be refined or shown as saved',()=>{
  const rule={...suggestion,id:'rule1',project:'harbor',updatedAt:3};
  assert.match(render([decision],[rule]),/Rule saved for Harbor/);
  assert.match(render([decision],[{...rule,answer:'Use test data.'}]),/Refine rule/);
  const sameRule=render([decision],[{...rule,question:'WHICH   fixture?'}]);
  assert.match(sameRule,/Refine rule/);
  assert.doesNotMatch(sameRule,/Add rule/);
  const other=render([decision],[{...rule,project:'elsewhere'}]);
  assert.match(other,/Add rule/);
  assert.doesNotMatch(other,/Refine rule|Rule saved/);
});
