// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Project } from '../src/core/types';
import type { TrackerTicket } from '../src/core/work/trackers';
import type { JiraClient } from '../src/core/follow/jira';

const site = 'https://example.atlassian.net';
const project = { key: 'APP', id: '123' };
const updated = '2026-12-13T17:42-0800';
const ticket: TrackerTicket = {
  id: 'APP-42', title: 'Fix retry', status: 'active', rawStatus: 'In progress', depends: [],
  canonicalId: 'jira:' + site + ':APP-42', url: site + '/browse/APP-42', updatedAt: Date.parse(updated),
};
const issue = { key: 'APP-42', fields: { project, updated, description: 'Retry once' } };
const comment = { body: 'Ready for review', author: { displayName: 'Reviewer' }, created: updated };
const comments = { startAt: 0, total: 1, comments: [comment] };

test('Jira expands only current site-bound tickets on demand, keeping the issue body out of work and invalidating removed rows', async t => {
  const root = mkdtempSync(join(tmpdir(), 'nethos-jira-issue-'));
  const previous = { ...process.env };
  t.after(() => { process.env = previous; rmSync(root, { recursive:true, force:true }); });
  writeFileSync(join(root, 'security'), '#!/bin/sh\nexit 44\n', { mode: 0o700 });
  process.env.NETHOS_DATA = root;
  process.env.PATH = root + ':' + previous.PATH;
  process.env.JIRA_API_TOKEN = 'fixture-token';
  delete process.env.NETHOS_NO_SECRETS;
  const { Engine } = await import('../src/core/engine');
  const { writePlan } = await import('../src/core/work');
  const { jiraTracker } = await import('../src/core/work/trackers/jira');
  const local: Project = { id:'detail', slug:'detail', name:'Detail', root, commonDir:'', branches:[], baseBranch:'',
    remotes:[], worktrees:[], sessionIds:[], signals:[], lastActivityAt:0 };
  const engine = new Engine();
  engine.snapshot = { projects:[local], sessions:[], generatedAt:Date.now(), durationMs:0, windowDays:30, unassigned:[], sources:[], folders:[] };
  const config = jiraTracker.validate!({enabled:true, site, email:'reader@example.invalid', projects:'APP', periods:'current', ticketAccess:'read'});
  const save = (jira = config) => writePlan(local, { version:1, order:[], features:{}, custom:[], branches:{}, trackers:{docs:{enabled:false}, jira} });
  save();
  let included = true, changeOnRead = false;
  t.mock.method(jiraTracker, 'collect', async () => included ? [{id:'jira:APP-2', key:'APP-2', title:'Epic', hasStatus:true, tickets:[ticket]}] : []);
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push(url);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    if (url.includes('/comment?')) {
      if (changeOnRead) save({...config,enabled:false});
      return Response.json(comments);
    }
    return Response.json(issue);
  });
  const read = (key = ticket.id, url = ticket.url!) => engine.jiraIssueDetail(local.id, key, url);
  await assert.rejects(read(), /Refresh/);
  await engine.work(local.id);
  await assert.rejects(read('APP-43', site + '/browse/APP-43'), /Refresh/);
  await assert.rejects(read(ticket.id, 'https://other.atlassian.net/browse/APP-42'), /Refresh/);
  await assert.rejects(read('APP-42/../other'), /Refresh/);
  assert.deepEqual(requests, []);
  const result = await read();
  assert.equal(result.description, 'Retry once');
  assert.equal(result.comments?.[0].body, comment.body);
  assert.deepEqual(requests, [site + '/rest/api/3/issue/APP-42?fields=project,updated,description',
    site + '/rest/api/3/issue/APP-42/comment?orderBy=-created&maxResults=5']);
  assert.doesNotMatch(JSON.stringify(await engine.observedWork(local.id)), /Ready for review|Retry once/);
  save({ ...config, periods:'17' });
  await assert.rejects(read(), /Refresh/);
  save();
  changeOnRead = true;
  await assert.rejects(read(), /source changed/);
  save();
  included = false;
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60_000);
  await assert.rejects(read(), /Refresh/);
  assert.equal(requests.length, 4);
});

