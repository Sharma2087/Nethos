// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { jiraHost, search, type JiraClient } from '../../follow/jira';
import { jiraDirectory } from '../../follow/jira-directory';
import { readFollow } from '../../follow/file';
import { sourceDefaults } from '../../follow/defaults';
import type { SourceDefault } from '../../follow/types';
import { object } from '../../widget-sources/provider-schema';
import type { TrackerConfig, TrackerContext, TrackerFeature, TrackerTicket } from './types';
import type { TrackerSetupOptions } from './action-types';
import { activeBoardSprints, jiraBoards, jiraBoardId } from './jira-board';
import { ISSUE_KEY, time, blockers, sprintMetadata, statusOf } from './jira-evidence';
import { readFocus } from './focus';

const directory = 'atlassian.executeRead';
const tools = [search, directory, 'atlassian.getAccessibleAtlassianResources'];
type Row = Record<string, unknown>;
const row = (v: unknown): Row => object(v) ? v : {};
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const data = (v: unknown) => object(v) && object(v.data) ? v.data : row(v);
const host = (site: string) => new URL(site).hostname;
const lookup = (client: JiraClient, site: string) => (name: string, inputs: Row) =>
  client.call(directory, { cloudId: host(site), name, inputs }).then(data);

function requireJiraReads(client: JiraClient) {
  if (tools.some(name => !client.pins[name]) || !client.supports(search, 'view'))
    throw new Error('Codex needs the Atlassian connector with Jira project and full issue reads. You can also connect the Jira API.');
}

export function jiraConnectorIdentity(client: JiraClient, site: string) {
  requireJiraReads(client);
  return createHash('sha256').update(JSON.stringify([site, ...tools.map(name => client.pins[name])])).digest('hex');
}

// This route never carries credentials or write permissions from a prior API connection.
export function connectedJiraConfig(c: TrackerConfig): TrackerConfig {
  const site = String(c.site || '').trim().toLowerCase();
  const projects = String(c.projects || '').trim().toUpperCase();
  const jiraConnector = String(c.jiraConnector || '');
  const jiraProjectId = String(c.jiraProjectId || '');
  if (site && !/^https:\/\/[a-z0-9-]{1,63}\.atlassian\.net$/.test(site))
    throw new Error('Choose a Jira Cloud site in Codex.');
  if (projects && !/^[A-Z][A-Z0-9_]{0,19}$/.test(projects)) throw new Error('Choose a single Jira project.');
  if (c.enabled && (!site || !projects || !/^\d{1,20}$/.test(jiraProjectId) || !/^[a-f0-9]{64}$/.test(jiraConnector)))
    throw new Error('Find and preview a Jira project through Codex first.');
  if (c.enabled && (c.ticketAccess !== 'read' || c.periods !== 'current' ||
      ['issueKeys','featureKeys','jql','releaseVersions'].some(k => c[k])))
    throw new Error('Use the Jira API for custom filters, pinned sprints or ticket creation.');
  return { enabled: c.enabled, jiraSource: 'codex', site, projects, jiraConnector, jiraProjectId,
    jiraBoard: jiraBoardId(c.jiraBoard, [projects], 'current'), periods: 'current', ticketAccess: 'read' };
}

export async function connectedOptions(client: JiraClient, config: TrackerConfig, inbox?: SourceDefault): Promise<TrackerSetupOptions> {
  const hint = !config.site && inbox?.kind === 'codex' && inbox.scope?.service === 'jira' ? inbox.scope : undefined;
  // Refuse an incomplete connector before asking for any directory data.
  requireJiraReads(client);
  const list = await jiraDirectory(client, String(config.site || ''), undefined, hint?.site);
  const { sites, site, projects, complete, note } = list;
  const connector = jiraConnectorIdentity(client, site || '');
  const diagnostics = note ? [{code: 'JIRA_DIRECTORY', message: note}] : [];
  // A stale or ambiguous saved choice must not silently become a name match.
  const inboxProject = hint && complete && site === 'https://' + hint.site && projects.some(p => p.key === hint.key)
    ? hint.key : null;
  return { projects, teams: [], versionsByProject: {}, complete, diagnostics,
    jiraDirectory: { sites, site, connector, ...(inbox && !config.site && { inboxProject }) } };
}

export async function connectedJiraOptions(ctx: TrackerContext) {
  // Inspect saved destinations only when setting up Jira, never on a scheduled sync.
  if (ctx.explicit === false && ctx.settings.sources.codex === false)
    throw new Error('Automatic discovery is off for Codex. Choose how to check Jira.');
  const inbox = !ctx.config.site && ctx.project.slug
    ? sourceDefaults(readFollow(ctx.project, { readOnly:true })).jira : undefined;
  if (ctx.explicit === false && inbox && inbox.kind !== 'codex')
    throw new Error(inbox.ambiguous ? 'Inbox uses several Jira connections. Choose one for sprints.'
      : 'Inbox uses Claude for Jira activity. Choose a connection for sprint tracking.');
  let opened = false;
  try {
    return await jiraHost(ctx.project.root, undefined, client => {
      opened = true;
      return connectedOptions(client, ctx.config, inbox);
    });
  } catch (error) {
    if (opened || ctx.config.jiraConnector) throw error;
    throw new Error('Couldn’t verify Jira. Check Atlassian in Codex or use the Jira API.');
  }
}

