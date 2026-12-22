// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {after,test,type TestContext} from 'node:test';
import type {AgentProvider,AskInput} from '../src/core/agent/types';
import type {WidgetInventory,WidgetToolRef} from '../src/core/widget-sources/providers';
import type {WidgetResult} from '../src/core/widgets/types';

const scratch=mkdtempSync(path.join(tmpdir(),'nethos-tool-lifecycle-'));
process.env.NETHOS_DATA=scratch;
process.env.NETHOS_NO_SECRETS='1';
after(()=>rmSync(scratch,{recursive:true,force:true}));

const ask='Match parcels from Pollen with receipts from Vela by order in depot East over the last 7 days.';
const unexpected=async()=>{throw Error('Unexpected read');};
const values=(r:WidgetResult)=>r.data?.kind==='series' && r.data.series[0].values;
const iso=(ms:number)=>new Date(ms).toISOString();
const first=new Date(2026,2,3).getTime();
const today=new Date(2026,2,9,12).getTime();

async function fixture(t:TestContext,place:string,html?:string) {
  const {Widgets}=await import('../src/core/widgets');
  const {PROVIDERS}=await import('../src/core/agent');
  const provider=PROVIDERS.find(p=>p.id==='codex-cli')!;
  const prompts:AskInput[]=[];
  t.mock.method(provider,'ask',(async(input,emit)=>{
    prompts.push(input);
    const catalog:{host:string;id:number}[]=JSON.parse(input.context);
    const sources=['codex','claude'].map(host=>({
      id:catalog.find(r=>r.host===host)!.id,args:{depot:'East'},rows:'items',field:'order',date:'at',sinceArg:'start',
    }));
    emit({type:'text',text:JSON.stringify({title:'Parcel receipts',operation:'match',days:7,compare:false,sources,html})});
  }) satisfies AgentProvider['ask']);
  const root=path.join(scratch,place);
  const project={root,id:place,name:'Dock',slug:place};
  const projects=[project,{root:path.join(scratch,'other'),id:'other',name:'Other',slug:'other'}];
  const settings={agent:{provider:provider.id,model:'fixture-only'},sources:{claude:true,codex:true}};
  const engine={settings,current:async()=>({projects,sessions:[]})};
  const state={now:today,partial:false,velaPin:'b'.repeat(64)};
  t.mock.method(Date,'now',()=>state.now);
  const discoveries:string[]=[];
  const reads:{host:string;args:Record<string,unknown>}[]=[];
  function inventory(host:'codex'|'claude',cwd:string):WidgetInventory {
    assert.equal(cwd,root);
    discoveries.push(host);
    const server=host==='codex' ? 'pollen' : 'vela';
    return {provider:host,servers:[server],tools:[{
      provider:host,server,tool:host==='codex' ? 'list_parcels' : 'list_receipts',callable:true,
      fingerprint:host==='codex' ? 'a'.repeat(64) : state.velaPin,description:'private-description',
      inputSchema:{type:'object',required:['depot','start'],properties:{
        depot:{type:'string',default:'private-default'},start:{type:'string'},
      }},
    }]};
  }
  const call=(host:'codex'|'claude')=>async(ref:WidgetToolRef,args:Record<string,unknown>,cwd:string)=>{
    assert.equal(cwd,root);
    assert.equal(ref.provider,host);
    assert.equal(ref.tool,host==='codex' ? 'list_parcels' : 'list_receipts');
    reads.push({host,args});
    const items=(host==='codex' ? [first,today,today+1000] : [today,today+1000])
      .map(ms=>({order:'private-order-'+ms,at:iso(ms),stage:'Sent'}));
    return {items,hasNextPage:host==='claude' && state.partial};
  };
  const instance=()=>new Widgets(engine as never,{} as never,{} as never,{
    discover:async(host,cwd)=>{
      if (host==='claude') return {provider:host,servers:['vela'],tools:[]};
      assert.equal(host,'codex');
      return inventory(host,cwd);
    },
    call:call('codex'),counts:unexpected,
  },undefined,undefined,unexpected,undefined,undefined,{
    discover:async cwd=>inventory('claude',cwd),call:call('claude'),
  });
  let widgets=instance();
  t.after(()=>widgets.stop());
  const plan=async()=>{
    const proposal=await widgets.planTools(place,html ? ask+' Build an interactive widget.' : ask);
    assert.ok(proposal.filter);
    return {id:'pair-'+place,kind:'activity',place,title:proposal.title,activity:{route:'tools',filter:proposal.filter},html:proposal.html};
  };
  return {plan,prompts,discoveries,reads,state,project,settings,get widgets(){return widgets;},
    restart(){widgets.stop();widgets=instance();}};
}

