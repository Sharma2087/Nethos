// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { object, validateWidgetArguments } from '../widget-sources/provider-schema';
import type { JiraClient } from './jira';

type Row = Record<string, unknown>;
export interface JiraDirectory {
  sites: string[];
  site?: string;
  projects: { id: string; key: string; label: string }[];
  complete: boolean;
  note?: string;
}

const hostname = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/i;
const paging = {
  startAt: { type: 'integer', minimum: 0 },
  maxResults: { type: 'integer', minimum: 1, maximum: 100 },
};
const project = { type: 'string', minLength: 1, maxLength: 50 };
const lookups = {
  listJiraProjects: { properties: { ...paging, query: project } },
  listJiraBoards: { properties: { ...paging, projectKeyOrId: project }, required: ['projectKeyOrId'] },
  listJiraBoardSprints: {
    properties: { ...paging, boardId: { type: 'integer', minimum: 1 }, state: { const: 'active' } },
    required: ['boardId'],
  },
  getJiraIssueTypeMetaWithFields: {
    properties: {
      ...paging, projectIdOrKey: project, issueTypeId: { type: 'string', minLength: 1 },
      requiredFieldsOnly: { type: 'boolean' },
    },
    required: ['projectIdOrKey', 'issueTypeId'],
  },
};

/** Codex exposes executeRead.inputs as an open object. Constrain it to the
 * fields of a known read, and still enforce the connector's advertised schema. */
export function validateJiraLookup(args: Row, schema: Row) {
  const { name, cloudId } = args;
  if (typeof name !== 'string' || !Object.hasOwn(lookups, name) ||
      typeof cloudId !== 'string' || !hostname.test(cloudId)) throw new Error('Unsupported Jira lookup.');
  const lookup = lookups[name as keyof typeof lookups];
  validateWidgetArguments(args, {
    type: 'object', required: ['cloudId', 'name', 'inputs'],
    properties: { name: { const: name }, cloudId: { type: 'string' }, inputs: { type: 'object', ...lookup } },
  });
  const props = schema.properties;
  if (!object(props) || !object(props.inputs)) throw new Error('Jira lookup inputs are unavailable.');
  const inputs = props.inputs;
  if (inputs.additionalProperties === true || inputs.additionalProperties === undefined) {
    const properties = { ...lookup.properties, ...(object(inputs.properties) ? inputs.properties : {}) };
    schema = { ...schema, properties: { ...props, inputs: { ...inputs, properties } } };
  }
  validateWidgetArguments(args, schema);
}

function siteOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const host = value.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
  if (hostname.test(host)) return 'https://' + host;
}

function payload(value: unknown) {
  return object(value) && object(value.data) ? value.data : value;
}

/** Look up only the current account's Jira sites and project names. A site
 * must be visible on this connection before a project request is made. */
export async function jiraDirectory(client: JiraClient, site?: string, projectKey?: string, preferredSite?: string): Promise<JiraDirectory> {
  const data = payload(await client.call('atlassian.getAccessibleAtlassianResources', {}));
  const resources = object(data) ? data.resources : data;
  if (!Array.isArray(resources)) throw new Error('Codex could not list your Jira sites.');
  const found = new Set<string>();
  for (const resource of resources) {
    if (!object(resource)) continue;
    const jira = Array.isArray(resource.products)
      ? resource.products.some(p => object(p) && p.id === 'jira' && ['read', 'read-only', 'read-write'].includes(String(p.access)))
      : Array.isArray(resource.scopes) && resource.scopes.some(s => typeof s === 'string' && /^read:.*jira/.test(s));
    const url = jira && siteOrigin(resource.url);
    if (url) found.add(url);
  }
  const sites = [...found].sort();
  if (!sites.length) throw new Error('No readable Jira Cloud site found in Codex.');
  const preferred = siteOrigin(preferredSite);
  // If the saved account is unavailable, never query a different tenant even
  // when the directory lists just one remaining site.
  if (!site && preferredSite && (!preferred || !found.has(preferred)))
    return { sites, projects: [], complete: false, note: 'The Inbox site is unavailable in Codex. Choose a Jira site.' };
  const selected = site ? siteOrigin(site) : preferred || (sites.length === 1 ? sites[0] : undefined);
  if (site && (!selected || !found.has(selected))) throw new Error('Choose a Jira site available in Codex.');
  if (!selected) return { sites, projects: [], complete: false, note: 'Choose a Jira site.' };

  const projects: JiraDirectory['projects'] = [];
  const ids = new Set<string>(), keys = new Set<string>();
  const partial = (): JiraDirectory => ({
    sites, site: selected, projects, complete: false, note: 'Some Jira projects may be missing. You can enter a project key.',
  });
  let total: number | undefined;
  for (let page = 0; page < 5; page++) {
    const startAt = projects.length;
    const result = payload(await client.call('atlassian.executeRead', {
      cloudId: new URL(selected).hostname, name: 'listJiraProjects',
      inputs: { startAt, maxResults: 100, ...(projectKey && { query: projectKey }) },
    }));
    if (!object(result) || !Array.isArray(result.values) || result.values.length > 100 ||
        (result.startAt !== undefined && result.startAt !== startAt)) return partial();
    if (result.total !== undefined) {
      if (typeof result.total !== 'number' || !Number.isSafeInteger(result.total) || result.total < 0 ||
          (total !== undefined && total !== result.total)) return partial();
      total = result.total;
    }
    for (const row of result.values) {
      if (!object(row) || typeof row.id !== 'string' || !/^\d{1,20}$/.test(row.id) ||
          typeof row.key !== 'string' || !/^[A-Z][A-Z0-9_]{0,19}$/.test(row.key) ||
          typeof row.name !== 'string' || !row.name.trim() || ids.has(row.id) || keys.has(row.key)) return partial();
      ids.add(row.id);
      keys.add(row.key);
      projects.push({ id: row.id, key: row.key, label: row.name.trim().slice(0, 160) });
    }
    if (result.isLast === true || (result.isLast === undefined && total === projects.length)) {
      if (total !== undefined && total !== projects.length) return partial();
      return { sites, site: selected, projects, complete: true };
    }
    if (!result.values.length || (total !== undefined && total <= projects.length) ||
        (result.isLast !== false && total === undefined)) return partial();
  }
  return partial();
}
