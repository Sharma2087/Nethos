// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evidenceFor, sharingDefaults, widgetContext, type StudioMode } from '../src/core/widgets/studio';
import { renderWidgetHtml } from '../src/core/widgets/html-view';
import type { WidgetResult } from '../src/core/widgets/types';
import type { AgentProvider, AskInput } from '../src/core/agent/types';

const scratch=mkdtempSync(path.join(os.tmpdir(),'nethos-studio-'));
process.env.NETHOS_DATA=scratch;
process.env.NETHOS_NO_SECRETS='1';
after(()=>rmSync(scratch,{recursive:true,force:true}));

test('only selected source columns and same-model turns form the outgoing context',()=>{
  const result={spec:{kind:'connector',title:'Tasks',connector:{args:'private'}},data:{kind:'table',
    columns:[{key:'team',label:'Team'},{key:'count',label:'Count'}],
    rows:[{team:'Spruce',count:7,_url:'private'},{team:'Harbor',count:1,_thread:'private'}]}} as unknown as WidgetResult;
  const turn={mode:'ask' as const,at:1,provider:'codex-cli',question:'previous',answer:'old'};
  const context=widgetContext(result,[turn,{...turn,provider:'claude-cli',answer:'private'}],'ask',true,true,'harbor',{provider:'codex-cli'});
  assert.doesNotMatch(context.text,/private|Spruce/);
  assert.match(context.text,/previous/);
  assert.equal(context.records.length,1);
  assert.throws(()=>evidenceFor('[R1]',context),/outside/);
  assert.match(evidenceFor('Task [R2]',context)[0].text,/Harbor/);
  assert.doesNotMatch(widgetContext(result,[turn],'edit',false,false,'',{provider:'codex-cli'}).text,/Harbor|previous|private/);
});

test('reopening a widget never expands a filtered request or turns history back on',()=>{
  const turn={mode:'ask' as const,at:1,provider:'codex-cli',question:'previous',answer:'old'};
  assert.deepEqual(sharingDefaults([]),{rows:{ask:true,edit:false},recent:true});
  assert.deepEqual(sharingDefaults([{...turn,rows:2,narrowed:true,omitHistory:true}]),{rows:{ask:false,edit:false},recent:false});
  assert.equal(sharingDefaults([turn]).rows.ask,false);
  assert.equal(sharingDefaults([{...turn,rows:2}]).rows.ask,true);
});

test('numeric meters and multiple regions share one filtered dataset',()=>{
  const data={kind:'chart' as const,columns:['team','count'],rows:[{team:'Harbor',count:14},{team:'Spruce',count:20}]};
  const layout='<header aria-live="polite">{{sum.count}}</header><widget-rows searchable="true"><meter max="{{max.count}}" value="{{row.count}}"/></widget-rows><widget-rows><p>{{label}}</p></widget-rows>';
  const result=renderWidgetHtml(layout,'Totals',data,'Harbor');
  assert.match(result.html,/aria-live="polite">14/);
  assert.match(result.html,/max="14" value="14"/);
  assert.match(result.html,/<p>Harbor<\/p>/);
  assert.doesNotMatch(result.html,/Spruce/);
  assert.throws(()=>renderWidgetHtml(layout.replace('row.count','row.team'),'Totals',data),/numeric/);
  assert.throws(()=>renderWidgetHtml('<widget-rows>'+layout+'</widget-rows>','Totals',data),/nesting/);
  assert.throws(()=>renderWidgetHtml(layout.replace('aria-live="polite"','aria-live="{{sum.count}}"'),'Totals',data),/numeric/);
});

test('custom page summaries follow filtered data, including rows beyond the visible page',()=>{
  const html='<header>{{rows.count}} · {{sum.count}} · {{mean.count}} · {{min.count}} · {{max.count}}</header><widget-rows searchable="true"><p>{{label}}</p></widget-rows>';
  const data={kind:'chart' as const,columns:['team','count'],rows:Array.from({length:100},(_,i)=>({team:i===0?'Harbor':'Spruce',count:i}))};
  assert.match(renderWidgetHtml(html,'Totals',data).html,/100 · 4950 · 49.5 · 0 · 99/);
  assert.match(renderWidgetHtml(html,'Totals',data,'Harbor').html,/1 · 0 · 0 · 0 · 0/);
  assert.throws(()=>renderWidgetHtml(html.replace('sum.count','sum.team'),'Totals',data),/numeric/);
  assert.throws(()=>renderWidgetHtml(html.replace('sum.count','sum._id'),'Totals',data),/unavailable/);
});