test('two unfamiliar plugins bind the reviewed project and inputs, then refresh a rolling match without replanning',async t=>{
  const f=await fixture(t,'dock');
  // The lightweight Claude server list must never shadow a widget read catalog.
  await f.widgets.tools('dock','claude');
  const raw=await f.plan();
  assert.equal(f.prompts[0].question,ask);
  assert.equal(f.prompts[0].widgetOnly,true);
  assert.doesNotMatch(f.prompts[0].context,/private-|fingerprint/);
  assert.deepEqual(f.reads,[]);
  await assert.rejects(f.widgets.preview({...raw,place:'other'}));
  const missing={...raw.activity.filter,sources:raw.activity.filter.sources.map((s,i)=>i ? {...s,args:{}} : s)};
  await assert.rejects(f.widgets.preview({...raw,activity:{...raw.activity,filter:missing}}));
  assert.deepEqual(f.reads,[]);
  const preview=await f.widgets.preview(raw);
  assert.deepEqual(values(preview),[1,1]);
  assert.deepEqual(f.reads,['codex','claude'].map(host=>({host,args:{depot:'East',start:iso(first)}})));
  const binding=preview.spec.activity!;
  assert.match(binding.pin!,/^[a-f0-9]{64}$/);
  assert.ok(binding.filter.service==='tools');
  const filter=binding.filter;
  const changed={...filter,sources:filter.sources.map(s=>({...s,args:{depot:'West'}}))};
  assert.ok(preview.receipt);
  await assert.rejects(f.widgets.save({...preview.spec,activity:{...binding,filter:changed}},undefined,null,preview.receipt));
  await assert.rejects(f.widgets.preview({...preview.spec,activity:{...binding,filter:changed}}));
  await f.widgets.save(preview.spec,undefined,null,preview.receipt);
  f.restart();
  const [saved]=await f.widgets.list(raw.place);
  assert.deepEqual(saved.data,preview.data);
  assert.equal(f.reads.length,2);
  f.state.now=new Date(2026,2,10,12).getTime();
  await f.widgets.refreshSource(raw.id);
  const [updated]=await f.widgets.list(raw.place);
  assert.deepEqual(values(updated),[2,0]);
  assert.equal(updated.at,f.state.now);
  assert.deepEqual(updated.spec.activity,binding);
  const next=iso(new Date(2026,2,4).getTime());
  assert.deepEqual(f.reads.slice(2),['codex','claude'].map(host=>({host,args:{depot:'East',start:next}})));
  assert.equal(f.prompts.length,1);
  assert.deepEqual(f.discoveries.sort(),['claude','codex']);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/private-/);
});

test('checking draft sources again preserves the calculation without a model turn or data read',async t=>{
  const f=await fixture(t,'check');
  const {activity,place}=await f.plan();
  const first=await f.widgets.planTools(place,ask,undefined,undefined,true,activity.filter);
  assert.deepEqual(first.filter,activity.filter);
  assert.equal(first.reason,undefined);
  f.state.velaPin='d'.repeat(64);
  const changed=await f.widgets.planTools(place,ask,undefined,undefined,true,activity.filter);
  assert.ok(changed.reason);
  assert.equal(changed.choices[1][0].fingerprint,f.state.velaPin);
  assert.deepEqual(changed.filter,activity.filter);
  assert.equal(f.prompts.length,1);
  assert.equal(f.reads.length,0);
});

