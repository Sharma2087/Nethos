// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceDefaults } from '../src/core/follow/defaults';
import type { ConnectedScope, FollowSource } from '../src/core/follow/types';

const source = (id: string, kind: FollowSource['kind']): FollowSource => ({
  id, kind, label: 'Unrelated Gmail label', enabled: false, manual: true, everyMin: 10, lookbackDays: 7,
});
const codex = (id: string, scope: ConnectedScope, account?: string): FollowSource => ({
  ...source(id, 'codex'), binding: {scope, fingerprints: {test:'unchanged'}, account},
});

test('Inbox reuses Plan’s saved Codex site and project without mutating another view or copying its filters', () => {
  const file = {sources:[codex('old', {service:'jira', site:'old.atlassian.net', key:'OLD', epics:[{id:'OLD-1',name:'Tool'}]})]};
  const before = structuredClone(file);
  const jira = {enabled:true, jiraSource:'codex', site:'https://release.atlassian.net', projects:'QA', periods:'current'};
  assert.deepEqual(sourceDefaults(file,{jira}).jira, {
    tracker:'codex', kind:'codex', scope:{service:'jira',site:'release.atlassian.net',key:'QA',currentSprint:true,allDates:true}
  });
  assert.deepEqual(file,before);
  assert.deepEqual(sourceDefaults(file,{jira:{...jira,enabled:false}}).jira?.scope,
    {service:'jira',site:'old.atlassian.net',key:'OLD',allDates:true});
});

test('Direct trackers stay distinct from Inbox reads and do not manufacture connector access', () => {
  const jira = {enabled:true, jiraSource:'api', site:'https://a.atlassian.net', projects:'APP,QA', email:'test@example.invalid'};
  assert.deepEqual(sourceDefaults({sources:[]},{jira,linear:{enabled:true}}),{jira:{tracker:'direct'},linear:{tracker:'direct'}});
  const file = {sources:[{...source('jira','claude'), tools:['mcp__atlassian__getJiraIssue']}]};
  assert.deepEqual(sourceDefaults(file,{jira}).jira,{tracker:'direct'});
  assert.deepEqual(sourceDefaults(file).jira,{kind:'claude',tools:['mcp__atlassian__getJiraIssue']});
});

test('new mail reads reuse only the selected service on the selected provider and never carry message filters', () => {
  const mixed = { ...source('mixed','claude'), tools:['mcp__claude_ai_Gmail__search_threads','mcp__m365__list_messages','mcp__custom__read_gmail'] };
  assert.deepEqual(sourceDefaults({sources:[mixed]}), {
    outlook:{kind:'claude',tools:['mcp__m365__list_messages']},
    gmail:{kind:'claude',tools:['mcp__claude_ai_Gmail__search_threads']},
  });
  const mail = codex('mail',{service:'gmail',rules:{body:'project'}},'mail-1');
  const other = codex('other',{service:'gmail',rules:{}},'mail-2');
  assert.deepEqual(sourceDefaults({sources:[mail]}),{gmail:{kind:'codex'}});
  for (const sources of [[mail,other], [mixed,mail], [mail,mixed]]) {
    assert.deepEqual(sourceDefaults({sources}).gmail,{ambiguous:true});
  }
});

test('Slack reuses the primary workspace, without silently selecting another channel', () => {
  const sources = [source('one','slack'), codex('two',{service:'slack',channel:'C012345',workspace:'T012345'})];
  assert.deepEqual(sourceDefaults({sources}).slack,{ambiguous:true});
  assert.deepEqual(sourceDefaults({sources,defaultSlack:'two'}).slack,
    {kind:'codex',scope:{service:'slack',channel:'',workspace:'T012345'}});
  assert.deepEqual(sourceDefaults({sources,defaultSlack:'one'}).slack,{kind:'slack'});
});
