// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WidgetInventories } from '../src/core/widget-sources/inventory';
import type { WidgetInventory, WidgetToolRef } from '../src/core/widget-sources/providers';
import { mapTaskResult, type TaskBinding } from '../src/core/widget-sources/tasks';

test('project tool previews, reviewed saves, offline restarts and concurrent refreshes', async t => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-source-lifecycle-'));
  process.env.NETHOS_DATA = scratch;
  process.env.NETHOS_NO_SECRETS = '1';
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const { Widgets } = await import('../src/core/widgets');
  const projects = ['harbor', 'grove'].map(id => ({ id, name: id, root: path.join(scratch,id) }));
  const ref: WidgetToolRef = { provider: 'codex', server: 'bugx', tool: 'list_tasks', fingerprint: 'a'.repeat(64) };
  const rows = { items: [
    { id: 'h1', project: 'Harbor', state: 'Open', message: 'fictional body only in memory' },
    { id: 'h2', project: 'Harbor', state: 'Done' }, { id: 'g1', project: 'Grove', state: 'Open' },
  ] };
  let next = async (): Promise<unknown> => rows;
  let reads = 0, checks = 0;
  const host = {
    discover: async () => { checks++; return { provider: 'codex' as const, servers: ['bugx'], tools: [] }; },
    call: async (_ref: WidgetToolRef, _args: Record<string, unknown>, cwd: string) => {
      assert.equal(cwd, projects[0].root);
      reads++;
      return next();
    },
    counts: async (binding: TaskBinding, cwd: string) => mapTaskResult(binding, await host.call(binding.tool, binding.args, cwd)),
  };
  function create() {
    const widgets = new Widgets({ current: async () => ({ projects }) } as never, {} as never, {} as never, host);
    Object.assign(widgets, { context: async () => ({ all: projects, picked: projects, now: Date.now() }) });
    return widgets;
  }
  let widgets = create();
  const connector = { tool: ref, args: {}, rowsPath: 'items', idPath: 'id', statusPath: 'state',
    scopePath: 'project', scopeValue: 'Harbor', openValues: ['Open'], doneValues: ['Done'] };
  const spec = { id: 'harbor-tasks', kind: 'connector', place: 'harbor', title: 'BugX work', connector };
  await assert.rejects(widgets.tools('not-a-project','codex'),/unavailable/);
  await assert.rejects(widgets.tools('harbor','bogus'),/Choose/);
  assert.equal(checks, 0);
  assert.deepEqual((await widgets.tools('harbor','codex')).servers,['bugx']);
  const reopened = create();
  await reopened.tools('harbor', 'codex');
  assert.equal(checks, 1);
  await reopened.tools('harbor', 'codex', undefined, true);
  await reopened.tools('grove', 'codex');
  const originalRoot = projects[0].root;
  projects[0].root = projects[1].root;
  await reopened.tools('harbor', 'codex');
  projects[0].root = originalRoot;
  assert.equal(checks, 4);
  reopened.stop();
  await assert.rejects(widgets.sample('no-such-project',ref,{}),/unavailable/);
  await assert.rejects(widgets.preview({ ...spec, place: '' }),/project/);
  assert.equal(reads,0);
  const sample = await widgets.sample('harbor',ref,{});
  assert.doesNotMatch(JSON.stringify(sample),/fictional body|h1|g1/);
  const preview = await widgets.preview(spec);
  assert.ok(preview.receipt);
  assert.equal(preview.spec.refreshMin,0);
  assert.equal(preview.data?.kind === 'series' && preview.data.total,2);
  assert.equal((await widgets.list('harbor')).length,0);
  await assert.rejects(widgets.save(spec,undefined,null,'made-up'),/Preview/);
  await assert.rejects(widgets.save({ ...spec, connector: { ...connector, scopeValue: 'Grove' } },undefined,null,preview.receipt),/Preview/);
  await assert.rejects(widgets.save({ ...spec, place: 'grove' },undefined,null,preview.receipt),/Preview/);
  const saved = await widgets.save({ ...preview.spec, title: 'Harbor tasks' },undefined,null,preview.receipt);
  await widgets.save(saved.spec,undefined,null,preview.receipt);
  assert.equal(reads,2);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/fictional body|h1|g1/);
  widgets.stop();
  widgets = create();
  assert.deepEqual((await widgets.list('harbor'))[0].data,saved.data);
  assert.equal((await widgets.list('grove')).length,0);
  assert.equal((await widgets.list()).length,0);
  assert.equal(reads,2);
  widgets.remove(spec.id);
  const parked = widgets.removed('harbor')[0];
  assert.deepEqual(widgets.removed('grove'),[]);
  assert.equal(widgets.refreshSource(spec.id),undefined);
  widgets = create();
  widgets.manageRemoved('restore',spec.id,'harbor',parked.token);
  assert.deepEqual((await widgets.list('harbor'))[0].data,saved.data);
  assert.equal(reads,2);
  next = async () => { throw new Error('Tool is offline'); };
  await assert.rejects(widgets.refreshSource(spec.id)!,/offline/);
  const stale = (await widgets.list('harbor'))[0];
  assert.equal(stale.at,saved.at);
  assert.deepEqual(stale.data,saved.data);
  assert.match(stale.error!,/offline/);
  assert.ok(stale.attemptedAt! >= stale.at);
  const renamed = await widgets.save({ ...stale.spec, title: 'Status' },undefined,stale.spec);
  assert.equal(renamed.at,saved.at);
  next = async () => ({ items: [] });
  await Promise.all([widgets.refreshSource(spec.id),widgets.refreshSource(spec.id)]);
  assert.equal(reads,4);
  const recovered = (await widgets.list('harbor'))[0];
  assert.equal(recovered.error,undefined);
  assert.equal(recovered.data?.kind === 'series' && recovered.data.total,0);

  next = async () => rows;
  const olderPreview = await widgets.preview(recovered.spec);
  next = async () => ({ items: [] });
  await new Promise(resolve => setTimeout(resolve, 10));
  await widgets.refreshSource(spec.id);
  await widgets.save(olderPreview.spec, undefined, recovered.spec, olderPreview.receipt);
  const afterSave = (await widgets.list('harbor'))[0].data;
  assert.equal(afterSave?.kind === 'series' && afterSave.total,0);

  let started!: () => void, finish!: (value: unknown) => void;
  const startedRead = new Promise<void>(resolve => { started = resolve; });
  next = async () => { started(); return new Promise(resolve => { finish = resolve; }); };
  const oldRun = widgets.refreshSource(spec.id);
  await startedRead;
  widgets.remove(spec.id);
  const [removed] = widgets.removed('harbor');
  assert.equal(widgets.refreshSource(spec.id),undefined);
  widgets.manageRemoved('delete',spec.id,'harbor',removed.token);
  next = async () => ({ items: [] });
  const replacement = await widgets.preview(spec);
  await widgets.save(replacement.spec,undefined,null,replacement.receipt);
  finish(rows);
  await oldRun;
  assert.equal((await widgets.list('harbor'))[0].at,replacement.at);

  const imported = { ...spec, id: 'imported-tasks', connector: { ...connector, mode: 'snapshot',
    tool: { ...ref, provider: 'cursor', fingerprint: 'user-import' } } };
  const payload = { structuredContent: rows, content: [] };
  const beforeImport = reads;
  await assert.rejects(widgets.preview(imported),/import/);
  await assert.rejects(widgets.preview(spec,undefined,{payload}),/matching/);
  await assert.rejects(widgets.preview({...imported,refreshMin:15},undefined,{payload}),/Import/);
  await assert.rejects(widgets.snapshotFields('harbor',{ content: 's'.repeat(256*1024) }),/256/);
  const snapshot = await widgets.preview(imported,undefined,{payload});
  await widgets.save(snapshot.spec,undefined,null,snapshot.receipt);
  assert.throws(() => widgets.refreshSource(imported.id),/Import/);
  assert.equal(reads,beforeImport);
  const restored = (await create().list('harbor')).find(w => w.spec.id === imported.id)!;
  assert.match(restored.note!,/Imported snapshot/);
  assert.deepEqual(restored.data,snapshot.data);
  const file = path.join(scratch,'widgets.json');
  const live = (await widgets.list('harbor')).find(w => w.spec.id === spec.id)!;
  const scheduled = await widgets.save({ ...live.spec, refreshMin: 15 }, undefined, live.spec);
  const tick = () => (widgets as unknown as { tick(): Promise<void> }).tick();
  function makeDue() {
    const data = JSON.parse(readFileSync(file,'utf8'));
    data.taskResults[spec.id].attemptedAt = Date.now() - 20 * 60_000;
    writeFileSync(file,JSON.stringify(data));
  }
  const scheduledReads = reads;
  await tick();
  assert.equal(reads,scheduledReads);
  makeDue();
  next = async () => { throw new Error('Connection expired'); };
  await Promise.all([tick(),tick()]);
  await tick();
  assert.equal(reads,scheduledReads + 1);
  await widgets.save({ ...scheduled.spec, refreshMin: 0 },undefined,scheduled.spec);
  makeDue();
  await tick();
  assert.equal(reads,scheduledReads + 1);
  const settings = JSON.parse(readFileSync(file,'utf8'));
  settings.widgets.find((w: {id:string}) => w.id === imported.id).connector.rowsPath = '..';
  writeFileSync(file,JSON.stringify(settings));
  const isolated = await create().list('harbor');
  assert.equal(isolated.length,2);
  assert.match(isolated.find(w => w.spec.id === imported.id)!.error!,/Review/);
  assert.ok(isolated.find(w => w.spec.id === spec.id)?.data);
  widgets.stop();
});