test('a tool app uses only verified totals and keeps the same reads across layout edits and refresh',async t=>{
  const {renderWidgetHtml}=await import('../src/core/widgets/html-view');
  const html='<widget-canvas group="x" measure="total"/><widget-rows searchable="true"><details><summary>{{label}}</summary>{{value}}</details></widget-rows>';
  const f=await fixture(t,'app',html);
  const raw=await f.plan();
  assert.equal(raw.html,html);
  assert.equal(f.reads.length,0);
  const preview=await f.widgets.preview(raw);
  assert.equal(preview.spec.html,html);
  const render=(r:WidgetResult)=>renderWidgetHtml(r.spec.html!,r.spec.title,r.data!);
  assert.deepEqual([...render(preview).grid!.series.values()],[2]);
  assert.doesNotMatch(JSON.stringify(preview),/private-/);
  const changed=html.replace('measure="total"','measure="total" view="matrix"');
  await f.widgets.save({...preview.spec,html:changed},undefined,null,preview.receipt);
  f.restart();
  const [saved]=await f.widgets.list(raw.place);
  assert.equal(saved.spec.html,changed);
  assert.equal(render(saved).grid!.design.view,'matrix');
  assert.equal(f.reads.length,2);
  f.state.now=new Date(2026,2,10,12).getTime();
  await f.widgets.refreshSource(raw.id);
  const [latest]=await f.widgets.list(raw.place);
  assert.equal(latest.spec.html,changed);
  assert.deepEqual([...render(latest).grid!.groups.values()].map(row=>row.get('total')),[2,0]);
  assert.equal(f.prompts.length,1);
  assert.equal(f.reads.length,4);
});

test('a bad layout keeps the verified preview and receipt but cannot be saved over the figures',async t=>{
  const f=await fixture(t,'fallback');
  const raw=await f.plan();
  const invalid=['<script>bad()</script>','<widget-rows>{{label}}</widget-rows>','<p>{{rows.count}}</p>',
    '<widget-rows>{{value}} {{row.order}}</widget-rows>'];
  const original=await f.widgets.preview(raw);
  for (const html of invalid)
    await assert.rejects(f.widgets.save({...original.spec,html},undefined,null,original.receipt));
  assert.equal(f.reads.length,2);
  const fallback=await f.widgets.preview({...raw,html:invalid.at(-1)});
  assert.equal(fallback.spec.html,undefined);
  assert.deepEqual(fallback.data,original.data);
  assert.notEqual(fallback.note,original.note);
  assert.ok(fallback.receipt);
  const saved=await f.widgets.save(fallback.spec,undefined,null,fallback.receipt);
  assert.deepEqual(saved.data,original.data);
  assert.equal(f.reads.length,4);
});

test('an empty window shows the original view without losing a saved layout',async t=>{
  const f=await fixture(t,'empty');
  const raw=await f.plan();
  const filter=raw.activity.filter;
  const grouped={...raw,html:'<widget-rows><p>{{label}} {{value}}</p></widget-rows>',activity:{route:'tools',
    filter:{...filter,operation:'group',sources:[{...filter.sources[0],field:'stage'}]}}};
  const preview=await f.widgets.preview(grouped);
  assert.deepEqual(values(preview),[2]);
  await f.widgets.save(preview.spec,undefined,null,preview.receipt);
  f.state.now=new Date(2026,2,19,12).getTime();
  await f.widgets.refreshSource(raw.id);
  const [latest]=await f.widgets.list(raw.place);
  assert.deepEqual(values(latest),[]);
  assert.equal(latest.spec.html,grouped.html);
  assert.equal(latest.layoutUnavailable,true);
  assert.equal(latest.error,undefined);
  const empty=await f.widgets.preview(grouped);
  assert.equal(empty.spec.html,undefined);
  assert.deepEqual(empty.data,latest.data);
  assert.equal(empty.note,latest.note);
});

test('incomplete data and changed plugin identities keep the saved result, unavailable inputs stop before either read',async t=>{
  const f=await fixture(t,'retention');
  const raw=await f.plan();
  const preview=await f.widgets.preview(raw);
  const saved=await f.widgets.save(preview.spec,undefined,null,preview.receipt);
  async function retained() {
    f.state.now+=1000;
    await assert.rejects(f.widgets.refreshSource(raw.id)!);
    const [latest]=await f.widgets.list(raw.place);
    assert.ok(latest.error);
    assert.equal(latest.at,saved.at);
    assert.deepEqual(latest.data,saved.data);
    assert.deepEqual(latest.spec.activity,saved.spec.activity);
  }
  f.state.partial=true;
  await retained();
  assert.equal(f.reads.length,4);
  f.state.partial=false;
  f.settings.sources.claude=false;
  await retained();
  f.settings.sources.claude=true;
  f.state.velaPin='c'.repeat(64);
  await f.widgets.planTools(raw.place,ask,undefined,undefined,true);
  await retained();
  f.project.root=path.join(scratch,'moved');
  await retained();
  assert.equal(f.reads.length,4);
});
