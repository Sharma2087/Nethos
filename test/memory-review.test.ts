// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Project } from '../src/core/types';
import type { Decision } from '../src/core/coord/types';
import type { WorkView } from '../src/core/work';
import { recalledDecisions, noteExcerpt } from '../src/core/agent/recall';
import { removalWarning } from '../src/core/memory-receipts';

process.env.NETHOS_DATA = mkdtempSync(path.join(tmpdir(),'nethos-memory-scenario-'));
const now = Date.now()-1000;
function project(id:string): Project {
  return {id,name:'Payments',slug:id,branches:[],sessionIds:[id+':sample'],baseBranch:'release',
    landed:[{branch:'feature/api-v2',sha:'a'.repeat(40),how:'merge',at:now}]} as unknown as Project;
}
function decision(p:Project, id:string, question:string, answer:string, at:number): Decision {
  return {id,question,answer,at,source:'you',thread:'API handoff',threadId:p.sessionIds[0],tool:'codex',via:'tool'};
}
function tracker(source: 'jira'|'linear', status = 'Done', at = now): WorkView {
  return {trackers:[{id:source,label:source,enabled:true,fetchedAt:now,complete:true}],
    features:[{tracker:source,hasStatus:true,tickets:[{id:'PAY-42',canonicalId:source+':workspace:42',rawStatus:status,status:status === 'Done' ? 'done' : 'active',updatedAt:at}]}]} as WorkView;
}
test('engineer handoff: an exact merge updates only the reviewed line, survives restart and shares the dated fact at check-in', async () => {
  const {reviewMemory,reviewedCheckIn} = await import('../src/core/memory-review');
  const {writeProjectNotes,readProjectNotes} = await import('../src/core/memory');
  const p = project('eng');
  writeProjectNotes(p.slug,'Rollout\r\nKeep v1 until feature/api-v2 lands.\r\nPrivate customer note.\r\n');
  const review = reviewMemory(p);
  assert.equal(review.suggestions.length,1);
  assert.deepEqual(reviewedCheckIn(p),[]);
  const action = {id:review.suggestions[0].id,revision:review.revision,action:'accept' as const,replacement:'feature/api-v2 has landed. Keep v1 until mobile QA signs off.'};
  assert.deepEqual(reviewMemory(p,undefined,action).suggestions,[]);
  assert.match(readProjectNotes(p.slug),/mobile QA signs off\.\r\n> Reviewed evidence .*release .*aaaaaaaaaaaa/);
  assert.match(readProjectNotes(p.slug),/Private customer note\.\r\n$/);
  assert.deepEqual(reviewedCheckIn({...p}),[review.suggestions[0].evidence]);
  const facts = reviewMemory(p).reviewed;
  assert.equal(removalWarning(readProjectNotes(p.slug),facts),'');
  assert.match(removalWarning('Replacement draft',facts),/1 reviewed observation from project notes/);
  assert.match(removalWarning(facts[0].evidence,facts),/1 reviewed observation/);
  assert.deepEqual(reviewedCheckIn({...p,id:'another-account'}),[]);
  assert.throws(()=>reviewMemory(p,undefined,action),/changed/);
  writeProjectNotes(p.slug,'Private customer note.');
  assert.deepEqual(reviewedCheckIn(p),[]);
});
for (const source of ['jira','linear'] as const) test('manager review: '+source+' completion and reopening retain their own dates; no epic or release claim is inferred',async()=>{
  const {reviewMemory,reviewedCheckIn} = await import('../src/core/memory-review');
  const {writeProjectNotes,readProjectNotes} = await import('../src/core/memory');
  const p = project('manager-'+source);
  writeProjectNotes(p.slug,'Rollout waits on PAY-42.\nTest external readiness separately.');
  const w = tracker(source,'Done',now-20000);
  const review = reviewMemory(p,w);
  assert.equal(review.suggestions.length,1);
  const s = review.suggestions[0]; assert.match(s.evidence,/PAY-42 as “Done”/);
  assert.doesNotMatch(s.evidence,/release|epic/i);
  const approve = {id:s.id,revision:review.revision,action:'accept' as const,replacement:'PAY-42 finished. External readiness is open.'};
  assert.throws(()=>reviewMemory(p,tracker(source,'Reopened'),approve),/changed/);
  assert.deepEqual(reviewMemory(p,w,approve).suggestions,[]);
  assert.deepEqual(reviewMemory(p,tracker(source,'Reopened',now-30000)).suggestions,[]);
  const otherSite = tracker(source,'Reopened');
  otherSite.features[0].tickets[0].canonicalId = source+':different-workspace:42';
  assert.deepEqual(reviewMemory(p,otherSite).suggestions,[]);
  assert.deepEqual(reviewMemory(p,tracker(source,'Done',now-500)).suggestions,[]);
  const next = reviewMemory(p,tracker(source,'Reopened')); assert.equal(next.suggestions.length,1);
  reviewMemory(p,tracker(source,'Reopened'),{action:'accept',revision:next.revision,id:next.suggestions[0].id,replacement:'PAY-42 reopened. External readiness is open.'});
  assert.match(reviewedCheckIn(p).join(' '),/Reopened/);assert.equal(reviewedCheckIn(p).length,1);
  assert.match(readProjectNotes(p.slug),/as “Done”/);
});

