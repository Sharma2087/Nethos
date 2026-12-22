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
  assert.match(shared, /Manage sources/);
  assert.match(shared, /No matching messages/);
  assert.match(shared, /Shared messages appear/);
  assert.match(shared, /Refresh Gmail/);
  assert.doesNotMatch(shared, /Project sources|Filter messages|All sources|Saved range|More connections/);
  const reading = inbox({ sharedSources: [{ ...mail, status: { running: true } }] });
  assert.match(reading, /Checking for messages/);
  assert.doesNotMatch(reading, /No matching messages/);
  assert.doesNotMatch(shared, />Set up email</);
  const active = inbox({ items: [{ id: 'fixture', sourceId: 'mail', title: 'Please review', kind: 'ask', where: 'Gmail', at: 1000 }] });
  assert.match(active, /Manage sources/);
  assert.match(active, /Please review/);
  assert.doesNotMatch(active, /aria-label="Project sources"/);
  const failed = inbox({ sources: [{ ...mail, status: { lastSuccessAt: 1000, error: 'Reconnect Gmail' } }] });
  assert.match(failed, /Retry read/);
  assert.doesNotMatch(failed, /No matching messages|No open messages/);
  assert.match(failed, /Last successful read/);
});

test('MCP setup offers direct Slack only when its caller can open that form', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { ConnectPanel } = await import('../ui/src/views/Connect');
  const services = renderToStaticMarkup(createElement(ConnectPanel, props));
  assert.match(services, />Set up Slack MCP</);
  for (const brand of ['google', 'atlassian', 'slack', 'mcp']) assert.ok(services.includes('./marks/' + brand + '.svg'));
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
  assert.ok(html.includes('./marks/outlook.svg'));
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
  const summary = (pins: string[], status = mail.status) => renderToStaticMarkup(createElement(InboxSummary, {
    project: project.id, view: { ...view, sharedSources: [{ ...mail, status }], pins }, open() {}, notify() {},
  }));
  assert.match(summary([mail.id]), /No open messages/);
  assert.doesNotMatch(summary([mail.id]), /<article/);
  assert.equal(summary([]), '');
  const failed = summary([mail.id], { error: 'Private provider details' });
  assert.match(failed, /Gmail · Review in Inbox<\/button>/);
  assert.doesNotMatch(failed, /Private provider details|No open messages/);
  assert.doesNotMatch(summary([mail.id], { running: true, error: 'Loading' }), /Review in Inbox|Read failed/);
});

test('integration marks follow the saved route, with a neutral fallback for mixed tools', async () => {
  const { BrandMark, sourceMark } = await import('../ui/src/BrandMark');
  assert.equal(sourceMark({ ...mail, kind: 'slack' }), 'slack');
  assert.equal(sourceMark({ ...mail, label: 'Release', kind: 'codex',
    binding: { scope: { service: 'gmail', rules: {} }, fingerprints: {} } }), 'gmail');
  assert.equal(sourceMark({ ...mail, tools: ['mcp__claude_ai_microsoft_365__search'] }), 'outlook');
  assert.equal(sourceMark({ ...mail, tools: ['mcp__atlassian__search_jira'] }), 'jira');
  assert.equal(sourceMark({ ...mail, tools: ['mcp__gmail__search', 'mcp__slack__search'] }), undefined);
  assert.equal(sourceMark({ ...mail, label: 'Slack migration reviews' }), undefined);
  const markup = (name: string) => renderToStaticMarkup(createElement(BrandMark, { name }));
  for (const name of ['claude', 'codex', 'linear', 'gmail', 'slack', 'outlook', 'jira', 'mcp']) {
    assert.ok(markup(name).includes('src="./marks/' + name + '.svg"'));
  }
  assert.doesNotMatch(markup('https://example.org/tool'), /<img/);
});

test('CLI and Desktop labels require recorded client evidence', async () => {
  const { SessionTag } = await import('../ui/src/bits');
  const tag = (tool: string, meta: Record<string, unknown>) => renderToStaticMarkup(createElement(SessionTag, {
    session: { tool, meta } as import('../ui/src/api').Session,
  }));
  assert.match(tag('claude', { entrypoint: 'cli' }), />CLI</);
  assert.match(tag('claude', { desktopRecord: true }), />Desktop</);
  assert.match(tag('codex', { originator: 'codex_cli_rs' }), />CLI</);
  assert.match(tag('codex', { originator: 'codex-app' }), />Desktop</);
  assert.doesNotMatch(tag('codex', {}), /CLI|Desktop/);
});

test('Slack setup only offers channel search when the active route supports it', async () => {
  const { CodexScope } = await import('../ui/src/views/ReadSetup');
  const render = (search: boolean) => renderToStaticMarkup(createElement(CodexScope, {
    project: 'bay', scope: { service: 'slack', channel: '' }, workspaces: false, search, change() {},
  }));
  assert.match(render(true), /Find channels/);
  assert.match(render(true), /with or without #/);
  assert.doesNotMatch(render(false), /Find channels|Search the default/);
  assert.match(render(false), /Copy the channel ID/);
});
