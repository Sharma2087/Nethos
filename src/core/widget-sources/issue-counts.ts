// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { findTools } from '../follow/claude';
import { claudeActivityRead } from '../health/connector';
import { productEnv } from '../product-env';
import { namedService } from '../tools-discovery';
import { canonical, object } from './provider-schema';
import { callWidgetTool, discoverWidgetTools, withInboxReads } from './providers';
import { checkTaskMetadata, isOpaqueCursor, taskMetadata } from './tasks';

type Service = 'jira' | 'linear';
type Host = 'codex' | 'claude';
type Row = Record<string, unknown>;
type Reader = {
  server: string; tool: string; identity: string;
  supports: (field: string) => boolean;
  call: (args: Row) => Promise<unknown>;
};
const methods = { jira: 'searchJiraIssuesUsingJql', linear: 'list_issues' };
const scopes = { jira: 'getVisibleJiraProjects', linear: 'list_teams' };
const directory = 'getAccessibleAtlassianResources';
const limit = 50;
class IssueReadError extends Error {}
const invalid = () => new IssueReadError('Could not verify the issue list for this project or team.');
const changed = () => new IssueReadError('The issue connection or scope changed. Preview the widget again.');
const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex').slice(0,32);

function scopeKey(scope: string) {
  if (typeof scope !== 'string' || !/^[a-z][a-z0-9_]{0,19}$/i.test(scope.trim()))
    throw new IssueReadError('Enter one Jira project key or Linear team key, such as ENG.');
  return scope.trim().toUpperCase();
}

function operation(service: Service, server: string, name: string) {
  return server === 'codex_apps' ? (service === 'jira' ? 'atlassian.' : 'linear.') + name : name;
}

export function matchesIssueRead(service: Service, server: string, tool: string) {
  return Object.hasOwn(methods,service) && (server === 'codex_apps' || namedService(server) === service)
    && tool === operation(service, server, methods[service]);
}

function issueSearch(service: Service, tools: Reader[]) {
  const matches = tools.filter(t => matchesIssueRead(service, t.server, t.tool) && t.supports(service === 'jira' ? 'jql' : 'team'));
  if (matches.length !== 1) throw new IssueReadError('Choose one connection that can list issues for this project or team.');
  return matches[0];
}

function siteReader(service: Service, reader: Reader, tools: Reader[]) {
  if (service !== 'jira' || !reader.supports('cloudId')) return;
  const matches = tools.filter(t => t.server === reader.server && t.tool === operation(service, reader.server, directory));
  if (matches.length !== 1) throw new IssueReadError('Check access to Jira sites on this connection.');
  return matches[0];
}

function check(row: Row) {
  if (row.error || row.errors || row.isError || row.ok === false || row.success === false ||
      /^(?:error|failed|failure|[45]\d\d)$/i.test(String(row.status ?? row.statusCode))) throw invalid();
}

/** Require one readable Jira Cloud site on this very same server. Never pick the first tenant. */
function jiraSite(raw: unknown) {
  const data = object(raw) && object(raw.data) ? raw.data : raw;
  const resources = object(data) ? data.resources : data;
  if (!Array.isArray(resources)) throw invalid();
  for (const row of [raw, data].filter(object)) {
    check(row);
    if (row.partial || row.truncated || row.hasNextPage || row.nextPageToken || row.hasMore || row.nextCursor ||
        row.isLast === false || row.complete === false || (row.total !== undefined && row.total !== resources.length)) throw invalid();
  }
  const sites = new Set<string>();
  for (const item of resources) {
    if (!object(item)) throw invalid();
    const readable = Array.isArray(item.products)
      ? item.products.some(p => object(p) && p.id === 'jira' && ['read','read-only','read-write'].includes(String(p.access)))
      : Array.isArray(item.scopes) && item.scopes.some(s => typeof s === 'string' && /^read:.*jira/.test(s));
    if (!readable) continue;
    const match = typeof item.url === 'string' && /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net)\/?$/i.exec(item.url);
    if (!match) throw invalid();
    sites.add(match[1].toLowerCase());
  }
  if (sites.size !== 1) throw new IssueReadError('Choose a connection with one readable Jira site.');
  return [...sites][0];
}

