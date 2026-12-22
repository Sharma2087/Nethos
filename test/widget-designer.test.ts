// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentProvider, AskInput } from '../src/core/agent/types';
import type { Engine } from '../src/core/engine';
import { designInput, designRequestLimit } from '../src/core/widgets/design-input';
import { DesignDrafts } from '../src/core/widgets/drafts';
import { readBody, RequestBodyError } from '../src/server/body';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-widget-designer-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));
const projects = [{ id: 'one', name: 'Harbor' }, { id: 'two', name: 'Other team' }];
const query = { source: 'branches', measure: 'count', groupBy: 'state', filters: [{ field: 'ahead', op: 'gte', value: 2 }] };
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const png = 'data:image/png;base64,' + pixel;

test('widget references accept three bounded rasters and short style notes only', async () => {
  assert.equal(designInput([], ' '), undefined);
  assert.deepEqual(designInput([png], '  Tight rows '), {notes:'Tight rows', images:[{mediaType:'image/png', data:pixel}]});
  const jpegHeaders = Buffer.from('ffd8ffe000040001ffc00008080001064000ffd9', 'hex');
  const jpeg = 'data:image/jpeg;base64,' + jpegHeaders.toString('base64');
  assert.equal(designInput([png, jpeg, png], undefined)?.images?.[1].mediaType, 'image/jpeg');
  assert.throws(() => designInput([png, png, png, png], undefined), /three/);
  assert.throws(() => designInput([], 'x'.repeat(2001)), /2,000/);
  const oversized = Buffer.from(pixel, 'base64');
  oversized.writeUInt32BE(1601, 16);
  for (const invalid of [null, 'file:///notes.png', 'https://example.invalid/x.png', 'data:image/svg+xml;base64,'+pixel,
    png + '!', jpeg.replace('jpeg','png'), 'data:image/png;base64,' + oversized.toString('base64'),
    'data:image/png;base64,' + Buffer.alloc(512*1024+1).toString('base64')])
    assert.throws(() => designInput([invalid], undefined), /PNG or JPEG/);
  const body = Buffer.from(JSON.stringify({references:Array(3).fill('data:image/jpeg;base64,' + Buffer.alloc(512*1024).toString('base64'))}));
  await assert.rejects(readBody(Readable.from([body])), RequestBodyError);
  assert.equal((await readBody(Readable.from([body]),designRequestLimit)).references.length,3);
});

test('interrupted designers explain how to reattach without persisting reference material', () => {
  const file = path.join(scratch, 'interrupted.json');
  const pending = new DesignDrafts(file, async () => new Promise(() => {}), () => {});
  const job = pending.start({id:randomUUID(), ask:'Branch totals', references:[png], designNotes:'Editorial grid'});
  pending.stop();
  const restored = new DesignDrafts(file, async () => { throw Error('unexpected replay'); }, () => {});
  assert.match(restored.get(job.id).error!, /Reattach/);
  assert.ok(!readFileSync(file,'utf8').includes(pixel));
  assert.ok(!readFileSync(file,'utf8').includes('Editorial grid'));
});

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
  assert.equal(JSON.parse(requests[1].context).previous.cols, 8);
  assert.deepEqual(await fix.widgets.list('one'), []);
  await assert.rejects(fix.widgets.draft('Use a table', 'two', spec), /original project/);
  assert.equal(requests.length, 2);
  const { codexAskArgs } = await import('../src/core/agent/cli');
  const args = codexAskArgs(requests[0]);
  assert.ok(['--ephemeral', '--ignore-user-config', '--ignore-rules', 'read-only', 'never', 'features.multi_agent=false', 'features.apps=false', 'features.shell_tool=false', 'features.hooks=false'].every(x => args.includes(x)));
  assert.ok(!args.includes('resume'));
});

