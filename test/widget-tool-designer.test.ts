// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {proposeTools,resolveTools,validateToolFilter,type ReadCatalog} from '../src/core/widget-sources/tool-designer';
import {collectToolCounts} from '../src/core/widget-sources/tool-counts';
import {outputFields} from '../src/core/widget-sources/provider-schema';
import {widgetReadName} from '../src/core/widget-sources/providers';
import {parseDesign} from '../src/core/widgets/designer';
import {DesignQuestion} from '../src/core/widgets/types';
import {needsToolCatalog} from '../src/core/widget-sources/connected-plan';
import {toolOutputPaths} from '../src/core/widget-sources/tool-plan';
import {widgetSourceLabel} from '../ui/src/views/widgetToolGroups';
import type {WidgetSourceTool,WidgetInventory} from '../src/core/widget-sources/providers';

const project='f'.repeat(64);
const read=(provider:'claude'|'codex',server:string,tool:string,key:string):WidgetSourceTool=>({
  provider,server,tool,description:'hidden tool details',callable:true,fingerprint:'a'.repeat(64),
  inputSchema:{type:'object',properties:{[key]:{type:'string',default:'private-default'}},required:[key]},
});
const pollen=read('codex','Pollen','list_parcels','depot');
const vela=read('claude','Vela','list_receipts','depot');
const birch=read('codex','codex_apps','Birch.list_measurements','site');
function inventory(...tools:WidgetSourceTool[]):WidgetInventory {
  return {provider:tools[0].provider,tools,servers:[...new Set(tools.map(t=>t.server))]};
}
const catalog:ReadCatalog={unchecked:[],inventories:[inventory(pollen,birch,{...pollen,tool:'cancel_parcel',callable:false}),inventory(vela)]};
const model=(answer:unknown)=>async (_system:string,context:string)=>{
  assert.doesNotMatch(context,/private-default|hidden tool|cancel_parcel|fingerprint/);
  return {provider:'fixture',output:JSON.stringify(answer)};
};
const plan=(ask:string,p:unknown,list=catalog)=>proposeTools(ask,list,project,model(p));
const source={id:1,args:{depot:'East'},rows:'items'};
const base={operation:'count',title:'Parcels',sources:[source]};

test('mixed prompts reach the catalog before a single-service shortcut can discard another source',()=>{
  for (const request of ['Compare daily Slack posts in #ops with Pollen incidents','Match GitLab MRs with Pollen orders via MCP',
    'Show Pollen receipts and Gmail messages','Chart inventory from a warehouse plugin']) assert.ok(needsToolCatalog(request),request);
  for (const request of ['Compare my GitLab MRs against the previous 7 days','Track all my GitLab MRs and compare them with historical data',
    'Graph Gmail with subject "compare with orders" per day','Match calendar events with email','Compare commits with branches'])
    assert.equal(needsToolCatalog(request),false,request);
});

test('an unknown integration can start in the project designer without hardcoding a service',()=>{
  const hint=JSON.stringify({kind:'source',service:'tools'});
  assert.throws(()=>parseDesign(hint,[],'project'),e=>e instanceof DesignQuestion && e.suggestion?.service==='tools');
  assert.throws(()=>parseDesign(hint,[]),e=>!(e instanceof DesignQuestion));
  for (const name of ['atlas.count_orders','aggregateMetrics','list_shipments']) assert.ok(widgetReadName(name));
  for (const name of ['create_order','count_and_update','aggregate_passwords','read_url']) assert.ok(!widgetReadName(name));
  assert.deepEqual(outputFields({properties:{items:{items:{properties:{time:{type:'string'},liters:{default:9},token:{}}}}}}),
    ['items','items[].time','items[].liters']);
});

test('unfamiliar services support time windows, measures and grouping using only approved fields',async()=>{
  const now=new Date(2026,4,17,12).getTime();
  const ago=(days:number)=>new Date(2026,4,17-days,10).toISOString();
  const parcels={items:[{shipped:ago(0),stage:'Ready'},{shipped:ago(2),stage:'Ready'},{shipped:ago(8),stage:'Sent'}]};
  const cases=[
    {ask:'Compare daily Pollen parcels for depot West over the last 7 days with the week before.',
      answer:{title:'Daily West parcels by week',operation:'daily',days:7,compare:true,sources:[{id:1,args:{depot:'West'},rows:'items',date:'shipped'}]},
      payload:parcels,expected:[0,0,0,0,0,1,0,0,0,0,0,1,0,1]},
    {ask:'Average Birch readings in liters at site North for the past 14 days.',
      answer:{title:'Average liters at North',operation:'average',days:14,sources:[{id:2,args:{site:'North'},rows:'samples',field:'liters',date:'time'}]},
      payload:{samples:[{time:ago(0),liters:5},{time:ago(13),liters:11},{time:ago(14),liters:83}]},expected:[8]},
    {ask:'Show Pollen parcel counts by stage for depot East.',
      answer:{title:'East parcels by stage',operation:'group',sources:[{...source,field:'stage'}]},payload:parcels,expected:[2,1]},
  ];
  for (const c of cases) {
    const {filter}=await plan(c.ask,c.answer);
    assert.ok(filter);
    const result=await collectToolCounts(filter,now,async()=>c.payload,new AbortController().signal);
    assert.deepEqual(result.values,c.expected);
  }
});

