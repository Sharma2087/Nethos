// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CommitHistories } from '../src/core/widgets/commit-history';
import { compute, METRICS, type MetricContext, type PickedProject } from '../src/core/widgets/metrics';
import { validateQuery } from '../src/core/widgets/query';
import { exportRecipe, localRecipeSpec, parseRecipe } from '../src/core/widgets/recipe';
import type { WidgetSpec } from '../src/core/widgets/types';
import { designContext } from '../src/core/widgets/designer';

test('live commit charts follow the configured or explicitly named branch, actual dates, empty months and new tips', async t => {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'nethos-commit-history-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (args: string[], date?: string) => execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture',
    '-c', 'user.email=test@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args], {encoding:'utf8',
    env:{...process.env, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:os.devNull, ...(date ? {GIT_COMMITTER_DATE:date,GIT_AUTHOR_DATE:date} : {})}}).trim();
  git(['init','-qb','production']);
  const commit = (date: string) => git(['commit','--allow-empty','-qm','Fixture'], date);
  commit('2026-01-14T12:00:00'); commit('2026-03-09T12:00:00');
  git(['checkout','-qb','topic']);
  commit('2026-03-11T12:00:00');
  const p: PickedProject = {id:'one',name:'Harbor',branches:[],landed:[],waiting:0,working:0,
    repository:{commonDir:path.join(repo,'.git'),baseBranch:'production',branchNames:['topic','production','private-other']}};
  const now = new Date(2026,2,20,12).getTime();
  const history = new CommitHistories();
  const spec:WidgetSpec = { id:'chart',kind:'query',projects:[],title:'Commits',ask:'Commits',createdAt:now,refreshMin:5,view:'table',
    query:{source:'commits',measure:'count',groupBy:'month',months:3},
    chart:{version:1,dimensions:['month'],measures:['count'],layers:[{mark:'bar',x:'month',y:'count'},{mark:'line',x:'month',y:'count'}],interaction:{type:'range',field:'month'}} };
  const evaluate = async (widget:WidgetSpec) => compute(widget, {now,projects:[p],commitHistory:await history.observe([p],widget.query!,now)} as MetricContext);
  const monthly = await evaluate(spec);
  assert.deepEqual(monthly.data.kind === 'chart' && monthly.data.rows, [
    {month:'2026-01',count:1}, {month:'2026-02',count:0}, {month:'2026-03',count:1},
  ]);
  assert.match(monthly.note,/production @/);
  const topic = {...spec,query:{...spec.query!,filters:[{field:'branch',op:'eq' as const,value:'topic'}]}};
  const stat = {...topic, chart:undefined,view:'stat' as const,query:{...topic.query,groupBy:undefined}};
  const count = async () => {const r=await evaluate(stat);return r.data.kind==='stat' && r.data.value;};
  assert.equal(await count(),'3');
  commit('2026-03-12T12:00:00');commit('2026-04-05T12:00:00');
  assert.equal(await count(),'4');
  assert.deepEqual((await evaluate(spec)).data,monthly.data);
  const recipe = parseRecipe(JSON.stringify(exportRecipe(topic)),METRICS);
  assert.equal(recipe.query?.filters?.[0].value,null);
  const imported = localRecipeSpec(recipe,[],undefined,['topic']);
  assert.deepEqual(imported.chart,spec.chart);assert.deepEqual(imported.query,topic.query);
  const missing = await evaluate({...topic,query:{...topic.query,filters:[{field:'branch',op:'eq',value:'absent'}]}});
  assert.ok(missing.data.kind==='chart' && missing.data.empty);assert.match(missing.note,/absent.*unavailable/);
  const context = designContext([p],p.id,undefined,'Plot branch topic');
  assert.match(context,/production/);assert.match(context,/topic/);assert.doesNotMatch(context,/private-other|\.git/);
});

test('commit windows, branch selectors and interactions are validated before sharing or preview', () => {
  const monthly = {source:'commits',measure:'count',groupBy:'month'};
  assert.equal(validateQuery(monthly,'line').months,12);
  for(const extra of [{months:0},{months:37},{months:2,days:4},{days:91},
    {filters:[{field:'branch',op:'neq',value:'production'}]}]) assert.throws(()=>validateQuery({...monthly,...extra},'table'));
  assert.throws(()=>validateQuery({source:'landings',measure:'count',groupBy:'day',months:4},'line'));
  const recipe = {version:2,format:'nethos.widget',scope:'portfolio',title:'Commits',kind:'query',view:'table',query:monthly,
    chart:{version:1,dimensions:['month'],measures:['count'],layers:[{mark:'line',x:'month',y:'count'}],interaction:{type:'filter',field:'private'}}};
  assert.throws(()=>parseRecipe(JSON.stringify(recipe),METRICS),/dimension/);
});