function issuePage(raw: unknown, offset: number) {
  if (!object(raw)) throw invalid();
  const data = object(raw.data) ? raw.data : raw;
  const nested = object(data.issues);
  const rows = object(data.issues) ? data.issues.nodes : data.issues;
  if (!Array.isArray(rows) || rows.length > limit) throw invalid();
  const path = (data === raw ? '' : 'data.') + (nested ? 'issues.nodes' : 'issues');
  let more = false, last = false, partial = false;
  const cursors = new Set<string>(), totals = new Set<number>();
  for (const {value} of taskMetadata(raw, path)) {
    check(value);
    if ((value.startAt !== undefined && value.startAt !== offset) || (value.offset !== undefined && value.offset !== offset) ||
        (value.hasPreviousPage !== undefined && value.hasPreviousPage !== (offset > 0))) throw invalid();
    for (const flag of [value.hasNextPage, value.hasMore, value.isLast, value.complete]) {
      if (flag !== undefined && typeof flag !== 'boolean') throw invalid();
    }
    more ||= value.hasNextPage === true || value.hasMore === true || value.isLast === false;
    last ||= value.hasNextPage === false || value.hasMore === false || value.isLast === true || value.complete === true;
    partial ||= !!(value.truncated || value.partial || value.incomplete || value.next || value.nextPage || value.complete === false);
    for (const total of [value.total, value.totalCount]) {
      if (total === undefined) continue;
      if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw invalid();
      totals.add(total);
    }
    for (const token of [value.nextPageToken, value.nextCursor, value.hasNextPage === true ? value.endCursor : undefined]) {
      if (token === undefined || token === null || token === '') continue;
      if (!isOpaqueCursor(token)) throw invalid();
      cursors.add(token);
    }
  }
  if (totals.size > 1 || cursors.size > 1 || (last && (more || cursors.size))) throw invalid();
  return { rows, more, last, partial, cursor: [...cursors][0], total: [...totals][0] };
}

function verifyScope(row: Row, jira: boolean, key: string, ids: Set<string>) {
  const claims = [jira ? row.projectKey : row.teamKey];
  const references = [jira ? row.projectId : row.teamId];
  for (const owner of jira ? [row.project, object(row.fields) ? row.fields.project : undefined] : [row.team]) {
    if (object(owner)) { claims.push(owner.key); references.push(owner.id); }
  }
  for (const ref of references) {
    if (ref === undefined) continue;
    if (typeof ref !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(ref)) throw invalid();
    ids.add(ref);
  }
  if (ids.size > 1 || claims.some(c => c !== undefined && c !== key)) throw invalid();
}

/** Count only verified rows. Provider totals are evidence of coverage, never a substitute for issues. */
export async function collectIssues(service: Service, host: Host, scope: string, pin: string | undefined, tools: Reader[]) {
  const key = scopeKey(scope), jira = service === 'jira';
  const search = issueSearch(service, tools);
  const sites = siteReader(service, search, tools);
  const binding = hash([service, host, key, search.server, search.identity, sites?.identity ?? null]);
  if (pin !== undefined && (!/^[a-f0-9]{64}$/.test(pin) || !pin.startsWith(binding))) throw changed();
  const site = sites ? jiraSite(await sites.call({})) : '';
  let nextPin = binding + hash(site);
  if (jira && pin !== undefined && pin !== nextPin) throw changed();
  const args: Row = jira
    ? { jql: 'project = "' + key + '" ORDER BY key ASC', ...(site && {cloudId: site}),
        ...(search.supports('fields') && {fields: ['project']}), ...(search.supports('maxResults') && {maxResults: limit}) }
    : { team: key, ...(search.supports('limit') && {limit}) };
  const cursorField = jira ? 'nextPageToken' : 'cursor';
  const ids = new Set<string>(), keys = new Set<string>(), tokens = new Set<string>();
  const scopeIds = new Set<string>();
  let total: number | undefined, complete = false;
  // Claude requires a model turn per tool call. Never run an unbounded series of turns.
  for (let i = 0; i < (host === 'claude' ? 1 : 5); i++) {
    const raw = await search.call({...args});
    const page = issuePage(raw, ids.size);
    if (!jira && object(raw)) {
      verifyScope(raw,false,key,scopeIds);
      if (object(raw.data)) verifyScope(raw.data,false,key,scopeIds);
    }
    for (const row of page.rows) {
      if (!object(row) || row.error || row.isError) throw invalid();
      const code = jira ? row.key : row.identifier;
      const id = jira && row.id === undefined ? code : row.id;
      verifyScope(row,jira,key,scopeIds);
      if (typeof code !== 'string' || !code.startsWith(key + '-') || !/^[1-9]\d{0,14}$/.test(code.slice(key.length + 1)) ||
          typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || ids.has(id) || keys.has(code)) throw invalid();
      ids.add(id);
      keys.add(code);
    }
    if (!jira) {
      // An empty page without team evidence cannot replace a verified total with zero.
      const [team] = scopeIds;
      if (team) nextPin = binding + hash(['team',team]);
      if (pin && nextPin !== pin) throw changed();
    }
    if (page.total !== undefined && total !== undefined && page.total !== total) throw invalid();
    total ??= page.total;
    if (total !== undefined && (total < ids.size || (page.last && total !== ids.size) ||
        ((page.more || page.cursor) && total === ids.size))) throw invalid();
    if (page.partial) break;
    if (!page.cursor) {
      complete = !page.more && (page.last || total === ids.size);
      break;
    }
    if (!page.rows.length || tokens.has(page.cursor)) throw invalid();
    if (!search.supports(cursorField)) break;
    tokens.add(page.cursor);
    args[cursorField] = page.cursor;
  }
  return {total: ids.size, complete, pin: nextPin};
}

