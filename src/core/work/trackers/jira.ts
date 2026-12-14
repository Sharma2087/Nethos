// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { cleanFocus, focusFields, readFocus } from './focus';
import type { TicketStatus } from '../ledger';
import { createHash } from 'node:crypto';
import type { Tracker, TrackerConfig, TrackerContext, TrackerFeature, TrackerTicket } from './types';
import { cleanTicketCreateInput, TrackerCreateNotSentError, TrackerCreateUnconfirmedError, type TrackerCreateOptions, type TrackerCreateSelection, type TrackerEstimateField, type TrackerSetupOptions, type TrackerTicketCreateInput, type TrackerTicketReceipt } from './action-types';
import { jiraUsesScopedToken, trackerCredentialIdentity } from './access';

/**
 * Jira: each epic is a feature, the issues under it are its tickets, and the
 * epic's project (or the initiative above it) is its area. "Blocks" and
 * "depends on" links become dependencies, between tickets and between epics.
 *
 * Jira Cloud signs calls with your email and an API token; Jira Data Center
 * with a personal access token and no email. Collectors only GET/search;
 * the separate explicit create action performs one mutation and a read-back.
 */

interface Issue {
  id?: string;
  key: string;
  fields: Record<string, any>;
}
interface WorkType { id: string; name: string; hierarchyLevel?: number; subtask?: boolean }

class JiraError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const isCloud = (c: TrackerConfig) => !!String(c.email ?? '').trim();
const api = (c: TrackerConfig) => (isCloud(c) ? '/rest/api/3' : '/rest/api/2');
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const CLOUD_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
interface JiraRoute { base: string; cloudId?: string }
const routes = new WeakMap<TrackerContext, { key: string; promise: Promise<JiraRoute> }>();
const credentialKey = (ctx: TrackerContext) => createHash('sha256').update(JSON.stringify([trackerCredentialIdentity('jira', ctx.config), ctx.secret ?? ''])).digest('hex');
function scopedSite(site: string): URL {
  const url = new URL(site);
  if (url.protocol !== 'https:' || !/^[a-z0-9][a-z0-9.-]*\.atlassian\.net$/i.test(url.hostname) || !!url.port || url.pathname !== '/' || url.username || url.password || url.search || url.hash) throw new Error('Scoped Jira tokens need the canonical https://your-site.atlassian.net address, without a path.');
  return url;
}
async function jiraRoute(ctx: TrackerContext): Promise<JiraRoute> {
  const site = String(ctx.config.site).replace(/\/+$/, '');
  if (!jiraUsesScopedToken(ctx.config)) return { base: site };
  if (!isCloud(ctx.config)) throw new Error('Scoped Jira Cloud tokens require the Atlassian account email.');
  const canonical = scopedSite(site);
  const key = credentialKey(ctx);
  let entry = routes.get(ctx);
  if (!entry || entry.key !== key) {
    const promise = (async (): Promise<JiraRoute> => {
      // Atlassian documents this site-to-tenant lookup. It receives no token,
      // browser cookies, or redirected request; only the fixed gateway gets auth.
      const response = await fetch(`${canonical.origin}/_edge/tenant_info`, { method: 'GET', headers: { accept: 'application/json', 'user-agent': 'Nethos' }, credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      if (!response.ok || response.redirected || response.status >= 300) throw new Error('Could not verify this Jira site’s Cloud ID without credentials. Check the canonical site address; no token was sent.');
      let body: { cloudId?: unknown };
      try { body = await response.json() as typeof body; } catch { throw new Error('Jira’s tenant lookup did not return a valid Cloud ID. No token was sent.'); }
      if (typeof body?.cloudId !== 'string' || !CLOUD_ID.test(body.cloudId)) throw new Error('Jira’s tenant lookup did not return a UUID Cloud ID. No token was sent.');
      const cloudId = body.cloudId.toLowerCase();
      return { base: `https://api.atlassian.com/ex/jira/${cloudId}`, cloudId };
    })();
    entry = { key, promise }; routes.set(ctx, entry);
    promise.catch(() => { if (routes.get(ctx)?.promise === promise) routes.delete(ctx); });
  }
  return entry.promise;
}
async function beginJiraOperation(ctx: TrackerContext): Promise<JiraRoute> {
  if (!ctx.secret) throw new Error('Needs an API token.');
  // Recheck the public tenant binding for every explicit operation/collection.
  routes.delete(ctx);
  return jiraRoute(ctx);
}

async function call<T>(ctx: TrackerContext, method: 'GET' | 'POST', apiPath: string, body?: unknown): Promise<T> {
  if (!ctx.secret) throw new Error('Needs an API token.');
  const site = String(ctx.config.site);
  const email = String(ctx.config.email ?? '').trim();
  const auth = email ? `Basic ${Buffer.from(`${email}:${ctx.secret}`).toString('base64')}` : `Bearer ${ctx.secret}`;
  const route = await jiraRoute(ctx);
  const res = await fetch(`${route.base}${apiPath}`, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: auth, 'user-agent': 'Nethos' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    credentials: 'omit',
    // Never carry the token to another address.
    redirect: 'manual',
  });
  if (res.status >= 300 && res.status < 400) throw new JiraError(res.status, jiraUsesScopedToken(ctx.config) ? 'Jira’s fixed Atlassian gateway redirected the request. The redirect was refused; check the canonical site and scoped token permissions.' : `Jira redirected to ${res.headers.get('location') ?? 'another address'}. Use that address as the site.`);
  if (res.status === 401) throw new JiraError(401, isCloud(ctx.config) ? 'Jira didn’t accept the email and API token.' : 'Jira didn’t accept the access token.');
  if (res.status === 404 && !body) throw new JiraError(404, `No Jira API at ${site}. Check the address.`);
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = (await res.json()) as { errorMessages?: string[]; errors?: Record<string, string> };
      const m = [...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})].join(' ');
      if (m) msg = m;
    } catch {
      // Not JSON; keep the status line.
    }
    throw new JiraError(res.status, msg);
  }
  return (await res.json()) as T;
}

interface SearchResult { issues: Issue[]; complete: boolean }

/** A bounded read is useful, but a truncated search must never look like complete scope. */
async function search(ctx: TrackerContext, jql: string, fields: string[], cap: number): Promise<SearchResult> {
  const out: Issue[] = [];
  let complete = true;
  if (isCloud(ctx.config)) {
    let next: string | undefined;
    const seen = new Set<string>();
    for (;;) {
      const r = await call<{ issues: Issue[]; nextPageToken?: string; isLast?: boolean }>(ctx, 'POST', '/rest/api/3/search/jql', { jql, fields, maxResults: Math.min(100, cap - out.length), nextPageToken: next });
      if (!Array.isArray(r.issues)) throw new Error('Jira returned no issue list.');
      out.push(...r.issues);
      if (r.isLast === true || (!r.nextPageToken && r.isLast !== false)) break;
      if (!r.nextPageToken || seen.has(r.nextPageToken) || !r.issues.length || out.length >= cap) { complete = false; break; }
      next = r.nextPageToken;
      seen.add(next);
    }
  } else {
    let startAt = 0;
    for (;;) {
      const r = await call<{ issues: Issue[]; total: number }>(ctx, 'POST', '/rest/api/2/search', { jql, fields, startAt, maxResults: Math.min(100, cap - out.length) });
      if (!Array.isArray(r.issues) || !Number.isFinite(r.total)) throw new Error('Jira returned an incomplete search response.');
      out.push(...r.issues);
      startAt += r.issues.length;
      if (startAt >= r.total) break;
      if (!r.issues.length || out.length >= cap) { complete = false; break; }
    }
  }
  return { issues: out.slice(0, cap), complete: complete && out.length <= cap };
}