function page(result: unknown, project: string) {
  const payload = data(result);
  const issues = payload.issues;
  const values = Array.isArray(issues) ? issues : row(issues).nodes;
  if (payload.error || payload.errors || !Array.isArray(values) ||
      !values.every(i => object(i) && typeof i.key === 'string' && ISSUE_KEY.test(i.key) &&
        i.key.startsWith(project + '-') && object(i.fields)))
    throw new Error('Codex returned incomplete Jira issues or a different project. Refresh the connection.');
  const info = row(row(issues).pageInfo);
  const next = text(payload.nextPageToken ?? info.endCursor);
  const last = payload.isLast ?? (typeof info.hasNextPage === 'boolean' ? !info.hasNextPage : undefined);
  if ((last !== true && !next) || (last === true && payload.nextPageToken))
    throw new Error('Jira did not confirm the end of this page. Refresh to verify sprint coverage.');
  return { values: values as { key:string; fields:Row }[], next: last === true ? '' : next };
}

async function customIds(client: JiraClient, site: string, project: string, types: string[]) {
  const ids = new Set<string>();
  for (const issueTypeId of types.slice(0, 6)) {
    try {
      const meta = await lookup(client,site)('getJiraIssueTypeMetaWithFields', {
        projectIdOrKey: project, issueTypeId, requiredFieldsOnly: false, maxResults: 100,
      });
      if (!Array.isArray(meta.fields)) continue;
      for (const field of meta.fields) {
        const id = text(row(field).fieldId);
        if (/^customfield_\d+$/.test(id) && /^(sprint|story points?|story point estimate|flagged)$/i.test(text(row(field).name)))
          ids.add(id);
      }
    } catch { /* Metadata can be hidden for read-only users. Keep estimates unknown. */ }
  }
  return [...ids];
}

function groupSprint(ctx: TrackerContext, issues: { key:string; fields:Row }[], boardIds?: string[]) {
  const site = String(ctx.config.site), project = String(ctx.config.projects);
  const focus = readFocus(ctx.config, true);
  const group = 'jira:' + site + ':' + project;
  const groups = new Map<string,TrackerFeature>();
  for (const {key, fields:f} of issues) {
    const type = row(f.issuetype);
    const level = type.hierarchyLevel;
    if (level === -1 || type.subtask === true || typeof level === 'number' && level > 0) continue;
    const source = row(f.project);
    if (source.key !== project || String(source.id) !== ctx.config.jiraProjectId || level !== 0 || !text(f.summary))
      throw new Error('Jira could not verify the project or issue type for ' + key + '. Check access and refresh.');
    const category = row(row(f.status).statusCategory).key;
    if (category !== 'new' && category !== 'indeterminate' && category !== 'done')
      throw new Error('Jira did not return a workflow category for ' + key + '. Refresh to verify progress.');
    const parent = row(f.parent);
    const parentKey = text(parent.key);
    if (f.parent != null && !ISSUE_KEY.test(parentKey)) throw new Error('Jira did not identify the parent of ' + key + '.');
    const id = parentKey ? 'jira:' + parentKey : 'jira:' + site + ':other:' + project;
    const area = text(source.name) || project;
    const feature: TrackerFeature = groups.get(id) ?? {
      id, key: parentKey || project + '-OTHER', title: parentKey ? text(row(parent.fields).summary) || parentKey : 'Other work in ' + area,
      area, areaId: group, groups:[{id:group,label:area}], liveStatus:true, open:false, tickets:[], hasStatus:true,
      scopeComplete:true, historyComplete:true, url: parentKey ? site + '/browse/' + parentKey : undefined,
    };
    const field = (test: RegExp) => {
      const matches = Object.entries(row(f.customFields)).filter(([name]) => test.test(name));
      return matches.length === 1 ? row(matches[0][1]) : undefined;
    };
    const sf = field(/^sprint$/i);
    const raw = sf ? sf.value : f.sprint;
    let jiraSprints = sprintMetadata(raw, focus);
    if (boardIds) jiraSprints = jiraSprints?.filter(s => boardIds.includes(s.id));
    if ((sf || raw !== undefined) && !jiraSprints?.length)
      throw new Error('Jira sprint membership changed while checking ' + key + '. Refresh to confirm the new sprint.');
    const estimate = field(/^story points?(?: estimate)?$/i);
    const estimateId = text(estimate?.id);
    const n = estimate?.value;
    const sp = /^customfield_\d+$/.test(estimateId) && typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined;
    const flagged = field(/^flagged$/i)?.value;
    const status = statusOf(f);
    const ticket: TrackerTicket = {
      id:key, canonicalId:'jira:' + site + ':' + key, title:text(f.summary), url:site+'/browse/'+key,
      type:text(type.name), status, rawStatus:text(row(f.status).name), jiraStatusCategory:category, jiraSprints,
      parentId:parentKey || undefined, updatedAt:time(text(f.updated)), assignee:text(row(f.assignee).displayName) || undefined,
      jiraFlagged:Array.isArray(flagged) && flagged.some(v=>row(v).value==='Impediment'),
      depends:blockers(Array.isArray(f.issuelinks) ? f.issuelinks : undefined,new Map()).filter(k=>k!==key),
      capacityGroup:group, doneAt:status==='done' ? time(text(f.resolutiondate)) ?? time(text(f.statuscategorychangedate)) : undefined,
      ...(sp !== undefined && { sp, estimateUnit:'Jira ' + project + ' / ' + estimateId,
        estimateField:{id:estimateId,label:'Story points',unit:'points' as const} }),
    };
    feature.tickets.push(ticket);
    if (status !== 'done' && status !== 'dropped') feature.open = true;
    if (status === 'done' && !ticket.doneAt) feature.historyComplete = false;
    if (!Array.isArray(f.issuelinks)) feature.dependencyLinksIncomplete = true;
    if (ticket.updatedAt) feature.updatedAt = Math.max(feature.updatedAt ?? 0,ticket.updatedAt);
    groups.set(id,feature);
  }
  return [...groups.values()];
}


