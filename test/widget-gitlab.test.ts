// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {activityStart,validateActivity} from '../src/core/widget-sources/activity';
import {parseActivityIntent} from '../src/core/widget-sources/activity-intent';
import {needsGitLabAuthor,parseGitLabIntent,suggestedGitLabSource,type GitLabSource} from '../src/core/widget-sources/gitlab-intent';

const source:GitLabSource={repository:'gitlab.com/team/harbor',id:'a'.repeat(64),available:true,via:'codex',preferred:false};
const pin='b'.repeat(64);
const ask='Track all my GitLab MRs and compare them with historical data';
const filter={service:'gitlab',days:7,compare:true,event:'created',author:'avery'} as const;

test('MR requests resolve to reviewable rolling filters and preserve ambiguous or unavailable sources',()=>{
  assert.deepEqual(parseGitLabIntent(ask),{service:'gitlab',days:7,compare:true,event:'created',mine:true});
  assert.ok(needsGitLabAuthor(ask));
  assert.deepEqual(parseGitLabIntent('Compare merged MRs by @avery over two weeks'),{...filter,days:14,event:'merged'});
  assert.equal(parseGitLabIntent('Merges per day on local branches'),undefined);
  assert.equal(parseGitLabIntent('Show GitLab issues'),undefined);
  const other={...source,id:'c'.repeat(64),via:'claude' as const};
  assert.equal(suggestedGitLabSource([source]),source);
  assert.equal(suggestedGitLabSource([source,other]),undefined);
  assert.equal(suggestedGitLabSource([source,{...other,preferred:true}])?.id,other.id);
  assert.equal(suggestedGitLabSource([source],other.id),undefined);
  for (const change of [{days:0},{days:91},{author:' '},{author:'a b'},{event:'closed'},{compare:1},{url:'example'}])
    assert.throws(()=>validateActivity({filter:{...filter,...change},route:source.id}));
  assert.throws(()=>validateActivity({filter,route:'codex'}));
  assert.deepEqual(parseActivityIntent('Compare daily Gmail volume for the last 7 days'),{service:'gmail',compare:true,days:7});
  assert.equal(parseActivityIntent('Graph Gmail with subject "compare" per day')?.compare,undefined);
});

test('rolling history, project placement and order survive reopening without extra reads',async t=>{
  const scratch=mkdtempSync(path.join(tmpdir(),'nethos-mr-'));
  process.env.NETHOS_DATA=scratch;
  process.env.NETHOS_NO_SECRETS='1';
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  const {Widgets,WidgetConflict}=await import('../src/core/widgets');
  const projects=[{id:'h',name:'Harbor',root:path.join(scratch,'h'),commonDir:'repo'}, {id:'b',name:'Other',root:path.join(scratch,'b')}];
  let now=new Date(2026,2,9,12).getTime();
  t.mock.method(Date,'now',()=>now);
  const since=activityStart(14,now);
  const events=[since-1,since,activityStart(7,now),now,now+1000,now+2000].map((at,i)=>({at,id:'private-mr-'+i}));
  const calls:number[]=[];
  let complete=true, available=true;
  const instance=()=>new Widgets({current:async()=>({projects})} as never,{} as never,{} as never,undefined,undefined,undefined,
    async (_host,_root,_filter,start)=>{
      assert.equal(start,activityStart(14,now));
      return {pin,events,complete};
    },{
      sources:p=>p.id==='h' ? [{...source,available}] : [],
      read:async (p,route,criteria,start,prior)=>{
        assert.equal(p.id,'h');
        assert.equal(route,source.id);
        assert.deepEqual(criteria,filter);
        if (prior) assert.equal(prior,pin);
        calls.push(start);
        return {events,pin,complete};
      },
    });
  let w=instance();
  const raw={id:'mrs-1',kind:'activity',title:'Merge requests',place:'h',activity:{filter,route:source.id}};
  assert.deepEqual(await w.gitLabSources('h'),[source]);
  await assert.rejects(w.preview({...raw,place:'b'}));
  await assert.rejects(w.preview({...raw,refreshMin:15}));
  assert.equal(calls.length,0);
  const p=await w.preview(raw);
  assert.deepEqual(p.data?.kind==='series' && p.data.series[0].values,[1,2]);
  assert.equal(p.spec.activity?.pin,pin);
  await assert.rejects(w.save({...p.spec,activity:{...p.spec.activity,filter:{...filter,author:'else'}}},undefined,null,p.receipt));
  const saved=await w.save(p.spec,undefined,null,p.receipt,undefined,'plan');
  assert.deepEqual(saved.spec.projects,['h']);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/private-mr-/);
  w.stop();w=instance();
  assert.deepEqual(w.placement('h'),{'mrs-1':'plan'});
  assert.equal((await w.list('h'))[0].at,p.at);
  assert.deepEqual(await w.list('b'),[]);
  assert.deepEqual(calls,[since]);
  now=new Date(2026,2,10,12).getTime();
  await w.refreshSource(raw.id);
  const [fresh]=await w.list('h');
  assert.deepEqual(calls,[since,activityStart(14,now)]);
  assert.deepEqual(fresh.data?.kind==='series' && fresh.data.series[0].values,[1,3]);
  assert.notDeepEqual(fresh.data?.kind==='series' && fresh.data.x,p.data?.kind==='series' && p.data.x);
  const mail={...raw,id:'mail-1',place:'b',activity:{route:'codex',filter:{service:'gmail',days:7,compare:true}}};
  const email=await w.preview(mail);
  assert.deepEqual(email.data?.kind==='series' && email.data.series[0].values,[1,3]);
  await assert.rejects(w.save(email.spec,undefined,null,email.receipt,undefined,'work'));
  await w.save(email.spec,undefined,null,email.receipt);
  const second=await w.preview({...raw,id:'mrs-2'});
  await w.save(second.spec,undefined,null,second.receipt);
  complete=false;
  await assert.rejects(w.preview(mail));
  await assert.rejects(w.refreshSource(raw.id)!);
  const [stale]=await w.list('h');
  assert.deepEqual(stale.data,fresh.data);
  assert.equal(stale.at,fresh.at);
  assert.ok(stale.error);
  available=false;
  await assert.rejects(w.refreshSource(raw.id)!);
  assert.equal(calls.length,4);
  const initial=[{id:'mrs-1',page:'plan'},{id:'mrs-2',page:'overview'}];
  const arranged=[{id:'mrs-2',page:'work'},{id:'mrs-1',page:'work'}];
  for (const change of [{id:'mail-1',page:'plan'},{id:'mrs-2',page:'home'},initial[0]])
    await assert.rejects(w.arrange('h',[initial[0],change],initial));
  await w.arrange('h',arranged,initial);
  await assert.rejects(w.arrange('h',initial,initial),WidgetConflict);
  await assert.rejects(w.save(fresh.spec,undefined,fresh.spec,undefined,undefined,'plan','plan'),WidgetConflict);
  assert.deepEqual((await w.list('h')).map(r=>r.spec.id),['mrs-2','mrs-1']);
  assert.deepEqual(w.placement('b'),{'mail-1':'overview'});
  w.remove(raw.id);
  w.manageRemoved('restore',raw.id,'h',w.removed('h')[0].token);
  assert.equal(w.placement('h')[raw.id],'work');
  assert.equal(calls.length,4);
  w.stop();
});
