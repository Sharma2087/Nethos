// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportRecipe, localRecipeSpec, parseRecipe, recipeBytes } from '../src/core/widgets/recipe';
import { cleanSpec, METRICS } from '../src/core/widgets';
import type { WidgetSpec } from '../src/core/widgets/types';

const base: WidgetSpec = {
  kind: 'data', title: 'Delivery trend', metric: 'merged_per_day', view: 'line', days: 14, groupBy: 'none', cols: 8,
  id: 'sender-card', createdAt: 12, ask: 'Private draft notes', refreshMin: 60, projects: ['private-id'], place: 'private-id',
};
const roundTrip = (spec: WidgetSpec) => parseRecipe(JSON.stringify(exportRecipe(spec)), METRICS);

test('shared metrics preserve their chart, remap destination and create independent manual widgets', () => {
  const r = roundTrip(base);
  for (const value of [base.id, base.ask, base.place!, 'refreshMin', 'createdAt']) assert.ok(!JSON.stringify(r).includes(value));
  const local = [{ id: 'receiver', name: 'Recipient team' }];
  const input = localRecipeSpec(r, [], 'receiver', []);
  const a = cleanSpec(input, local)!;
  const b = cleanSpec(input, local)!;
  assert.deepEqual([a.metric, a.view, a.days, a.cols, a.refreshMin], ['merged_per_day', 'line', 14, 8, 0]);
  assert.deepEqual(a.projects, ['receiver']);
  assert.notEqual(a.id, b.id);
  assert.throws(() => localRecipeSpec(r, [], undefined, []), /Choose the local projects/);
  const home = cleanSpec(localRecipeSpec(r, ['receiver'], undefined, []), local)!;
  assert.deepEqual(home.projects, ['receiver']);
  assert.equal(home.fixedProjects, true);
});

test('query filters keep status and numeric conditions and require local values for identities', () => {
  const r = roundTrip({ ...base, kind: 'query', view: 'bars', query: { source: 'tickets', measure: 'count', groupBy: 'status',
    filters: [{ field: 'featureKey', op: 'eq', value: 'PRIVATE-49' }, { field: 'status', op: 'neq', value: 'dropped' }] } });
  assert.equal(r.query?.filters?.[0].value, null);
  assert.ok(!JSON.stringify(r).includes('PRIVATE-49'));
  assert.throws(() => localRecipeSpec(r, [], 'new', []), /value/);
  const local = localRecipeSpec(r, [], 'new', ['PUBLIC-4']);
  assert.deepEqual(local.query?.filters?.map(f => f.value), ['PUBLIC-4','dropped']);
  const numeric = roundTrip({ ...base, kind: 'query', view: 'stat', query: { source: 'branches', measure: 'count', filters: [{ field: 'behind', op: 'gte', value: 0 }] } });
  assert.equal(localRecipeSpec(numeric, [], 'new', []).query?.filters?.[0].value, 0);
});

test('brief shares the editable prompt, with no sender output, account or schedule', () => {
  const spec = { ...base, kind: 'brief' as const, prompt: 'Summarize release risks', data: { text: 'Confidential answer' }, model: 'private-model' };
  const r = roundTrip(spec);
  assert.equal(r.prompt, spec.prompt);
  for (const value of [spec.data.text, spec.model, spec.ask]) assert.ok(!JSON.stringify(r).includes(value));
  assert.equal(localRecipeSpec(r, [], 'recipient', []).refreshMin, 0);
});

test('connected tools export only field hints and portable statuses and require local setup', () => {
  const spec: WidgetSpec = { ...base, kind: 'connector', connector: {
    tool: { provider: 'codex', server: 'private-host', tool: 'private-tool', fingerprint: 'private-hash' },
    args: { projectId: 'OLDTEAM', query: '/private/folder' }, rowsPath: 'tasks', idPath: 'id', statusPath: 'labels',
    scopeValue: 'OLDTEAM', scopePath: 'project', scopeArgPath: 'projectId', openValues: ['OPEN'], doneValues: ['Label_421'],
  } };
  const r = roundTrip(spec);
  for (const value of ['private-host','private-tool','private-hash','OLDTEAM','/private/folder','Label_421']) assert.ok(!JSON.stringify(r).includes(value));
  assert.deepEqual(r.fields?.openValues, ['OPEN']);
  assert.equal(r.fields?.doneValues, undefined);
  assert.equal(r.fields?.scopeArgPath, 'projectId');
  assert.throws(() => localRecipeSpec(r, ['new'], undefined, []), /project Overview/);
  assert.equal(localRecipeSpec(r, [], 'new', []).connector, undefined);
});