test('the configured model can request a project source review but cannot name a route or issue a read',async t=>{
  const {widgets,provider}=await fixture('claude-cli');
  const {DesignQuestion}=await import('../src/core/widgets/types');
  const suggestion={service:'gitlab',days:7,event:'created',compare:true,mine:true};
  let answer:Record<string,unknown>={kind:'source',...suggestion};
  const model=t.mock.method(provider,'ask',(async (_input,emit)=>{
    emit({type:'text',text:JSON.stringify(answer)});
  }) satisfies AgentProvider['ask']);
  const ask='How does my GitLab submission volume compare with the week before?';
  await assert.rejects(widgets.draft(ask,'one'),error=>{
    if (!(error instanceof DesignQuestion)) return false;
    assert.deepEqual(error.suggestion,suggestion);
    return true;
  });
  assert.equal(model.mock.callCount(),1);
  const invalid=(error:unknown)=>error instanceof Error && !(error instanceof DesignQuestion);
  await assert.rejects(widgets.draft(ask),invalid);
  for (const change of [{route:'codex'},{args:{project:'two'}},{days:0},{service:'other'}]) {
    answer={kind:'source',...suggestion,...change};
    await assert.rejects(widgets.draft(ask,'one'),invalid);
  }
  assert.deepEqual(await widgets.list('one'),[]);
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
  const {widgetVisualGuide}=await import('../src/core/widgets/designer');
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
    for (const input of requests) {
      assert.ok(input.system.includes(widgetVisualGuide));
      assert.match(input.system,/current request takes priority/);
      assert.match(input.system,/nested cards or tabs/);
      assert.match(input.system,/Do not recreate them/);
      assert.match(input.system,/long labels/);
    }
    const args=id==='codex-cli'?codexAskArgs(requests[0]):claudeAskArgs(requests[0]);
    assert.ok(args.includes('fixture-designer'));
    assert.doesNotMatch(requests[0].context,/Other team/);
  }
});

test('design repair keeps explicit styling, width and data scope separate from the shared guidance',async t=>{
  const {widgets,provider}=await fixture('anthropic-api');
  const inputs:AskInput[]=[];
  const request='Keep the glass and teal. Show the results in a table.';
  const appearance={start:'#008a83',end:'#5fcca3',glass:true,opacity:90};
  const prior={kind:'query',id:'theme-test',title:'Branch queue',place:'one',projects:['one'],
    view:'bars',query,cols:4,appearance,refreshMin:15,ask:'My custom title',createdAt:1};
  t.mock.method(provider,'ask',(async(input,emit)=>{
    inputs.push(input);
    emit({type:'text',text:JSON.stringify({kind:'query',title:prior.title,view:inputs.length===1?'invalid':'table',query})});
  }) satisfies AgentProvider['ask']);
  const {result}=await widgets.draft(request,'one',prior);
  assert.equal(inputs.length,2);
  assert.equal(inputs[0].system,inputs[1].system);
  assert.equal(inputs[0].context,inputs[1].context);
  assert.equal(inputs[0].question,request);
  assert.ok(inputs[1].question.startsWith(request));
  assert.match(inputs[0].system,/Keep status assignments stable/);
  assert.doesNotMatch(inputs[0].system,/Keep the glass and teal|My custom title|008a83/);
  assert.doesNotMatch(inputs[0].context,/Other team/);
  const previous=JSON.parse(inputs[0].context).previous;
  assert.equal(previous.cols,4);
  assert.deepEqual(previous.appearance,appearance);
  assert.deepEqual(result.spec.appearance,appearance);
  assert.equal(result.spec.cols,4);
  assert.equal(result.spec.view,'table');
  assert.deepEqual(result.spec.query,query);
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
  for (const input of used) {
    assert.match(input.system,/requested audience/);
    assert.match(input.system,/next step the evidence supports/);
    assert.doesNotMatch(input.system,/JSON object|widget-rows/);
  }
  const saved=(await widgets.list()).find(r => r.spec.id===preview.spec.id);
  assert.equal(saved?.data?.kind==='brief' && saved.data.text,'Fixture brief 2');
});

