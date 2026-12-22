// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefHighlights } from '../src/core/brief-highlights';
import { briefFacts, type BriefFactsInput } from '../src/core/brief-facts';
import type { RunEvent, RunLog } from '../src/core/loops/run-types';
import type { LandingView } from '../src/core/landing/store';
import type { WorkView } from '../src/core/work';

const input: BriefFactsInput = {
  project: { id: 'p', baseBranch: 'main' } as BriefFactsInput['project'],
  from: 10, until: 20, runs: [], events: [],
  threads: [{
    id: 'one', tool: 'codex', title: 'Importer', branch: 'import', cwd: '/example', live: false,
    phase: 'finished', since: 2, updatedAt: 4, waitsOn: [], send: { ok: false, why: '' },
  }],
};

test('uses only the selected target history and excludes a later merge at the upper boundary', () => {
  const entries = [9, 10, 20].map(at => ({ at, request: at, sha: '12345678', subject: 'Merge branch', source: 'red' }));
  const history = { kind: 'gitlab' as const, ref: 'origin/main', remote: 'origin', entries };
  const events = [{ kind: 'merged' as const, text: 'Also observed by the coordinator', at: 14 }];
  const facts = briefFacts({ ...input, history, events });
  assert.equal(facts.length, 1);
  assert.match(facts[0].title, /!10\b/);
  assert.match(facts[0].detail!, /origin\/main/);
  assert.deepEqual(briefFacts({ ...input, history: { ...history, ref: 'origin/release' }, events }), []);
  assert.deepEqual(briefFacts({ ...input, history: { ...history, issue: 'incomplete' }, events }), []);
  const [local] = briefFacts({ ...input, history: { kind: 'merges', ref: 'main', entries } });
  assert.match(local.detail!, /local/i);
  assert.doesNotMatch(local.title, /!10/);
});

test('folds transitions by thread, links the conversation and omits raw exchanges and stale prompts', () => {
  const events: BriefFactsInput['events'] = [
    { kind: 'finished', at: 20, text: '', threadId: 'one' },
    { kind: 'asked', at: 12, text: 'private question', threadId: 'one' },
    { kind: 'answered', at: 13, text: 'private answer', threadId: 'one' },
    { kind: 'resumed', at: 13, text: '', threadId: 'one' },
    { kind: 'approval', at: 18, text: '', threadId: 'one', tool: 'claude' },
  ];
  const facts = briefFacts({ ...input, events });
  assert.equal(facts.length, 1);
  assert.equal(facts[0].at, 13);
  assert.equal(facts[0].thread, 'one');
  assert.match(facts[0].detail!, /resumed/i);
  assert.doesNotMatch(JSON.stringify(facts), /private|waiting/i);
  const threads = [{ ...input.threads[0], replyAt: 15, reply: 'private transcript' }];
  const [reply] = briefFacts({ ...input, threads });
  assert.equal(reply.at, 15);
  assert.doesNotMatch(JSON.stringify(reply), /private/);
});

function step(kind: RunEvent['kind'], at: number, turn: string, patch: Partial<RunEvent> = {}): RunEvent {
  return { id: kind + at, thread: 'one', turn, kind, at, title: kind, question: 'private', detail: 'private', ...patch };
}

test('separates loop turns and projects, and reports delivery only when confirmed', () => {
  const runs = [{
    members: [{ id: 'one', project: 'p', title: 'Importer', tool: 'codex' }, { id: 'two', project: 'q' }],
    events: [
      step('confirmed', 20, 'b'),
      step('owner', 19, 'a', { thread: 'two' }),
      step('owner', 18, 'c'),
      step('send', 16, 'b'),
      step('send', 14, 'a'),
      step('confirmed', 13, 'a'),
      step('review', 9, 'a', { basis: 'rule', ruleIndex: 1 }),
    ],
  } as unknown as RunLog];
  const events = [{ at: 13, kind: 'answered' as const, threadId: 'one', text: 'private' }];
  const facts = briefFacts({ ...input, events, runs });
  assert.deepEqual(facts.map(f => f.at), [18, 16, 13]);
  assert.match(facts[0].title, /decision/i);
  assert.match(facts[1].title, /requested/i);
  assert.match(facts[2].title, /confirmed/i);
  assert.match(facts[2].detail!, /Rule 2/);
  assert.doesNotMatch(JSON.stringify(facts), /resumed|unblocked|private/i);
  const activity = briefFacts({ ...input, runs, events: [
    ...events, { kind: 'resumed', at: 12, text: '', threadId: 'one' },
  ] }).find(f => f.kind === 'thread');
  assert.equal(activity?.at, 12);
  assert.match(activity?.detail!, /resumed/i);
});

