// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetDefaultSelect } from '../ui/src/views/WidgetDefaultSelect';
import type { ToolsView } from '../ui/src/api';
import type { Connection } from '../src/core/tool-hub/types';
import {
  claudeDiscoveryVerified, claudeServiceDiscovery, retainKnownTools, widgetDefaultOptions, widgetHosts,
} from '../ui/src/toolConnectionDiscovery';

let readCatalogError: typeof import('../ui/src/views/ReadSetup').readCatalogError;
before(async () => {
  Object.defineProperty(globalThis, 'location', {value: new URL('http://localhost'), configurable: true});
  try { ({readCatalogError} = await import('../ui/src/views/ReadSetup')); }
  finally { Reflect.deleteProperty(globalThis, 'location'); }
});

const gmail = {key:'gmail',match:/gmail/i};
const view: ToolsView = {
  tools: [{name:'claude.ai Gmail',key:'gmail',scope:'claude.ai',target:'',state:'connected',projects:[],usedBy:[]}],
  projects: [{id:'fixture',name:'Fixture',root:'/fixture'}], hidden: {}, slack:{saved:false}, checkedAt:100,
};

test('an errored refresh preserves the known roster without preserving its verification', () => {
  const next = {...view,tools:[],checkedAt:0,error:'Claude discovery timed out',slack:{saved:true}};
  const stale = retainKnownTools(view,next);
  assert.equal(stale.tools,view.tools);
  assert.equal(stale.slack,next.slack);
  assert.equal(stale.checkedAt,100);
  assert.equal(claudeDiscoveryVerified(stale),false);
  const discovery = claudeServiceDiscovery(stale,'',gmail);
  assert.equal(discovery.stale,true);
  assert.equal(discovery.routes.length,1);
  assert.deepEqual(discovery.verifiedRoutes,[]);
});

test('request failures and pre-check metadata cannot make a known connection actionable', () => {
  for (const state of ['connected','needs-sign-in','failed','pending','signing-in','not-configured'] as const) {
    const current = {...view,tools:[{...view.tools[0],state}]};
    for (const [snapshot,error] of [[{...current,error:'Could not list connections'},undefined],[current,'Request failed'],[{...current,checkedAt:0},undefined]] as const) {
      const discovery = claudeServiceDiscovery(snapshot,'',gmail,error);
      assert.equal(discovery.routes[0].state,state);
      assert.equal(discovery.stale,true);
      assert.deepEqual(discovery.verifiedRoutes,[]);
    }
  }
});

test('only a successful replacement establishes removal or restores fresh actions', () => {
  const empty = {...view,tools:[]};
  assert.equal(retainKnownTools(view,empty),empty);
  assert.equal(retainKnownTools(undefined,{...empty,error:'Unavailable'}).tools.length,0);
  const fresh = {...view,checkedAt:200};
  assert.equal(retainKnownTools({...view,error:'Unavailable'},fresh),fresh);
  const discovery = claudeServiceDiscovery(fresh,'',gmail);
  assert.equal(discovery.stale,false);
  assert.equal(discovery.verifiedRoutes,discovery.routes);
  assert.equal(discovery.verifiedRoutes.length,1);
});

test('stale display still respects project scope, relevance and exact service identity', () => {
  const projectTool = {...view.tools[0],key:'project_gmail',scope:'project' as const,projects:['fixture']};
  const stale = {...view,error:'Unavailable',tools:[...view.tools,projectTool,{...view.tools[0],name:'Gmail migration docs',key:'other'}]};
  assert.equal(claudeServiceDiscovery(stale,'',gmail).routes.length,2);
  assert.equal(claudeServiceDiscovery(stale,'fixture',gmail).routes.length,3);
  assert.equal(claudeServiceDiscovery(stale,'other',gmail).routes.length,2);
  const hidden = {...stale,hidden:{fixture:['gmail','other']}};
  assert.deepEqual(claudeServiceDiscovery(hidden,'fixture',gmail).routes.map(route=>route.key),['project_gmail']);
  assert.deepEqual(claudeServiceDiscovery(stale,'',{key:'linear',match:/linear/i}).routes,[]);
});