test('widget discovery restores only form metadata and keeps the last complete list until a successful refresh', async t => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'widget-inventory-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const field = { type: 'string', enum: ['open', 'closed'], description: 'Issue state' };
  const schema = { type: 'object', required: ['state'], properties: { state: {
    ...field, default: 'private-default', examples: ['private-example'],
  } } };
  const tool = { provider: 'codex' as const, server: 'codex_apps', tool: 'github.list_issues',
    fingerprint: 'a'.repeat(64), description: 'List issues', callable: true, inputSchema: schema,
    args: { project: 'private-project' } };
  const catalog: WidgetInventory = { provider: 'codex', servers: [tool.server], tools: [tool] };
  const signal = new AbortController().signal;
  const load = (discover = async () => catalog, refresh = false) =>
    new WidgetInventories(scratch).list('harbor', 'codex', refresh, signal, discover);
  const unexpected = async () => { throw Error('unexpected discovery'); };
  const first = await load();
  assert.ok(first.checkedAt);
  const restored = await load(unexpected);
  assert.equal(restored.checkedAt, first.checkedAt);
  assert.equal(restored.tools[0].fingerprint, tool.fingerprint);
  assert.deepEqual(restored.tools[0].inputSchema, { type: 'object', required: ['state'], properties: { state: field } });
  assert.doesNotMatch(JSON.stringify(restored), /private-/);
  await assert.rejects(load(unexpected, true));
  await assert.rejects(load(async () => ({ ...catalog, complete: false, tools: [] }), true));
  assert.deepEqual(await load(unexpected), restored);

  const claude: WidgetInventory = { provider: 'claude', servers: ['claude.ai GitLab'], tools: [] };
  await new WidgetInventories(scratch).list('harbor', 'claude', false, signal, async () => claude);
  assert.deepEqual((await new WidgetInventories(scratch).list('harbor', 'claude', false, signal, unexpected)).servers, claude.servers);
  const updated = { ...tool, fingerprint: 'b'.repeat(64), inputSchema: { type: 'object' } };
  await load(async () => ({ ...catalog, tools: [updated, { ...updated, tool: 'github.get_issue' }] }), true);
  assert.deepEqual((await load(unexpected)).tools.map(t => t.tool), [tool.tool, 'github.get_issue']);
  assert.equal((await load(unexpected)).tools[0].fingerprint, updated.fingerprint);
  await load(async () => ({ ...catalog, servers: [], tools: [] }), true);
  assert.deepEqual((await load(unexpected)).tools, []);
});

