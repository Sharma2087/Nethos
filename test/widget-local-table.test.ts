// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LOCAL_TABLE_BYTES, numericColumns, parseLocalTable, validateLocalTable } from '../src/core/widgets/local-table';
import { renderWidgetHtml } from '../src/core/widgets/html-view';
import { DesignDrafts } from '../src/core/widgets/drafts';
import { widgetContext } from '../src/core/widgets/studio';
import { exportRecipe } from '../src/core/widgets/recipe';

test('CSV and JSON import preserve quoted fields, IDs, signed numbers and declared columns', () => {
  const table = parseLocalTable('\uFEFFTeam,Run ID,Minutes\r\n"API, ""public""",007,-1.5\r\n"Test\nrunner",008,0\r\n');
  assert.deepEqual(table, {columns:['Team','Run_ID','Minutes'], rows:[
    {Team:'API, "public"', Run_ID:'007', Minutes:-1.5}, {Team:'Test\nrunner', Run_ID:'008', Minutes:0},
  ]});
  assert.deepEqual(numericColumns(table), ['Minutes']);
  assert.deepEqual(parseLocalTable(JSON.stringify(table.rows)), table);
  const renamed = parseLocalTable('[{"name":"host","label":"queue","value":3}]');
  const plot = renderWidgetHtml('<widget-plot>{"mark":"bar","encoding":{"x":{"field":"label"},"y":{"field":"value"}}}</widget-plot>',
    'Queue', {kind:'chart',...renamed});
  assert.deepEqual(JSON.parse(plot.plotSource!).data.values, renamed.rows);
});

test('reject malformed, hidden, ambiguous or oversized table data before rendering', () => {
  for (const source of ['team,count\nx','count,count\na,1', 'A B,A_B\na,1', 'team,count\n"app,13',
    'team,count\n"app"x,1', 'team,count\napp,', 'team,count\napp,1e400',
    'team,count\n'+ 'x'.repeat(513) + ',1', 'team,count\n' + 'api,1\n'.repeat(501),
    'team,count\nx,1\n'+' '.repeat(LOCAL_TABLE_BYTES), 'team,constructor\na,1', '_url,count\nx,1',
    '[{"app":"foo","count":1},{"bar":"foo","count":2}]', '[{"count":1,"meta":{"nested":1}}]',
    '[{"count":1,"meta":false}]', '[{"count":1,"__proto__":"x"}]', '{"name":"foo","count":10}'])
    assert.throws(() => parseLocalTable(source), Error, source.slice(0, 24));
  const columns = ['app','count'];
  assert.throws(() => validateLocalTable({columns, rows:[{app:'mobile',count:4,_thread:'hidden'}]}));
  assert.throws(() => validateLocalTable({columns, rows:[{app:'mobile',count:Infinity}]}));
  assert.throws(() => validateLocalTable({columns, rows:[{app:'mobile',count:4}],path:'/example'}));
});

test('a disconnected dashboard survives reopening, verifies replacements and keeps private values out of every designer', async t => {
  const scratch = mkdtempSync(join(tmpdir(), 'widget-import-'));
  process.env.NETHOS_DATA = scratch;
  process.env.NETHOS_NO_SECRETS = '1';
  t.after(() => rmSync(scratch, {recursive:true,force:true}));
  const {Widgets, WidgetConflict} = await import('../src/core/widgets');
  // A Home file does not need an engine scan, model, project or tool.
  const runtime = () => new Widgets({} as never, {} as never, {} as never);
  const widgets = runtime();
  const localTable = parseLocalTable('feature,status,count\nprivate-team,blocked,2\napi,open,5');
  const html = '<widget-canvas group="feature" measure="count" split="status" view="bars"/><p>{{sum.count}}</p>';
  const draft = {id:'saved-local',title:'Team queues',kind:'snapshot',localTable,html};
  const preview = await widgets.preview(draft);
  assert.deepEqual(preview.data, {kind:'chart',...localTable});
  assert.equal(renderWidgetHtml(html,'',preview.data!).html,'<p>7</p>');
  assert.deepEqual(await widgets.list(), []);
  const first = await widgets.save(preview.spec,undefined,null);
  assert.deepEqual(await runtime().list(),[first]);
  assert.equal(first.spec.refreshMin,0);
  assert.ok(first.at && first.at === first.spec.importedAt);
  assert.throws(() => widgets.refreshSource(first.spec.id), /Import/);
  await assert.rejects(widgets.save({...draft,refreshMin:15}),/only update/);
  await assert.rejects(widgets.preview({...draft,onChange:true}),/only update/);
  await assert.rejects(widgets.save({...draft,localTable:parseLocalTable('branch,status,count\napp,open,3')}),/column/);
  assert.deepEqual(await runtime().list(),[first]);
  assert.throws(() => exportRecipe(first.spec),/stay local/);
  assert.throws(() => widgetContext(first,[],'ask',true,true,'',{provider:'codex-cli'}),/stay local/);
  await assert.rejects(widgets.draft('Explain',undefined,first.spec),/stay local/);
  await assert.rejects(widgets.studio({action:'ask', expected:first.spec}),/stay local/);
  const jobFile=join(scratch,'drafts.json');
  const drafts = new DesignDrafts(jobFile,async () => {throw Error('Unexpected design request');},()=>{});
  assert.throws(()=>drafts.start({id:randomUUID(),previous:first.spec,ask:'Edit layout'}),/stay local/);
  assert.equal(existsSync(jobFile),false);

  const next = await widgets.save({...first.spec,localTable:parseLocalTable('feature,status,count\napi,open,8')}, undefined, first.spec);
  assert.equal(readFileSync(join(scratch,'widgets.json'),'utf8').includes('private-team'),false);
  await assert.rejects(widgets.save(first.spec,undefined,first.spec), WidgetConflict);
  widgets.remove(next.spec.id,next.spec);
  assert.deepEqual(await runtime().list(),[]);
  const [removed] = runtime().removed();
  widgets.manageRemoved('restore',removed.id,'',removed.token);
  assert.deepEqual(await runtime().list(),[next]);
  const project = new Widgets({current:async()=>({projects:[{id:'harbor',name:'Harbor'}]})} as never, {} as never, {} as never);
  const saved = await project.save({...draft,id:'project-local',place:'harbor'},undefined,null);
  assert.deepEqual(await runtime().list('harbor'),[saved]);
  assert.deepEqual(await runtime().list(),[next]);

  const mixed = runtime();
  Object.assign(mixed, {context: async () => ({all:[], now:Date.now()})});
  await mixed.save({id:'scan-brief',kind:'brief',prompt:'Report',refreshMin:0},'Reviewed text',null);
  Object.assign(mixed, {context: async () => { throw Error('No current scan'); }});
  const [file, dependent] = await mixed.list();
  assert.deepEqual(file,next);
  assert.match(dependent.error!,/unavailable/);
});
