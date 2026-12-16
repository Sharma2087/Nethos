// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { object } from '../../widget-sources/provider-schema';
import { TrackerCreateNotSentError, TrackerCreateUnconfirmedError } from './action-types';
import { beginJiraOperation, jiraApi, jiraCall, jiraProjects, jiraTextBody, jiraTracker } from './jira';
import { ISSUE_KEY, statusOf } from './jira-evidence';
import type { TrackerContext, TrackerTicket } from './types';

interface FinishTransition { id: string; name: string; to: string; toId: string }
export interface JiraUpdateIssue {
  id: string;
  canonicalId: string;
  key: string;
  status: string;
  statusId: string;
  updated: string;
  done: boolean;
  cloudId?: string;
  accountId?: string;
  transitions: FinishTransition[];
}

const numericId = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v);
const name = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 255 && !/[\x00-\x1f\x7f]/.test(v);
const notSent = (message: string) => new TrackerCreateNotSentError(message);

// Jira's Done category includes cancelled and rejected work. Require a
// recognizable completion action, one matching destination and no extra fields.
function finishTransitions(result: unknown): FinishTransition[] {
  if (!object(result) || !Array.isArray(result.transitions) || result.errors || result.errorMessages) return [];
  const allowed: FinishTransition[] = [];
  const ids = new Set<string>();
  for (const row of result.transitions) {
    if (!object(row) || !numericId(row.id) || ids.has(row.id)) return [];
    ids.add(row.id);
    if ((row.isAvailable !== undefined && row.isAvailable !== true) ||
      (row.hasScreen !== undefined && row.hasScreen !== false) || !name(row.name) ||
      !object(row.to) || !numericId(row.to.id) || !name(row.to.name) ||
      !object(row.to.statusCategory) || row.to.statusCategory.key !== 'done') continue;
    if (row.fields === undefined ? row.hasScreen !== false :
      !object(row.fields) || Object.values(row.fields).some(f => !object(f) || f.required !== false)) continue;
    if (!/^(done|completed?|resolved|closed|fixed|finished)$/i.test(row.to.name) ||
      !/^(?:(?:mark (?:as )?|move to )?(?:done|completed?|resolved|closed|fixed|finished)|(?:resolve|close|finish|complete)(?: (?:issue|task|work item|story|bug))?)$/i.test(row.name)) continue;
    allowed.push({ id: row.id, name: row.name, to: row.to.name, toId: row.to.id });
  }
  return allowed.length === 1 ? allowed : [];
}

async function readState(ctx: TrackerContext, ticket: TrackerTicket, path: string) {
  const issue = await jiraCall<unknown>(ctx, 'GET', path + '?fields=project,status,updated,resolution');
  if (!object(issue) || issue.errors || issue.errorMessages || issue.id !== ticket.jiraIssueId ||
    issue.key !== ticket.id || !object(issue.fields) || !object(issue.fields.project) ||
    issue.fields.project.key !== ticket.id.split('-')[0])
    throw notSent('The Jira issue or project changed. Refresh Jira before updating.');
  const { status, updated } = issue.fields;
  if (!object(status) || !numericId(status.id) || !name(status.name) ||
    !object(status.statusCategory) || !name(status.statusCategory.key) ||
    !['new', 'indeterminate', 'done'].includes(status.statusCategory.key) ||
    !name(updated) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(updated) ||
    !Number.isFinite(Date.parse(updated)))
    throw notSent('Jira could not verify the issue status and update time.');
  return { status: status.name, statusId: status.id, updated, done: status.statusCategory.key === 'done', dropped: statusOf(issue.fields) === 'dropped' };
}