// Read the project sprint afresh. Do not derive membership from Inbox activity,
// the issue assignee or a previously observed sprint number.
export async function connectedSprint(ctx: TrackerContext, client: JiraClient) {
  const config = connectedJiraConfig({ ...ctx.config, enabled:true });
  const site = String(config.site), project = String(config.projects);
  if (jiraConnectorIdentity(client,site) !== config.jiraConnector)
    throw new Error('The Jira connection in Codex changed. Edit scope and preview it again.');
  const list = await jiraDirectory(client,site,project);
  if (!list.projects.some(p => p.id === config.jiraProjectId && p.key === project))
    throw new Error('Codex could not verify the saved Jira project. Check the site and project in Edit scope.');
  const board = String(config.jiraBoard || '');
  const read = lookup(client,site);
  if (ctx.previewBoards) {
    try { ctx.previewBoards(await jiraBoards(read, project)); }
    catch { ctx.warn?.('Could not list boards. Check board access in Jira.'); }
  }
  const ids = board ? await activeBoardSprints(read,board) : undefined;
  if (ids && !ids.length) return [];
  const jql = 'project = "' + project + '" AND sprint in openSprints()' +
    (ids ? ' AND sprint in (' + ids.join(',') + ')' : '') + ' ORDER BY key ASC';
  const get = async (fields:string[], nextPageToken?:string) => page(await client.call(search, {
    cloudId:host(site), jql, fields, view:'full', maxResults:50, ...(nextPageToken && {nextPageToken}),
  }),project);
  const sample = await get(['issuetype']);
  const types = [...new Set(sample.values.map(i=>text(row(i.fields.issuetype).id)).filter(id=>/^\d+$/.test(id)))];
  const fields = ['summary','status','updated','issuetype','project','parent','assignee','issuelinks','resolutiondate',
    'resolution','statuscategorychangedate', ...await customIds(client,site,project,types)];
  const issues: typeof sample.values = [];
  const seen = new Set<string>(), tokens = new Set<string>();
  let token = '';
  do {
    const {values,next} = await get(fields,token);
    for (const item of values) {
      if (seen.has(item.key)) throw new Error('Jira returned overlapping pages. Refresh to verify the sprint.');
      seen.add(item.key);
      issues.push(item);
    }
    if (issues.length > 5000 || next && (!values.length || tokens.has(next) || !client.supports(search,'nextPageToken') || tokens.size >= 99))
      throw new Error('Could not read every Jira page. Narrow the scope or check the connection.');
    tokens.add(next);
    token = next;
  } while (token);
  if (sample.values.some(i=>!seen.has(i.key)) || (!sample.next && sample.values.length !== issues.length) ||
      (ids && ids.join(',') !== (await activeBoardSprints(read,board)).join(',')))
    throw new Error('The sprint changed during this read. Refresh to verify the new scope.');
  return groupSprint(ctx,issues,ids);
}

export function collectConnectedJira(ctx:TrackerContext) {
  return jiraHost(ctx.project.root,undefined,client=>connectedSprint(ctx,client));
}