test('review counts include the backlog and the check-in preview matches exactly what the agent gets',async()=>{
  const {reviewMemory,reviewedCheckIn} = await import('../src/core/memory-review');
  const {writeProjectNotes} = await import('../src/core/memory');
  const p = project('review-window');
  const w = tracker('linear');
  const tickets = w.features[0].tickets;
  w.features[0].tickets = Array.from({length:15}, (_,i) => ({...tickets[0],id:'PAY-'+i,canonicalId:'linear:workspace:'+i}));
  writeProjectNotes(p.slug,w.features[0].tickets.map(t=>'Private text for '+t.id).join('\n'));
  let r = reviewMemory(p,w);
  assert.equal(r.total,15);
  assert.equal(r.suggestions.length,12);
  r = reviewMemory(p,w,{action:'dismiss',id:r.suggestions[0].id,revision:r.revision});
  assert.equal(r.total,14);
  for (let i=0;i<4;i++) r = reviewMemory(p,w,{action:'accept',id:r.suggestions[0].id,revision:r.revision});
  assert.equal(r.total,10);
  assert.equal(r.reviewed.length,4);
  assert.deepEqual(r.reviewed.map(f=>f.reference),['PAY-4','PAY-3','PAY-2','PAY-1']);
  assert.deepEqual(r.reviewed.filter(f=>f.inCheckIn).map(f=>f.evidence),reviewedCheckIn(p));
  assert.equal(reviewedCheckIn(p).length,3);
  const {reviewedReferences} = await import('../src/core/memory-review');
  assert.equal(reviewedReferences(p).length,4);
  assert.match(reviewedCheckIn(p,'feature/PAY-1-fix')[0],/PAY-1 /);
  assert.match(reviewedCheckIn(p,'feature/pay-1-fix')[0],/PAY-1 /);
  assert.match(reviewedCheckIn(p,'feature/other',['Follow PAY-1'])[0],/PAY-1 /);
  assert.deepEqual(reviewedCheckIn(p,'feature/PAY-10'),reviewedCheckIn(p));
  assert.doesNotMatch(JSON.stringify(r.reviewed),/Private text/);
  writeProjectNotes(p.slug,'Retired this handoff.');
  assert.deepEqual(reviewMemory(p,w).reviewed,[]);
});

test('the user can keep their own wording and still review later changes to the same ticket',async()=>{
  const {reviewMemory} = await import('../src/core/memory-review');
  const {writeProjectNotes} = await import('../src/core/memory');
  const p = project('wording');
  writeProjectNotes(p.slug,'Rollout waits on PAY-42.');
  const w = tracker('jira','Done',now-30000), r = reviewMemory(p,w);
  reviewMemory(p,w,{action:'accept',revision:r.revision,id:r.suggestions[0].id,replacement:'Wait for the mobile release.'});
  const next = reviewMemory(p,tracker('jira','In progress'));
  assert.equal(next.suggestions.length,1);
  assert.equal(next.suggestions[0].previous,'Wait for the mobile release.');
});