interface JiraField { id: string; name: string; untranslatedName?: string; schema?: { type?: string } }
interface FieldIds { points: string[]; estimates: TrackerEstimateField[]; names: Map<string, string>; epicLink?: string; parentLink?: string }
const fieldCache = new Map<string, Promise<FieldIds>>();
async function fieldIds(ctx: TrackerContext, refresh = false): Promise<FieldIds> {
  const route = await jiraRoute(ctx);
  const key = `${credentialKey(ctx)}|${route.cloudId ?? ''}`;
  const hit = fieldCache.get(key);
  if (!refresh && hit) return hit;

  const read = call<JiraField[]>(ctx, 'GET', `${api(ctx.config)}/field`).then((fields) => {
    if (!Array.isArray(fields)) throw new Error('Jira returned no field list.');
    const visible = fields.filter((field) => field && typeof field.id === 'string' && FIELD.test(field.id) && typeof field.name === 'string' && field.name.trim());
    const names = new Map(visible.map(({ id, name }) => [id, name.trim().slice(0, 160)]));
    const pointName = /^(?:story points|story point estimate)$/i;
    const points = new Set(visible.filter((field) => (!field.schema?.type || field.schema.type === 'number') &&
      (pointName.test(field.name.trim()) || (typeof field.untranslatedName === 'string' && pointName.test(field.untranslatedName.trim())))).map((field) => field.id));
    const numeric = new Set(visible.filter((field) => /^customfield_\d+$/.test(field.id) && field.schema?.type === 'number').map((field) => field.id));
    const estimates: TrackerEstimateField[] = [...new Set([...points, ...numeric])].map((id) => ({ id, label: names.get(id)!, unit: points.has(id) ? 'points' : undefined }));
    return {
      points: [...points], estimates, names,
      epicLink: visible.find((field) => /^epic link$/i.test(field.name))?.id,
      parentLink: visible.find((field) => /^parent link$/i.test(field.name))?.id,
    };
  });
  read.catch(() => { if (fieldCache.get(key) === read) fieldCache.delete(key); });
  if (!hit && fieldCache.size >= 64) fieldCache.clear();
  fieldCache.set(key, read);
  return read;
}

const values = (raw: unknown) => String(raw ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const quote = (raw: string) => `"${raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const FIELD = /^(?:customfield_\d+|[a-zA-Z][a-zA-Z0-9_]*)$/;
const numericEstimate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const jqlField = (id: string) => /^customfield_\d+$/.test(id) ? `cf[${id.slice('customfield_'.length)}]` : id;
function parentKey(raw: unknown, byId: Map<string, string>): string | undefined {
  if (typeof raw === 'string') return ISSUE_KEY.test(raw) ? raw : byId.get(raw);
  if (typeof raw === 'number') return byId.get(String(raw));
  if (!raw || typeof raw !== 'object') return undefined;
  const ref = raw as { key?: unknown; id?: unknown; data?: unknown };
  return parentKey(ref.key, byId) ?? parentKey(ref.id, byId) ?? (ref.data && ref.data !== raw ? parentKey(ref.data, byId) : undefined);
}
function estimateFields(raw: unknown): Map<string, string> {
  const result = new Map<string, string>();
  for (const pair of values(raw)) {
    const [project, field, ...extra] = pair.split('=').map((x) => x.trim());
    if (!/^[A-Z][A-Z0-9_]*$/.test(project) || !field || !FIELD.test(field) || extra.length) throw new Error('Estimate fields look like AE=customfield_10016, OPS=customfield_10026.');
    result.set(project, field);
  }
  return result;
}
function releaseVersions(raw: unknown, projects: string[]): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const text = String(raw ?? '').trim();
  if (text.length > 3000) throw new Error('Keep release version mappings under 3,000 characters.');
  for (const pair of values(text)) {
    const [project, ids, ...extra] = pair.split('=').map((value) => value.trim());
    const selected = ids?.split('|').map((value) => value.trim()) ?? [];
    if (!projects.includes(project) || !selected.length || selected.some((id) => !/^\d{1,20}$/.test(id)) || extra.length) throw new Error('Release versions look like AE=10001|10002, OPS=10003. Use configured project keys and version IDs.');
    result.set(project, new Set([...(result.get(project) ?? []), ...selected]));
  }
  if ([...result.values()].reduce((count, ids) => count + ids.size, 0) > 64) throw new Error('Choose at most 64 release version IDs.');
  return result;
}

/** Keep a user filter inside the configured project/type guards; this is a fragment, not a full query. */
function cleanJql(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (text.length > 3000) throw new Error('Keep the JQL filter under 3,000 characters.');
  let quoted = '';
  let escape = false;
  let level = 0;
  let outside = '';
  for (const ch of text) {
    if (quoted) {
      if (escape) escape = false;
      else if (ch === String.fromCharCode(92)) escape = true;
      else if (ch === quoted) quoted = '';
      outside += ' ';
    } else if (ch === '"' || ch === "'") { quoted = ch; outside += ' '; }
    else {
      if (ch === '(') level++;
      if (ch === ')' && --level < 0) throw new Error('The JQL filter has unbalanced parentheses.');
      outside += ch;
    }
  }
  if (quoted || level) throw new Error('The JQL filter needs balanced quotes and parentheses.');
  if (/\border\s+by\b/i.test(outside) || /;|\/\*|\*\/|\/\//.test(outside)) throw new Error('Use only a JQL filter, without ordering, comments or extra queries.');
  return text;
}

function groupValues(raw: unknown): { id: string; label: string }[] {
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  return list.flatMap((value) => {
    if (typeof value === 'string' || typeof value === 'number') return [{ id: String(value), label: String(value).slice(0, 120) }];
    if (!value || typeof value !== 'object') return [];
    const v = value as { id?: unknown; key?: unknown; value?: unknown; name?: unknown; fields?: { summary?: unknown } };
    const label = v.fields?.summary ?? v.value ?? v.name ?? v.key;
    return typeof label === 'string' ? [{ id: String(v.id ?? v.key ?? label), label: label.slice(0, 120) }] : [];
  });
}

function statusOf(f: Record<string, any>): TicketStatus {
  const cat: string = f.status?.statusCategory?.key ?? '';
  const name: string = f.status?.name ?? '';
  if (cat === 'done') return /won'?t|duplicate|cannot|declined|cancel|obsolete|reject|invalid/i.test(`${f.resolution?.name ?? ''} ${name}`) ? 'dropped' : 'done';
  if (/block|on hold|waiting/i.test(name)) return 'blocked';
  if (cat === 'indeterminate') return /review|qa|test|verif/i.test(name) ? 'review' : 'active';
  return 'todo';
}

/** Keys this issue waits on: "is blocked by X" and "depends on X". */
function dependencySides(raw: unknown): Map<string, string> {
  const sides = new Map<string, string>();
  for (const pair of String(raw ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
    const match = /^(\d+)\s*=\s*(inward|outward)$/i.exec(pair);
    if (!match || sides.has(match[1])) throw new Error('Use one entry per Jira link type, for example 10040=inward.');
    sides.set(match[1], match[2].toLowerCase());
  }
  return sides;
}

function blockers(links: any[] | undefined, sides: Map<string, string>): string[] {
  const out = new Set<string>();
  for (const link of links ?? []) {
    const configured = sides.get(String(link.type?.id));
    for (const side of ['inward', 'outward']) {
      const key = link[side + 'Issue']?.key;
      const label = String(link.type?.[side] ?? '').trim();
      if (key && ISSUE_KEY.test(key) && (configured ? configured === side : /^(?:(?:is )?blocked by|depends on)$/i.test(label))) out.add(key);
    }
  }
  return [...out];
}

const time = (s?: string) => (s ? Date.parse(s) || undefined : undefined);
const projectKeys = (c: TrackerConfig) =>
  String(c.projects ?? '')
    .split(/[\s,]+/)
    .filter(Boolean);
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

interface CreateField { fieldId?: string; key?: string; name?: string; required?: boolean; hasDefaultValue?: boolean }
interface CreateType extends WorkType { fields?: Record<string, CreateField> }
async function createMetadata(ctx: TrackerContext, project: string, type?: string): Promise<CreateType[] | Record<string, CreateField>> {
  if (!projectKeys(ctx.config).includes(project)) throw new Error('Choose a project key configured for this Jira source.');
  if (!isCloud(ctx.config)) {
    const data = await call<{ projects: { key: string; issuetypes: CreateType[] }[] }>(ctx, 'GET', `${api(ctx.config)}/issue/createmeta?projectKeys=${encodeURIComponent(project)}&expand=projects.issuetypes.fields`);
    const found = data.projects?.find((p) => p.key === project);
    if (!found || !Array.isArray(found.issuetypes)) throw new Error('Jira did not return create metadata for that project. Check Create issues permission.');
    return type ? found.issuetypes.find((t) => t.id === type)?.fields ?? {} : found.issuetypes;
  }
  const out: (CreateType | CreateField)[] = [];
  for (let startAt = 0; startAt < 1000;) {
    const page = await call<{ issueTypes?: CreateType[]; fields?: CreateField[]; total: number }>(ctx, 'GET', `${api(ctx.config)}/issue/createmeta/${encodeURIComponent(project)}/issuetypes${type ? `/${encodeURIComponent(type)}` : ''}?startAt=${startAt}&maxResults=100`);
    const rows = type ? page.fields : page.issueTypes;
    if (!Array.isArray(rows) || !Number.isFinite(page.total)) throw new Error('Jira returned incomplete create metadata.');
    out.push(...rows); startAt += rows.length;
    if (startAt >= page.total) return type ? Object.fromEntries((out as CreateField[]).map((f) => [f.fieldId ?? f.key ?? '', f]).filter(([key]) => !!key)) : out as CreateType[];
    if (!rows.length || startAt >= 1000) break;
  }
  throw new Error('Jira create metadata exceeded the bounded read. Choose a narrower project in Jira.');
}
interface JiraVersion { id: string; name: string; archived?: boolean; released?: boolean }
async function jiraVersions(ctx: TrackerContext, project: string, includeArchived = false): Promise<JiraVersion[]> {
  const versions = await call<JiraVersion[]>(ctx, 'GET', `${api(ctx.config)}/project/${encodeURIComponent(project)}/versions`);
  if (!Array.isArray(versions) || versions.length > 1000) throw new Error('Jira version metadata is incomplete or too large.');
  return versions.filter((v) => (includeArchived || !v.archived) && /^\d+$/.test(String(v.id)));
}
/** Discovery uses read APIs only. Board access is optional even for a sprint filter. */
async function jiraFocusOptions(ctx: TrackerContext, partial: (code: string, message: string) => void) {
  const keys = projectKeys(ctx.config);
  const features = new Map<string, { id: string; label: string; parent?: string }>();
  const issues = new Map<string, { id: string; label: string; parent?: string }>();
  const periods = new Map<string, { id: string; label: string }>();
  const fields = ['summary', 'issuetype', 'project', 'parent'];
  const types = await call<WorkType[]>(ctx, 'GET', `${api(ctx.config)}/issuetype`);
  const custom = values(ctx.config.featureTypes);
  const higher = types.filter(t => (t.hierarchyLevel ?? 0) > 0).map(t => t.id);
  const containers = [...new Set([...custom, ...(higher.length ? higher : ['Epic'])])].map(quote).join(',');
  const clause = `project in (${keys.join(',')}) AND issuetype`;
  for (const [operator, target, cap] of [['in', features, 300], ['not in', issues, 1000]] as const) {
    const result = await search(ctx, `${clause} ${operator} (${containers}) ORDER BY updated DESC`, fields, cap);
    if (!result.complete) partial('CHOICES_LIMIT', 'Only recent Jira choices are shown. Enter other keys in Advanced mapping.');
    for (const issue of result.issues) {
      if (!ISSUE_KEY.test(issue.key) || !keys.includes(issue.fields.project?.key ?? issue.key.split('-')[0])) continue;
      const type = issue.fields.issuetype;
      if (target === issues && ctx.config.countMode !== 'leaves' && (type?.subtask || type?.hierarchyLevel === -1)) continue;
      const parent = issue.fields.parent?.key;
      target.set(issue.key, { id: issue.key, label: [issue.key, issue.fields.summary, type?.name, parent].filter(Boolean).join(' · '), parent });
    }
  }

  const boards = new Set<number>();
  const unavailable = () => partial('SPRINT_OPTIONS_UNAVAILABLE', 'Some boards could not list sprints. Follow active sprints or enter known sprint IDs. Preview checks membership separately.');
  type Board = { id: number; name: string; type?: string };
  type Sprint = { id: number; name: string; state?: string };
  const list = async <T extends Board | Sprint>(path: string, limit: number) => {
    const items = new Map<number, T>();
    for (let start = 0; start < limit;) {
      const page = await call<{ values: T[]; isLast?: boolean; total?: number }>(ctx, 'GET', `/rest/agile/1.0/${path}&startAt=${start}&maxResults=${Math.min(limit - start, 50)}`);
      const prior = items.size;
      for (const row of page.values) if (Number.isSafeInteger(row.id) && row.id > 0) items.set(row.id, row);
      start += page.values.length;
      if (page.isLast || start >= (page.total ?? Infinity)) break;
      if (items.size === prior || start >= limit) { partial('SPRINT_LIMIT', 'The board or sprint list is partial. You can enter other sprint IDs.'); break; }
    }
    return [...items.values()];
  };
  for (const key of keys.slice(0, 8)) {
    try {
      for (const board of await list<Board>(`board?projectKeyOrId=${key}`, 20)) {
        if (boards.has(board.id) || board.type === 'kanban') continue;
        if (boards.size === 12) { partial('BOARD_LIMIT', 'Only the first 12 visible boards were checked.'); break; }
        boards.add(board.id);
        try {
          for (const sprint of await list<Sprint>(`board/${board.id}/sprint?state=active,future`, 100)) {
            const id = String(sprint.id);
            periods.set(id, { id, label: `${sprint.name} · ${sprint.state ?? 'Sprint'} · ${board.name} #${id}` });
          }
        } catch { unavailable(); }
      }
    } catch { unavailable(); }
  }
  if (keys.length > 8) partial('PROJECT_LIMIT', 'Sprint choices cover the first eight projects. Narrow the selection or enter sprint IDs.');
  return { features: [...features.values()], issues: [...issues.values()], periods: [...periods.values()] };
}

