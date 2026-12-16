// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { DOMParser, type Node } from '@xmldom/xmldom';
import { search, type JiraClient } from '../../follow/jira';
import { object } from '../../widget-sources/provider-schema';
import { connectedJiraConfig, jiraConnectorIdentity } from './jira-connected';
import { ISSUE_KEY, time } from './jira-evidence';
import type { TrackerConfig, TrackerTicket } from './types';

export interface JiraIssueDetail {
  key: string;
  // Omitted means Jira did not disclose this field. Empty means Jira confirmed it was empty.
  description?: string;
  descriptionTruncated?: boolean;
  comments?: { author: string; at?: number; body: string; truncated?: boolean }[];
  totalComments?: number;
  commentsPartial?: boolean;
}

export const COMMENT_LIMIT = 5;
export const DETAIL_FIELDS = ['project', 'updated', 'description'];
const string = (value: unknown) => typeof value === 'string' ? value : '';
const row = (value: unknown) => object(value) ? value : {};
const payload = (value: unknown) => object(value) && object(value.data) ? value.data : row(value);

// Flatten rich text on the server. No markup, attachments or external resources
// are mounted in the reader, even if the connector switches a field to HTML.
function plainText(value: unknown, html: boolean, limit: number) {
  let body = '', truncated = false, nodes = 0;
  function append(part: string) {
    if (part.length > limit - body.length) truncated = true;
    body += part.slice(0, limit - body.length);
  }
  function walk(node: unknown, depth: number) {
    if (depth > 32 || ++nodes > 3000 || body.length >= limit) { truncated = true; return; }
    const type = html ? (node as Node).nodeName : string(row(node).type);
    if (html && type === '#text') return append((node as Node).nodeValue || '');
    if (!html && type === 'text' && typeof row(node).text === 'string') return append(string(row(node).text));
    if (type === 'hardBreak' || type === 'br') return append('\n');
    if (type === 'script' || type === 'style' || type === 'img' || type === 'media') { truncated = true; return; }
    if (type === 'mention' || type === 'emoji' || type === 'status') {
      const attrs = row(row(node).attrs);
      const label = string(attrs.text) || string(attrs.shortName);
      if (!label) truncated = true;
      return append(label);
    }
    if (type === 'listItem' || type === 'li') append('• ');
    const content = row(node).content;
    const children = html ? (node as Node).childNodes : Array.isArray(content) ? content : undefined;
    if (!children && type === 'paragraph') return append('\n');
    if (!children) { truncated = true; return; }
    for (let i = 0; i < children.length; i++) {
      if (nodes > 3000 || body.length >= limit) { truncated = true; break; }
      walk(children[i], depth + 1);
    }
    if (/^(paragraph|heading|codeBlock|p|div|li|pre|h[1-6]|tr)$/.test(type)) append('\n');
  }
  if (typeof value === 'string' && html) {
    if (value.length > 100_000 || /<!|<\?/.test(value)) return;
    try {
      const doc = new DOMParser({ onError: () => { throw Error(); } })
        .parseFromString('<root>' + value.replace(/<br\s*>/gi, '<br/>').replace(/&nbsp;/g, ' ') + '</root>', 'application/xml');
      walk(doc.documentElement, 0);
    } catch { return; }
  } else if (typeof value === 'string') append(value);
  else if (object(value) && value.type === 'doc' && Array.isArray(value.content)) walk(value, 0);
  else if (value !== null) return;
  body = body.trim().replace(/\n{3,}/g, '\n\n');
  if (!body && truncated) return;
  return { body, truncated };
}

function readComments(value: unknown): Pick<JiraIssueDetail, 'comments' | 'totalComments' | 'commentsPartial'> {
  const page = payload(value);
  if (page.error || page.errors || !Array.isArray(page.comments) || (page.startAt ?? 0) !== 0) return {};
  const total = typeof page.total === 'number' && Number.isSafeInteger(page.total) && page.total >= page.comments.length
    ? page.total : undefined;
  const comments: NonNullable<JiraIssueDetail['comments']> = [];
  for (const item of page.comments.slice(0, COMMENT_LIMIT)) {
    if (!object(item) || item.jsdPublic === false || item.visibility) continue;
    const parsed = plainText(item.body, page.appliedContentFormat === 'html', 2_000);
    if (!parsed?.body) continue;
    const author = string(row(item.author).displayName) || string(item.author);
    comments.push({ author: author.slice(0, 120) || 'Jira user', at: time(string(item.created)), ...parsed });
  }
  const partial = page.isLast === false || (page.total !== undefined && total === undefined) || comments.length !== page.comments.length ||
    (total === undefined ? page.isLast !== true : total > comments.length);
  if (partial && !comments.length) return { commentsPartial: true, totalComments: total };
  return { comments, totalComments: total, commentsPartial: partial };
}

export async function issueDetail(ticket: TrackerTicket, issue: unknown, comments: () => Promise<unknown>, projectId?: string): Promise<JiraIssueDetail> {
  const result = payload(issue);
  const data = Array.isArray(result.issues) && result.issues.length === 1 ? row(result.issues[0]) : result;
  const fields = row(data.fields), project = row(fields.project);
  if (result.error || result.errors || data.key !== ticket.id || project.key !== ticket.id.split('-')[0] ||
      projectId && String(project.id) !== projectId)
    throw new Error('Jira could not verify this issue. Refresh the sprint.');
  const updated = time(string(fields.updated));
  if (updated && ticket.updatedAt && updated !== ticket.updatedAt)
    throw new Error('This issue has changed in Jira. Refresh the sprint.');
  const description = plainText(fields.description, (data.appliedContentFormat ?? result.appliedContentFormat) === 'html', 8_000);
  // A missing comment scope does not make a verified description unavailable.
  const discussion = await comments().then(readComments).catch(() => ({}));
  return { key: ticket.id, description: description?.body, descriptionTruncated: description?.truncated, ...discussion };
}

export async function connectedIssueDetail(client: JiraClient, saved: TrackerConfig, ticket: TrackerTicket) {
  const config = connectedJiraConfig(saved);
  const site = String(config.site);
  if (!config.enabled || !ISSUE_KEY.test(ticket.id) || !ticket.id.startsWith(config.projects + '-') ||
      jiraConnectorIdentity(client, site) !== config.jiraConnector)
    throw new Error('Verify this Jira project in Codex before opening the issue.');
  const get = 'atlassian.getJiraIssue', list = 'atlassian.listJiraIssueComments';
  const args = { cloudId: new URL(site).hostname, issueIdOrKey: ticket.id };
  // Some Codex installations expose search without a dedicated issue tool.
  // Only use the fallback when the tool is absent. Respect failed lookups.
  const issue = client.pins[get]
    ? await client.call(get, { ...args, fields: DETAIL_FIELDS, ...(client.supports(get, 'view') && { view: 'full' }) })
    : await client.call(search, { cloudId: args.cloudId, fields: DETAIL_FIELDS, view: 'full', maxResults: 1,
      jql: 'project = "' + config.projects + '" AND key = "' + ticket.id + '"' });
  return issueDetail(ticket, issue, async () => {
    if (!client.pins[list]) throw new Error('Comments unavailable.');
    return client.call(list, { ...args, maxResults: COMMENT_LIMIT, orderBy: '-created', ...(client.supports(list, 'view') && { view: 'full' }) });
  }, String(config.jiraProjectId));
}