test('a recorded team decision can seed a note even when no prior note exists',async()=>{
  const {reviewMemory,reviewedCheckIn} = await import('../src/core/memory-review');
  const {readProjectNotes} = await import('../src/core/memory');
  const {appendDecision} = await import('../src/core/coord/store');
  const p = project('first-handoff');
  appendDecision(p,decision(p,'observation','What should we delete?','Remove feature/api-v1.',now-30000));
  assert.equal(reviewMemory(p).suggestions.length,0, 'a legacy transcript observation is not a user instruction');
  appendDecision(p,{...decision(p,'d1','When may we retire the old client?','Keep it until feature/api-v2 lands.',now-20000),via:'nethos'});
  const r = reviewMemory(p);
  assert.equal(r.suggestions.length,1);
  assert.match(r.suggestions[0].origin,/API handoff/);
  assert.deepEqual(reviewedCheckIn(p),[]);
  const wording = 'The client remains supported while QA runs.';
  const accepted = reviewMemory(p,undefined,{action:'accept',revision:r.revision,id:r.suggestions[0].id,replacement:wording});
  assert.deepEqual(accepted.suggestions,[]);
  assert.ok(readProjectNotes(p.slug).startsWith(wording));
  assert.deepEqual(reviewedCheckIn(p),[r.suggestions[0].evidence]);
});

test('six ticket handoffs across 80 decisions fit the existing 30-decision digest',()=>{
  const p = project('scenario-recall');
  const list = Array.from({length:80},(_,i)=>decision(p,String(i),'Hold PAY-'+(i+1)+' for QA?','Wait for the device run.',now-80000+i));
  const indexes = [0,9,20,34,68,79];
  let recentHits=0, keyedHits=0;
  for (const i of indexes) {
    const result = recalledDecisions(list,'What did we decide about PAY-'+(i+1)+'?');
    assert.equal(result.length,30);
    if (result.includes(list[i])) keyedHits++;
    if (list.slice(-30).includes(list[i])) recentHits++;
  }
  assert.equal(recentHits,2);
  assert.equal(keyedHits,6);
});

test('a manager can pin a dated observation in the workflow map without starting a loop',async()=>{
  const {reviewMemory,reviewedReferences} = await import('../src/core/memory-review');
  const {writeProjectNotes} = await import('../src/core/memory');
  const {ProjectLoops} = await import('../src/core/loops/store');
  const p=project('manager-map'), w=tracker('jira','Done',now-10000);
  writeProjectNotes(p.slug,'Wait for PAY-42.');
  const r=reviewMemory(p,w);
  assert.deepEqual(reviewedReferences(p),[]);
  reviewMemory(p,w,{action:'accept',revision:r.revision,id:r.suggestions[0].id});
  const refs = reviewedReferences(p);
  const dir = mkdtempSync(path.join(tmpdir(),'nethos-workflow-handoff-'));
  const store = new ProjectLoops(dir);
  const draft = {revision:0,preview:false,check:'',goal:'Review the mobile release',ids:[],referenceIds:[refs[0].id],rules:[],scopes:[]};
  assert.throws(()=>store.save(project('elsewhere'),[],[],draft,reviewedReferences(project('elsewhere'))),/unavailable/);
  const saved = store.save(p,[],[],draft,refs);
  assert.equal(saved.policy.preview,false);
  assert.equal(saved.policy.references[0].detail,r.suggestions[0].evidence);
  const later = tracker('jira','Reopened');
  const reopened = reviewMemory(p,later);
  reviewMemory(p,later,{action:'accept',revision:reopened.revision,id:reopened.suggestions[0].id});
  assert.notEqual(reviewedReferences(p)[0].id,refs[0].id);
  assert.match(new ProjectLoops(dir).read(p.id).policy.references[0].detail!,/“Done”/);
  assert.match(reviewedReferences(p)[0].detail!,/“Reopened”/);
});