test('concurrent pickers share discovery and a cancelled refresh cannot overwrite a newer list', async t => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'widget-inventory-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const inventory = new WidgetInventories(scratch);
  const one = new AbortController(), two = new AbortController();
  const found: WidgetInventory = { provider: 'claude', servers: ['GitLab'], tools: [] };
  const unexpected = async () => { throw Error('unexpected discovery'); };
  const first = inventory.list('harbor', 'claude', false, one.signal, async () => found);
  const second = inventory.list('harbor', 'claude', false, two.signal, unexpected);
  one.abort();
  await assert.rejects(first);
  assert.deepEqual((await second).servers, found.servers);
  const old = inventory.list('harbor', 'claude', true, two.signal, async () => found);
  two.abort();
  const signal = new AbortController().signal;
  await Promise.all([assert.rejects(old), inventory.list('harbor', 'claude', true, signal, async () => ({ ...found, servers: ['Slack'] }))]);
  assert.deepEqual((await inventory.list('harbor', 'claude', false, signal, unexpected)).servers, ['Slack']);
});

test('partial, damaged and unwritable tool lists never strand a picker', async t => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'widget-inventory-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  const inventory = new WidgetInventories(scratch);
  const load = (servers: string[], complete = true) => inventory.list('harbor', 'cursor', false, signal,
    async () => ({ provider: 'cursor', servers, tools: [], complete }));
  assert.equal((await load([], false)).complete, false);
  assert.deepEqual((await load(['GitHub'])).servers, ['GitHub']);
  const saved = readdirSync(scratch, { recursive: true, encoding: 'utf8' }).find(name => name.endsWith('.json'))!;
  writeFileSync(path.join(scratch, saved), '{');
  assert.deepEqual((await load(['Linear'])).servers, ['Linear']);
  const unwritable = new WidgetInventories(path.join(scratch, saved));
  const found = await unwritable.list('harbor', 'claude', false, signal,
    async () => ({ provider: 'claude', servers: ['Slack'], tools: [] }));
  assert.deepEqual(found.servers, ['Slack']);
  assert.ok(found.message);
});
