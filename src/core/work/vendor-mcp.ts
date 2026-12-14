// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import { createHash } from 'node:crypto';
import { Client, StreamableHTTPClientTransport, type CallToolResult, type Tool } from '@modelcontextprotocol/client';
import { readSecret, saveSecret } from '../keychain';
import { TrackerCreateNotSentError, type TrackerTicketTransport } from './trackers/action-types';

type Provider = 'jira' | 'linear';
export interface TicketMcpConfig { provider: Provider; projectId: string; site?: string; email?: string }
export interface TicketMcpStatus { canRead: boolean; canCreate: boolean; saved?: boolean; checkedAt: number }

const ENDPOINT = { jira: 'https://mcp.atlassian.com/v2/mcp', linear: 'https://mcp.linear.app/mcp' } as const;
const jiraRead = 'getJiraIssue';
const jiraCreate = 'createJiraIssue';
const linearRead = 'get_issue';
const linearCreate = ['save_issue', 'create_issue'];
const options = { timeout: 18_000 };
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown): string => typeof value === 'string' ? value : '';

function siteFor(config: TicketMcpConfig): string {
  if (config.provider === 'linear') return '';
  const url = new URL(config.site || 'https://invalid.local');
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.atlassian.net') || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Atlassian MCP needs the configured Jira Cloud site. Jira Data Center uses the tracker API.');
  }
  return url.origin;
}

function account(config: TicketMcpConfig): string {
  const scope = [config.projectId, config.provider, siteFor(config), config.email ?? ''].join('\0');
  return `tracker-mcp:${createHash('sha256').update(scope).digest('hex')}`;
}

/** Only exact, supported structured tool responses are used for issue IDs and permissions. */
function resultData(result: CallToolResult): unknown {
  if (result.isError) throw new Error('The vendor MCP tool refused this operation. Check the vendor permissions and destination.');
  if (result.structuredContent) return result.structuredContent;
  const parts = result.content.filter((part) => part.type === 'text').map((part) => part.text);
  for (const part of parts) {
    if (part.length > 500_000) continue;
    try { return JSON.parse(part); } catch { /* Explanatory prose cannot prove an issue exists. */ }
  }
  throw new Error('The MCP tool did not return structured tracker data.');
}

function rowsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const row = object(value);
  for (const name of ['resources', 'sites', 'data', 'result', 'value']) {
    if (Array.isArray(row?.[name])) return row[name] as unknown[];
  }
  return [];
}

function issueOf(value: unknown): Record<string, unknown> {
  const row = object(value);
  if (!row) throw new Error('The MCP tool did not return an issue.');
  if (row.key || row.identifier) return row;
  for (const name of ['issue', 'workItem', 'data', 'result', 'value']) {
    const child = object(row[name]);
    if (child && (child.key || child.identifier)) return child;
  }
  throw new Error('The MCP tool did not return a recognizable issue identity.');
}

function argumentsFor(tool: Tool, fields: { meaning: string; names: string[]; value: unknown }[]): Record<string, unknown> {
  const properties = tool.inputSchema.properties ?? {};
  const args: Record<string, unknown> = {};
  for (const { meaning, names, value } of fields) {
    if (value === undefined || value === '') continue;
    const key = names.find((candidate) => Object.hasOwn(properties, candidate));
    if (!key) throw new TrackerCreateNotSentError(`This MCP tool does not advertise a field for ${meaning}. Review the draft or choose Tracker API.`);
    args[key] = value;
  }
  const unknown = tool.inputSchema.required?.filter((key) => !Object.hasOwn(args, key));
  if (unknown?.length) throw new TrackerCreateNotSentError(`This MCP tool requires additional fields (${unknown.join(', ').slice(0, 120)}). Choose Tracker API or use the vendor’s form.`);
  return args;
}

const arg = (meaning: string, value: unknown, ...names: string[]) => ({ meaning, value, names });

function jiraMarkdown(description: unknown): string | undefined {
  if (typeof description === 'string') return description;
  if (description === undefined) return;
  const contents = object(description)?.content;
  if (!Array.isArray(contents)) throw new Error('The Jira MCP connection cannot represent this description.');
  return contents.map((paragraph) => {
    const fragments = object(paragraph)?.content;
    return Array.isArray(fragments) ? fragments.map((part) => text(object(part)?.text)).join('') : '';
  }).join('\n');
}

const jiraIssueKeys = ['issueIdOrKey', 'issueKey', 'key', 'id'];
const jiraTypeKeys = ['issueType', 'issueTypeName'];
const linearIssueKeys = ['id', 'issueId', 'identifier'];
const linearTeamKeys = ['team', 'teamId'];
const linearProjectKeys = ['project', 'projectId'];

