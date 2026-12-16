// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { canvasInsight, replaceCanvas } from '../src/core/widgets/canvas';
import { canvasExample } from '../src/core/widgets/canvas-examples';
import { renderWidgetHtml, validateWidgetHtml } from '../src/core/widgets/html-view';
import { exportRecipe, localRecipeSpec, parseRecipe } from '../src/core/widgets/recipe';
import { widgetContext } from '../src/core/widgets/studio';

test('canvas picks filter HTML summaries and rows without discarding the other groups', () => {
  const {spec,data}=canvasExample(0);
  const html=spec.html+'<strong>{{sum.count}}</strong><widget-rows searchable="true"><p>{{row.feature}} · {{row.assignee}}</p></widget-rows>';
  const result=renderWidgetHtml(html,spec.title,data!,'','source',{series:'blocked'});
  assert.equal(result.grid?.series.get('blocked'),9);
  assert.equal(result.grid?.groups.size,6);
  assert.equal(result.total,3);
  assert.match(result.html,/<strong>9<\/strong>/);
  assert.match(result.html,/Billing/);
  assert.doesNotMatch(result.html,/Identity/);
  const focus=renderWidgetHtml(html,spec.title,data!,'Bill','source',{series:'blocked'});
  assert.equal(focus.total,1);
  assert.equal(focus.grid?.total,14);
  assert.match(focus.html,/<strong>4<\/strong>/);
  const gone=renderWidgetHtml(html,spec.title,data!,'','source',{group:'removed'});
  assert.equal(gone.total,0);
  assert.doesNotMatch(gone.html,/Billing/);
});

test('invalid canvas markup and mismatched source fields are rejected before saving', () => {
  const {spec,data}=canvasExample(0);
  const tag=spec.html!;
  for (const html of [tag+tag,'<div>'+tag+'</div>',tag+'<script>test</script>',
    tag.replace('/>',' onclick="run()"/>'),tag.replace('bars','3d'),tag.replace('count','status')])
    assert.throws(()=>validateWidgetHtml(html));
  assert.throws(()=>renderWidgetHtml(tag.replace('feature','private'),' ',data!),/Missing column/);
  assert.throws(()=>renderWidgetHtml(tag.replace('count','assignee'),' ',data!),/numeric/);
  if (data?.kind!=='chart') throw Error('Expected chart');
  const rows=Array.from({length:13},(_,n)=>({feature:'f',status:String(n),count:2}));
  assert.throws(()=>renderWidgetHtml(tag,'',{...data,rows}),/12 or fewer/);
  assert.throws(()=>renderWidgetHtml(tag,'',{...data,rows:[{...rows[0],count:-1}]}),/non-negative/);
  assert.throws(()=>renderWidgetHtml(tag,'',{...data,rows:Array(1501).fill(rows[0])}),/1,500/);
});

test('audit describes the saved aggregation and honors row and history sharing', () => {
  const r=canvasExample(1);
  r.spec.html+='<p>Private style note</p>';
  const ask=(include:boolean)=>widgetContext(r,[],'ask',include,false,'web/checkout',{provider:'codex-cli'});
  const context=JSON.parse(ask(false).text);
  assert.deepEqual(context.widget.canvas,{group:'tool',measure:'count',split:'statusClass',view:'matrix'});
  assert.equal(context.data,undefined);
  assert.doesNotMatch(ask(false).text,/web\/checkout|Private style note/);
  const subset=JSON.parse(ask(true).text).data;
  assert.ok(subset.matching>0 && subset.matching<subset.total);
  assert.equal(subset.records.length,subset.matching);
});

test('both example recipes reload with actual project rows, a saved layout and fresh totals', async t=>{
  const scratch=mkdtempSync(path.join(os.tmpdir(),'nethos-canvas-'));
  process.env.NETHOS_DATA=scratch;
  process.env.NETHOS_NO_SECRETS='1';
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  const {Widgets}=await import('../src/core/widgets');
  const picked=[{id:'p',name:'Grove',branches:[],landed:[]}];
  const tickets=[{id:'QA-1',status:'blocked',assignee:'Kai'},{id:'QA-2',status:'done',assignee:'Kai'},{id:'QA-3',status:'dropped',assignee:'Kai'}];
  const session={kind:'main',tool:'codex',projectId:'p',reportedBranch:'fix/qa',status:{status:'needs-you'}};
  const runtime=()=>{
    const w=new Widgets({} as never,{} as never,{} as never);
    Object.assign(w,{context:async()=>({all:picked,picked,now:Date.now(),threads:new Map(),
      sessions:[{...session,id:'a'},{...session,id:'b',kind:'subagent'},{...session,id:'c',closed:true}],
      work:new Map([['p',{trackers:[],features:[{id:'F',key:'QA',title:'Launch',tracker:'jira',lane:'now',hasStatus:true,tickets}]}]])})});
    return w;
  };
  const widgets=runtime();
  for (const [i,name] of ['release-blockers','agent-workload'].entries()){
    const sample=canvasExample(i);
    const raw=readFileSync('docs/examples/'+name+'.nethos-widget.json','utf8');
    assert.deepEqual(JSON.parse(raw),JSON.parse(JSON.stringify(exportRecipe(sample.spec))));
    const recipe=localRecipeSpec(parseRecipe(raw,[]),[],'p',[]);
    const result=await widgets.preview({...recipe,id:name,refreshMin:0,onChange:true});
    assert.ok(result.data,result.error);
    const grid=renderWidgetHtml(result.spec.html!,result.spec.title,result.data).grid!;
    assert.equal(grid.total,1);
    assert.equal(grid.series.get(i?'waiting':'blocked'),1);
    assert.match(JSON.stringify(result.data),i?/fix\/qa/:/Kai/);
    await widgets.save(result.spec,undefined,null);
  }
  tickets.push({id:'QA-4',status:'blocked',assignee:'Kai'});
  const loaded=await runtime().list('p');
  assert.equal(loaded.length,2);
  const release=loaded.find(r=>r.spec.id==='release-blockers')!;
  assert.equal(release.spec.onChange,true);
  assert.equal(renderWidgetHtml(release.spec.html!,'',release.data!).grid?.total,2);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/Ravi|web\/checkout|api\/sessions/);
});

test('focused prompts and default view changes follow the actual data and preserve custom bindings',()=>{
  const {spec,data}=canvasExample(0);
  const source=spec.html+'<p>{{sum.count}}</p>';
  const g=renderWidgetHtml(source,'',data!).grid!;
  assert.deepEqual(canvasInsight(g,'tickets'),{group:'Billing',series:'blocked',amount:4,total:9});
  assert.equal(canvasInsight(g,'threads'),undefined);
  const matrix=replaceCanvas(source,{...g.design,view:'matrix'});
  const changed=renderWidgetHtml(matrix,'',data!);
  assert.equal(changed.grid?.design.view,'matrix');
  assert.match(changed.html,/<p>67<\/p>/);
  if (data?.kind!=='chart') throw Error('Expected chart');
  const noBlocked={...data,rows:data.rows.filter(row=>row.status!=='blocked')};
  assert.equal(canvasInsight(renderWidgetHtml(matrix,'',noBlocked).grid!,'tickets'),undefined);
});