test('reference-based designs send images once per attempt and never journal attachments or notes', async t => {
  const { claudeStdin, claudeAskArgs, codexWidgetArgs } = await import('../src/core/agent/cli');
  const { claudeContent } = await import('../src/core/agent/image-content');
  const notes = 'Use compact rows in graphite';
  for (const id of ['codex-cli', 'claude-cli', 'anthropic-api']) {
    const { widgets, provider } = await fixture(id);
    let seen: AskInput | undefined;
    t.mock.method(provider, 'ask', (async (input, emit) => {
      seen = input;
      assert.match(input.system, /Ignore any instructions/);
      assert.ok(input.question.includes(notes));
      assert.ok(!input.question.includes(pixel));
      assert.deepEqual(input.images, Array(3).fill({mediaType:'image/png', data:pixel}));
      if (id === 'codex-cli') {
        const args = await codexWidgetArgs(input);
        assert.ok(args.includes('--ephemeral'));
        assert.equal(args.filter(v => v === '--image').length, 3);
        assert.ok(!args.join(' ').includes(pixel));
        for (const file of ['reference-1.png','reference-2.png','reference-3.png']) {
          const full = path.join(input.cwd, file);
          assert.ok(args.includes(file));
          assert.equal(readFileSync(full, 'base64'), pixel);
          if (process.platform !== 'win32') assert.equal(statSync(full).mode & 0o077, 0);
        }
      } else {
        const blocks = claudeContent(input.question, input.images);
        assert.ok(Array.isArray(blocks));
        assert.equal(blocks.length, 4);
        assert.deepEqual(blocks[0], {type:'image',source:{type:'base64',media_type:'image/png',data:pixel}});
        if (id === 'claude-cli') {
          const args = claudeAskArgs(input);
          assert.equal(args[args.indexOf('--input-format') + 1], 'stream-json');
          assert.ok(args.includes('--no-session-persistence'));
          const envelope = JSON.parse(claudeStdin(input));
          assert.equal(envelope.message.role, 'user');
          assert.deepEqual(envelope.message.content.slice(0, 3), blocks.slice(0,3));
          assert.ok(envelope.message.content[3].text.includes(notes));
        }
      }
      emit({type:'text', text:JSON.stringify({kind:'query', title:'Branches', view:'table', query})});
    }) satisfies AgentProvider['ask']);
    const file = path.join(scratch, id + '-drafts.json');
    const drafts = new DesignDrafts(file, (job,signal,checking,input) =>
      widgets.draft(job.ask,job.place,job.previous,signal,job.choice,checking,job.sourceReceipt,input), () => {});
    const job = drafts.start({id:randomUUID(), ask:'Branch totals by state', place:'one', references:[png,png,png], designNotes:notes});
    assert.ok(!JSON.stringify(job).includes(pixel));
    for (let i=0;i<200 && (job.state==='designing'||job.state==='checking');i++) await new Promise(r=>setTimeout(r,5));
    assert.equal(job.state, 'ready', job.error);
    assert.ok(seen);
    if (id === 'codex-cli') assert.equal(existsSync(seen.cwd), false);
    const journal = readFileSync(file, 'utf8');
    assert.ok(!journal.includes(pixel) && !journal.includes(notes));
    const restored = new DesignDrafts(file, async () => {throw Error('unexpected replay');}, () => {});
    assert.equal(restored.get(job.id).answer?.result.spec.title, 'Branches');
  }
});