function findTool(tools: Tool[], names: string[], fields: string[][] = []): Tool | undefined {
  for (const name of names) {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) continue;
    const properties = tool.inputSchema.properties ?? {};
    if (fields.every((aliases) => aliases.some((alias) => Object.hasOwn(properties, alias)))) return tool;
  }
}

export async function connectTicketMcp(config: TicketMcpConfig, token: string, fetcher: typeof fetch = fetch) {
  if (productEnv('NO_SECRETS') === '1' && fetcher === fetch) throw new Error('External MCP connections are disabled in this scratch server.');
  const secret = token.trim();
  if (!secret || secret.length > 4096 || /[\r\n]/.test(secret)) throw new Error('Enter a valid MCP access token.');
  const site = siteFor(config);
  if (config.provider === 'jira' && (!config.email || !/^[^\s@:]+@[^\s@:]+$/.test(config.email))) throw new Error('Set your Atlassian account email in the Jira tracker first.');
  const endpoint = ENDPOINT[config.provider];
  const auth = config.provider === 'jira' ? `Basic ${Buffer.from(`${config.email}:${secret}`, 'utf8').toString('base64')}` : `Bearer ${secret}`;
  const client = new Client({ name: 'Nethos', version: '0.1.0' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: auth }, redirect: 'error' },
    // Keep every request on the vendor’s fixed destination and bound time spent waiting for headers.
    fetch: (resource, init) => {
      if (new URL(resource instanceof Request ? resource.url : resource).href !== endpoint) throw new Error('The MCP connection tried to leave its vendor endpoint.');
      const deadline = AbortSignal.timeout(20_000);
      return fetcher(resource, { ...init, redirect: 'error', signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
    },
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (transport.sessionId) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  };
  try {
    await client.connect(transport, options);
    const tools: Tool[] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (let i = 0; i < 12; i++) {
      const page = await client.listTools(cursor ? { cursor } : {}, options);
      tools.push(...page.tools);
      cursor = page.nextCursor;
      if (!cursor || cursors.has(cursor)) break;
      cursors.add(cursor);
    }
    const read = config.provider === 'jira' ? findTool(tools, [jiraRead], [['cloudId'], jiraIssueKeys]) : findTool(tools, [linearRead], [linearIssueKeys]);
    const create = config.provider === 'jira' ? findTool(tools, [jiraCreate], [['cloudId'], ['projectKey'], jiraTypeKeys, ['summary']]) : findTool(tools, linearCreate, [linearProjectKeys, linearTeamKeys, ['title']]);
    const call = async (tool: Tool, fields: Parameters<typeof argumentsFor>[1]) => {
      const args = argumentsFor(tool, fields);
      try {
        return resultData(await client.callTool({ name: tool.name, arguments: args }, options));
      } catch (error) {
        if (/^The (vendor MCP tool|MCP tool)/.test((error as Error).message)) throw error;
        throw new Error('The MCP request returned no confirmed result. Check the tracker before submitting another create.');
      }
    };
    let cloudId: string | undefined;
    if (config.provider === 'jira') {
      const list = findTool(tools, ['getAccessibleAtlassianResources']);
      if (!list) throw new Error('Atlassian MCP did not expose its site directory.');
      const connected = rowsOf(await call(list, [])).map(object).filter((entry) => text(entry?.url).replace(/\/$/, '') === site);
      const ids = [...new Set(connected.map((entry) => text(entry?.id ?? entry?.cloudId)).filter((id) => /^[\w-]{5,100}$/.test(id)))];
      if (ids.length !== 1) throw new Error('The configured Jira site was not uniquely verified by Atlassian MCP.');
      cloudId = ids[0];
    }
    const status: TicketMcpStatus = { canRead: !!read, canCreate: !!create, checkedAt: Date.now() };
    const ticketTransport: TrackerTicketTransport = config.provider === 'jira' ? {
      createJira: async ({ fields, typeName }) => {
        if (!create) throw new Error('Atlassian MCP does not offer issue creation for this token.');
        const { project, issuetype: _, summary, description, ...additional } = fields;
        const result = issueOf(await call(create, [
          arg('site', cloudId, 'cloudId'),
          arg('project', text(object(project)?.key), 'projectKey'),
          arg('work type', typeName, ...jiraTypeKeys),
          arg('title', summary, 'summary'),
          arg('description', jiraMarkdown(description), 'description'),
          arg('parent or fix version', Object.keys(additional).length ? additional : undefined, 'additional_fields', 'additionalFields'),
        ]));
        const id = text(result.id) || (typeof result.id === 'number' ? String(result.id) : '');
        return { id, key: text(result.key) };
      },
      readJira: async (reference) => {
        if (!read) throw new Error('Atlassian MCP does not offer issue reads for this token.');
        const fieldType = object(read.inputSchema.properties?.fields)?.type;
        const wanted = ['summary', 'status', 'project', 'issuetype', 'parent', 'fixVersions', 'updated'];
        const fieldSelection = fieldType === 'array' ? wanted : fieldType === 'string' ? wanted.join(',') : undefined;
        const row = issueOf(await call(read, [arg('site', cloudId, 'cloudId'), arg('issue', reference, ...jiraIssueKeys), arg('read fields', fieldSelection, 'fields')]));
        const fields = object(row.fields);
        if (!fields) throw new Error('Atlassian MCP returned no verifiable issue fields.');
        return { id: text(row.id) || (typeof row.id === 'number' ? String(row.id) : undefined), key: text(row.key), fields };
      },
    } : {
      createLinear: async (input) => {
        if (!create) throw new Error('Linear MCP does not offer issue creation for this token.');
        const result = issueOf(await call(create, [
          arg('team', input.teamId, ...linearTeamKeys),
          arg('project', input.projectId, ...linearProjectKeys),
          arg('title', input.title, 'title'),
          arg('description', input.description, 'description'),
          arg('parent', input.parentId, 'parentId', 'parent'),
          arg('project milestone', input.projectMilestoneId, 'projectMilestoneId', 'milestone'),
        ]));
        return { id: text(result.id), identifier: text(result.identifier), url: text(result.url) || undefined };
      },
      readLinear: async (reference) => {
        if (!read) throw new Error('Linear MCP does not offer issue reads for this token.');
        const row = issueOf(await call(read, [arg('issue', reference, ...linearIssueKeys)]));
        const team = object(row.team);
        const project = object(row.project);
        const parent = object(row.parent);
        const milestone = object(row.projectMilestone);
        if (!team || !project || !text(team.id) || !text(team.key) || !text(project.id)) throw new Error('Linear MCP did not return the issue’s verifiable team and project IDs.');
        const statusName = text(object(row.state)?.name) || text(row.status);
        return {
          id: text(row.id), identifier: text(row.identifier), title: text(row.title), url: text(row.url),
          updatedAt: text(row.updatedAt) || undefined, state: statusName ? { name: statusName } : undefined,
          team: { id: text(team.id), key: text(team.key) }, project: { id: text(project.id), name: text(project.name) },
          parent: parent ? { id: text(parent.id) || undefined, identifier: text(parent.identifier) || undefined } : undefined,
          projectMilestone: milestone ? { id: text(milestone.id) } : undefined,
        };
      },
    };
    return { status, ticketTransport, close };
  } catch (error) {
    await close();
    const detail = (error as Error).message || 'Could not connect.';
    if (/401|403|unauthorized|forbidden/i.test(detail)) throw new Error('The vendor refused MCP access. Check the token scopes, site access, and organization settings.');
    if (/^Atlassian MCP|^The configured Jira|^The MCP tool/.test(detail)) throw error;
    // Transport errors may contain request/response fragments. Keep them out of UI and local receipts.
    throw new Error('Could not connect to the vendor MCP server. Check the token and try Test connection again.');
  }
}

export async function openSavedTicketMcp(config: TicketMcpConfig) {
  const access = await readSecret(account(config));
  if (!access.value) throw new Error('Set up Vendor MCP access in Plan → Trackers for this project.');
  return connectTicketMcp(config, access.value);
}

export async function hasSavedTicketMcp(config: TicketMcpConfig): Promise<boolean> {
  const id = account(config);
  return !!(await readSecret(id)).value;
}

export async function checkTicketMcp(config: TicketMcpConfig, draftToken: string | undefined, save: boolean): Promise<TicketMcpStatus> {
  const id = account(config);
  const access = draftToken?.trim() ? undefined : await readSecret(id);
  const token = draftToken?.trim() || access?.value;
  if (!token) throw new Error('Paste an MCP access token or sign in through your tool to obtain one.');
  const connection = await connectTicketMcp(config, token);
  try {
    if (!connection.status.canRead && !connection.status.canCreate) throw new Error('This MCP token has no supported issue tools.');
    if (save && draftToken?.trim() && !(await saveSecret(id, token))) throw new Error('Couldn’t save MCP access in the Keychain.');
    return { ...connection.status, saved: save || !!access?.value };
  } finally {
    await connection.close();
  }
}