test('catalog failures keep safe backend diagnostics and use fallback only for missing messages', () => {
  const diagnostic = 'Codex MCP discovery timed out. Check again to retry.';
  assert.equal(readCatalogError(new Error(diagnostic)),diagnostic);
  assert.equal(readCatalogError(new Error('  '+diagnostic+'  ')),diagnostic);
  const fallback = readCatalogError(undefined);
  assert.ok(fallback.length > 0);
  for (const error of [new Error(''),new Error('  '),undefined,null,{},'not a structured backend error']) assert.equal(readCatalogError(error),fallback);
});

test('widget defaults offer one entry per detected host and respect hidden or stale Claude connections', () => {
  const catalog = {services:['gmail'], hubServices:['gmail','linear'] as ('gmail'|'linear')[], channelSearch:false};
  const local = {...view.tools[0], projects:['fixture']};
  const duplicate = {...view, tools:[local, {...local, name:'Gmail', key:'two'}]};
  assert.deepEqual(widgetHosts('gmail','fixture',duplicate,catalog),['codex','claude']);
  assert.deepEqual(widgetHosts('linear','fixture',duplicate,catalog),['codex']);
  assert.deepEqual(widgetHosts('gmail','fixture',duplicate,{...catalog, services:[]}),['claude']);
  assert.deepEqual(widgetHosts('outlook','fixture',duplicate,catalog),[]);
  assert.deepEqual(widgetHosts('gmail','',duplicate,catalog),[]);
  assert.deepEqual(widgetHosts('gmail','another',duplicate),[]);
  assert.deepEqual(widgetHosts('gmail','fixture',duplicate,catalog,'timed out'),['codex']);
  assert.deepEqual(widgetHosts('gmail','fixture',{...duplicate, hidden:{fixture:['gmail','two']}}),[]);
  assert.deepEqual(widgetHosts('gmail','fixture',{...view, tools:[{...local,state:'needs-sign-in'}]}),[]);
});

test('a saved widget source needs the project, service and widget grant even when a label matches', () => {
  const saved: Connection = {
    id:'work', project:'fixture', rootKey:'root', provider:'gmail', label:'Team mail', account:{id:'a',display:'Work'},
    server:'gmail', tool:'inbox', credential:true, fingerprint:'x', args:{}, revision:1, addedAt:1,
    grants:{manual:false,widgets:true,scheduled:false},
  };
  const hub = {project:'fixture', defaults:{gmail:'work'}, connections:[
    saved, {...saved,id:'private',project:'another'}, {...saved,id:'paused',grants:{manual:true,widgets:false,scheduled:false}},
    {...saved,id:'issues',provider:'linear' as const,label:'Gmail'},
  ]};
  const options = widgetDefaultOptions('gmail','fixture',['codex'],hub);
  assert.deepEqual(options?.options.map(option=>option.id),['codex','work']);
  assert.equal(options?.selected,'work');
  assert.equal(options?.unavailable,false);
  assert.equal(widgetDefaultOptions('gmail','another',['codex'],hub),undefined);
  assert.equal(widgetDefaultOptions('outlook','fixture',[],hub),undefined);
});

test('an unavailable preference stays visible and clearable when every host and saved source disappears', () => {
  for (const gmail of ['claude','codex','deleted-id']) {
    const scope = {project:'fixture',defaults:{gmail},connections:[]};
    const missing = widgetDefaultOptions('gmail','fixture',[],scope);
    assert.equal(missing?.selected,gmail);
    assert.equal(missing?.unavailable,true);
    assert.deepEqual(missing?.options,[]);
    assert.equal(widgetDefaultOptions('gmail','fixture',['codex'],scope)?.selected,gmail);
  }
});

test('the picker keeps a failed choice selected, permits reset and locks changes during a save', () => {
  const choice = widgetDefaultOptions('gmail','fixture',['codex'],{
    project:'fixture',defaults:{gmail:'claude'},connections:[],
  });
  assert.ok(choice);
  const render = (disabled:boolean) => renderToStaticMarkup(createElement(WidgetDefaultSelect,{
    choice, disabled, error:disabled ? undefined : 'Fixture write failed', onChange:()=>{},
  }));
  const html = render(false);
  assert.match(html, /<option(?=[^>]*value="claude")(?=[^>]*disabled)(?=[^>]*selected)[^>]*>/);
  assert.match(html, /<option value="">/);
  assert.match(html, /<option value="codex">/);
  assert.match(html, /role="alert">Fixture write failed/);
  assert.doesNotMatch(html, /<select[^>]*disabled/);
  assert.match(render(true), /<select[^>]*disabled/);
});