test('Codex reads one matching issue and the newest comment page through the verified connector', async () => {
  const { connectedIssueDetail } = await import('../src/core/work/trackers/jira-detail');
  const { jiraConnectorIdentity } = await import('../src/core/work/trackers/jira-connected');
  const get = 'atlassian.getJiraIssue', list = 'atlassian.listJiraIssueComments';
  const calls: string[] = [];
  let returned = issue;
  const client: JiraClient = {
    pins:{'atlassian.searchJiraIssuesUsingJql':'s', 'atlassian.executeRead':'r', 'atlassian.getAccessibleAtlassianResources':'a', [get]:'i', [list]:'c'},
    supports: () => true,
    async call(name, args) {
      calls.push(name);
      assert.equal(args.cloudId, 'example.atlassian.net');
      if (name === 'atlassian.searchJiraIssuesUsingJql') {
        assert.equal(args.jql, 'project = "APP" AND key = "APP-42"');
        assert.equal(args.maxResults, 1);
        return { issues: [returned] };
      }
      assert.equal(args.issueIdOrKey, ticket.id);
      if (name === get) return { data: returned };
      assert.equal(args.orderBy, '-created');
      assert.equal(args.maxResults, 5);
      return { data: { ...comments, total: 8, isLast:false } };
    },
  };
  const config = {enabled:true, jiraSource:'codex', site, projects:'APP', jiraProjectId:project.id, ticketAccess:'read',
    periods:'current', jiraConnector:jiraConnectorIdentity(client,site)};
  const read = () => connectedIssueDetail(client, config, ticket);
  const result = await read();
  assert.equal(result.comments?.[0].author, 'Reviewer');
  assert.equal(result.comments?.[0].at, ticket.updatedAt);
  assert.equal(result.commentsPartial, true);
  assert.equal(result.totalComments, 8);
  delete client.pins[list];
  const limited = await read();
  assert.equal(limited.description, 'Retry once');
  assert.equal(limited.comments, undefined);
  returned = { ...issue, fields: { ...issue.fields, project: { ...project, id:'999' } } };
  await assert.rejects(read(), /verify/);
  delete client.pins[get];
  returned = issue;
  assert.equal((await read()).description, issue.fields.description);
  client.pins['atlassian.executeRead'] = 'changed';
  await assert.rejects(read(), /Verify/);
  assert.deepEqual(calls, [get, list, get, get, 'atlassian.searchJiraIssuesUsingJql']);
});

test('Jira rich text is bounded plain text, missing fields stay unknown and restricted comments stay in Jira', async () => {
  const { issueDetail } = await import('../src/core/work/trackers/jira-detail');
  const description = {type:'doc', content:[{type:'paragraph', content:[
    {type:'text', text:'Check with '}, {type:'mention', attrs:{text:'Sam'}}, {type:'hardBreak'}, {type:'text', text:'then retry'},
  ]}]};
  const adf = await issueDetail(ticket, { ...issue, fields: {project, description} }, async () => ({
    total:3, comments:[comment,{body:'Hidden',visibility:{type:'role'}},{body:'Internal',jsdPublic:false}],
  }));
  assert.equal(adf.description, 'Check with Sam\nthen retry');
  assert.equal(adf.comments?.length, 1);
  assert.equal(adf.commentsPartial, true);
  assert.doesNotMatch(JSON.stringify(adf), /Hidden|Internal/);
  const html = await issueDetail(ticket, { ...issue, fields: {project, description:'<p>Hello<br>World</p><script>no</script>'}, appliedContentFormat:'html' },
    async () => ({ comments:[], total:0, isLast:true }));
  assert.equal(html.description, 'Hello\nWorld');
  assert.equal(html.descriptionTruncated, true);
  assert.deepEqual(html.comments, []);
  const absent = await issueDetail(ticket, {key:ticket.id,fields:{project}}, async () => { throw new Error('hidden'); });
  assert.equal(absent.description, undefined);
  assert.equal(absent.comments, undefined);
  const long = await issueDetail(ticket, {key:ticket.id,fields:{project,description:'x'.repeat(10000)}},
    async () => ({comments:[{body:'x'.repeat(5000)}],total:1}));
  assert.equal(long.description?.length, 8000);
  assert.equal(long.descriptionTruncated, true);
  assert.equal(long.comments?.[0].body.length, 2000);
  assert.equal(long.comments?.[0].truncated, true);
  await assert.rejects(issueDetail(ticket,{...issue,fields:{project,updated:'2026-12-14T12:00:00Z'}},async () => comments),/changed/);
});
