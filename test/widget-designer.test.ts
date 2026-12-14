// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentProvider, AskInput } from '../src/core/agent/types';
import type { Engine } from '../src/core/engine';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-widget-designer-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));
const projects = [{ id: 'one', name: 'Harbor' }, { id: 'two', name: 'Other team' }];
const query = { source: 'branches', measure: 'count', groupBy: 'state', filters: [{ field: 'ahead', op: 'gte', value: 2 }] };

async function fixture(provider: string) {
  const { Widgets } = await import('../src/core/widgets');
  const { DEFAULT_SETTINGS } = await import('../src/core/settings');
  const { PROVIDERS } = await import('../src/core/agent');
  const agent = { ...DEFAULT_SETTINGS.agent, model: 'fixture-designer', effort: 'high', provider };
  const widgets = new Widgets({ settings: { agent } } as Engine, {} as never, {} as never);
  const picked = projects.map(p => ({ ...p, branches: [], landed: [], waiting: 0, live: 0 }));
  Object.assign(widgets, { context: async () => ({
    now: Date.now(), picked, all: projects, home: { projects, needs: [], timeline: [], branches: [] },
    sessions: [], work: new Map(), threads: new Map(),
  }) });
  return { agent, widgets, provider: PROVIDERS.find(p => p.id === provider)! };
}

test('configured designer sees only its scope and preserves the original widget when refining', async t => {
  const fix = await fixture('codex-cli');
  const requests: AskInput[] = [];
  t.mock.method(fix.provider, 'ask', (async (input, emit) => {
    requests.push(input);
    assert.deepEqual(readdirSync(input.cwd), []);
    emit({ type: 'text', text: JSON.stringify({ kind: 'query', title: 'Advanced branches', view: requests.length === 1 ? 'bars' : 'table', query }) });
  }) satisfies AgentProvider['ask']);
  const first = await fix.widgets.draft('Group branches two commits ahead by state', 'one');
  assert.deepEqual([first.how, first.model, first.result.spec.place, first.result.spec.query], ['model', 'fixture-designer', 'one', query]);
  assert.ok(!first.result.error);
  const spec = { ...first.result.spec, cols: 8, refreshMin: 15 };
  const second = await fix.widgets.draft('Use a table', 'one', spec);
  assert.deepEqual([second.result.spec.id, second.result.spec.createdAt, second.result.spec.ask, second.result.spec.view, second.result.spec.cols, second.result.spec.refreshMin],
    [spec.id, spec.createdAt, spec.ask, 'table', 8, 15]);
  for (const req of requests) {
    assert.equal(req.model, 'fixture-designer'); assert.equal(req.effort, 'high'); assert.equal(req.widgetOnly, true);
    assert.equal(existsSync(req.cwd), false);
    assert.ok(!req.context.includes('Other team'));
  }
  assert.deepEqual(JSON.parse(requests[1].context).previous.query, query);
  assert.deepEqual(await fix.widgets.list('one'), []);
  await assert.rejects(fix.widgets.draft('Use a table', 'two', spec), /original project/);
  assert.equal(requests.length, 2);
  const { codexAskArgs } = await import('../src/core/agent/cli');
  const args = codexAskArgs(requests[0]);
  assert.ok(['--ephemeral', '--ignore-user-config', '--ignore-rules', 'read-only', 'never', 'features.multi_agent=false', 'features.apps=false', 'features.shell_tool=false', 'features.hooks=false'].every(x => args.includes(x)));
  assert.ok(!args.includes('resume'));
});

test('unavailable data, wrong projects, invalid recipes and failed runs cannot become an unrelated widget', async t => {
  const { widgets, provider } = await fixture('claude-cli');
  let answer: Record<string, unknown> | undefined;
  t.mock.method(provider, 'ask', (async (input, emit) => {
    assert.equal(input.transcriptOnly, true);
    emit(answer ? { type: 'text', text: JSON.stringify(answer) } : { type: 'error', message: 'Fixture connection offline' });
  }) satisfies AgentProvider['ask']);
  const draft = (request = 'Plot the incident rate', place?: string) => widgets.draft(request, place);
  answer = { kind: 'unsupported', reason: 'Incident history is unavailable.' };
  await assert.rejects(draft(), /Incident history is unavailable/);
  answer = { kind: 'query', title: 'Example', view: 'bars', query: { ...query, measure: 'invented' } };
  await assert.rejects(draft());
  answer = { kind: 'data', metric: 'merged_per_day', title: 'Fake', html: '<script>' };
  await assert.rejects(draft('Merged per day'), /invalid widget/);
  answer = { kind: 'data', metric: 'merged_per_day', title: 'Wrong team', projectNames: ['Other team'] };
  await assert.rejects(draft('Merges', 'one'), /outside this widget/);
  answer = undefined;
  await assert.rejects(draft('Tickets supporting incident rate by week'), /Fixture connection offline/);
  const preset = await draft('Merges per day, last two weeks', 'one');
  assert.equal(preset.how, 'words');
  assert.equal(preset.result.spec.days, 14);
  assert.equal((await draft('Merges per day for the last two weeks', 'one')).result.spec.days, 14);
  assert.deepEqual(await widgets.list('one'), []);
});

