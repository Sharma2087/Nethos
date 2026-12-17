// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Reading } from '../src/core/loops/run-policy';
import type { RunLog, RunMember } from '../src/core/loops/run-types';
import { runSummaries, threadStatus } from '../src/core/loops/thread-status';
import { loopBranches, loopRecipients } from '../ui/src/threadLoop';

function member(id:string, project='p', branch='feature'):RunMember {
  return {id,project,branch,projectName:project,title:id,tool:'codex',phase:'working',identity:[id,project,branch].join('/')};
}
const first = member('one');
const second = member('two');
const third = member('three','other');
const candidates = [first,second,third,member('four','p','other'),member('five','p','')];
const reading:Reading = {member:first,cwd:'/fixture',input:'input',turn:'turn',options:[]};
const run:RunLog = {
  id:'run',started:10,until:100,state:'running',members:[first,third],events:[],reviews:0,sends:0,
  draft:{scope:'all',ids:['one','three'],goal:'Fix fixtures',mode:'auto',minutes:15,
    reviewer:'codex',rules:[{question:'Which fixture?',answer:'Use the old fixture.'}],share:false},
};

test('branch shortcuts freeze only the named project’s threads and do not broaden stale selections',()=>{
  const target = {thread:first.id,branch:first.branch};
  assert.deepEqual(loopRecipients(candidates,target),[first]);
  assert.deepEqual(loopRecipients(candidates,target,true),[first,second]);
  assert.deepEqual(loopRecipients(candidates,{thread:'missing',branch:'feature'},true),[]);
  assert.deepEqual(loopRecipients(candidates,{thread:'one',branch:'other'}),[]);
  assert.deepEqual(loopRecipients(candidates,{thread:'five'},true),[]);
  const groups = loopBranches(candidates);
  assert.equal(groups.length,3);
  assert.deepEqual(groups.find(g=>g.project==='p' && g.branch==='feature')?.members,[first,second]);
  assert.deepEqual(groups.filter(g=>g.project==='p').flatMap(g=>g.members.map(m=>m.id)).sort(),['four','one','two']);
});

test('project summaries show cross-project scope without sending questions, rules or event history',()=>{
  assert.deepEqual(runSummaries([run],'p',50,true),[{
    id:'run',started:10,until:100,state:'running',mode:'auto',goal:'Fix fixtures',projects:['p','other'],count:2,
  }]);
  assert.deepEqual(runSummaries([run],'not-included',50,true),[]);
  assert.equal(runSummaries([run],'p',101,true)[0].state,'expired');
  assert.equal(runSummaries([run],'p',51,false)[0].state,'paused');
});

test('a held decision flags the current thread without disclosing the question to the header',()=>{
  const held:RunLog={...run,events:[{id:'id',at:19,turn:'turn',thread:'one',kind:'owner',title:'Your decision',detail:'Private reason'}]};
  const current={...reading,member:{...first,phase:'asked'}};
  const state=threadStatus([held],'p','one',20,true,()=>[current]);
  assert.equal(state.state,'check');
  assert.match(state.reason!,/Activity/);
  assert.doesNotMatch(JSON.stringify(state),/Private reason/);
  assert.equal(threadStatus([held],'p','one',20,true,()=>[{...current,turn:'new'}]).state,'auto');
});

test('selected, project and global loops check exact frozen membership, even with matching branch names',()=>{
  const unexpected = ():Reading[]=>assert.fail('Inactive threads should not trigger a scan');
  for (const scope of ['selected','project','all'] as const) {
    const scoped = {...run,draft:{...run.draft,scope}};
    assert.deepEqual(threadStatus([scoped],'p','one',20,true,()=>[reading]),
      {state:'auto',run:'run',branch:'feature',until:100});
    assert.equal(threadStatus([scoped],'p','two',20,true,unexpected).state,'off');
    assert.equal(threadStatus([scoped],'other','one',20,true,unexpected).state,'off');
  }
  assert.equal(threadStatus([run],'p','one',100,true,unexpected).state,'expired');
  assert.equal(threadStatus([run],'p','one',20,false,unexpected).state,'paused');
  assert.equal(threadStatus([{...run,state:'paused'}],'p','one',20,true,unexpected).state,'paused');
});

test('monitor and suggestion modes are distinct from automatic answers and stale or held threads',()=>{
  for (const mode of ['observe','assist'] as const) {
    const scoped = {...run,draft:{...run.draft,mode}};
    assert.equal(threadStatus([scoped],'p','one',20,false,()=>[reading]).state,mode);
  }
  for (const rows of [[],[{...reading,member:{...first,identity:'changed'}}],[{...reading,issue:'stale'}],[{...reading,hold:'busy'}]]) {
    assert.equal(threadStatus([run],'p','one',20,true,()=>rows).state,'check');
  }
  for (const limit of [{reviews:12},{sends:6}]) {
    assert.equal(threadStatus([{...run,...limit}],'p','one',20,true,()=>[reading]).state,'limit');
  }
});