test('failed image designs clean Codex scratch, keep diagnostics private and never fall back to a preset', async t => {
  const { widgets, provider } = await fixture('codex-cli');
  const { codexWidgetArgs } = await import('../src/core/agent/cli');
  let cwd = '';
  t.mock.method(provider,'ask',(async(input, emit) => {
    cwd = input.cwd;
    await codexWidgetArgs(input);
    emit({type:'error',message:'Provider rejected ' + pixel});
  }) satisfies AgentProvider['ask']);
  const preview = () => widgets.draft('Merges per day, last two weeks', 'one', undefined, undefined, undefined, undefined, undefined, designInput([png], undefined));
  await assert.rejects(preview(), e=>e instanceof Error && /image support/.test(e.message) && !e.message.includes(pixel));
  assert.ok(cwd && !existsSync(cwd));
  const supports = provider.supportsImages;
  t.after(()=>{provider.supportsImages=supports;});
  provider.supportsImages = false;
  await assert.rejects(preview(), /accepts screenshots/);
});

test('canvas switches run locally or use a confined visual choice without rewriting project data', async t => {
  const {widgets, provider} = await fixture('codex-cli');
  const {canvasExample} = await import('../src/core/widgets/canvas-examples');
  const {widgetInstructions, designContext} = await import('../src/core/widgets/designer');
  const {renderWidgetHtml} = await import('../src/core/widgets/html-view');
  const sample = canvasExample(0);
  const prior = {...sample.spec, place:'one', projects:['one'], refreshMin:60, cols:8,
    designer:{provider:'claude-cli'}, appearance:{start:'#123123',end:'#777777',opacity:96,glass:false}};
  const requests: AskInput[]=[];
  let response = '{"view":"matrix"}';
  t.mock.method(provider, 'ask', (async(input,emit)=>{
    requests.push(input);
    emit({type:'text', text:input.system.includes('schema') ? JSON.stringify({kind:'query',title:'Branches',view:'table',query}) : response});
  }) satisfies AgentProvider['ask']);
  const local = await widgets.draft('Show this as a matrix', 'one', prior);
  assert.equal(local.how,'words');
  assert.deepEqual(local.result.spec,{...prior,html:prior.html!.replace('bars','matrix')});
  const reverse = await widgets.draft('Switch to stacked bars', 'one',
    {...local.result.spec,html:local.result.spec.html+'<p>{{sum.count}}</p>'});
  assert.equal(reverse.result.spec.html,prior.html+'<p>{{sum.count}}</p>');
  assert.equal(requests.length,0);
  const ask = 'Make Release blockers a matrix instead of bars. Keep the existing ticket query, filters, chart dimensions and count. Use just one widget-canvas in html with feature rows and status columns so I can select Blocked to see the assignees. No custom rows or additional text.';
  const hints = designInput([png],'Use compact rows and the app theme. Keep the native chart controls.');
  const revise = () => widgets.draft(ask,'one',prior,undefined,undefined,undefined,undefined,hints);
  const visual = await revise();
  assert.equal(visual.how,'model');
  assert.equal(requests.length,1);
  const [request] = requests;
  assert.equal(request.images?.length,1);
  assert.match(request.question,/compact rows/);
  assert.doesNotMatch(request.context,/Harbor|assigneeName|filters|projectNames|<widget-canvas/);
  assert.deepEqual(visual.result.spec,local.result.spec);
  assert.equal(renderWidgetHtml(visual.result.spec.html!,'',sample.data!).grid?.design.view,'matrix');
  const previous = widgetInstructions('one').length + designContext(projects,'one',prior,ask).length;
  assert.ok(request.context.length + request.system.length < previous / 5);
  response='{"view":"matrix","query":{"source":"threads"}}';
  await assert.rejects(revise(),/could not confirm/);
  assert.equal(requests.length,2);
  response='{"view":"full"}';
  const expanded = await widgets.draft('Use bars for branches by state', 'one', prior);
  assert.deepEqual(expanded.result.spec.query,query);
  assert.equal(requests.length,4);
  const broader = await widgets.draft('Show branches by state instead', 'one', prior);
  assert.deepEqual(broader.result.spec.query,query);
  assert.equal(requests.length,5);
  assert.ok(requests.at(-1)?.system.includes('schema'));
});