test('distinguishes an observed merge order conflict from a merge and skips stale snapshots', () => {
  const rows = ['clean', 'conflict'].map((state, i) => ({ branch: 'feature-' + i, rehearsal: { state } }));
  const landing = { observed: { at: 15, base: 'main', rows } } as unknown as LandingView;
  const [plan] = briefFacts({ ...input, landing });
  assert.equal(plan.kind, 'plan');
  assert.equal(plan.branch, 'feature-1');
  assert.match(plan.detail!, /feature-0.*feature-1/);
  assert.deepEqual(briefFacts({ ...input, landing: { ...landing, error: 'source changed' } }), []);
  assert.deepEqual(briefFacts({ ...input, landing, from: 16 }), []);
});

test('counts dated tickets once across features and suppresses incomplete progress', () => {
  const tickets = [11, 20].map(doneAt => ({ id: 'ABC-' + doneAt, status: 'done', doneAt }));
  const features = ['f', 'g'].map(id => ({ id, tracker: 'jira', hasStatus: true, tickets }));
  const work = { features, progress: { all: [], planned: [] } } as unknown as WorkView;
  const [progress] = briefFacts({ ...input, work });
  assert.equal(progress.at, 11);
  assert.equal(progress.detail, 'ABC-11');
  work.progress.incomplete = {};
  assert.deepEqual(briefFacts({ ...input, work }), []);
});

test('Activity keeps legacy branch evidence until a newer observation supersedes it',()=>{
  const events:BriefFactsInput['events']=[{at:12,kind:'finished',tool:'codex',threadId:'one',text:'',branch:'old'}];
  const thread={...input.threads[0],reportedBranch:'import',checkoutBranch:'main'};
  const [past]=briefFacts({...input,events,threads:[thread]});
  assert.deepEqual([past.branch,past.reportedBranch,past.checkoutBranch],['old',undefined,undefined]);
  const [reply]=briefFacts({...input,events,threads:[{...thread,replyAt:15}]});
  assert.deepEqual([reply.branch,reply.reportedBranch,reply.checkoutBranch],['import','import','main']);
});

test('an event on a merged branch keeps its exact link only for a matching readable session',()=>{
  const events:BriefFactsInput['events'] = [{at:13,kind:'finished',tool:'codex',threadId:'one',text:'private transcript'}];
  const session = {id:'one',tool:'codex',title:'Importer',kind:'main',updatedAt:13,projectId:'p'} as const;
  const evidence = {...input,events,threads:[]};
  assert.equal(briefFacts({...evidence,sessions:[session]})[0]?.thread,'one');
  assert.deepEqual(briefFacts({...evidence,sessions:[{...session,projectId:'other'}]}),[]);
  assert.deepEqual(briefFacts({...evidence,sessions:[{...session,closed:true}]}),[]);
});

test('interruption on first scan uses its observed time and stale working state adds no activity',()=>{
  const t=input.threads[0];
  const [stop]=briefFacts({...input,threads:[{...t,phase:'stopped',since:11}]});
  assert.equal(stop.at,11);
  assert.match(stop.detail!,/stopped/i);
  const status={strength:'stale'} as typeof t.status;
  assert.deepEqual(briefFacts({...input,threads:[{...t,phase:'working',updatedAt:15,status}]}),[]);
});