test('the API designer uses the configured API model and rejects a partial result on provider failure', async t => {
  const { agent, provider } = await fixture('anthropic-api');
  const { widgetText } = await import('../src/core/widgets/designer');
  agent.model = ''; agent.effort = ''; agent.anthropicModel = 'fixture-api-model'; agent.anthropicEffort = 'medium';
  t.mock.method(provider, 'ask', (async (input, emit) => {
    assert.equal(input.model, 'fixture-api-model'); assert.equal(input.effort, 'medium');
    assert.equal(input.quick, true);
    emit({ type: 'text', text: '{"kind":"brief"}' });
    emit({ type: 'error', message: 'Provider stopped before finishing.' });
  }) satisfies AgentProvider['ask']);
  await assert.rejects(widgetText(agent, 'design', 'Harbor', 'review cash flow'), /Provider stopped before finishing/);
});

test('both chosen CLI providers receive the chart request and preserve the binding on a style change',async t=>{
  const {EXAMPLE_CHART}=await import('../src/core/widgets/chart-spec');
  const {claudeAskArgs,codexAskArgs}=await import('../src/core/agent/cli');
  for (const id of ['codex-cli','claude-cli']) {
    const {widgets,provider}=await fixture(id);
    const requests:AskInput[]=[];
    t.mock.method(provider,'ask',(async(input,emit)=>{
      requests.push(input);
      const chart=structuredClone(EXAMPLE_CHART);
      if (requests.length===2) {chart.layers[0].innerRadius=45;chart.layers[0].opacity=0.75;}
      emit({type:'text',text:JSON.stringify({kind:'query',title:'Agent status',view:'table',query:{source:'threads',measure:'count',groupBy:'statusClass'},chart})});
    }) satisfies AgentProvider['ask']);
    const first=await widgets.draft('A pie chart of blocked versus running agents','one');
    const next=await widgets.draft('Make it a donut','one',first.result.spec);
    assert.equal(first.result.data?.kind,'chart');assert.equal(first.model,'fixture-designer');
    assert.equal(next.result.spec.chart?.layers[0].innerRadius,45);
    assert.deepEqual(next.result.spec.query,first.result.spec.query);
    assert.deepEqual(JSON.parse(requests[1].context).previous.chart,first.result.spec.chart);
    const args=id==='codex-cli'?codexAskArgs(requests[0]):claudeAskArgs(requests[0]);
    assert.ok(args.includes('fixture-designer'));
    assert.doesNotMatch(requests[0].context,/Other team/);
  }
});

test('per-design catalog choices reach the chosen provider without changing global settings',async t=>{
  const {widgets,agent} = await fixture('anthropic-api');
  const {PROVIDERS}=await import('../src/core/agent');
  Object.assign(widgets,{catalog:async()=>({claude:{models:[{id:'fixture-claude'}]},codex:{models:[{id:'fixture-codex'}]}})});
  for (const [provider,model] of [['claude-cli','fixture-claude'],['codex-cli','fixture-codex']]) {
    const host=PROVIDERS.find(p=>p.id===provider)!;
    let calls=0;
    t.mock.method(host,'ask',(async(input,emit)=>{
      calls++;assert.equal(input.model,model);
      emit({type:'text',text:JSON.stringify({kind:'data',title:'Landings',metric:'merged_per_day'})});
    }) satisfies AgentProvider['ask']);
    const result=await widgets.draft('Merges per day',undefined,undefined,undefined,{provider,model});
    await assert.rejects(widgets.draft('Merges per day',undefined,undefined,undefined,{provider,model:'not-in-catalog'}),/catalog/);
    assert.equal(result.model,model);assert.equal(calls,1);
    assert.equal(agent.provider,'anthropic-api');assert.equal(agent.model,'fixture-designer');
  }
});

test('a saved brief refreshes with its selected designer when the global provider differs', async t => {
  const { widgets, agent } = await fixture('codex-cli');
  const { PROVIDERS } = await import('../src/core/agent');
  const used: AskInput[] = [];
  const claude = PROVIDERS.find(p => p.id === 'claude-cli')!;
  t.mock.method(claude,'ask',(async (input,emit) => {
    used.push(input);
    emit({type:'text',text:'Fixture brief '+used.length});
  }) satisfies AgentProvider['ask']);
  const designer = {provider:'claude-cli',model:'fixture-brief'};
  Object.assign(widgets,{catalog:async () => ({claude:{models:[{id:designer.model}]}})});
  const preview = await widgets.preview({kind:'brief',title:'Provider check',prompt:'Summarize these projects',designer,refreshMin:0});
  assert.equal(preview.data?.kind,'brief');
  assert.equal(agent.provider,'codex-cli');
  await widgets.save(preview.spec,'Fixture brief 1');
  await widgets.run(preview.spec.id);
  assert.deepEqual(used.map(input => input.model),['fixture-brief','fixture-brief']);
  const saved=(await widgets.list()).find(r => r.spec.id===preview.spec.id);
  assert.equal(saved?.data?.kind==='brief' && saved.data.text,'Fixture brief 2');
});