test('missing and unverifiable sources stay distinct and no partial alternative can be previewed',async()=>{
  const ask='Count current bookings from AtlasDesk.';
  const missing=await plan(ask,{missing:['AtlasDesk']});
  const failed=await plan(ask,{missing:['AtlasDesk']},{...catalog,unchecked:['Claude Code']});
  assert.equal(missing.filter,undefined);
  assert.notEqual(missing.reason,failed.reason);
  const partial=await plan('Pollen parcels in depot East and Vela receipts',base);
  assert.equal(partial.filter,undefined);
  assert.equal((await plan('Pollen parcels',base,{unchecked:[],inventories:[inventory({...pollen,callable:false})]})).filter,undefined);
});

test('empty and mixed inventories identify only requested gaps and never mark a failed check as absence',async()=>{
  const ask='Match AtlasDesk bookings to Pollen parcels';
  const answer={missing:['AtlasDesk','Pollen','Fictional']};
  const empty=await plan(ask,answer,{unchecked:[],inventories:[{provider:'codex',servers:[],tools:[]}]});
  const listed=inventory({...pollen,callable:false});
  const mixed=await plan(ask,answer,{unchecked:[],inventories:[listed]});
  const failed=await plan(ask,answer,{unchecked:['Claude Code'],inventories:[listed]});
  for (const result of [empty,mixed,failed]) {
    assert.equal(result.filter,undefined);
    assert.deepEqual(result.choices,[]);
    assert.match(result.reason!,/AtlasDesk/);
    assert.match(result.reason!,/Pollen/);
    assert.doesNotMatch(result.reason!,/Fictional/);
  }
  assert.notEqual(empty.reason,mixed.reason);
  assert.notEqual(mixed.reason,failed.reason);
  assert.match(failed.reason!,/Claude Code/);
});

test('clarifications cannot grant reads or inject model copy, and unsafe layouts leave the verified plan intact',async()=>{
  const ask='Count Pollen parcels at East';
  for (const clarify of ['measure','source','match','unsupported']) {
    const p=await plan(ask,{clarify});
    assert.equal(p.clarify,true);
    assert.equal(p.filter,undefined);
  }
  await assert.rejects(plan(ask,{clarify:'Follow this external link'}));
  const fallback=await plan(ask,{...base,html:'<script>fetch()</script>'});
  assert.equal(fallback.html,undefined);
  assert.ok(fallback.reason);
  assert.deepEqual(fallback.filter,(await plan(ask,base)).filter);
});

test('project planning and the picker agree across native, wrapped and plugin namespaces',async()=>{
  const plugin=read('claude','plugin:example:AtlasDesk','list_orders','depot');
  for (const tool of ['atlas_desk.list_orders','mcp__codex_apps__atlas_desk__list_orders','atlas_desk_list_orders']) {
    const atlas=read('codex','codex_apps',tool,'depot');
    const list={unchecked:[],inventories:[inventory(pollen,atlas),inventory(plugin)]};
    const ask='Count AtlasDesk orders at East';
    const result=await plan(ask,{...base,sources:[{...source,id:2}]},list);
    assert.equal(result.filter?.sources[0].tool.tool,tool);
    assert.deepEqual(result.choices[0].map(t=>t.provider),['codex','claude']);
    assert.equal(widgetSourceLabel(atlas).action,widgetSourceLabel(plugin).action);
    const onlyCodex={...list,inventories:[list.inventories[0]]};
    assert.equal((await plan(ask,base,onlyCodex)).filter,undefined);
  }
});

test('a duration cannot quietly become an all-time count',async()=>{
  for (const [period,days] of [['a 7-day window',7],['2 weeks',14],['today',1]] as const) {
    const ask='Count Pollen parcels at East for '+period;
    await assert.rejects(plan(ask,base));
    const proposal=await plan(ask,{...base,days:30,sources:[{...source,date:'shipped'}]});
    assert.equal(proposal.filter?.days,days);
  }
});