test('local highlights link a real question, merge and qualified agent report without exposing other turns',()=>{
  const evidence:BriefFactsInput = {...input,threads:[
    {...input.threads[0],phase:'asked',since:14,question:{text:'Keep the old error format?',options:[]}},
    {...input.threads[0],id:'two',title:'Retry tests',replyAt:17,reply:'Unit tests passed. Staging still pending.'},
    {...input.threads[0],id:'old',replyAt:7,reply:'Old report'},
  ],events:[{kind:'asked',threadId:'one',at:15,text:''},{kind:'finished',threadId:'old',at:15,text:''}],
    history:{kind:'gitlab',ref:'main',entries:[{sha:'12345678',at:16,request:14,source:'billing',subject:'Merge'}]}};
  const facts=briefFacts(evidence);
  const summary=briefHighlights(facts,evidence,10,20,20);
  assert.equal(summary.rows.length,3);
  assert.equal(summary.excerpts.length,2);
  assert.equal(facts[summary.rows[0].index].thread,'one');
  assert.equal(facts[summary.rows[0].index].observed,true);
  assert.match(summary.rows[0].text,/error format/);
  assert.match(summary.rows[1].text,/!14/);
  assert.match(summary.rows[2].text,/Staging still pending/);
  assert.doesNotMatch(JSON.stringify(summary),/Old report/);
  evidence.threads[0].requestClosed=true;
  evidence.threads[1].lastAskAt=18;
  assert.equal(briefHighlights(facts,evidence,10,20,20).excerpts.length,0);
});

test('possible questions keep their thread but never supply a decision or a question excerpt',()=>{
  const reply='Should we keep the old schema?';
  const thread={...input.threads[0],phase:'asked' as const,since:13,replyAt:13,reply};
  const event={kind:'possible' as const,threadId:thread.id,at:14,text:reply};
  for (const events of [[],[event]]) {
    const evidence={...input,threads:[thread],events};
    const facts=briefFacts(evidence);
    assert.deepEqual(facts.map(f=>[f.thread,f.detail]),[[thread.id,'Possible question']]);
    const summary=briefHighlights(facts,evidence,10,20,20);
    assert.deepEqual(summary.excerpts,[]);
    assert.deepEqual(summary.rows.map(h=>[h.index,h.label]),[[0,'Activity']]);
    assert.ok(!JSON.stringify(summary).includes(reply));
  }
  const question={text:reply,options:[]};
  const confirmed=briefFacts({...input,threads:[{...thread,question}]});
  assert.equal(confirmed[0].detail,'Asked a question');
  const later={...input,events:[event],threads:[{...thread,question,since:17}]};
  assert.equal(briefHighlights(briefFacts(later),later,10,20,20).rows[0].label,'Activity');
});

test('an open decision becomes historical when answered, and a long update never promotes an earlier failure after recovery',()=>{
  const question='Should we preserve legacy IDs?';
  const evidence:BriefFactsInput={...input,events:[{kind:'asked',threadId:'one',at:16,text:'“Importer” asked: '+question}],
    threads:[
      {...input.threads[0],phase:'asked',since:15,question:{text:question,options:[]}},
      {...input.threads[0],id:'two',tool:'claude',replyAt:17,
        reply:'Yes, I agree. Jobs time out when the runner is shared. '+'The logs contain repeated entries. '.repeat(8)},
    ]};
  const recap=()=>briefHighlights(briefFacts(evidence),evidence,10,20,20);
  const first=recap();
  assert.match(first.rows[0].text,/^Decide .*legacy IDs/);
  assert.equal(first.rows[0].pending,true);
  assert.match(first.rows[1].text,/runner is shared/);
  assert.doesNotMatch(JSON.stringify(first.rows),/agree|logs contain|Should we/);
  assert.ok(first.excerpts.every(e=>e.text.length<=220));
  evidence.threads[0].requestClosed=true;
  evidence.threads[1].reply+='The retry passed.';
  const second=recap();
  assert.match(second.rows[0].text,/asked .*legacy IDs/);
  assert.equal(second.rows[0].pending,undefined);
  assert.doesNotMatch(JSON.stringify(second.rows),/Decide|time out|retry passed/);
});