/** Explicit setup action only. A partial directory cannot establish a unique team or project. */
export async function collectIssueScopes(service: Service, tools: Reader[]): Promise<{key:string; name:string}[]> {
  const search = issueSearch(service, tools);
  const candidates = tools.filter(t => t.server === search.server && t.tool === operation(service, search.server, scopes[service]));
  const jira = service === 'jira';
  const unavailable = new IssueReadError(jira
    ? 'Could not verify the full Jira project list. Enter a project key.'
    : 'Could not verify the full Linear team list. Enter a team key.');
  if (candidates.length !== 1) throw unavailable;
  const list = candidates[0];
  if (jira && search.supports('cloudId') !== list.supports('cloudId')) throw unavailable;
  const sites = siteReader(service, list, tools);
  const args: Row = sites ? {cloudId: jiraSite(await sites.call({}))} : {};
  const size = jira ? 'maxResults' : 'limit';
  if (list.supports(size)) args[size] = limit;
  try {
    const raw = await list.call(args);
    if (!object(raw)) throw unavailable;
    const data = object(raw.data) ? raw.data : raw;
    const field = jira ? (data.values === undefined ? 'projects' : 'values') : 'teams';
    const items = data[field];
    const rows = object(items) ? items.nodes : items;
    if (!Array.isArray(rows) || rows.length > limit) throw unavailable;
    const path = (data === raw ? '' : 'data.') + field + (object(items) ? '.nodes' : '');
    const metadata = taskMetadata(raw, path).flatMap(({value}) => Object.entries(value));
    if (checkTaskMetadata(metadata,rows.length) !== 'complete') throw unavailable;
    const seen = new Set<string>();
    return rows.map(item => {
      if (!object(item) || typeof item.key !== 'string') throw unavailable;
      const key = scopeKey(item.key);
      if (seen.has(key)) throw unavailable;
      seen.add(key);
      const name = typeof item.name === 'string' ? item.name.replace(/\s+/g,' ').trim().slice(0,120) : '';
      return {key, name:name || key};
    }).sort((a,b) => a.key.localeCompare(b.key));
  } catch { throw unavailable; }
}

async function withIssueReaders<T>(service: Service, host: Host, root: string, signal: AbortSignal, mode: 'scopes' | 'issues',
    visit: (tools: Reader[]) => Promise<T>) {
  if (productEnv('NO_SECRETS') === '1') throw new IssueReadError('Live connections are turned off in this scratch workspace.');
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  try {
    deadline.throwIfAborted();
    if (host === 'codex') {
      const inventory = await discoverWidgetTools('codex', root, deadline);
      if (inventory.complete === false) throw invalid();
      const tools = inventory.tools.filter(t => t.callable).map(t => ({
        server: t.server, tool: t.tool, identity: t.fingerprint,
        supports: (field: string) => object(t.inputSchema.properties) && Object.hasOwn(t.inputSchema.properties,field),
        call: (args: Row) => callWidgetTool(t, args, root, deadline),
      }));
      // Keep the site check and all pages on one pinned Codex Apps session.
      const search = issueSearch(service,tools);
      if (search.server === 'codex_apps') {
        const selected = tools.filter(t => t.server === search.server && (t === search ||
          (mode === 'scopes' && t.tool === operation(service,search.server,scopes[service])) ||
          (service === 'jira' && search.supports('cloudId') && t.tool === operation(service,search.server,directory))));
        const pins = Object.fromEntries(selected.map(t => [t.tool,t.identity]));
        return await withInboxReads(root, Object.keys(pins), pins, read => visit(
          selected.map(t => ({...t, call: args => read(t.tool,args)}))), [], deadline);
      }
      return await visit(tools);
    }
    if (host !== 'claude') throw invalid();
    const available = await findTools(root, undefined, deadline);
    const tools = available.filter(t => t.readOnly && /^mcp__[\w-]+__[\w-]+$/.test(t.name)).map(t => ({
      server: t.server, tool: t.name.slice(('mcp__' + t.server + '__').length), identity: t.name,
      supports: () => true, call: (args: Row) => claudeActivityRead(root, t.name, args, deadline),
    }));
    return await visit(tools);
  } catch (error) {
    if (deadline.aborted) throw new IssueReadError('The read was cancelled or timed out.');
    if (error instanceof IssueReadError) throw error;
    throw new IssueReadError('Could not read issues. Check the project key and access in Connected tools.');
  }
}

export async function readIssues(service: Service, host: Host, root: string, scope: string, pin: string | undefined, signal: AbortSignal) {
  scopeKey(scope);
  return withIssueReaders(service, host, root, signal, 'issues', tools => collectIssues(service,host,scope,pin,tools));
}

export async function discoverIssueScopes(service: Service, host: Host, root: string, signal: AbortSignal) {
  return withIssueReaders(service, host, root, signal, 'scopes', tools => collectIssueScopes(service,tools));
}
