// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { JiraClient } from '../src/core/follow/jira';
import { jiraDirectory, validateJiraLookup } from '../src/core/follow/jira-directory';
import { supportedWidgetInput, validateWidgetArguments } from '../src/core/widget-sources/provider-schema';

const origin = 'https://harbor.atlassian.net';
const cloudId = 'harbor.atlassian.net';
const site = { cloudId: 'tenant', url: origin, products: [{ id: 'jira', access: 'read-write' }] };
const project = { id: '10000', key: 'HBR', name: 'Harbor' };
const props = {
  name: { type: 'string' }, cloudId: { type: 'string' },
  inputs: { type: 'object', additionalProperties: true },
};
const schema = { type: 'object', properties: props, required: ['name'] };
const client = (resources: unknown[], list: JiraClient['call']): JiraClient => ({
  pins: {}, supports: () => true,
  async call(name, args) {
    if (name === 'atlassian.getAccessibleAtlassianResources') {
      assert.deepEqual(args, {});
      return { data: { resources } };
    }
    assert.equal(name, 'atlassian.executeRead');
    assert.equal(args.name, 'listJiraProjects');
    validateJiraLookup(args, schema);
    return list(name, args);
  },
});

test('Codex Jira discovery checks readable sites, pages project metadata and returns only setup fields', async () => {
  const source = client([
    site, { ...site, url: origin + '/' },
    { url: 'https://other.atlassian.net', products: [{ id: 'confluence', access: 'read' }] },
    { url: 'https://denied.atlassian.net', products: [{ id: 'jira', access: 'none' }] },
  ], async (_, args) => {
    const startAt = (args.inputs as { startAt: number }).startAt;
    assert.equal(args.cloudId, cloudId);
    assert.deepEqual(args.inputs, { startAt, maxResults: 100 });
    if (startAt === 0) return { data: { startAt, values: [{ ...project, avatarUrls: {} }], isLast: false, total: 2 } };
    assert.equal(startAt, 1);
    return { startAt, values: [{ id: '10002', key: 'QA', name: 'Testing' }], isLast: true, total: 2 };
  });
  assert.deepEqual(await jiraDirectory(source), {
    sites: [origin], site: origin, complete: true,
    projects: [{ id: '10000', key: 'HBR', label: 'Harbor' }, { id: '10002', key: 'QA', label: 'Testing' }],
  });
});

test('multiple sites require one selection, reverified before listing projects', async () => {
  let calls = 0;
  const source = client([site,
    { url: 'https://ops.atlassian.net', products: [{ id: 'jira', access: 'read-only' }] },
    { url: 'https://ops.atlassian.net', scopes: ['read:jira-work'] },
  ], async (_, args) => {
    calls++;
    assert.equal(args.cloudId, cloudId);
    return { values: [], isLast: true, total: 0 };
  });
  const directory = await jiraDirectory(source);
  assert.equal(directory.site, undefined);
  assert.equal(directory.complete, false);
  assert.deepEqual(directory.sites, [origin, 'https://ops.atlassian.net']);
  for (const invalid of ['https://other.atlassian.net', 'http://' + cloudId, origin + '/path', origin + ':443',
    origin + '?site=other', 'https://x@' + cloudId, origin + '.example.com']) {
    await assert.rejects(jiraDirectory(source, invalid), /Choose a Jira site/);
  }
  assert.equal(calls, 0);
  assert.equal((await jiraDirectory(source, cloudId)).site, origin);
  assert.equal(calls, 1);
});

test('a repeated page or incomplete response never makes the first project look like the only choice', async () => {
  const first = { values: [project], isLast: false, total: 2 };
  for (const next of [first, { values: [], isLast: true }, { values: [{ id: '2', key: 'INVALID KEY', name: 'bad' }] },
    { values: [], isLast: false }, { ...first, total: 3 }, { startAt: 20, values: [] }]) {
    let calls = 0;
    const directory = await jiraDirectory(client([site], async () => (++calls === 1 ? first : next)));
    assert.equal(calls, 2);
    assert.equal(directory.complete, false);
    assert.equal(directory.projects.length, 1);
    assert.ok(directory.note);
  }
});

test('Jira read dispatch constrains open MCP input objects to verified operations and host limits', () => {
  const read = (name: string, inputs: object) => validateJiraLookup({ cloudId, name, inputs }, schema);
  read('listJiraBoards', { projectKeyOrId: 'HBR', maxResults: 50 });
  read('listJiraBoardSprints', { boardId: 22, startAt: 0, maxResults: 50, state: 'active' });
  read('getJiraIssueTypeMetaWithFields', { projectIdOrKey: 'HBR', issueTypeId: '10001', requiredFieldsOnly: false, maxResults: 100 });
  assert.throws(() => read('listJiraBoards', { query: 'oops' }));
  assert.throws(() => read('listJiraBoardSprints', { boardId: 1, state: 'future' }));
  assert.throws(() => read('listJiraProjects', { maxResults: 101 }));
  assert.throws(() => read('listJiraProjects', { maxResults: 1, extra: true }));
  assert.throws(() => read('editJiraIssue', {}));
  assert.throws(() => read('toString', {}));
  const args = { cloudId, name: 'listJiraProjects', inputs: { maxResults: 100 } };
  const host = { ...schema, properties: { ...props, inputs: { ...props.inputs, properties: { maxResults: { maximum: 50 } } } } };
  assert.throws(() => validateJiraLookup(args, host));
  assert.throws(() => validateWidgetArguments(args, schema));
});

test('Jira search supports full responses, string field arrays and page tokens with both Codex field schemas', () => {
  for (const fields of [{ type: 'array' }, { type: 'array', items: {} }]) {
    const search = {
      type: 'object', properties: {
        cloudId: { type: 'string' }, jql: { type: 'string' }, fields, nextPageToken: { type: 'string' },
        view: { type: 'string', enum: ['compact', 'evidence', 'full'] },
      },
    };
    assert.ok(supportedWidgetInput(search));
    validateWidgetArguments({ cloudId, jql: 'project = HBR', fields: ['status', 'summary'], nextPageToken: 'page2', view: 'full' }, search);
  }
});
