// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FollowView, Project } from '../ui/src/api';

const project = { id: 'bay', name: 'Bay' } as Project;
const view: FollowView = {
  sources: [], items: [], related: [], terms: ['Bay'], keywords: [], everywhere: 0, done: 0,
  slack: { saved: true }, claude: { available: true }, servers: [], trusted: true,
};
const props = { project, view, setView() {}, notify() {}, close() {} };
const mail: FollowView['sources'][number] = {
  id: 'mail', kind: 'claude', purpose: 'email', label: 'Gmail', enabled: true,
  everyMin: 30, lookbackDays: 7, status: { lastSuccessAt: 1000 },
};

test('a project offers one shared mail setup, then edits the existing source', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { InboxView } = await import('../ui/src/views/Inbox');
  const inbox = (overrides: Partial<FollowView>) =>
    renderToStaticMarkup(createElement(InboxView, { ...props, view: { ...view, ...overrides } }));
  const empty = inbox({});
  assert.equal(empty.split('>Set up email<').length - 1, 1);
  assert.match(empty, />Choose channels</);
  assert.doesNotMatch(empty, />Follow channels</);
  const shared = inbox({ sharedSources: [mail] });
  assert.match(shared, /aria-label="Edit Gmail"/);
  assert.doesNotMatch(shared, />Set up email</);
  const active = inbox({ items: [{ id: 'fixture', sourceId: 'mail', title: 'Please review', kind: 'ask', where: 'Gmail', at: 1000 }] });
  assert.match(active, /Manage sources/);
  assert.match(active, /Please review/);
  assert.doesNotMatch(active, /aria-label="Project sources"/);
  const failed = inbox({ sources: [{ ...mail, status: { lastSuccessAt: 1000, error: 'Reconnect Gmail' } }] });
  assert.match(failed, /Retry read/);
  assert.match(failed, /Last successful read/);
});

test('MCP setup offers direct Slack only when its caller can open that form', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { ConnectPanel } = await import('../ui/src/views/Connect');
  const services = renderToStaticMarkup(createElement(ConnectPanel, props));
  assert.match(services, />Set up Slack MCP</);
  assert.doesNotMatch(services, />Choose channels</);
  const withReader = renderToStaticMarkup(createElement(ConnectPanel, { ...props, followSlack() {} }));
  assert.match(withReader, />Choose channels</);
  assert.doesNotMatch(withReader, />Follow channels</);
});

test('the project reader distinguishes saved mail, actions and the original Outlook link', async t=>{
  Object.defineProperty(globalThis,'location',{value:new URL('http://localhost'),configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,'location'));
  const { InboxView }=await import('../ui/src/views/Inbox');
  const item={id:'mail:one',sourceId:'mail',where:'Outlook',title:'Release notes',kind:'ask' as const,at:1000,url:'https://outlook.office.com/mail/inbox/id/ex1'};
  const state={...view,sources:[mail],items:[item],suggestions:{provider:'Codex',key:'fixture',auto:false,briefAvailable:true}};
  const html=renderToStaticMarkup(createElement(InboxView,{...props,view:state,initialMessage:item.id}));
  for(const label of ['Messages','Message reader','Open in Outlook','Back to messages','Draft reply','Include shared project brief','Auto drafts off','Summarize','Track']) assert.ok(html.includes(label),label);
  assert.doesNotMatch(html,/>Send</);
  const invalid={...state,items:[{...item,url:'https://outlook.office.com@invalid.example/message'}]};
  assert.doesNotMatch(renderToStaticMarkup(createElement(InboxView,{...props,view:invalid,initialMessage:item.id})),/href="https:/);
});

test('mail shortcuts honor the project reader choice and keep other destinations inside', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { mailTarget } = await import('../ui/src/views/InboxReader');
  const outlook = 'https://outlook.office.com/mail/inbox/id/m';
  const gmail = 'https://mail.google.com/mail/u/0/#inbox/m';
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: (key: string) => key === 'nethos-reader:bay' ? 'external' : null },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'localStorage'));
  assert.equal(mailTarget('bay', outlook)?.label, 'Outlook');
  assert.equal(mailTarget('bay', gmail)?.label, 'Gmail');
  assert.equal(mailTarget('other', outlook), undefined);
  for (const url of ['https://slack.com/archives/demo', 'https://example.invalid', undefined])
    assert.equal(mailTarget('bay', url), undefined);
  const { InboxSummary } = await import('../ui/src/views/InboxSummary');
  const items = ['mail:one', 'mail:two'].map(id => ({ id, sourceId: 'mail', where: 'Gmail', title: 'Reply', kind: 'new' as const, at: 1000 }));
  const html = renderToStaticMarkup(createElement(InboxSummary, {
    project: project.id, view: { ...view, sources: [mail], pins: [mail.id], items }, open() {}, notify() {},
  }));
  assert.equal(html.match(/<button>Reply<\/button>/g)?.length, 2);
  assert.match(html, /Open in Inbox/);
});
