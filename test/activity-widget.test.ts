// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {activityStart, dailyCounts, validateActivity, type ActivityFilter} from '../src/core/widget-sources/activity';
import {savedMessages} from '../src/core/tool-hub/saved-messages';
import type {Connection,HubView} from '../src/core/tool-hub/types';
import {activityRoute} from '../ui/src/views/activityRoute';
import {exportRecipe} from '../src/core/widgets/recipe';

const filter:ActivityFilter={service:'gmail',days:3,from:'ava@example.test',to:'ops@example.test',subject:'deploy'};
const from='Ava <AVA@example.test>',to='Test <test@example.test>, Operations <ops@example.test>';
const event={id:'private-message-id',from,to,subject:'Deploy private-title'};
const now= new Date(2026,2,9,10).getTime();

test('local calendar counts include zeros and check the individual sender, To list and literal subject',()=>{
  const start=activityStart(filter.days,now);
  const rows=[
    {...event,at:start},{...event,at:start},
    {...event,id:'two',at:now},{...event,id:'three',at:now},
    {...event,id:'out',at:start-1},{...event,id:'later',at:now+1},
    {...event,id:'four',at:now,from:'anava@example.test'}, {...event,id:'five',at:now,to:'devops@example.test'},
    {...event,id:'six',at:now,subject:'different'},
    {...event,id:'display',at:now,from:'"ava@example.test" <somebody@example.test>'},
  ];
  const counts=dailyCounts(filter,rows,true,now);
  assert.deepEqual(counts.values,[1,0,2]);
  assert.deepEqual(counts.x.map(x=>new Date(+x).getDate()),[7,8,9]);
  assert.equal(counts.complete,true);
  assert.deepEqual(dailyCounts({...filter,from:'Ava',to:'Operations'},rows,false,now).values,[1,0,2]);
  assert.equal(dailyCounts(filter,[{...event,at:now,to:undefined}],true,now).complete,false);
  assert.throws(()=>validateActivity({filter:{...filter,days:91},route:'codex'}));
  assert.throws(()=>validateActivity({filter:{...filter,channel:'sales'},route:'codex'}));
  assert.throws(()=>validateActivity({filter,route:'other'}));
});

test('saved reads reject conversation counts, mismatched Slack channels and missing metadata',()=>{
  const gmail={tool:'gmail.search_emails',args:{}} as Connection;
  const payload={emails:[{...event,internalDate:String(now),body:'private-body'}]};
  const emails=savedMessages(payload,filter,gmail);
  assert.deepEqual(emails,[{...event,at:now}]);
  assert.throws(()=>savedMessages(payload,filter,{...gmail,tool:'search_threads'}));
  assert.throws(()=>savedMessages([{id:'x',date:now}],filter,gmail));
  const slack={tool:'slack_read_channel',args:{channel_id:'C1234567'}} as unknown as Connection;
  const channel:ActivityFilter={service:'slack',days:3,channel:'C1234567'};
  const result={slack_data:{messages:[{ts:String(now/1000),user:'someone'}]}};
  assert.equal(savedMessages(result,channel,slack)[0].at,now);
  assert.throws(()=>savedMessages(result,{...channel,channel:'C9999999'},slack));
});

