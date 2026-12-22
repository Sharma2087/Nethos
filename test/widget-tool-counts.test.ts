// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectToolCounts,toolResult} from '../src/core/widget-sources/tool-counts';
import type {ToolFilter,ToolInput} from '../src/core/widget-sources/tool-plan';

const now=new Date(2026,2,9,10).getTime();
const signal=new AbortController().signal;
function source(label:string,filters:Partial<ToolInput>={}):ToolInput {
  return {label,tool:{provider:'codex',server:label,tool:'list_samples',fingerprint:'a'.repeat(64)},args:{},...filters};
}
function plan(operation:ToolFilter['operation'],...sources:ToolInput[]):ToolFilter {
  return {service:'tools',operation,sources,days:7,compare:false};
}
const run=(f:ToolFilter,...payloads:unknown[])=>collectToolCounts(f,now,async()=>payloads.shift(),signal);

test('two unrelated tools can provide a nested list and an aggregate without copying their records',async()=>{
  const f=plan('count',source('Transit'),source('Climate',{field:'data.total'}));
  const counts=await run(f,{data:{rides:[{address:'private'},{address:'private'}]},total:2},{data:{total:7}});
  assert.deepEqual(counts.values,[2,7]);
  assert.ok(counts.complete);
  const {data}=toolResult(f,counts);
  assert.ok(data.kind==='series');
  assert.deepEqual(data.x,['Transit','Climate']);
  assert.doesNotMatch(JSON.stringify([counts,data]),/private|address/i);
  const bare=await run(plan('count',source('Transit')),[]);
  assert.deepEqual(bare.values,[0]);
  assert.equal(bare.complete,false);
});

test('preview can pin the inferred collection path, including a root array, separately from a scalar',async()=>{
  const f=plan('count',source('Transit'),source('Signals'),source('Weather',{field:'total'}));
  const payloads=[{data:{samples:[]}},[],{total:3,dimensions:['zone']}];
  const paths:[number,string|undefined][]=[];
  await collectToolCounts(f,now,async()=>payloads.shift(),signal,(index,path)=>paths.push([index,path]));
  assert.deepEqual(paths,[[0,'data.samples'],[1,''],[2,undefined]]);
  for (const [,rows] of paths.slice(0,2))
    await assert.rejects(run(plan('count',source('Transit',{rows})),{other:[]}));
  await assert.rejects(run(plan('count',source('Transit')),{credentials:[{}]}));
  await assert.rejects(run(plan('count',source('Weather',{field:'total'})),{total:3,hasMore:true}));
});

test('numeric summaries accept a chosen list or a scalar and reject missing or misleading numbers',async()=>{
  const list={samples:[{meter:{value:-2}},{meter:{value:5}}],totals:[]};
  for (const [op,expected] of [['sum',3],['average',1.5]] as const) {
    const f=plan(op,source('Grid',{rows:'samples',field:'meter.value'}));
    const counts=await run(f,list);
    assert.deepEqual(counts.values,[expected]);
    const {data}=toolResult(f,counts);
    assert.ok(data.kind==='stat');
    assert.equal(data.value,String(expected));
    await assert.rejects(run(f,{samples:[{meter:{value:'5'}}]}));
    await assert.rejects(run(f,{samples:[{}]}));
  }
  assert.deepEqual((await run(plan('sum',source('Grid')),3.25)).values,[3.25]);
  assert.deepEqual((await run(plan('sum',source('Grid')),[])).values,[0]);
  await assert.rejects(run(plan('average',source('Grid')),[]));
  await assert.rejects(run(plan('count',source('Grid')),-1));
  const metric=plan('sum',source('Grid',{sinceArg:'from',field:'meter.total'}));
  const total=await collectToolCounts(metric,now,async(_,args)=>{
    assert.equal(args.from,new Date(2026,2,3).toISOString());
    return {meter:{total:0.1+0.2}};
  },signal);
  const {data}=toolResult(metric,total);
  assert.ok(data.kind==='stat');
  assert.equal(data.value,'0.3');
});