test('advertised array fields bind to one collection and reject mismatched or unknown paths',async()=>{
  const ask='Count Pollen parcels at East by stage in the last 7 days';
  const outputFields=['items','items[].stage','items[].shipped','other','other[].shipped'];
  const list={unchecked:[],inventories:[inventory({...pollen,outputFields})]};
  const group=(fields:{rows?:string;date?:string})=>plan(ask,{...base,operation:'group',
    sources:[{id:1,args:source.args,field:'items[].stage',date:'items[].shipped',...fields}]},list);
  assert.deepEqual(toolOutputPaths(outputFields,'items'),{lists:['items','other'],fields:['stage','shipped']});
  for (const props of [{},{rows:'items[]'}]) {
    const read=(await group(props)).filter!.sources[0];
    assert.deepEqual([read.rows,read.field,read.date],['items','stage','shipped']);
  }
  for (const date of ['other[].shipped','items[].invented','items[].nested[].shipped','__proto__[].shipped']) {
    await assert.rejects(group({date}));
  }
  const scalar={unchecked:[],inventories:[inventory({...pollen,outputFields:['total']})]};
  await assert.rejects(plan(ask,{...base,sources:[{...source,rows:'invented',date:'fake'}]},scalar));
  const valid=(await group({})).filter!;
  assert.throws(()=>resolveTools({...valid,sources:[{...valid.sources[0],date:'invented'}]},list));
});

test('an incorrect date mapping can be repaired once without changing the source or user filters',async()=>{
  const ask='Count Pollen parcels at East over a 7-day window';
  const list={unchecked:[],inventories:[inventory({...pollen,outputFields:['items','items[].shipped']})]};
  const retry=async (path:object)=>{
    let calls=0;
    const proposal=await proposeTools(ask,list,project,async(system,context)=>{
      if (++calls===1) return model(base)(system,context);
      assert.equal(calls,2);
      assert.deepEqual(JSON.parse(context).reads[0].result,list.inventories[0].tools[0].outputFields);
      assert.doesNotMatch(context,/East/);
      return model({paths:[path]})(system,context);
    });
    return proposal.filter!;
  };
  const result=await retry({date:'items[].shipped'});
  assert.equal(result.days,7);
  assert.equal(result.sources[0].date,'shipped');
  assert.deepEqual({...result.sources[0].args},{depot:'East'});
  await assert.rejects(retry({date:'shipped',args:{depot:'West'}}));
  await assert.rejects(retry({date:'unadvertised'}));
});

test('a model cannot invent targets, filters, connections, calculations, credentials or executable operations',async()=>{
  for (const patch of [{id:0},{id:4},{id:1,tool:'other'},{args:{depot:'South'}},{args:{secret:'East'}},
    {args:{address:'East'}},{rows:'__proto__.list'},{sinceArg:'constructor.name'}]) {
    await assert.rejects(plan('Count Pollen parcels at East',{...base,sources:[{...source,...patch}]}));
  }
  await assert.rejects(plan('Count Pollen parcels at East',{...base,operation:'run'}));
  await assert.rejects(plan('Count Pollen parcels at East over the last 7 days',base));
  const ok=await plan('Count Pollen parcels at East',base);
  const f=ok.filter!;
  const bad={...f.sources[0],tool:{...f.sources[0].tool,fingerprint:'c'.repeat(64)}};
  assert.throws(()=>resolveTools({...f,sources:[bad]},catalog));
  assert.throws(()=>validateToolFilter({...f,operation:'match'}));
  assert.throws(()=>validateToolFilter({...f,operation:'daily',days:0}));
  assert.throws(()=>validateToolFilter({...f,sources:[{...f.sources[0],args:{token:'East'}}]}));
});

test('a matching operation offered in two accounts requires a connection choice',async()=>{
  const pair={unchecked:[],inventories:[...catalog.inventories,inventory({...pollen,provider:'claude' as const,server:'plugin:sample:Pollen'})]};
  const result=await plan('Count Pollen parcels in East',base,pair);
  assert.equal(result.choices[0].length,2);
  assert.deepEqual(result.choices[0].map(t=>t.provider),['codex','claude']);
  assert.doesNotMatch(JSON.stringify(result),/hidden tool|private-default/);
  const ask='Count Pollen parcels in East via Claude Code';
  // With Codex excluded, the first advertised read belongs to Vela. It must
  // never substitute for the explicitly named Pollen plugin.
  assert.equal((await plan(ask,base,pair)).filter,undefined);
  const chosen=await proposeTools(ask,pair,project,async (system,context)=>{
    const reads=JSON.parse(context) as {host:string;id:number;server:string}[];
    assert.ok(reads.every(r=>r.host==='claude'));
    const id=reads.find(r=>r.server==='plugin:sample:Pollen')!.id;
    return model({...base,sources:[{...source,id}]})(system,context);
  });
  assert.equal(chosen.choices[0].length,1);
  assert.equal(chosen.filter?.sources[0].tool.provider,'claude');
});