test('a live approval and older reported issues survive the cutoff without reordering facts or excerpts',()=>{
  const base=input.threads[0];
  const evidence:BriefFactsInput={...input,threads:[
    ...['Checks passed.','Build passed.','Tests passed.','The staging deployment failed.'].map((reply,i)=>
      ({...base,id:String(i),replyAt:19-i,reply})),
    {...base,id:'release',tool:'claude',replyAt:15,reply:'Release is blocked by a missing signing key.'},
    {...base,phase:'approval',since:14,waiting:'a plan to accept'},
  ],events:[{kind:'approval',threadId:base.id,at:14,text:''}]};
  const facts=briefFacts(evidence);
  const {rows,excerpts}=briefHighlights(facts,evidence,10,20,20);
  assert.deepEqual(rows.map(h=>facts[h.index].thread),[base.id,'3','release']);
  assert.equal(rows[0].pending,true);
  assert.deepEqual(rows.slice(1).map(h=>h.reportedBy),['Codex','Claude']);
  assert.deepEqual(excerpts.map(h=>h.index),[0,1,2,3,4,5]);
  assert.deepEqual(facts.map(f=>f.at),[19,18,17,16,15,14]);
});

test('only a current, unqualified problem outranks a more recent success',()=>{
  const report={...input.threads[0],replyAt:12,reply:''};
  const evidence={...input,threads:[report,{...report,id:'other',replyAt:17,reply:'All checks passed.'}]};
  const first=()=>{
    const facts=briefFacts(evidence);
    const {rows}=briefHighlights(facts,evidence,10,20,20);
    return facts[rows[0].index].thread;
  };
  for(const text of ['Tests passed, but staging deployment failed.','CI timed out.','Release is still blocked.','Blocker: missing signing key.',
    'Staging tests failed. Local tests passed.','Tests failed in staging. Tests passed locally.','Integration tests failed. Unit tests passed.',
    'CI tests failed in staging. CI tests passed locally.','Staging tests failed. Local tests failed. Retry passed.',
    'Deployment failed. Unit tests passed.','CI is failing. The issue is not resolved.','Release is blocked until tests pass.']){
    report.reply=text;
    assert.equal(first(),report.id,text);
  }
  for(const text of ['No tests failed.','0 tests failed.','If CI failed, retry the build.','Release is no longer blocked.',
    'The staging tests failed. Staging tests passed on retry.','Staging tests failed. The retry passed.',
    'Tests failed in staging. Staging tests passed.',
    'CI hasn’t failed.',"Release isn't blocked.",'Blocker: none.','Tests failed, then passed on retry.','The build was blocked. The issue is resolved.',
    'Staging still pending.','Deployment is blocked. '+'The log is available. '.repeat(10)+'Deployment is now unblocked.']){
    report.reply=text;
    assert.equal(first(),'other',text);
  }
  report.reply='Staging deployment failed.';
  report.exchangeTruncated=true;
  assert.equal(first(),'other');
});

test('a handoff groups merges and loop receipts without claiming that work resumed',()=>{
  const rows=briefHighlights([
    ...[12,11].map(id=>({kind:'merge' as const,title:'Merged !'+id+' into main',at:18})),
    ...['a','b'].map(thread=>({kind:'loop' as const,title:'Loop reply confirmed',thread,at:13})),
  ],input,10,20,20).rows;
  assert.equal(rows.length,2);
  assert.match(rows[0].text,/!11 and !12/);
  assert.equal(rows[1].index,-1);
  assert.doesNotMatch(rows[1].text,/resumed|unblocked/);
});

test('the local summary keeps ticket and agent context without exposing generated branch suffixes',()=>{
  const rows=briefHighlights([
    {kind:'thread',title:'Import',thread:'one',tool:'codex',detail:'Work resumed',at:18,branch:'codex/recheck-mr-18-a5b0bd'},
    {kind:'progress',title:'1 ticket marked done',detail:'HBR-152',at:16},
  ],input,10,20,20).rows;
  assert.match(rows[0].text,/HBR-152/);
  assert.match(rows[1].text,/MR 18/);
  assert.doesNotMatch(rows[1].text,/a5b0bd/);
});
