// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { claudeServices, codexService, hubServices } from '../src/core/tools-discovery';
import type { WidgetSourceTool } from '../src/core/widget-sources/providers';

test('startup discovery names each service once and excludes failed or unrelated MCP entries', () => {
  assert.deepEqual(claudeServices([
    { name: 'plugin:slack:slack', state: 'needs-sign-in' },
    { name: 'claude.ai Slack', state: 'connected' },
    { name: 'slack', state: 'connected' },
    { name: 'claude.ai Microsoft 365', state: 'connected' },
    { name: 'claude.ai Microsoft Teams', state: 'connected' },
    { name: 'claude.ai Gmail', state: 'pending' },
    { name: 'plugin:atlassian:confluence', state: 'connected' },
    { name: 'nonlinear', state: 'connected' },
    { name: 'claude.ai Linear', state: 'failed' },
  ]), ['slack', 'outlook']);
  assert.equal(codexService('codex_apps', 'atlassian.getConfluencePage'), undefined);
  assert.equal(codexService('codex_apps', 'atlassian.getAccessibleAtlassianResources'), undefined);
  assert.equal(codexService('codex_apps', 'other.get_slack'), undefined);
  assert.equal(codexService('codex_apps', 'atlassian.searchJiraIssuesUsingJql'), 'jira');
  assert.equal(codexService('codex_apps', 'outlook_email.search_messages'), 'outlook');
  assert.equal(codexService('linear', 'list_issues'), 'linear');
  assert.deepEqual(hubServices({tools:[
    {server:'gmail',tool:'read_message',callable:false},
    {server:'linear',tool:'list_issues',callable:true},
    {server:'linear',tool:'search_issues',callable:true},
  ] as WidgetSourceTool[]}),['linear']);
});

test('startup and directory share in-flight metadata reads, a manual check reloads, and neither invokes tools', async t => {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'service-discovery-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  process.env.NETHOS_DATA = path.join(scratch, 'data');
  process.env.NETHOS_NO_SECRETS = '1';
  const claudePath = path.join(scratch, 'claude');
  const codexPath = path.join(scratch, 'codex');
  const read = (file: string) => readFileSync(path.join(scratch, file), 'utf8').trim().split('\n');
  writeFileSync(claudePath, `#!/bin/sh
echo "$*" >> claude.log
echo "claude.ai Linear: https://private.invalid/path (HTTP) - ✔ Connected"
`, {mode:0o700});
  writeFileSync(codexPath, `#!/usr/bin/env node
const fs = require('node:fs');
const names=['atlassian.searchJiraIssuesUsingJql','slack.slack_read_channel','gmail.search_emails','gmail.get_profile',
 'linear.list_issues','outlook_email.search_messages','other.send_email'];
const tools=Object.fromEntries(names.map(name => [name,{name,description:'private label',
 inputSchema:{type:'object',properties:{}},annotations:{readOnlyHint:true}}]));
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params:p}=JSON.parse(line);
  fs.appendFileSync('codex.log', method+'\\n');
  if (id===undefined) return;
  let result;
  switch(method){
    case 'initialize':result={};break;
    case 'configRequirements/read':result={requirements:null};break;
    case 'thread/start':
      if(!p.ephemeral || p.approvalPolicy!=='never' || p.sandbox!=='read-only') process.exit(2);
      result={thread:{id:'catalog',ephemeral:true,cwd:p.cwd},cwd:p.cwd,approvalPolicy:'never',sandbox:{type:'readOnly'}}; break;
    case 'mcpServerStatus/list':result={data:[{name:'codex_apps',runtimeStatus:'connected',tools}]};break;
    default:process.exit(3);
  }
  console.log(JSON.stringify({id,result}));
});
`, { mode:0o700 });
  const { DEFAULT_SETTINGS, saveSettings } = await import('../src/core/settings');
  saveSettings({...DEFAULT_SETTINGS,agent:{...DEFAULT_SETTINGS.agent,claudePath,codexPath}});
  const { readCatalog } = await import('../src/core/follow/connected');
  const { listClaudeServers } = await import('../src/core/tools');
  const lookup = async (again = false) => Promise.all([readCatalog(scratch, again), listClaudeServers(scratch, again)]);
  const [[catalog,claude], other] = await Promise.all([lookup(), lookup()]);
  assert.deepEqual([catalog,claude],other);
  assert.deepEqual(catalog.services,['slack','gmail','jira']);
  assert.deepEqual(catalog.hubServices,['jira','slack','gmail','linear','outlook']);
  assert.deepEqual(claudeServices(claude),['linear']);
  assert.doesNotMatch(JSON.stringify([catalog,claudeServices(claude)]),/private/);
  const expected=['initialize','initialized','configRequirements/read','thread/start','mcpServerStatus/list'];
  assert.deepEqual(read('codex.log'), expected);
  assert.deepEqual(read('claude.log'), ['mcp list']);
  await lookup(true);
  assert.deepEqual(read('codex.log'), [...expected,...expected]);
  assert.deepEqual(read('claude.log'), ['mcp list','mcp list']);
});