async function jiraSetupOptions(ctx: TrackerContext, browse = false): Promise<TrackerSetupOptions> {
  if (!ctx.config.site || !ctx.secret) throw new Error('Enter the Jira site and a token before discovering projects.');
  const route = await beginJiraOperation(ctx);
  const diagnostics: TrackerSetupOptions['diagnostics'] = [];
  let complete = true;
  const partial = (code: string, message: string) => { complete = false; if (!diagnostics.some((d) => d.code === code && d.message === message)) diagnostics.push({ code, message }); };
  const found = new Map<string, { id: string; key: string; label: string }>();
  const add = (project: { id?: unknown; key?: unknown; name?: unknown }) => {
    if (typeof project.id !== 'string' || !project.id || typeof project.key !== 'string' || !/^[A-Z][A-Z0-9_]{0,19}$/.test(project.key) || typeof project.name !== 'string') { partial('PROJECT_METADATA_INCOMPLETE', 'A Jira project did not include a stable ID, key and name.'); return false; }
    const fresh = !found.has(project.key);
    found.set(project.key, { id: project.id, key: project.key, label: project.name });
    return fresh;
  };
  if (isCloud(ctx.config)) {
    for (let startAt = 0; startAt < 500;) {
      const page = await call<{ values: { id: string; key: string; name: string }[]; total?: number; isLast?: boolean }>(ctx, 'GET', `${api(ctx.config)}/project/search?startAt=${startAt}&maxResults=100&orderBy=name`);
      if (!Array.isArray(page.values)) throw new Error('Jira returned no project list.');
      let added = 0;
      for (const project of page.values.slice(0, 500 - startAt)) if (add(project)) added++;
      startAt += page.values.length;
      if ((page.isLast === true || (page.isLast !== false && Number.isFinite(page.total) && startAt >= page.total!)) && startAt <= 500) break;
      if (!page.values.length || !added || startAt >= 500 || (page.isLast === undefined && !Number.isFinite(page.total))) { partial('PROJECT_LIST_INCOMPLETE', 'Jira project discovery stopped at its 500-project bound or an incomplete/repeated page. Submit known project keys to read their version options directly.'); break; }
    }
  } else {
    const projects = await call<{ id: string; key: string; name: string }[]>(ctx, 'GET', `${api(ctx.config)}/project`);
    if (!Array.isArray(projects)) throw new Error('Jira Data Center returned no project list.');
    for (const project of projects.slice(0, 500)) add(project);
    if (projects.length > 500) partial('PROJECT_LIST_INCOMPLETE', 'The first 500 visible Jira projects are shown. Submit known project keys to read their versions directly.');
  }
  const versionsByProject: TrackerSetupOptions['versionsByProject'] = {};
  for (const key of projectKeys(ctx.config)) {
    try {
      if (!found.has(key)) {
        const project = await call<{ id: string; key: string; name: string }>(ctx, 'GET', `${api(ctx.config)}/project/${encodeURIComponent(key)}`);
        if (project.key !== key || !add(project)) throw new Error('The submitted project could not be verified.');
      }
      versionsByProject[key] = (await jiraVersions(ctx, key, true)).map((version) => ({ id: String(version.id), label: `${version.name}${version.archived ? ' (archived)' : version.released ? ' (released)' : ''}` }));
    } catch (error) { partial('VERSION_OPTIONS_UNAVAILABLE', `${key}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  let estimateFields: TrackerEstimateField[] | undefined;
  try { estimateFields = (await fieldIds(ctx, true)).estimates; }
  catch { diagnostics.push({ code: 'ESTIMATE_FIELDS_UNAVAILABLE', message: 'Jira did not expose its estimate fields. Preview the scope or enter a known field ID in Advanced mapping.' }); }
  let focus: TrackerSetupOptions['focus'];
  if (browse) {
    try { focus = await jiraFocusOptions(ctx, partial); }
    catch (error) { partial('FOCUS_UNAVAILABLE', `Could not list Jira work. ${error instanceof Error ? error.message : String(error)}`); }
  }
  diagnostics.push({ code: 'VISIBLE_SCOPE_ONLY', message: 'These are projects and versions visible to this token. Discovery does not prove access to hidden work.' });
  return { projects: [...found.values()], teams: [], versionsByProject, estimateFields, complete, diagnostics, ...(focus ? { focus } : {}), ...(route.cloudId ? { cloudId: route.cloudId } : {}) };
}
async function jiraIssue(ctx: TrackerContext, reference: string, transport = false): Promise<Issue> {
  if (!ISSUE_KEY.test(reference)) throw new Error('Use a Jira ticket key such as AE-123.');
  if (!projectKeys(ctx.config).includes(reference.replace(/-\d+$/, ''))) throw new Error('That ticket is outside the configured Jira projects.');
  const ids = await fieldIds(ctx);
  const fields = ['summary', 'status', 'project', 'issuetype', 'parent', 'fixVersions', 'updated', ...(ids.epicLink ? [ids.epicLink] : []), ...(ids.parentLink ? [ids.parentLink] : []), ...(ctx.config.parentField ? [String(ctx.config.parentField)] : [])];
  const issue = transport && ctx.ticketTransport?.readJira ? await ctx.ticketTransport.readJira(reference) : await call<Issue>(ctx, 'GET', `${api(ctx.config)}/issue/${encodeURIComponent(reference)}?fields=${encodeURIComponent(fields.join(','))}`);
  if (issue.key !== reference || !projectKeys(ctx.config).includes(String(issue.fields.project?.key))) throw new Error('Jira returned a ticket outside the configured projects.');
  return issue;
}
function jiraReceipt(ctx: TrackerContext, issue: Issue): TrackerTicketReceipt {
  return { provider: 'jira', id: String(issue.id ?? issue.key), key: issue.key, title: String(issue.fields.summary ?? issue.key), url: `${ctx.config.site}/browse/${issue.key}`, verified: true, status: issue.fields.status?.name, updatedAt: time(issue.fields.updated), externalProject: issue.fields.project?.key, parent: issue.fields.parent?.key, releaseVersion: issue.fields.fixVersions?.[0]?.id };
}
async function assertJiraReadScope(ctx: TrackerContext, issue: Issue): Promise<void> {
  const features = await jiraTracker.collect(ctx);
  const known = new Set(features.flatMap((f) => [f.key, ...f.tickets.map((t) => t.id)]));
  if (known.has(issue.key)) return;
  const versions = releaseVersions(ctx.config.releaseVersions, projectKeys(ctx.config));
  if (versions.size && !issue.fields.fixVersions?.some((v: { id: string }) => versions.get(String(issue.fields.project?.key))?.has(String(v.id)))) throw new Error('That ticket is outside the selected Jira release versions.');
  const ids = await fieldIds(ctx);
  const seen = new Set<string>();
  let current = issue;
  for (let depth = 0; depth < 6; depth++) {
    const raw = current.fields.parent ?? (ids.epicLink ? current.fields[ids.epicLink] : undefined) ?? current.fields[String(ctx.config.parentField || ids.parentLink || '')];
    const parent = parentKey(raw, new Map());
    if (!parent || seen.has(parent)) break;
    if (known.has(parent)) return;
    seen.add(parent); current = await jiraIssue(ctx, parent);
  }
  throw new Error('That ticket or parent is not in the selected Jira feature scope. Preview and adjust the scope first.');
}

async function jiraCreateOptions(ctx: TrackerContext, selection: TrackerCreateSelection): Promise<TrackerCreateOptions> {
  await beginJiraOperation(ctx);
  const mappings = releaseVersions(ctx.config.releaseVersions, projectKeys(ctx.config));
  const keys = projectKeys(ctx.config).filter((key) => !mappings.size || mappings.has(key));
  const projects = await Promise.all(keys.map(async (key) => { const p = await call<{ id: string; key: string; name: string }>(ctx, 'GET', `${api(ctx.config)}/project/${encodeURIComponent(key)}`); return { id: p.key, key: p.key, label: p.name }; }));
  const selected = selection.externalProject;
  if (selected && !keys.includes(selected)) throw new Error('Choose a configured Jira project key.');
  const types = selected ? await createMetadata(ctx, selected) as CreateType[] : [];
  const versions = selected ? (await jiraVersions(ctx, selected)).filter((v) => !mappings.size || mappings.get(selected)?.has(String(v.id))) : [];
  return { provider: 'jira', complete: true, projects, teams: [], issueTypes: types.map((t) => ({ id: t.id, label: t.name, subtask: t.subtask })), releases: versions.map((v) => ({ id: String(v.id), label: `${v.name}${v.released ? ' (released)' : ''}`, kind: 'version' })), diagnostics: [{ code: 'EXPLICIT_CREATE', message: 'Creation needs Jira Create issues permission. Additional required fields may require Jira’s own create form.' }] };
}

async function jiraCreateTicket(ctx: TrackerContext, raw: TrackerTicketCreateInput): Promise<TrackerTicketReceipt> {
  const originalRoute = await beginJiraOperation(ctx);
  const input = cleanTicketCreateInput(raw);
  const project = input.externalProject;
  if (!projectKeys(ctx.config).includes(project) || !input.issueType) throw new Error('Choose an explicitly configured Jira project and issue type.');
  const mappings = releaseVersions(ctx.config.releaseVersions, projectKeys(ctx.config));
  if (mappings.size && (!input.releaseVersion || !mappings.get(project)?.has(input.releaseVersion))) throw new Error('Choose a fix version in this project’s configured release scope.');
  if (input.externalTeam) throw new Error('Jira team assignment is not supported by this create form.');
  const types = await createMetadata(ctx, project) as CreateType[];
  const choices = types.filter((t) => t.id === input.issueType || t.name.toLowerCase() === input.issueType!.toLowerCase());
  if (choices.length !== 1) throw new Error('Choose one issue type available for creation in that Jira project.');
  const type = choices[0];
  const metadata = await createMetadata(ctx, project, type.id) as Record<string, CreateField>;
  const fields: Record<string, unknown> = { project: { key: project }, issuetype: { id: type.id }, summary: input.title };
  if (input.description) fields.description = isCloud(ctx.config) ? { type: 'doc', version: 1, content: input.description.split(/\r?\n/).map((text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })) } : input.description;
  if (input.parent) {
    const parent = await jiraIssue(ctx, input.parent);
    if (parent.fields.project?.key !== project) throw new Error('This create form requires the parent to be in the selected Jira project.');
    const parentLevel = parent.fields.issuetype?.hierarchyLevel;
    const epicParent = parentLevel === 1 || /^epic$/i.test(parent.fields.issuetype?.name ?? '');
    // An epic can be in scope before its first ticket matches a sprint or shortlist.
    // Keep project, feature and JQL constraints. The ticket's version is checked above.
    const parentScope = { ...ctx.config, releaseVersions: '', ...(epicParent ? { periods: '', issueKeys: '' } : {}) };
    await assertJiraReadScope({ ...ctx, config: parentScope }, parent);
    if (type.subtask) {
      if (parentLevel !== 0 && !/^(?:story|task|bug)$/i.test(parent.fields.issuetype?.name ?? '')) throw new Error('A subtask needs a standard work item as its parent.');
      fields.parent = { key: parent.key };
    } else {
      if (type.hierarchyLevel !== 0 && !/^(?:story|task|bug)$/i.test(type.name)) throw new Error('Only verified standard work types can be created under an epic in this form.');
      if (!epicParent) throw new Error('A standard Jira ticket needs an epic parent in this create form.');
      if (isCloud(ctx.config)) fields.parent = { key: parent.key };
      else { const ids = await fieldIds(ctx); if (!ids.epicLink) throw new Error('No Epic Link field was found for this Data Center project.'); fields[ids.epicLink] = parent.key; }
    }
  } else {
    if (type.subtask) throw new Error('Choose the subtask’s parent.');
    if (readFocus(ctx.config, true).features.length) throw new Error('Choose a parent in the selected Jira features.');
    if (cleanJql(ctx.config.jql)) throw new Error('Choose a parent in the selected feature scope when a feature JQL filter is configured.');
    const selected = values(ctx.config.featureTypes);
    const featureType = selected.length ? selected.some((t) => t === type.id || t.toLowerCase() === type.name.toLowerCase()) : type.hierarchyLevel === 1 || /^epic$/i.test(type.name);
    if (!featureType && (ctx.config.includeUnparented === 'no' || (type.hierarchyLevel !== 0 && !/^(?:story|task|bug)$/i.test(type.name)))) throw new Error('Choose a parent, or include verified unparented standard work in this source.');
  }
  if (input.releaseVersion) {
    const versions = await jiraVersions(ctx, project);
    if (!versions.some((v) => String(v.id) === input.releaseVersion)) throw new Error('Choose a non-archived fix version from the selected Jira project.');
    fields.fixVersions = [{ id: input.releaseVersion }];
  }
  for (const key of Object.keys(fields)) if (!metadata[key]) throw new Error(`Jira’s create screen does not allow ${key} for this issue type.`);
  const missing = Object.entries(metadata).filter(([key, field]) => field.required && !field.hasDefaultValue && fields[key] === undefined).map(([key, field]) => field.name || key);
  if (missing.length) throw new Error(`Jira requires ${missing.join(', ')}. Use Jira’s create form for those additional fields.`);
  if (originalRoute.cloudId) {
    const fresh = await beginJiraOperation(ctx);
    if (fresh.cloudId !== originalRoute.cloudId) throw new TrackerCreateNotSentError('Jira’s site-to-tenant binding changed during validation. Preview the source again; no ticket was sent.');
  }
  let created: { id: string; key: string };
  try { created = ctx.ticketTransport?.createJira ? await ctx.ticketTransport.createJira({ fields, typeName: type.name }) : await call(ctx, 'POST', `${api(ctx.config)}/issue`, { fields }); }
  catch (error) { if (error instanceof TrackerCreateNotSentError || error instanceof TrackerCreateUnconfirmedError) throw error; throw new TrackerCreateUnconfirmedError(`Jira creation was not confirmed. Do not retry automatically; check Jira first. ${error instanceof Error ? error.message : String(error)}`); }
  if (!created?.id || !ISSUE_KEY.test(created.key ?? '') || !projectKeys(ctx.config).includes(created.key.replace(/-\d+$/, ''))) throw new TrackerCreateUnconfirmedError('Jira returned no trustworthy creation receipt. Check Jira before trying again.');
  const receipt: TrackerTicketReceipt = { provider: 'jira', id: String(created.id), key: created.key, title: input.title, url: `${ctx.config.site}/browse/${created.key}`, verified: false, externalProject: project, parent: input.parent, releaseVersion: input.releaseVersion };
  try {
    const read = await jiraIssue(ctx, created.key, true);
    const links = await fieldIds(ctx);
    const parent = type.subtask || isCloud(ctx.config) ? read.fields.parent?.key : links.epicLink ? parentKey(read.fields[links.epicLink], new Map()) : undefined;
    const verified = (!read.id || String(read.id) === String(created.id)) && read.fields.summary === input.title && String(read.fields.issuetype?.id) === type.id && read.fields.project?.key === project && (!input.parent || parent === input.parent) && (!input.releaseVersion || read.fields.fixVersions?.some((v: { id: string }) => String(v.id) === input.releaseVersion));
    if (!verified) return { ...receipt, verificationError: 'Created, but read-back did not match the selected title, project, type, parent or fix version. Check Jira; do not create it again.' };
    return { ...jiraReceipt(ctx, read), id: String(created.id), parent: input.parent, releaseVersion: input.releaseVersion };
  } catch { return { ...receipt, verificationError: 'Created, but Jira read-back failed. Open the receipt to verify it; do not create it again.' }; }
}

export const jiraTracker: Tracker = {
  id: 'jira',
  label: 'Jira',
  description: 'Epics become features and the issues under them become tickets, grouped by project or initiative.',
  defaultEnabled: false,
  ttlMs: 5 * 60_000,
  fields: [
    ...focusFields(true),
    { key: 'site', label: 'Jira address', placeholder: 'https://your-team.atlassian.net' },
    { key: 'email', label: 'Account email', placeholder: 'you@example.com', help: 'Jira Cloud. Leave empty for Jira Data Center with a personal access token.' },
    { key: 'scopedToken', label: 'Cloud API token type', options: [{ value: 'false', label: 'Classic API token (direct site)' }, { value: 'true', label: 'API token with scopes (Atlassian gateway)' }], help: 'Match the token you created. Scoped tokens use Atlassian’s gateway.' },
    { key: 'projects', label: 'Project keys', placeholder: 'AE, OPS', help: 'Select the projects that own the feature hierarchy, including its epics and stories. Work from other Jira projects stays outside this plan.' },
    { key: 'groupBy', label: 'Group features by', options: [{ value: 'auto', label: 'Parent initiative, otherwise Jira project' }, { value: 'project', label: 'Jira project' }, { value: 'parent', label: 'Parent work item' }, { value: 'field', label: 'A Jira field' }, { value: 'none', label: 'No grouping' }], help: 'Several Jira project keys can belong to one local project. Grouping never duplicates their tickets.' },
    { key: 'featureTypes', label: 'Feature work types', placeholder: 'Automatic: epics', help: 'Leave empty to discover hierarchy level1. Or enter names/IDs such as Epic, Initiative, or your custom feature type.', advanced: true },
    { key: 'includeUnparented', label: 'Work without a feature', options: [{ value: 'yes', label: 'Include in each Jira project’s Other work' }, { value: 'no', label: 'Only selected features and their descendants' }], help: 'Includes verified standard work types without a parent. Containers and work under unselected features stay excluded.' },
    { key: 'dependencySides', label: 'Custom blocker link types', placeholder: '10040=inward, 10051=outward', help: 'Choose the side pointing from a waiting issue to its prerequisite. Standard “is blocked by” and “depends on” links work automatically.', advanced: true },
    { key: 'parentField', label: 'Parent Link field ID', placeholder: 'Automatic: discover Parent Link', help: 'For a renamed Data Center Advanced Roadmaps Parent Link field above epics. Cloud uses its native parent field.', advanced: true },
    { key: 'groupField', label: 'Grouping field ID', placeholder: 'customfield_12345', help: 'Used when grouping by a Jira field. Multi-value memberships are kept together without counting work twice.', advanced: true },
    { key: 'countMode', label: 'Count work at', options: [{ value: 'standard', label: 'Stories, tasks and bugs (exclude subtasks)' }, { value: 'leaves', label: 'Lowest work items (include subtasks)' }], help: 'Containers and their children are never added together.', advanced: true },
    { key: 'pointsField', label: 'Estimate field ID', placeholder: 'Automatic when unambiguous', help: 'Optional. Counts drive forecasts; estimates are never converted to hours.', advanced: true },
    { key: 'estimateFields', label: 'Estimate fields by Jira project', placeholder: 'AE=customfield_10016, OPS=customfield_10026', help: 'For projects with different estimate fields. Their scales remain separate.', advanced: true },
    { key: 'capacityField', label: 'Team capacity field ID', placeholder: 'Optional: your Team field ID', help: 'For separate teams within a Jira project. Each ticket must have one value; missing or multiple teams withhold dates. Blank uses each Jira project as a capacity group.', advanced: true },
    { key: 'releaseVersions', label: 'Release versions by Jira project', placeholder: 'AE=10001|10002, OPS=10003', help: 'Optional stable fix-version IDs. When set, only listed projects/versions contribute counted work and history; relevant ancestors stay visible. Versions match the counted items themselves, without inheritance guesses. Projects without a mapping are excluded.', advanced: true },
    { key: 'jql', label: 'Only features matching (JQL, optional)', placeholder: 'labels = platform', help: 'Applied to feature work items, then their descendants are read. Also applied directly to unparented tickets when included; work outside these selections is excluded.', advanced: true },
  ],
  secret: {
    label: 'API token',
    help: 'Jira Cloud · Security → API tokens. Read access is enough for Plan.',
    env: ['JIRA_API_TOKEN'],
    account: (c) => {
      try {
        return c.site ? `jira:${new URL(String(c.site)).host}` : undefined;
      } catch {
        return undefined;
      }
    },
  },

  validate(config) {
    const raw = String(config.site ?? '').trim();
    let site = '';
    if (raw) {
      let u: URL;
      try {
        u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      } catch {
        throw new Error('Enter the Jira address, like https://your-team.atlassian.net');
      }
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
      if (u.protocol !== 'https:' && !local) throw new Error('Use an https:// address.');
      if (u.username || u.password || u.search || u.hash) throw new Error('Use the Jira site address without credentials, a query or a fragment.');
      // Data Center can live under a path such as /jira.
      site = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
    }
    const projects = String(config.projects ?? '')
      .toUpperCase()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (projects.some((k) => !/^[A-Z][A-Z0-9_]{0,19}$/.test(k))) throw new Error('Project keys look like AE or OPS, separated by commas.');
    const email = String(config.email ?? '').trim();
    if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('That email doesn’t look right.');
    const mode = config.scopedToken;
    if (mode !== undefined && mode !== '' && mode !== true && mode !== false && mode !== 'true' && mode !== 'false') throw new Error('Choose a classic API token or an API token with scopes.');
    const scopedToken = jiraUsesScopedToken(config);
    if (scopedToken && (!email || !site)) throw new Error('Add the canonical Jira Cloud site and Atlassian account email for a scoped token.');
    if (scopedToken) scopedSite(site);
    if (config.enabled && (!site || !projects.length)) throw new Error('Add the Jira address and at least one project key.');
    const groupBy = String(config.groupBy || 'auto');
    if (!['auto', 'project', 'parent', 'field', 'none'].includes(groupBy)) throw new Error('Choose a grouping from the list.');
    const countMode = String(config.countMode || 'standard');
    if (!['standard', 'leaves'].includes(countMode)) throw new Error('Choose stories/tasks or lowest work items.');
    const groupField = String(config.groupField ?? '').trim();
    const pointsField = String(config.pointsField ?? '').trim();
    const parentField = String(config.parentField ?? '').trim();
    const capacityField = String(config.capacityField ?? '').trim();
    for (const field of [groupField, pointsField, parentField, capacityField]) if (field && !FIELD.test(field)) throw new Error('A field ID looks like customfield_12345.');
    const includeUnparented = String(config.includeUnparented || 'yes');
    if (!['yes', 'no'].includes(includeUnparented)) throw new Error('Choose whether to include work without a feature.');
    if (groupBy === 'field' && !groupField) throw new Error('Choose the Jira field to group by.');
    const featureTypes = values(config.featureTypes);
    if (featureTypes.some((v) => v.length > 100 || /[\r\n\u0000-\u001f]/.test(v))) throw new Error('Use work-type names or IDs separated by commas.');
    estimateFields(config.estimateFields);
    dependencySides(config.dependencySides);
    releaseVersions(config.releaseVersions, projects);
    return { ...config, ...cleanFocus(config, true), site, email, scopedToken, projects: [...new Set(projects)].join(', '), groupBy, countMode, groupField, pointsField, parentField, capacityField, includeUnparented, featureTypes: featureTypes.join(', '), estimateFields: String(config.estimateFields ?? '').trim(), releaseVersions: String(config.releaseVersions ?? '').trim(), jql: cleanJql(config.jql) };
  },

  async test(ctx) {
    if (!ctx.secret) throw new Error('Save an API token first.');
    await beginJiraOperation(ctx);
    const me = await call<{ displayName?: string; emailAddress?: string; name?: string }>(ctx, 'GET', `${api(ctx.config)}/myself`);
    const found: string[] = [];
    for (const k of projectKeys(ctx.config)) {
      try {
        const p = await call<{ name: string }>(ctx, 'GET', `${api(ctx.config)}/project/${encodeURIComponent(k)}`);
        found.push(`${k} (${p.name})`);
      } catch (e) {
        if (e instanceof JiraError && e.status === 404) throw new Error(`Signed in as ${me.displayName ?? me.name}, but project ${k} isn’t visible to this account.`);
        throw e;
      }
    }
    return `Signed in as ${me.displayName ?? me.name ?? me.emailAddress}. ${found.length ? `Can read ${found.join(', ')}.` : 'Add a project key.'}`;
  },

  createOptions: jiraCreateOptions,
  setupOptions: jiraSetupOptions,
  createTicket: jiraCreateTicket,
  async readTicket(ctx, reference) { await beginJiraOperation(ctx); const issue = await jiraIssue(ctx, reference, true); await assertJiraReadScope(ctx, issue); return jiraReceipt(ctx, issue); },

  async collect(ctx) {
    const keys = projectKeys(ctx.config);
    if (!ctx.config.site || !keys.length) throw new Error('Add the Jira address and at least one project key.');
    if (!ctx.secret) throw new Error('Needs an API token.');
    await beginJiraOperation(ctx);
    const site = String(ctx.config.site).replace(/\/+$/, '');
    // Tracker reads are already cached upstream. An actual collection must discover
    // newly enabled or renamed Jira estimate fields as well as updated work items.
    const ids = await fieldIds(ctx, true);
    const warnings = new Set<string>();
    const warn = (text: string) => { warnings.add(text); ctx.warn?.(text); };
    const releases = releaseVersions(ctx.config.releaseVersions, keys);
    for (const [project, selected] of releases) {
      const available = new Set((await jiraVersions(ctx, project, true)).map((version) => String(version.id)));
      if ([...selected].some((id) => !available.has(id))) throw new Error(`A selected release version does not belong to Jira project ${project}. Choose that project’s own version IDs.`);
    }
    if (releases.size && keys.some((project) => !releases.has(project))) warn(`Release scope excludes configured projects without a version mapping: ${keys.filter((project) => !releases.has(project)).join(', ')}.`);
    const focus = readFocus(ctx.config, true);
    const includeUnparented = !focus.features.length && ctx.config.includeUnparented !== 'no';
    let discovered: WorkType[] = [];
    let typesComplete = true;
    try { discovered = await call<WorkType[]>(ctx, 'GET', `${api(ctx.config)}/issuetype`); }
    catch { typesComplete = false; warn('Could not discover Jira work types. Only conventional standard types can be checked for Other work; scope cannot be verified.'); }
    const explicit = values(ctx.config.featureTypes);
    const types = explicit.length ? explicit : discovered.filter((t) => t.hierarchyLevel === 1).map((t) => t.id);
    if (!types.length) types.push('Epic');
    // Explicitly picked higher-level containers may own epics, even on custom hierarchies.
    if (focus.features.length) for (const t of discovered) if ((t.hierarchyLevel ?? 0) > 1 && !types.includes(t.id)) types.push(t.id);
    const typeFor = (i: Issue) => discovered.find((t) => t.id === String(i.fields.issuetype?.id) || t.name.toLowerCase() === String(i.fields.issuetype?.name ?? '').toLowerCase());
    const levelOf = (i: Issue): number | undefined => {
      const type = i.fields.issuetype ?? {};
      const level = type.hierarchyLevel ?? typeFor(i)?.hierarchyLevel;
      if (typeof level === 'number' && Number.isFinite(level)) return level;
      if (type.subtask || typeFor(i)?.subtask) return -1;
      if (/^epic$/i.test(type.name ?? '')) return 1;
      return /^(?:story|task|bug)$/i.test(type.name ?? '') ? 0 : undefined;
    };
    const selectedType = (i: Issue) => types.some((t) => t === String(i.fields.issuetype?.id) || t.toLowerCase() === String(i.fields.issuetype?.name ?? '').toLowerCase());
    const parentLink = String(ctx.config.parentField ?? '').trim() || ids.parentLink;
    const sides = dependencySides(ctx.config.dependencySides);
    const perProjectFields = estimateFields(ctx.config.estimateFields);
    const configuredPoints = String(ctx.config.pointsField ?? '').trim();
    const groupField = String(ctx.config.groupField ?? '').trim();
    const capacityField = String(ctx.config.capacityField ?? '').trim();
    const fields = [...new Set(['summary', 'status', 'resolution', 'project', 'issuetype', 'parent', 'subtasks', 'issuelinks', 'fixVersions', 'resolutiondate', 'statuscategorychangedate', 'updated', 'assignee', ...ids.points, ...perProjectFields.values(), ...(configuredPoints ? [configuredPoints] : []), ...(ids.epicLink ? [ids.epicLink] : []), ...(parentLink ? [parentLink] : []), ...(groupField ? [groupField] : []), ...(capacityField ? [capacityField] : [])])];
    const extra = cleanJql(ctx.config.jql);
    const chosen = focus.features.length ? ` AND key in (${focus.features.join(',')})` : '';
    const roots = await search(ctx, `project in (${keys.join(',')}) AND issuetype in (${types.map(quote).join(',')})${chosen}${extra ? ` AND (${extra})` : ''} ORDER BY updated DESC`, fields, 300);
    let complete = roots.complete && (!includeUnparented || typesComplete);
    if (!roots.complete) warn('The feature search reached its limit. Scope is incomplete; forecasts are withheld.');
    const issueProject = (issue: Issue) => String(issue.fields.project?.key ?? issue.key.split('-')[0]);
    const inScope = (issue: Issue) => ISSUE_KEY.test(issue.key) && keys.includes(issueProject(issue));
    const rootIssues = [...new Map(roots.issues.filter(i => inScope(i) && (!focus.features.length || focus.features.includes(i.key))).map((i) => [i.key, i])).values()];
    const missing = focus.features.filter(key => !rootIssues.some(i => i.key === key));
    if (missing.length) throw new Error(`These Jira features are unavailable in the selected projects, work types or JQL: ${missing.join(', ')}. Review your selection.`);
    const nodes = new Map(rootIssues.map((i) => [i.key, i]));
    const rootOf = new Map(rootIssues.map((i) => [i.key, i.key]));
    const byId = new Map(rootIssues.filter((i) => i.id).map((i) => [String(i.id), i.key]));
    const parents = new Map<string, string>();
    const relationValues = (i: Issue) => {
      const native = i.fields.parent;
      const epic = ids.epicLink ? i.fields[ids.epicLink] : undefined;
      const higher = parentLink ? i.fields[parentLink] : undefined;
      return isCloud(ctx.config) || levelOf(i) === -1 ? [native, higher, epic] : levelOf(i) === 0 ? [epic, native, higher] : [higher, native, epic];
    };
    const parentRefs = (i: Issue) => relationValues(i).flatMap((raw) => { const key = parentKey(raw, byId); return key ? [key] : []; });
    const hasParent = (i: Issue) => [i.fields.parent, parentLink ? i.fields[parentLink] : undefined, ids.epicLink ? i.fields[ids.epicLink] : undefined].some((raw) => raw !== undefined && raw !== null && raw !== '');
    const other = new Map<string, Issue[]>();
    const leaves = ctx.config.countMode === 'leaves';
    let frontier = rootIssues.map((i) => i.key);
    if (includeUnparented) {
      const standardTypes = discovered.filter((t) => t.hierarchyLevel === 0 || (t.hierarchyLevel === undefined && !t.subtask && /^(?:story|task|bug)$/i.test(t.name)));
      if (!standardTypes.length) { complete = false; warn('Jira did not expose verified standard work types. Other work uses conventional Story, Task and Bug types; its full scope cannot be verified.'); }
      const unknownTypes = discovered.filter((t) => t.hierarchyLevel === undefined && !t.subtask && !/^(?:epic|story|task|bug)$/i.test(t.name) && !types.some((v) => v === t.id || v.toLowerCase() === t.name.toLowerCase()));
      if (unknownTypes.length) { complete = false; warn('Some Jira work types do not expose their hierarchy level. Other work includes only verified standard types; scope is incomplete.'); }
      const standardNames = standardTypes.length ? standardTypes.map((t) => t.id) : ['Story', 'Task', 'Bug'];
      // Cloud's parent JQL does not support IS EMPTY. Read a bounded, project/type-guarded
      // standard population and check all native/legacy parent fields locally instead.
      const unparented = await search(ctx, `issuetype in (${standardNames.map(quote).join(',')}) AND project in (${keys.join(',')})${extra ? ` AND (${extra})` : ''} ORDER BY updated DESC`, fields, 5000);
      if (!unparented.complete) { complete = false; warn('The standard-work search reached its limit. Other work may be incomplete; forecasts are withheld.'); }
      if (extra) warn('The JQL selection is applied to feature roots and directly to unparented standard tickets. Other work outside that filter is excluded.');
      for (const i of unparented.issues) {
        const project = issueProject(i);
        if (!inScope(i) || nodes.has(i.key) || levelOf(i) !== 0 || hasParent(i)) continue;
        nodes.set(i.key, i); if (i.id) byId.set(String(i.id), i.key);
        rootOf.set(i.key, `other:${project}`);
        other.set(project, [...(other.get(project) ?? []), i]);
        if (leaves) frontier.push(i.key);
      }
    }
    const relationFor = (i: Issue) => {
      if (isCloud(ctx.config)) return 'parent';
      const level = levelOf(i);
      if (level === 1) return ids.epicLink ? '"Epic Link"' : 'parent';
      if (level === 0 || level === -1) return 'parent';
      if (parentLink) return jqlField(parentLink);
      complete = false; warn('A higher Jira work type has no readable Parent Link field. Its descendants cannot be verified; forecasts are withheld.');
      return 'parent';
    };
    for (let depth = 0; frontier.length && depth < 6; depth++) {
      const next: string[] = [];
      const relations = new Map<string, string[]>();
      for (const key of frontier) { const relation = relationFor(nodes.get(key)!); relations.set(relation, [...(relations.get(relation) ?? []), key]); }
      for (const [relation, keysForRelation] of relations) for (const chunk of chunks(keysForRelation, 50)) {
        let found: SearchResult;
        let usedRelation = relation;
        const query = () => `${usedRelation} in (${chunk.join(',')}) AND project in (${keys.join(',')}) ORDER BY created ASC`;
        try { found = await search(ctx, query(), fields, 5000); }
        catch (e) {
          if (!(e instanceof JiraError && e.status === 400 && usedRelation === 'parent' && ids.epicLink && chunk.every((key) => levelOf(nodes.get(key)!) === 1))) throw e;
          usedRelation = '"Epic Link"'; found = await search(ctx, query(), fields, 5000);
        }
        if (!found.complete) { complete = false; warn('A descendant search reached its limit. Scope is incomplete; forecasts are withheld.'); }
        const selected = found.issues.filter(inScope);
        for (const i of selected) if (i.id) byId.set(String(i.id), i.key);
        for (const i of selected) {
          if (nodes.has(i.key)) continue;
          const field = usedRelation === 'parent' ? 'parent' : usedRelation === '"Epic Link"' ? ids.epicLink : parentLink;
          const parent = parentKey(field ? i.fields[field] : undefined, byId);
          const root = parent && chunk.includes(parent) ? rootOf.get(parent) : undefined;
          if (!root) { complete = false; warn('Some Jira work has an unknown parent; its scope cannot be verified.'); continue; }
          nodes.set(i.key, i); rootOf.set(i.key, root); parents.set(i.key, parent!);
          const level = levelOf(i);
          if (level === undefined && !selectedType(i)) { complete = false; warn('A Jira descendant has an unknown hierarchy level. Container counts and scope cannot be verified; forecasts are withheld.'); }
          if (level !== -1 && (leaves || (level !== undefined && level > 0) || selectedType(i))) next.push(i.key);
        }
      }
      frontier = next;
      if (depth === 5 && frontier.length) { complete = false; warn('Jira hierarchy exceeds six levels. Scope is incomplete; forecasts are withheld.'); }
    }
    const childrenByParent = new Map<string, string[]>();
    for (const i of nodes.values()) {
      const parent = parents.get(i.key) ?? parentRefs(i)[0];
      if (typeof parent === 'string') childrenByParent.set(parent, [...(childrenByParent.get(parent) ?? []), i.key]);
    }
    const countedNode = (i: Issue) => { const level = levelOf(i); return level !== undefined && level <= 0 && (leaves ? !childrenByParent.get(i.key)?.length : level === 0); };
    const narrowed = !!(releases.size || focus.periods.length || focus.issues.length);
    let inSprint: Set<string> | undefined;
    if (focus.periods.length) {
      const membership = focus.current ? 'openSprints()' : `(${focus.periods.join(',')})`;
      const result = await search(ctx, `project in (${keys.join(',')}) AND sprint in ${membership} ORDER BY key ASC`, ['project'], 5000);
      if (!result.complete) { complete = false; warn('Jira sprint membership is incomplete. Narrow your selection before forecasting.'); }
      inSprint = new Set(result.issues.filter(inScope).map(i => i.key));
      if (!inSprint.size) warn(focus.current ? 'No visible issues in active sprints. Check the board or choose a specific sprint.' : 'No visible issues in the selected sprints.');
    }
    const releaseWork = new Set([...nodes.values()].filter((i) => countedNode(i) && (!inSprint || inSprint.has(i.key)) && focus.accepts(i.key) && (!releases.size || i.fields.fixVersions?.some((v: { id: string }) => releases.get(issueProject(i))?.has(String(v.id))))).map((i) => i.key));
    const outside = focus.mode === 'exclude' ? [] : focus.issues.filter(key => !releaseWork.has(key));
    if (outside.length) warn(`Not counted under the current project, hierarchy, sprint, release and counting rules: ${outside.join(', ')}.`);
    const releaseScope = new Set(narrowed ? releaseWork : nodes.keys());
    if (narrowed) for (const key of releaseWork) {
      let current = nodes.get(key);
      const seen = new Set<string>();
      for (let depth = 0; current && depth < 7; depth++) {
        const parent = parents.get(current.key) ?? parentRefs(current)[0];
        if (!parent || seen.has(parent)) break;
        seen.add(parent); releaseScope.add(parent); current = nodes.get(parent);
      }
    }
    const issuesByRoot = new Map<string, Issue[]>();
    for (const issue of nodes.values()) {
      const root = rootOf.get(issue.key);
      if (!root || root === issue.key || !releaseScope.has(issue.key) || (!leaves && levelOf(issue) === -1)) continue;
      const issues = issuesByRoot.get(root);
      if (issues) issues.push(issue);
      else issuesByRoot.set(root, [issue]);
    }
    const featureRoots = [...rootIssues, ...[...other].map(([project, issues]): Issue => ({ key: `other:${project}`, fields: { summary: `Other work in ${issues[0].fields.project?.name ?? project}`, project: issues[0].fields.project ?? { key: project, name: project }, issuetype: { hierarchyLevel: 1 }, status: { statusCategory: { key: 'new' } } } }))].filter((root) => releaseScope.has(root.key) || issuesByRoot.has(root.key));
    if (!complete && !featureRoots.length) throw new Error(`Jira scope is incomplete. ${[...warnings].join(' ')}`);
    const itemsFor = (root: Issue) => issuesByRoot.get(root.key) ?? (levelOf(root) === 0 ? [root] : []);
    const fieldsByProject = new Map<string, Set<string>>();
    const estimateWarnings = new Map<string, string>();
    if (!configuredPoints && ids.points.length > 1) {
      for (const root of featureRoots) for (const issue of itemsFor(root)) {
        const project = issueProject(issue);
        if (perProjectFields.has(project) || !countedNode(issue) || statusOf(issue.fields) === 'dropped') continue;
        const populated = fieldsByProject.get(project) ?? new Set<string>();
        for (const id of ids.points) if (numericEstimate(issue.fields[id])) populated.add(id);
        fieldsByProject.set(project, populated);
      }
      for (const [project, populated] of fieldsByProject) if (populated.size > 1) {
        const choices = ids.estimates.filter(({ id }) => populated.has(id)).map(({ id, label }) => `${label} (${id})`).join(', ');
        const warning = `${project} has values in several story-point fields (${choices}). Choose its estimate field in Jira setup. Ticket counts still apply.`;
        estimateWarnings.set(project, warning);
        ctx.warn?.(warning);
      }
    }
    const pointsFor = (project: string) => {
      const field = perProjectFields.get(project) || configuredPoints;
      if (field) return field;
      if (ids.points.length === 1) return ids.points[0];
      const populated = fieldsByProject.get(project);
      if (complete && populated?.size === 1) return populated.values().next().value;
    };
    const capacityFor = (i: Issue) => {
      const project = issueProject(i);
      const base = `jira:${site}:${project}`;
      const groups = capacityField ? [...new Map(groupValues(i.fields[capacityField]).map((g) => [g.id, g])).values()] : [];
      return !capacityField ? { id: base, suffix: '', valid: true } : groups.length === 1 ? { id: `${base}:${capacityField}:${groups[0].id}`, suffix: ` / ${capacityField}=${groups[0].id}`, valid: true } : { id: `${base}:unknown:${i.key}`, suffix: ` / unknown team ${i.key}`, valid: false };
    };
    const unknownCapacity = new Set([...nodes.values()].filter((i) => releaseScope.has(i.key) && (levelOf(i) === 0 || levelOf(i) === -1) && !capacityFor(i).valid).map((i) => i.key));
    if (unknownCapacity.size) warn(`Some Jira work does not have one value in ${capacityField}. Team capacity is unknown; forecast dates are withheld for that scope.`);
    const ticket = (i: Issue): TrackerTicket => {
      const f = i.fields;
      const status = statusOf(f);
      const project = issueProject(i);
      const points = pointsFor(project);
      const raw = points ? f[points] : undefined;
      const sp = numericEstimate(raw) ? raw : undefined;
      const estimateField: TrackerEstimateField | undefined = points ? { id: points, label: ids.names.get(points) ?? points, unit: ids.points.includes(points) ? 'points' : undefined } : undefined;
      const level = levelOf(i);
      const container = level === undefined || (leaves ? !!childrenByParent.get(i.key)?.length || level > 0 : level > 0);
      const capacity = capacityFor(i);
      const category = f.status?.statusCategory?.key;
      const jiraStatusCategory = category === 'new' || category === 'indeterminate' || category === 'done' ? category : undefined;
      return { id: i.key, jiraStatusCategory, canonicalId: `jira:${site}:${i.key}`, title: String(f.summary ?? i.key), sp, estimateUnit: points ? `Jira ${project} / ${points}${capacity.suffix}` : undefined, estimateField, capacityGroup: capacity.id, parentId: parents.get(i.key) ?? parentRefs(i)[0], container, depends: blockers(f.issuelinks, sides).filter((k) => k !== i.key), status, rawStatus: f.status?.name ?? '', url: `${site}/browse/${i.key}`, doneAt: status === 'done' ? time(f.resolutiondate) ?? time(f.statuscategorychangedate) : undefined, startedAt: status === 'active' || status === 'review' ? time(f.statuscategorychangedate) : undefined, updatedAt: time(f.updated), assignee: f.assignee?.displayName, type: f.issuetype?.name };
    };
    return featureRoots.map((e): TrackerFeature => {
      const isOther = e.key.startsWith('other:');
      const groupBy = String(ctx.config.groupBy || 'auto');
      const project = e.fields.project ?? { key: e.key.split('-')[0], name: e.key.split('-')[0] };
      const rawParent = relationValues(e).find((raw) => raw !== undefined && raw !== null && raw !== '');
      const resolvedParent = parentRefs(e)[0];
      const parent = groupValues(rawParent).length ? rawParent : resolvedParent ? { key: resolvedParent, fields: { summary: nodes.get(resolvedParent)?.fields.summary ?? resolvedParent } } : undefined;
      const rawGroups = groupBy === 'none' ? [] : groupBy === 'field' ? groupValues(e.fields[groupField]) : groupBy === 'project' ? groupValues(project) : parent ? groupValues(parent) : groupBy === 'parent' ? [{ id: 'unassigned', label: 'No parent' }] : groupValues(project);
      const groups = rawGroups.map((g) => ({ id: `jira:${site}:${groupBy === 'field' ? groupField : groupBy === 'auto' ? parent ? 'parent' : 'project' : groupBy}:${g.id}`, label: g.label }));
      const items = itemsFor(e);
      const tickets = items.map(ticket);
      const linksIncomplete = (!isOther && !Array.isArray(e.fields.issuelinks)) || items.some(item => !Array.isArray(item.fields.issuelinks));
      const missingDates = tickets.some((t) => !t.container && t.status === 'done' && !t.doneAt);
      const missingCapacity = tickets.some((t) => !t.container && unknownCapacity.has(t.id));
      const outsideRelease = narrowed ? [...new Set([...blockers(e.fields.issuelinks, sides), ...tickets.filter((t) => !t.container).flatMap((t) => t.depends ?? [])])].filter((key) => !releaseWork.has(key) && (!nodes.has(key) || !['done', 'dropped'].includes(statusOf(nodes.get(key)!.fields)))) : [];
      const cancelledScope = statusOf(e.fields) === 'dropped' && tickets.some((t) => !t.container && t.status !== 'done' && t.status !== 'dropped');
      const nestedSelection = rootIssues.some((child) => child.key !== e.key && parentRefs(child).includes(e.key));
      const estimateNotices = [...new Set(items.map((item) => estimateWarnings.get(issueProject(item))).filter((warning): warning is string => !!warning))];
      const featureWarnings = [...warnings, ...estimateNotices, ...(linksIncomplete ? ['Jira omitted issue links for part of this scope. Check field visibility before relying on dependency order.'] : []), ...(missingDates ? ['Completed Jira work is missing completion dates; forecast history is incomplete.'] : []), ...(outsideRelease.length ? [`Jira prerequisites outside the selected ${releases.size ? 'release ' : ''}scope are unfinished or unreadable (${outsideRelease.join(', ')}). Their delay is unknown; forecast dates are withheld.`] : []), ...(cancelledScope ? ['This feature is cancelled while child work remains open. Review its scope before forecasting.'] : []), ...(nestedSelection ? ['Selected feature work types overlap hierarchy levels. Descendants are allocated to the closest selected feature; this parent scope is incomplete.'] : [])];
      return { id: isOther ? `jira:${site}:${e.key}` : `jira:${e.key}`, key: isOther ? `${project.key}-OTHER` : e.key, title: String(e.fields.summary ?? e.key), area: groups.map((g) => g.label).join(' / ') || undefined, areaId: groups.map((g) => g.id).sort().join('|') || undefined, groups, url: isOther ? `${site}/issues/?jql=${encodeURIComponent(`project = ${project.key}`)}` : `${site}/browse/${e.key}`, tickets, hasStatus: true, open: isOther ? tickets.some((t) => t.status !== 'done' && t.status !== 'dropped') : e.fields.status?.statusCategory?.key !== 'done', liveStatus: true, ...(linksIncomplete ? { dependencyLinksIncomplete: true } : {}), scopeComplete: complete && !cancelledScope && !nestedSelection, historyComplete: complete && !missingDates && !missingCapacity && !outsideRelease.length && !cancelledScope && !nestedSelection, warnings: featureWarnings, dependsOn: blockers(e.fields.issuelinks, sides).map((k) => `jira:${k}`), updatedAt: isOther ? Math.max(...tickets.map((t) => t.updatedAt ?? 0)) || undefined : time(e.fields.updated) };
    });
  },
};