test('a model refresh preserves edits made mid-run and declines interrupted or failed drafts',async(t)=>{
  const {PROVIDERS,refreshMemory} = await import('../src/core/agent');
  const {readProjectNotes,writeProjectNotes} = await import('../src/core/memory');
  const {DEFAULT_SETTINGS} = await import('../src/core/settings');
  const p = {...project('refresh'),root:tmpdir(),signals:[]};
  const engine = {current:async()=>({sessions:[],generatedAt:now,windowDays:30}),project:()=>({project:p}),
    work:async()=>undefined,health:async()=>undefined,settings:DEFAULT_SETTINGS} as unknown as import('../src/core/engine').Engine;
  const provider = PROVIDERS.find(x=>x.id === 'codex-cli')!;
  let run: 'partial' | 'fail' | 'edit' | 'complete' = 'partial';
  t.mock.method(provider,'ask',async (_input:unknown,emit:(event:import('../src/core/agent').AgentEvent)=>void)=>{
    emit({type:'text',text:'Generated status.'});
    if (run === 'partial') return;
    if (run === 'fail') emit({type:'error',message:'Disconnected'});
    if (run === 'edit') writeProjectNotes(p.slug,'QA condition added during generation.');
    emit({type:'done'});
  });
  const events: import('../src/core/agent').AgentEvent[] = [];
  const refresh=()=>refreshMemory(engine,p.id,provider.id,e=>events.push(e),new AbortController().signal);
  assert.equal(await refresh(),undefined);
  run='fail'; assert.equal(await refresh(),undefined);
  assert.equal(readProjectNotes(p.slug),'');
  run='edit'; await assert.rejects(refresh,/changed while the draft/);
  run='complete'; assert.equal(await refresh(),undefined);
  assert.equal(readProjectNotes(p.slug),'QA condition added during generation.\n');
  assert.equal(events.at(-1)?.type,'note-proposal');
});
test('weak, stale, incomplete, ambiguous and cross-project evidence stays out of the review',async()=>{
  const {memorySuggestions} = await import('../src/core/memory-review');
  const p = project('boundary'), note = 'Wait for PAY-42.';
  const w=tracker('jira'); const other=tracker('linear');
  assert.deepEqual(memorySuggestions(p,note,{...w,features:[...w.features,...other.features],trackers:[...w.trackers,...other.trackers]}),[]);
  for (const overrides of [{complete:false},{error:'offline'},{enabled:false},{fetchedAt:now-86400001}]) {
    assert.deepEqual(memorySuggestions(p,note,{...w,trackers:[{...w.trackers[0],...overrides}]}),[]);
  }
  assert.deepEqual(memorySuggestions(p,'Wait for PAY-420 or other/feature/api-v2.'),[]);
  assert.deepEqual(memorySuggestions({...p,landed:p.landed?.map(l=>({...l,how:'copy'}))},'Keep feature/api-v2.'),[]);
  const otherDecision = decision(project('other'),'d1','Keep the old client?','Until feature/api-v2 lands.',now-1000);
  assert.deepEqual(memorySuggestions(p,'',undefined,now,[otherDecision]),[]);
  const own = {...otherDecision,threadId:p.sessionIds[0]};assert.equal(memorySuggestions(p,'',undefined,now,[own])[0].line,-1);
  assert.deepEqual(memorySuggestions(p,'',undefined,now,[{...own,at:now}]),[]);
});
test('dismiss survives reopening, revised evidence reappears, and concurrent changes cannot overwrite a newer note',async()=>{
  const {reviewMemory} = await import('../src/core/memory-review');
  const {writeProjectNotes,readProjectNotes} = await import('../src/core/memory');
  const p=project('dismiss');writeProjectNotes(p.slug,'Hold the API until feature/api-v2 lands.');
  const r=reviewMemory(p);reviewMemory(p,undefined,{action:'dismiss',revision:r.revision,id:r.suggestions[0].id});
  assert.deepEqual(reviewMemory({...p}).suggestions,[]);
  const changed={...p,landed:p.landed?.map(x=>({...x,sha:'b'.repeat(40)}))};
  const next=reviewMemory(changed);assert.equal(next.suggestions.length,1);
  writeProjectNotes(p.slug,'Changed in another window.');
  assert.throws(()=>writeProjectNotes(p.slug,'Old draft','agent',next.revision),/changed/);
  assert.throws(()=>reviewMemory(changed,undefined,{action:'accept',id:next.suggestions[0].id,revision:next.revision}),/changed/);
  assert.equal(readProjectNotes(p.slug),'Changed in another window.\n');
});
test('targeted recall finds a decision buried under recent activity without increasing the prompt budget',()=>{
  const p=project('recall');
  const list=Array.from({length:80},(_,i)=>decision(p,String(i),i===0?'What blocks PAY-42?':'Ship update '+i,'Hold external QA.',i+1));
  assert.equal(recalledDecisions(list,'What happened to PAY-42?')[0].id,'0');
  assert.equal(recalledDecisions(list,'What happened to PAY-420?')[0].id,'50');
  assert.equal(recalledDecisions(list,'General status?').length,30);
  list[50].question = 'Did we change the PAY-42 decision?';
  assert.deepEqual(recalledDecisions(list,'Summarize PAY-42.').filter(d=>d.question.includes('PAY-42')).map(d=>d.id),['0','50']);
  const note='Normal update\n'.repeat(470)+'PAY-42 remains in QA.\n> Reviewed evidence · Jira recorded PAY-42 as “Reopened”.';
  const excerpt=noteExcerpt(note,'Summarize PAY-42.');
  assert.ok(excerpt.startsWith('PAY-42 remains'));assert.ok(excerpt.length<=4000);
});
