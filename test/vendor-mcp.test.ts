// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectTicketMcp } from '../src/core/work/vendor-mcp';

const tool = (name: string, required: string[], optional: string[] = []) => ({
  name, inputSchema: { type: 'object', required, properties: Object.fromEntries([...required, ...optional].map((key) => [key, {}])) },
});
type ToolCall = { name: string; arguments: Record<string, unknown> };
function stub(url: string, tools: ReturnType<typeof tool>[], result: (input: ToolCall) => unknown, auth: string) {
  const received: ToolCall[] = [];
  const fetcher: typeof fetch = async (resource, init) => {
    const target = resource instanceof Request ? resource.url : String(resource);
    assert.equal(target, url);
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers ?? (resource instanceof Request ? resource.headers : undefined)).get('Authorization'), auth);
    if (init?.method === 'GET') return new Response(null, { status: 405 });
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body));
    if (body.method === 'server/discover') return new Response(null, { status: 400 });
    if (body.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } } });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: body.id, result: { tools } });
    if (body.method !== 'tools/call') throw new Error(`Unexpected fixture request ${body.method}`);
    received.push(body.params);
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(result(body.params)) }] } });
  };
  return { received, fetcher };
}

test('Jira ticket MCP maps the configured site, creates once with parent and fix version, then reads the exact issue', async () => {
  const m = stub('https://mcp.atlassian.com/v2/mcp', [
    tool('getAccessibleAtlassianResources', []), tool('getJiraIssue', ['cloudId', 'issueIdOrKey']),
    tool('createJiraIssue', ['cloudId', 'projectKey', 'issueType', 'summary'], ['description', 'additional_fields']),
    tool('deleteJiraIssue', ['cloudId', 'issueIdOrKey']),
  ], ({ name }) => {
    if (name === 'getAccessibleAtlassianResources') return [{ id: 'other-id', url: 'https://other.atlassian.net' }, { id: 'harbor-id', url: 'https://harbor.atlassian.net/' }];
    if (name === 'createJiraIssue') return { id: '12345', key: 'HARBOR-42' };
    if (name === 'getJiraIssue') return { id: '12345', key: 'HARBOR-42', fields: { summary: 'New item' } };
    throw new Error('Unexpected fixture tool');
  }, `Basic ${Buffer.from('tester@example.invalid:fixture-only').toString('base64')}`);
  const connection = await connectTicketMcp({ provider: 'jira', projectId: 'fixture', site: 'https://harbor.atlassian.net', email: 'tester@example.invalid' }, 'fixture-only', m.fetcher);
  try {
    assert.equal(connection.status.canCreate, true);
    assert.deepEqual(await connection.ticketTransport.createJira!({ typeName: 'Story', fields: {
      project: { key: 'HARBOR' }, issuetype: { id: '10001' }, summary: 'New item',
      parent: { key: 'HARBOR-10' }, fixVersions: [{ id: '2' }],
    } }), { id: '12345', key: 'HARBOR-42' });
    assert.equal((await connection.ticketTransport.readJira!('HARBOR-42')).fields.summary, 'New item');
    assert.deepEqual(m.received[1], { name: 'createJiraIssue', arguments: { cloudId: 'harbor-id', projectKey: 'HARBOR', issueType: 'Story', summary: 'New item', additional_fields: { parent: { key: 'HARBOR-10' }, fixVersions: [{ id: '2' }] } } });
    assert.deepEqual(m.received[2], { name: 'getJiraIssue', arguments: { cloudId: 'harbor-id', issueIdOrKey: 'HARBOR-42' } });
  } finally {
    await connection.close();
  }
});

test('Linear ticket MCP sends exact team and project IDs and refuses a display schema that cannot represent an optional selection', async () => {
  const m = stub('https://mcp.linear.app/mcp', [tool('save_issue', ['team', 'project', 'title']), tool('get_issue', ['id'])], ({ name }) => name === 'save_issue'
    ? { id: 'issue-id', identifier: 'ENG-14', url: 'https://linear.app/fixture/issue/ENG-14' }
    : { id: 'issue-id', identifier: 'ENG-14', title: 'New item', url: 'https://linear.app/fixture/issue/ENG-14', team: { id: 'team-id', key: 'ENG' }, project: { id: 'project-id', name: 'Harbor' }, status: 'Todo' },
  'Bearer fixture-only');
  const connection = await connectTicketMcp({ provider: 'linear', projectId: 'fixture' }, 'fixture-only', m.fetcher);
  try {
    const input = { title: 'New item', teamId: 'team-id', projectId: 'project-id' };
    await assert.rejects(connection.ticketTransport.createLinear!({ ...input, projectMilestoneId: 'milestone-id' }), /project milestone/);
    assert.equal(m.received.length, 0);
    const created = await connection.ticketTransport.createLinear!(input);
    assert.equal(created.identifier, 'ENG-14');
    assert.equal((await connection.ticketTransport.readLinear!(created.id)).team.id, 'team-id');
    assert.deepEqual(m.received.map((c) => c.name), ['save_issue', 'get_issue']);
  } finally {
    await connection.close();
  }
});

test('Jira ticket MCP refuses a configured site the vendor cannot prove', async () => {
  const m = stub('https://mcp.atlassian.com/v2/mcp', [tool('getAccessibleAtlassianResources', []), tool('createJiraIssue', [])],
    () => [{ id: 'other-id', url: 'https://other.atlassian.net' }], `Basic ${Buffer.from('tester@example.invalid:fixture-only').toString('base64')}`);
  await assert.rejects(connectTicketMcp({ provider: 'jira', projectId: 'fixture', site: 'https://harbor.atlassian.net', email: 'tester@example.invalid' }, 'fixture-only', m.fetcher), /not uniquely verified/);
  assert.deepEqual(m.received.map((call) => call.name), ['getAccessibleAtlassianResources']);
});

test('Linear ticket MCP rejects a tool that cannot carry the selected project or issue identity', async () => {
  const m = stub('https://mcp.linear.app/mcp', [tool('save_issue', ['team', 'title']), tool('get_issue', [])], () => {
    throw new Error('No vendor tool should be called for an unsupported connection.');
  }, 'Bearer fixture-only');
  const connection = await connectTicketMcp({ provider: 'linear', projectId: 'fixture' }, 'fixture-only', m.fetcher);
  try {
    assert.equal(connection.status.canCreate, false);
    assert.equal(connection.status.canRead, false);
    assert.deepEqual(m.received, []);
  } finally {
    await connection.close();
  }
});
