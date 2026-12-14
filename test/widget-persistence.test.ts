// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('reviewed widgets survive an immediate restart, preserve scope and reject stale editor saves', async t => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-reviewed-widgets-'));
  process.env.NETHOS_DATA = scratch;
  process.env.NETHOS_NO_SECRETS = '1';
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const { Widgets, WidgetConflict } = await import('../src/core/widgets');
  const runtime = () => {
    const widgets = new Widgets({} as never, {} as never, {} as never);
    const picked = ['harbor', 'grove'].map((id, index) => ({
      id, name: id, branches: [{ exists: true, name: 'topic', ahead: index + 2, isBase: false, state: 'active', lastActivityAt: Date.now() }], landed: [],
    }));
    Object.assign(widgets, { context: async () => ({
      all: picked, picked, work: new Map(), sessions: [], threads: new Map(), now: Date.now(),
    }) });
    return widgets;
  };
  let widgets = runtime();
  const query = { source: 'branches', measure: 'ahead' };
  const view = { id: 'studio-test', kind: 'query', ask: 'Count commits ahead', title: 'Commits ahead', query, view: 'stat' };
  const preview = await widgets.preview(view);
  assert.equal(preview.data?.kind === 'stat' && preview.data.value, '5');
  const top = await widgets.preview({ ...view, view: 'table', query: { ...query, groupBy: 'project' }, limit: 1 });
  assert.equal(top.spec.limit, 1);
  assert.equal(top.data?.kind === 'table' && top.data.rows.length, 1);
  await assert.rejects(widgets.preview({ ...view, limit: 1 }), /ranked/);
  assert.equal((await widgets.list()).length, 0);
  const oldLayout = widgets.homeLayout();
  const saved = await widgets.save(preview.spec, undefined, null);
  await widgets.save(preview.spec, undefined, null); // A retried acknowledgment must not make a second section.
  widgets = runtime();
  assert.deepEqual((await widgets.list()).map(r => r.spec), [saved.spec]);
  assert.equal(widgets.homeLayout().sections.filter(s => s.widgetId === view.id).length, 1);
  assert.equal(widgets.saveHomeLayout(oldLayout).sections.filter(s => s.widgetId === view.id).length, 1);
  const renamed = await widgets.save({ ...saved.spec, title: 'Integration backlog' }, undefined, saved.spec);
  await assert.rejects(widgets.save({ ...saved.spec, title: 'Earlier window' }, undefined, saved.spec), WidgetConflict);
  await assert.rejects(widgets.save({ ...renamed.spec, query: { ...query, measure: 'arbitrary' } }, undefined, renamed.spec));
  assert.equal((await widgets.list())[0].spec.title, 'Integration backlog');
  const project = await widgets.save({ ...view, id: 'harbor-chart', place: 'harbor', projects: ['grove'] }, undefined, null);
  assert.equal(project.data?.kind === 'stat' && project.data.value, '2');
  assert.deepEqual(project.spec.projects, ['harbor']);
  assert.equal((await widgets.list('grove')).length, 0);
  const sized = widgets.saveHomeLayout({sections:widgets.homeLayout().sections.map(s => s.widgetId === view.id ? {...s,cols:8,height:340} : s)});
  widgets.remove(view.id);
  assert.equal(widgets.homeLayout().sections.some(s => s.widgetId === view.id), false);
  await assert.rejects(widgets.save(renamed.spec, undefined, renamed.spec), WidgetConflict);
  assert.equal((await runtime().list('harbor')).length, 1);
  widgets = runtime();
  const [removed] = widgets.removed();
  assert.equal(removed.title,renamed.spec.title);
  assert.deepEqual(widgets.removed('grove'),[]);
  assert.throws(() => widgets.manageRemoved('restore',view.id,'harbor',removed.token),WidgetConflict);
  await assert.rejects(widgets.save(renamed.spec,undefined,null),WidgetConflict);
  widgets.manageRemoved('restore',view.id,'',removed.token);
  assert.deepEqual(widgets.homeLayout(),sized);
  assert.deepEqual((await runtime().list())[0].spec,renamed.spec);
  widgets.remove(view.id);
  assert.throws(() => widgets.manageRemoved('delete',view.id,'',removed.token),WidgetConflict);
  widgets.manageRemoved('delete',view.id,'',widgets.removed()[0].token);
  assert.deepEqual(runtime().removed(),[]);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/studio-test/);

  const brief = await widgets.save({ id: 'daily-brief', kind: 'brief', ask: 'Status', prompt: 'Summarize', refreshMin: 0 }, 'Reviewed text', null);
  let finish!: (text: string) => void;
  const pending = new Promise<string>(resolve => { finish = resolve; });
  Object.assign(widgets, { write: async () => pending });
  const olderRun = widgets.run(brief.spec.id);
  await widgets.save({ ...brief.spec, prompt: 'Summarize risks' }, 'Reviewed risk summary', brief.spec);
  finish('Old result');
  await olderRun;
  const restored = (await runtime().list())[0];
  assert.equal(restored.data?.kind === 'brief' && restored.data.text, 'Reviewed risk summary');
  assert.ok(readFileSync(path.join(scratch, 'widgets.json'), 'utf8').includes('Reviewed risk summary'));
  widgets.remove(brief.spec.id);
  const entry = widgets.removed()[0];
  widgets.manageRemoved('restore',entry.id,'',entry.token);
  assert.deepEqual((await runtime().list())[0].data,restored.data);
  widgets.remove(entry.id);
  widgets.manageRemoved('delete',entry.id,'',widgets.removed()[0].token);
  assert.doesNotMatch(readFileSync(path.join(scratch,'widgets.json'),'utf8'),/daily-brief|Reviewed risk summary/);
});
