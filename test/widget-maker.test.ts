// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WidgetResult, WidgetSpec } from '../src/core/widgets/types';

const spec: WidgetSpec = {
  id: 'widget-harbor-1', title: 'Open work', kind: 'query', ask: 'Open tickets by feature', place: 'harbor',
  projects: ['harbor'], refreshMin: 15, createdAt: 1, view: 'bars', query: { source: 'tickets', measure: 'count', groupBy: 'feature' },
};

test('widget maker previews, refines saved widgets and disables saving an error', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { WidgetMaker } = await import('../ui/src/views/WidgetMaker');
  const props = { library: [], libraryChanged() {},
    projects: [{ id: 'harbor', name: 'Harbor' }], place: { id: 'harbor', name: 'Harbor' }, metrics: [], refresh: [0, 15],
    close() {}, saved() {}, notify() {},
  };
  function render(result?: WidgetResult) {
    return renderToStaticMarkup(createElement(WidgetMaker, { ...props, start: result ? { result } : undefined }));
  }
  const initial = render();
  assert.match(initial, /Create preview/);
  assert.match(initial, /About Widgets/);
  assert.match(initial, /Branch directory/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(WidgetMaker, {...props,place:undefined})), /Branch directory/);
  assert.match(initial, /<details class="wm-options"><summary>Browse templates<\/summary><div class="wm-suggestions"/);
  assert.doesNotMatch(initial, /Add to Overview|Removed widgets \(0\)|Manage widget/);
  assert.match(initial, /Use a connected tool/);
  assert.match(initial, /Import widget/);

  const preview = renderToStaticMarkup(createElement(WidgetMaker, { ...props, start: {
    job: {id:'new',revision:1,state:'ready',ask:spec.ask,at:1,background:false,seen:true,
      answer:{how:'words',result:{spec,at:2,data:{kind:'table',columns:[],rows:[]}}}},
  } }));
  assert.match(preview, />Add to Overview</);
  assert.doesNotMatch(preview, /Manage widget|Browse templates/);

  const review = render({ spec, at: 2, data: { kind: 'table', columns: [], rows: [] }, note: 'Scoped to Harbor' });
  assert.match(review, /aria-label="Widget preview"/);
  assert.match(review, /Scoped to Harbor/);
  assert.match(review, /Refine this widget/);
  assert.match(review, />Apply change</);
  assert.match(review, /<details[^>]*><summary>Widget settings/);
  assert.match(review, /Refreshes every 15 min/);
  assert.match(review, /<details class="wm-options wm-manage"><summary>Manage widget<\/summary>.*Save a copy.*Share saved widget.*Remove from dashboard/);
  assert.doesNotMatch(review.split('class="modal-foot"')[1], /Share saved widget|Remove from dashboard/);
  assert.doesNotMatch(review, /disabled="">Save changes/);
  assert.match(render({ spec, at: 0, error: 'Tracker unavailable' }), /disabled="">Save changes/);
  assert.match(render({ spec, at: 0 }), /disabled="">Save changes/);
  const missingScope = renderToStaticMarkup(createElement(WidgetMaker, { ...props, place: undefined, start: {
    result: { spec: { ...spec, place: undefined, projects: ['removed-project'] }, at: 0, error: 'Review the scope.' },
  } }));
  assert.match(missingScope, /Use all current projects/);
  assert.match(missingScope, /disabled="">Save changes/);

  const { WidgetBody, seriesTable } = await import('../ui/src/views/Widget');
  const zero = { kind: 'series' as const, chart: 'bars' as const, x: ['release'], axis: 'category' as const, axisLabel: 'Branch',
    series: [{ key: 'value', label: 'commits behind', slot: 0, values: [0] }], unit: 'commits behind', total: 0 };
  const chart = renderToStaticMarkup(createElement(WidgetBody, { r: { spec, data: zero, at: 1 }, nav: { project() {}, thread() {} } }));
  assert.match(chart, /release: 0 commits behind/);
  assert.doesNotMatch(chart, /Nothing in this window/);
  assert.equal(seriesTable(zero).columns[0].label, 'Branch');
});

test('widget requests carry placement, previous definition and original saved version separately', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { api } = await import('../ui/src/api');
  const requests: { path: string; body: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ path: String(url), body: JSON.parse(String(init.body)) });
    return new Response('{}', { status: 200 });
  });
  await api.widgetDraft('Show this as a table', 'harbor', spec);
  const revision: WidgetSpec = { ...spec, view: 'table' };
  await api.widgetSave(revision, undefined, spec);
  await api.widgetSave(spec, undefined, null);
  await api.saveHomeLayout({ sections: [] });
  await api.saveHomeLayout({ sections: [] }, false);
  assert.deepEqual(requests, [
    { path: '/api/widgets/draft', body: { ask: 'Show this as a table', place: 'harbor', previous: spec } },
    { path: '/api/widgets/save', body: { spec: revision, expected: spec } },
    { path: '/api/widgets/save', body: { spec, expected: null } },
    { path: '/api/home/layout', body: { layout: { sections: [] }, preserveWidgets: true } },
    { path: '/api/home/layout', body: { sections: [] } },
  ]);
});