test('local date buckets advance across daylight saving boundaries and never freeze reviewed arguments',async()=>{
  const input=source('Metrics',{args:{window:{region:'east'}},sinceArg:'window.from',untilArg:'window.to',date:'when'});
  const f={...plan('daily',input),days:2,compare:true};
  const start=new Date(2026,2,6).getTime();
  const counts=await collectToolCounts(f,now,async(_,args)=>{
    assert.deepEqual(args,{window:{region:'east',from:new Date(start).toISOString(),to:new Date(now+1).toISOString()}});
    const records=[start-1,start,'2026-03-08',now/1000,now+1].map(when=>({when}));
    return {records,has_more:false};
  },signal);
  assert.deepEqual(counts.values,[1,0,1,1]);
  const {data}=toolResult(f,counts);
  assert.ok(data.kind==='series');
  assert.deepEqual(data.series[0].values,[1,2]);
  const tomorrow=new Date(2026,2,10,10).getTime();
  await collectToolCounts(f,tomorrow,async(_,args)=>{
    assert.deepEqual(args,{window:{region:'east',from:new Date(2026,2,7).toISOString(),to:new Date(tomorrow+1).toISOString()}});
    return [];
  },signal);
  assert.deepEqual(input.args,{window:{region:'east'}});
  for (const when of ['2026-02-30',null,'unknown']) await assert.rejects(run(f,[{when}]));
});

test('grouping stores only bounded, non-sensitive categories and refuses excess categories',async()=>{
  const f=plan('group',source('Orchard',{field:'fruit.variety'}));
  const counts=await run(f,['Fuji','Cortland','Fuji'].map(variety=>({fruit:{variety},owner:'private'})));
  assert.deepEqual(counts.x,['Fuji','Cortland']);
  assert.deepEqual(counts.values,[2,1]);
  assert.doesNotMatch(JSON.stringify(counts),/private/);
  await assert.rejects(run(f,Array.from({length:25},(_,i)=>({fruit:{variety:'Batch '+i}}))));
  for (const variety of ['user@example.test','<script>','Red\nApple',null]) await assert.rejects(run(f,[{fruit:{variety}}]));
  await assert.rejects(run(plan('group',source('Orchard',{field:'displayName'})),[{displayName:'Ada'}]));
});

test('an exact join counts each left record once, checks both dates and never persists the keys',async()=>{
  const f=plan('match',source('Dispatch',{field:'parcel.id',date:'sent'}),source('Scanner',{field:'key',date:'scanned'}));
  const left=['private','Private',1,'old'].map(id=>({parcel:{id},sent:now}));
  left.push({parcel:{id:'private'},sent:now+1});
  const right=['private','private','1','old'].map(key=>({key,scanned:key==='old' ? new Date(2025,0,1).getTime() : now}));
  const counts=await run(f,left,right);
  assert.deepEqual(counts.values,[1,3]);
  assert.doesNotMatch(JSON.stringify([counts,toolResult(f,counts)]),/private|parcel|scanned/i);
  await assert.rejects(run(f,left,[{scanned:now}]));
});

test('ambiguous collections, incomplete reads, unsafe arguments and cancellation cannot yield a partial chart',async()=>{
  const f=plan('count',source('Metrics'),source('Second'));
  for (const payload of [
    {a:[],b:[]},{records:[{}],total:2},{records:[],metadata:{paging:{next_cursor:'more'}}},
    {records:[],errors:['private']},{data:{records:[],hasNextPage:true}},{records:[],complete:false},
    {records:[],incomplete_results:true},{records:[],status:'partial'},[{isError:true}],
  ]) {
    let calls=0;
    await assert.rejects(collectToolCounts(f,now,async()=>{calls++;return payload;},signal));
    assert.equal(calls,1);
  }
  for (const args of [{cursor:'page'},{since:'fixed'},{offset:5}]) {
    let calls=0;
    const invalid=plan('count',source('Metrics'),source('Second',{args,sinceArg:'since'}));
    await assert.rejects(collectToolCounts(invalid,now,async()=>{calls++;return [];},signal));
    assert.equal(calls,0);
  }
  const ctl=new AbortController();
  let calls=0;
  await assert.rejects(collectToolCounts(f,now,async()=>{calls++;ctl.abort();return [];},ctl.signal));
  assert.equal(calls,1);
});