test('open-ended widget chat, preview, refinement, stale data, restore and undo survive restarting',async t=>{
  const {Widgets,WidgetConflict}=await import('../src/core/widgets');
  const {widgetVisualGuide,widgetWritingGuide}=await import('../src/core/widgets/designer');
  const {PROVIDERS}=await import('../src/core/agent');
  const {exportRecipe}=await import('../src/core/widgets/recipe');
  const configured={provider:'codex-cli',model:'fixture'};
  const requests:AskInput[]=[];
  let reply='Review Harbor first [R1].';
  for (const provider of PROVIDERS) t.mock.method(provider,'ask',(async (input,emit)=>{
    requests.push(input);
    assert.equal(input.widgetOnly,true);
    emit({type:'text',text:reply});
  }) satisfies AgentProvider['ask']);
  let ahead=3;
  function runtime() {
    const w=new Widgets({settings:{agent:configured}} as never,{} as never,{} as never);
    const picked=['Harbor','Confidential'].map(name=>({id:name,name,branches:[{exists:true,name:'topic',ahead,isBase:false,state:'active',lastActivityAt:Date.now()}],landed:[]}));
    Object.assign(w,{context:async()=>({picked,all:picked,work:new Map(),sessions:[],threads:new Map(),now:Date.now()})});
    return w;
  }
  let w=runtime();
  const saved=await w.save({id:'studio-test',title:'Work',ask:'secret instruction',kind:'query',place:'Harbor',cols:4,
    view:'table',query:{source:'branches',groupBy:'project',measure:'ahead'},refreshMin:15},undefined,null);
  let expected=saved.spec;
  const open=()=>w.studio({action:'open',expected});
  let state=await open();
  const send=async(action:StudioMode,question:string,other=false)=>{
    const provider=other?{provider:'claude-cli'}:configured;
    const result=state.preview??(await w.list('Harbor'))[0];
    const includeRows=action==='ask';
    const context=widgetContext(result,state.turns,action,includeRows,true,'',provider);
    state=await w.studio({action,question,expected,revision:state.revision,includeRows,includeHistory:true,filter:'',
      choice:other?provider:undefined,provider,context:context.text});
  };
  const apply=async()=>{
    state=await w.studio({action:'apply',expected,revision:state.revision,proof:state.proof});
    expected=(await w.list('Harbor'))[0].spec;
  };
  await assert.rejects(w.studio({action:'ask',expected,question:'Check the results',revision:state.revision,
    filter:'',includeRows:true,provider:configured,context:'different data'}),/data changed/);
  assert.equal(requests.length,0);
  await send('ask','Draft a plan for the review');
  assert.ok(requests[0].system.includes(widgetVisualGuide));
  assert.ok(requests[0].system.includes(widgetWritingGuide));
  assert.doesNotMatch(requests[0].system,/Return one JSON object|widget-rows/);
  assert.equal(JSON.parse(requests[0].context).widget.cols,undefined);
  assert.doesNotMatch(requests[0].context,/Confidential|secret instruction/);
  assert.match(state.turns[0].evidence![0].text,/Harbor/);
  assert.equal(state.preview,undefined);
  assert.deepEqual((await w.list('Harbor'))[0].spec,expected);
  await assert.rejects(w.studio({action:'clear',expected,revision:''}),WidgetConflict);
  reply='Bad reference [R9]';
  await assert.rejects(send('ask','Check this'),/outside/);
  assert.equal((await open()).turns.length,1);
  reply=JSON.stringify({kind:'layout',html:'<script>bad()</script>'});
  await assert.rejects(send('edit','Invalid fragment'),/supported HTML/);
  const [proposal,repair]=requests.slice(-2);
  assert.ok(proposal.system.includes(widgetVisualGuide));
  assert.match(proposal.system,/kind layout/);
  assert.doesNotMatch(proposal.system,/Return kind connector|For a written brief use/);
  assert.equal(repair.system,proposal.system);
  assert.equal(JSON.parse(proposal.context).widget.cols,4);
  assert.doesNotMatch(proposal.context,/secret instruction|Confidential/);
  assert.equal((await open()).preview,undefined);
  const html='<article>Total {{sum.value}}</article><widget-rows searchable="true"><details><summary>{{label}}</summary>{{value}}</details></widget-rows>';
  reply=JSON.stringify({kind:'layout',title:'Directory',html});
  await send('edit','Create a directory',true);
  assert.doesNotMatch(requests.at(-1)!.context,/Draft a plan|Harbor|Confidential/);
  assert.equal((await open()).preview?.spec.html,html);
  w=runtime();
  state=await open();
  assert.equal(state.preview?.spec.title,'Directory');
  assert.equal((await w.list('Harbor'))[0].spec.title,'Work');
  reply=JSON.stringify({kind:'layout',title:'Review queue'});
  await send('edit','Shorten the title');
  assert.equal(state.preview?.spec.html,html);
  assert.equal(state.preview?.spec.cols,4);
  assert.equal(JSON.parse(requests.at(-1)!.context).widget.html,html);
  assert.match(requests.at(-1)!.context,/Draft a plan/);
  ahead=7;
  w=runtime();
  await assert.rejects(apply(),/data changed/);
  state=await open();
  await apply();
  assert.equal(expected.title,'Review queue');
  assert.equal(expected.refreshMin,15);
  assert.equal(state.preview,undefined);
  assert.doesNotMatch(JSON.stringify(exportRecipe(expected)),/Draft a plan|previous|secret instruction/);
  w=runtime();
  state=await open();
  assert.equal(state.versions.length,1);
  const calls=requests.length;
  state=await w.studio({expected,revision:state.revision,action:'version',version:state.versions[0].id});
  assert.equal(state.preview?.spec.title,'Work');
  await apply();
  assert.equal(expected.title,'Work');
  assert.equal(requests.length,calls);
  w.remove(expected.id);
  const item=w.removed('Harbor')[0];
  w.manageRemoved('restore',item.id,'Harbor',item.token);
  state=await open();
  assert.equal(state.turns.length,3);
  state=await w.studio({expected,action:'clear',revision:state.revision});
  assert.equal(state.turns.length,0);
  w.remove(expected.id);
  w.manageRemoved('delete',item.id,'Harbor',w.removed('Harbor')[0].token);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/studio-test|Review queue|Draft a plan/);
});