test('unknown versions, bad shapes, oversized input and embedded executable or local settings fail before preview', () => {
  const good = roundTrip(base);
  const raw = (o: unknown) => parseRecipe(JSON.stringify(o), METRICS);
  for (const patch of [{version: 2}, {format: 'other'}, {kind: 'script'}, {id: 'existing'}, {place: 'old'}, {refreshMin: 5}, {run: 'go'}, {view: 'pie'}, {days: -2}, {cols: 2}]) {
    assert.throws(() => raw({ ...good, ...patch }));
  }
  assert.throws(() => parseRecipe('x'.repeat(recipeBytes + 1), METRICS), /24 KiB/);
  assert.throws(() => parseRecipe('{', METRICS), /complete/);
  const query = { format: good.format, version: 1, scope: 'portfolio', title: 'A chart', kind: 'query', view: 'bars', query: { source: 'tickets', measure: 'count', groupBy: 'status' } };
  assert.throws(() => raw({ ...query, query: { ...query.query, filters: [{field: 'assignee', op: 'eq', value: 'Private Person'}] } }), /mapped/);
  assert.throws(() => raw({ ...query, query: { ...query.query, sql: 'run' } }));
  assert.throws(() => parseRecipe(JSON.stringify(good).replace('{','{"__proto__":{},'), METRICS));
});

import {latestComplete} from '../src/core/widgets/appearance';
test('portable appearance retains colors, settings and a relative opening month without private bindings',()=>{
  const appearance={start:'#9845bd',end:'#FF8052',opacity:72,glass:true,initial:'latest',colors:{running:'#12cc99'}};
  const recipe=roundTrip({...base,appearance});
  const local=localRecipeSpec(recipe,['other'],undefined,[]);
  assert.deepEqual(cleanSpec(local,[{id:'other',name:'Other'}])?.appearance,appearance);
  assert.equal(latestComplete(new Date(2026,0,31).getTime()),'2025-12');
  for(const invalid of [{start:'orange'},{initial:'2026-13'},{colors:{private:'#991515'}},{opacity:101},{glass:'yes'},{extra:true}])
    assert.throws(()=>parseRecipe(JSON.stringify({...recipe,appearance:{...appearance,...invalid}}),METRICS));
});

test('saved interactive groups distinguish zero, unavailable data and incompatible schemas',async()=>{
  const {activityColors,validGroups,readAppearance}=await import('../src/core/widgets/appearance');
  const table={kind:'table' as const,columns:[{key:'x',label:'Month'},{key:'value',label:'commits'}],rows:[{x:'2026-08',value:0}]};
  assert.ok(validGroups(table));
  assert.ok(validGroups({...table,rows:[]}));
  assert.equal(validGroups({...table,columns:[]}),false);
  assert.equal(validGroups({...table,rows:[...table.rows,...table.rows]}),false);
  for(const value of [-1,NaN,Infinity,'5',undefined]) assert.equal(validGroups({...table,rows:[{x:'x',value}]}),false);
  assert.equal(validGroups({kind:'stat',value:'—',label:'unavailable'}),false);
  const appearance={start:'#d94940',end:'#41c299',opacity:91,glass:true,checklist:true};
  assert.deepEqual(readAppearance(appearance),appearance);
  assert.equal(new Set(Object.values(activityColors(appearance))).size,4);
  assert.equal(activityColors({...appearance,colors:{running:'#ff751e'}}).running,'#ff751e');
  assert.throws(()=>readAppearance({...appearance,checklist:1}));
});
