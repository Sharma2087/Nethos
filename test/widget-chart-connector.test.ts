// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('a task chart keeps the reviewed project binding on share and requires a local receipt to save',async t=>{
  const root=mkdtempSync(path.join(os.tmpdir(),'nethos-task-chart-'));process.env.NETHOS_DATA=root;
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {Widgets}=await import('../src/core/widgets');
  const {exportRecipe,parseRecipe,localRecipeSpec}=await import('../src/core/widgets/recipe');
  const p={id:'chart-team',name:'Chart team',root};
  const widgets=new Widgets({current:async()=>({projects:[p]})} as never,{} as never,{} as never);
  const connector={mode:'snapshot',tool:{provider:'codex',server:'sample',tool:'list_tasks',fingerprint:'user-import'},args:{},rowsPath:'items',idPath:'id',statusPath:'state',
    scopePath:'project',scopeValue:'internal-124',openValues:['Open'],doneValues:['Done']};
  const chart={version:1,dimensions:['status'],measures:['count'],categories:['open','finished'],layers:[{mark:'arc',angle:'count',color:'status'}]};
  const raw={id:'reviewed-task-pie',kind:'connector',place:p.id,connector,chart};
  const result=await widgets.preview(raw,undefined,{payload:{items:[{project:'internal-124',id:'1',state:'Done'},{project:'elsewhere',id:'2',state:'Open'}]}});
  assert.equal(result.data?.kind,'chart');assert.deepEqual(result.data.rows,[{status:'open',count:0},{status:'finished',count:1}]);
  await assert.rejects(widgets.save(result.spec,undefined,null),/Preview/);
  const saved=await widgets.save(result.spec,undefined,null,result.receipt);assert.deepEqual(saved.spec.chart,chart);
  const json=JSON.stringify(exportRecipe(saved.spec));assert.doesNotMatch(json,/internal-124|chart-team|list_tasks/);
  const imported=localRecipeSpec(parseRecipe(json,[]),[],'another-team',[]);
  assert.deepEqual(imported.chart,chart);assert.equal(imported.connector,undefined);
});
