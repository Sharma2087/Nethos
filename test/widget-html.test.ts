// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderWidgetHtml, validateWidgetHtml, MONTHLY_WORKSPACE, THREAD_LAYOUT } from '../src/core/widgets/html-view';
import { cleanSpec, METRICS } from '../src/core/widgets';
import { parseDesign, designContext } from '../src/core/widgets/designer';
import { exportRecipe, localRecipeSpec, parseRecipe } from '../src/core/widgets/recipe';
import branchDirectory from '../docs/examples/branch-directory.nethos-widget.json';

test('the Branch directory template binds a single project and updates the total when rows change', () => {
  const recipe = parseRecipe(JSON.stringify(branchDirectory), METRICS);
  const spec = cleanSpec(localRecipeSpec(recipe, [], 'harbor', []), [{id:'harbor',name:'Harbor'}])!;
  assert.deepEqual(spec.projects,['harbor']);
  assert.equal(spec.query?.source,'branches');
  const data = {kind:'chart' as const, columns:['branch','ahead'], rows:[
    {branch:'mobile',ahead:14}, {branch:'api',ahead:12}, {branch:'other',ahead:25},
  ]};
  const view = (filter = '') => renderWidgetHtml(spec.html!,spec.title,data,filter);
  assert.equal(view().searchable,true);
  assert.match(view().html,/>51</);
  assert.match(view('mobile').html,/>14</);
  assert.doesNotMatch(view('mobile').html,/api|>other/);
  data.rows[0].ahead = 16;
  assert.match(view('mobile').html,/>16</);
});

test('a linked plot and its details use fresh filtered rows and only public columns', () => {
  const data = {kind:'table' as const,columns:[{key:'month',label:'Month'},{key:'count',label:'Commits'}],
    rows:[{month:'2026-10',count:3,_thread:'private'}, {month:'2026-11',count:8,_thread:'private'}]};
  const first = renderWidgetHtml(MONTHLY_WORKSPACE,'Commits',data,'2026-11');
  const plot = JSON.parse(first.plotSource!);
  assert.equal(plot.layer.length,2);
  assert.ok(plot.layer[0].params[0].select);
  assert.deepEqual(plot.data.values,[{month:'2026-11',count:8,label:'2026-11',value:8}]);
  assert.doesNotMatch(first.html,/2026-10|widget-plot|private/);
  data.rows[1].count++;
  assert.equal(JSON.parse(renderWidgetHtml(MONTHLY_WORKSPACE,'Commits',data).plotSource!).data.values[1].value,9);
  const arc = '<widget-plot>{"mark":{"type":"arc","innerRadius":32},"encoding":{"theta":{"field":"value","type":"quantitative"}}}</widget-plot>';
  assert.ok(renderWidgetHtml(arc,'',data).plotSource);
  for (const input of [arc+arc, '<article>'+arc+'</article>',arc.replace('"arc"','"unsupported"'),
    arc.replace('"encoding":','"data":{"values":[{"x":5}]},"encoding":'),arc.replace('"value"','"_thread"')])
    assert.throws(() => renderWidgetHtml(input,'',data));
});

test('HTML views bind current data as text and expose only displayed fields', () => {
  const data = {kind:'table' as const, columns:[{key:'team',label:'Team'},{key:'count',label:'Count'}],
    rows:[{team:'A & B',count:3,_thread:'private reference'}]};
  const html = '<article><h2>{{title}}</h2><widget-rows><details><summary>{{label}}</summary>{{value}} · {{row.count}}</details></widget-rows></article>';
  const first = renderWidgetHtml(html,'<Report>',data);
  assert.match(first.html,/&lt;Report&gt;/);
  assert.match(first.html,/A &amp; B/);
  assert.match(first.html,/3 · 3/);
  assert.doesNotMatch(first.html,/private reference/);
  data.rows[0].count=0;
  assert.match(renderWidgetHtml(html,'Test',data).html,/0 · 0/);
  assert.throws(() => renderWidgetHtml(html.replace('{{row.count}}','{{row._thread}}'),'Test',data),/unavailable column/);
  const many = {...data,rows:Array.from({length:200},() => data.rows[0])};
  const limited = renderWidgetHtml(THREAD_LAYOUT,'Thread activity',many);
  assert.equal(limited.total,200); assert.equal(limited.shown,60);
  assert.equal(renderWidgetHtml(THREAD_LAYOUT,'Test',{...data,rows:[]}).shown,0);
});

test('unsupported HTML fails validation before it can become a layout', () => {
  for (const fragment of ['<script/>','<img src="x"/>','<form/>','<article onclick="do()"/>','<input type="text"/>',
    '<style>@import "other";</style>','<span id="{{value}}"/>','<widget-rows>{{value}}</widget-rows>','<section>']) {
    assert.throws(() => validateWidgetHtml('<widget-rows>'+fragment+'{{label}}</widget-rows>'));
  }
  assert.throws(() => validateWidgetHtml('<p>Static numbers</p>'),/Bind/);
  assert.throws(() => validateWidgetHtml('<p>{{value}}</p>'),/inside/);
});

test('a live layout and designer survive normalization, refinements and portable recipe import', () => {
  const p=[{id:'p',name:'Harbor'}];
  const picked=parseDesign(JSON.stringify({kind:'data',metric:'waiting_on_you',view:'stat',title:'Waiting',html:THREAD_LAYOUT}),p);
  const spec=cleanSpec({...picked,projects:[],designer:{provider:'codex-cli',model:'fixture-model'},onChange:true},p)!;
  assert.deepEqual(spec.designer,{provider:'codex-cli',model:'fixture-model'});
  assert.equal(spec.onChange,true);
  assert.deepEqual(cleanSpec(JSON.parse(JSON.stringify(spec)),p,spec),spec);
  assert.equal(JSON.parse(designContext(p,undefined,spec)).previous.html,THREAD_LAYOUT);
  const shared = exportRecipe(spec);
  assert.equal(shared.version,3);
  assert.doesNotMatch(JSON.stringify(shared),/fixture-model|designer/);
  const imported = localRecipeSpec(parseRecipe(JSON.stringify(shared),METRICS),[],undefined,[]);
  assert.equal(imported.html,spec.html); assert.equal(imported.refreshMin,0); assert.equal(imported.designer,undefined);
  assert.throws(() => cleanSpec({...spec,designer:{provider:'other'}},p));
  assert.throws(() => parseRecipe(JSON.stringify({...shared,version:1}),METRICS));
});

test('widget row filters and ordering run over the matching source data before display limits', () => {
  const template='<widget-rows searchable="true" sortable="true"><p>{{label}} {{value}}</p></widget-rows>';
  const data={kind:'table' as const,columns:[{label:'Branch',key:'branch'},{label:'Commits',key:'count'}],
    rows:[{branch:'Beta',count:5},{branch:'Alpha',count:20},{branch:'Archive',count:10}]};
  assert.equal(renderWidgetHtml(template,'',data,'A','highest').html,'<p>Alpha 20</p><p>Archive 10</p><p>Beta 5</p>');
  assert.equal(renderWidgetHtml(template,'',data,'BE','source').html,'<p>Beta 5</p>');
  assert.equal(renderWidgetHtml(template,'',data,'unknown').total,0);
  assert.equal(renderWidgetHtml(template,'',data,'unknown').available,3);
  assert.equal(data.rows[0].branch,'Beta');
});