// Each operation owns a destination snapshot and a fresh tenant binding.
// Writes use the verified numeric ID so a key reassignment cannot retarget one.
async function prepare(base: TrackerContext, source: TrackerTicket, includeTransitions: boolean, expected?: JiraUpdateIssue) {
  try {
    const ticket = { ...source };
    if (base.config.ticketAccess !== 'manage' || base.config.enabled !== true || base.config.jiraSource === 'codex' || base.ticketTransport || !base.secret)
      throw notSent('Enable Create and update tickets on a direct Jira API connection.');
    const config = jiraTracker.validate!({ ...base.config });
    const ctx = { ...base, config };
    const site = String(config.site);
    if (!ISSUE_KEY.test(ticket.id) || !numericId(ticket.jiraIssueId) || ticket.container ||
      (expected && expected.canonicalId !== ticket.canonicalId) ||
      !jiraProjects(config).includes(ticket.id.split('-')[0]) || ticket.url !== site + '/browse/' + ticket.id ||
      ticket.canonicalId !== 'jira:' + site + ':' + ticket.id)
      throw notSent('Refresh Jira to verify the issue ID, site and project.');
    const { cloudId } = await beginJiraOperation(ctx);
    if (expected && expected.cloudId !== cloudId) throw notSent('The Jira site changed. Review the connection.');
    const api = jiraApi(config);
    const path = api + '/issue/' + ticket.jiraIssueId;
    const [me, options] = await Promise.all([
      jiraCall<unknown>(ctx, 'GET', api + '/myself').catch(() => undefined),
      includeTransitions ? jiraCall<unknown>(ctx, 'GET', path + '/transitions?expand=transitions.fields').catch(() => undefined) : undefined,
    ]);
    const actor = object(me) && me.active !== false ? (config.email ? me.accountId : me.key) : undefined;
    const accountId = name(actor) ? actor : undefined;
    // Read last so a workflow change during transition discovery invalidates approval.
    const { status, statusId, updated, done } = await readState(ctx, ticket, path);
    const issue: JiraUpdateIssue = {
      id: ticket.jiraIssueId, canonicalId: ticket.canonicalId, key: ticket.id, status, statusId, updated, done, cloudId, accountId,
      transitions: done ? [] : finishTransitions(options),
    };
    if (expected && (expected.id !== issue.id || expected.key !== issue.key || expected.accountId !== accountId ||
      expected.statusId !== statusId || expected.status !== status || expected.updated !== updated || expected.done || done))
      throw notSent('The Jira issue or account changed. Review the current issue before updating.');
    return { ctx, path, issue, ticket };
  } catch (error) {
    if (error instanceof TrackerCreateNotSentError) throw error;
    throw notSent('Could not verify the issue. Check Jira access and refresh.');
  }
}

export async function readUpdateIssue(ctx: TrackerContext, ticket: TrackerTicket, includeTransitions = true): Promise<JiraUpdateIssue> {
  return (await prepare(ctx, ticket, includeTransitions)).issue;
}

// Only accept our own plain paragraphs, allowing Jira to add local node IDs.
function commentText(body: unknown): string | undefined {
  if (typeof body === 'string') return body.replace(/\r\n/g, '\n');
  if (!object(body) || body.type !== 'doc' || body.version !== 1 || !Array.isArray(body.content)) return;
  const lines: string[] = [];
  for (const paragraph of body.content) {
    if (!object(paragraph) || paragraph.type !== 'paragraph' || !Array.isArray(paragraph.content)) return;
    let line = '';
    for (const span of paragraph.content) {
      if (!object(span) || span.type !== 'text' || typeof span.text !== 'string' || span.marks) return;
      line += span.text;
    }
    lines.push(line);
  }
  return lines.join('\n');
}

async function checkBeforeWrite(guard?: () => Promise<void>) {
  try { await guard?.(); }
  catch { throw notSent('The work or update settings changed. Review the issue again.'); }
}

export async function postUpdateComment(base: TrackerContext, ticket: TrackerTicket, expected: JiraUpdateIssue, text: string, beforeWrite?: () => Promise<void>) {
  if (!expected || typeof text !== 'string' || !text.trim() || text.length > 4000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)/.test(text))
    throw notSent('Review the progress comment before posting.');
  const { ctx, path } = await prepare(base, ticket, false, expected);
  const body = jiraTextBody(ctx.config, text);
  await checkBeforeWrite(beforeWrite);
  try {
    const response = await jiraCall<unknown>(ctx, 'POST', path + '/comment', { body }, 201);
    if (!object(response) || !numericId(response.id)) throw new Error();
    const saved = await jiraCall<unknown>(ctx, 'GET', path + '/comment/' + response.id);
    if (!object(saved) || saved.id !== response.id || commentText(saved.body) !== text.replace(/\r\n/g, '\n')) throw new Error();
    return { id: response.id };
  } catch {
    throw new TrackerCreateUnconfirmedError('Could not confirm the comment. Check the issue in Jira before posting again.');
  }
}

export async function finishUpdateIssue(base: TrackerContext, ticket: TrackerTicket, expected: JiraUpdateIssue, transitionId: string, beforeWrite?: () => Promise<void>) {
  const chosen = expected?.transitions?.[0];
  if (!chosen || expected.transitions.length !== 1 || chosen.id !== transitionId) throw notSent('Review the Jira transition first.');
  const { ctx, path, issue, ticket: verifiedTicket } = await prepare(base, ticket, true, expected);
  const transition = issue.transitions[0];
  if (!transition || transition.id !== transitionId || transition.toId !== chosen.toId ||
    transition.name !== chosen.name || transition.to !== chosen.to)
    throw notSent('The completion step changed. Check the workflow in Jira.');
  await checkBeforeWrite(beforeWrite);
  try {
    await jiraCall(ctx, 'POST', path + '/transitions', { transition: { id: transitionId } }, 204);
    const saved = await readState(ctx, verifiedTicket, path);
    if (!saved.done || saved.dropped || saved.status !== transition.to || saved.statusId !== transition.toId) throw new Error();
    return { status: saved.status };
  } catch {
    throw new TrackerCreateUnconfirmedError('Could not confirm the new status. Check the issue in Jira before trying again.');
  }
}