test('a single project grant or pinned route skips discovery and a missing default never switches accounts',async()=>{
  let calls=0;
  const row={id:'one',project:'harbor',provider:'gmail',label:'Personal',grants:{widgets:true}} as Connection;
  const other={...row,id:'two',label:'Work'};
  const choose=(hub:HubView, prior?:string)=>activityRoute('harbor','gmail',prior,{
    toolHub:async()=>hub,
    followCatalog:async()=>{calls++;return {services:['gmail']} as never;},
    tools:async()=>{calls++;return {checkedAt:1,hidden:{},tools:[{name:'gmail',state:'connected',projects:[]}]} as never;},
  },new AbortController().signal);
  assert.equal((await choose({connections:[row]})).source?.id,'one');
  assert.equal((await choose({connections:[row,other],defaults:{gmail:'two'}})).source?.id,'two');
  assert.equal((await choose({connections:[row],defaults:{gmail:'claude'}})).source?.id,'claude');
  assert.equal((await choose({connections:[row],defaults:{gmail:'claude'}},'codex')).source?.id,'codex');
  assert.equal(calls,0);
  assert.equal((await choose({connections:[{...row,project:'elsewhere'}]})).source?.id,'codex');
  assert.equal(calls,2);
  assert.ok((await choose({connections:[row,other]})).error);
  assert.ok((await choose({connections:[row],defaults:{gmail:'gone'}})).error);
  assert.ok((await choose({connections:[{...row,grants:{...row.grants,widgets:false}}],defaults:{gmail:'one'}})).error);
});

test('project charts bind filter, source, account and root to preview and keep only counts on refresh',async t=>{
  const scratch=mkdtempSync(path.join(tmpdir(),'nethos-daily-'));
  process.env.NETHOS_DATA=scratch;
  process.env.NETHOS_NO_SECRETS='1';
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  const {Widgets}=await import('../src/core/widgets');
  const projects=[{id:'h',name:'Harbor',root:path.join(scratch,'harbor')}];
  let calls=0, fail=false;
  const pin='d'.repeat(64);
  const instance=()=>new Widgets({current:async()=>({projects})} as never,{} as never,{} as never,undefined,undefined,undefined,
    async(host,root,filters,since,previous)=>{
      assert.equal(host,'codex');assert.equal(root,projects[0].root);assert.deepEqual(filters,filter);
      assert.ok(since<=Date.now());assert.equal(previous,calls ? pin : undefined);calls++;
      if (fail) throw Error('Source disconnected');
      return {events:[{...event,at:Date.now()-1000}],complete:false,pin};
    });
  let w=instance();
  const raw={kind:'activity',title:'Mail',activity:{filter,route:'codex'},place:'h',id:'daily-mail'};
  await assert.rejects(w.preview({...raw,place:undefined}));
  await assert.rejects(w.preview({...raw,refreshMin:15}));
  await assert.rejects(w.preview(raw,undefined,{payload:[]}));
  await assert.rejects(w.save(raw,undefined,null,'fake'));
  assert.equal(calls,0);
  const p=await w.preview(raw);
  assert.equal(p.data?.kind==='series' && p.data.total,1);
  assert.equal(p.spec.activity?.pin,pin);
  assert.throws(()=>exportRecipe(p.spec));
  assert.equal((await w.list('h')).length,0);
  for (const change of [{route:'claude'},{pin:'c'.repeat(64)},{filter:{...filter,days:5}}]) {
    await assert.rejects(w.save({...p.spec,activity:{...p.spec.activity,...change}},undefined,null,p.receipt));
  }
  const saved=await w.save(p.spec,undefined,null,p.receipt);
  assert.equal(saved.spec.refreshMin,0);
  assert.equal(calls,1);
  const file=()=>readFileSync(path.join(scratch,'widgets.json'),'utf8');
  assert.doesNotMatch(file(),/private-message-id|private-title/);
  w.stop(); w=instance();
  assert.equal((await w.list('h'))[0].at,p.at);
  assert.equal(calls,1);
  const first=w.refreshSource(raw.id);
  assert.equal(first,w.refreshSource(raw.id));
  await first;
  assert.equal(calls,2);
  fail=true;
  await assert.rejects(w.refreshSource(raw.id)!);
  const [stale]=await w.list('h');
  assert.ok(stale.error);
  assert.equal(stale.data?.kind==='series' && stale.data.total,1);
  projects[0].root+='-moved';
  await assert.rejects(w.refreshSource(raw.id)!);
  assert.equal(calls,3);
  w.stop();
});
