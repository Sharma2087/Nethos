// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../../product-env';
import { cleanFocus, focusFields, readFocus } from './focus';
import type { TicketStatus } from '../ledger';
import { keyOf } from './tasks';
import type { Tracker, TrackerContext, TrackerFeature, TrackerTicket } from './types';
import { cleanTicketCreateInput, TrackerCreateNotSentError, TrackerCreateUnconfirmedError, type TrackerCreateOptions, type TrackerCreateSelection, type TrackerSetupOptions, type TrackerTicketCreateInput, type TrackerTicketReceipt } from './action-types';

/** Linear projects can span teams and initiatives. Membership is metadata; a ticket is counted once.
 * Query fields are verified against Linear's official schema (linear/linear, packages/sdk/src/schema.graphql). */
const ENDPOINT = 'https://api.linear.app/graphql';
const endpoint = () => productEnv('LINEAR_URL') || ENDPOINT;
const PROJECT_CAP = 500;
const ISSUE_CAP = 2000;
const META_CAP = 1000;

interface Page<T> { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor?: string | null } }
interface LTeam { id: string; key: string; name?: string; issueEstimationType?: string; issueEstimationExtended?: boolean }
interface LInitiative { id: string; name: string }
interface LProject {
  id: string; name: string; url: string; createdAt?: string; updatedAt: string;
  completedAt?: string | null; canceledAt?: string | null;
  teams: Page<LTeam>;
  initiatives: Page<LInitiative>;
}
interface Identity { id?: string; identifier?: string; url?: string }
interface LIssue extends Identity {
  identifier: string; title: string; url: string; createdAt?: string; updatedAt: string;
  estimate?: number | null;
  cycle?: { id: string; name?: string | null; number: number; isActive: boolean } | null;
  state: { type: string; name: string };
  team?: LTeam;
  parent?: Identity | null;
  children?: Page<Identity>;
  startedAt?: string | null; completedAt?: string | null;
  assignee?: { name: string } | null;
  inverseRelations?: Page<{ id?: string; type: string; issue: Identity & { identifier: string } }>;
}
interface ReadPage<T> { nodes: T[]; complete: boolean }

async function query<T>(ctx: TrackerContext, q: string, variables: Record<string, unknown> = {}): Promise<T> {
  if (!ctx.secret) throw new Error('Paste a Linear API key first.');
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: ctx.secret, 'user-agent': 'Nethos' },
    body: JSON.stringify({ query: q, variables }), signal: AbortSignal.timeout(20_000), redirect: 'manual',
  });
  if (res.status === 401) throw new Error('Linear didn’t accept the API key.');
  if (res.status === 429) throw new Error('Linear’s rate limit is used up; try again in a few minutes.');
  let body: { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
  try { body = await res.json() as typeof body; } catch { throw new Error(`Linear: ${res.status} ${res.statusText}`); }
  if (body.errors?.length) {
    const error = body.errors[0];
    throw new Error(error.extensions?.code === 'AUTHENTICATION_ERROR' ? 'Linear didn’t accept the API key.' : `Linear: ${error.message}`);
  }
  if (!res.ok || !body.data) throw new Error(`Linear: ${res.status} ${res.statusText}`);
  return body.data;
}

const TEAM = 'id key name issueEstimationType issueEstimationExtended';
const MEMBERSHIP = `teams(first: 10, includeArchived: true) { nodes { ${TEAM} } pageInfo { hasNextPage endCursor } }
  initiatives(first: 10, includeArchived: true) { nodes { id name } pageInfo { hasNextPage endCursor } }`;
const PROJECT_FIELDS = `id name url createdAt updatedAt completedAt canceledAt ${MEMBERSHIP}`;
const PROJECTS = `query Projects($after: String) { projects(first: 50, after: $after, includeArchived: true) { nodes { ${PROJECT_FIELDS} } pageInfo { hasNextPage endCursor } } }`;
const PROJECT = `query ProjectById($id: String!) { project(id: $id) { ${PROJECT_FIELDS} } }`;
const MEMBERS = (kind: 'teams' | 'initiatives') => `query ProjectMembership($id: String!, $after: String) { project(id: $id) { ${kind}(first: 100, after: $after, includeArchived: true) { nodes { ${kind === 'teams' ? TEAM : 'id name'} } pageInfo { hasNextPage endCursor } } } }`;
const ISSUES = `query ProjectIssues($id: String!, $after: String, $filter: IssueFilter) {
  project(id: $id) { issues(first: 100, after: $after, includeArchived: true, filter: $filter) {
    nodes {
      id identifier title url estimate createdAt updatedAt startedAt completedAt
      state { type name } team { ${TEAM} } parent { id identifier url }
      children(first: 1, includeArchived: true) { nodes { id } pageInfo { hasNextPage endCursor } }
      assignee { name }
      inverseRelations(first: 20, includeArchived: true) { nodes { id type issue { id identifier url } } pageInfo { hasNextPage endCursor } }
    }
    pageInfo { hasNextPage endCursor }
  } }
}`;

const FOCUSED_ISSUES = ISSUES.replace('id identifier title', 'cycle { id isActive } id identifier title');
const CHOICES = `query ScopeIssues($after: String, $filter: IssueFilter!) {
  issues(first: 100, after: $after, filter: $filter) {
    nodes {
      id identifier title team { key } project { id name } parent { identifier }
      cycle { id name number isActive }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const RELATIONS = `query IssueRelations($id: String!, $after: String) { issue(id: $id) {
  inverseRelations(first: 100, after: $after, includeArchived: true) { nodes { id type issue { id identifier url } } pageInfo { hasNextPage endCursor } }
} }`;

/** A repeated/missing cursor or a collection cap is incomplete data, never an empty or complete plan. */
async function pages<T>(fetchPage: (after?: string) => Promise<Page<T>>, cap: number, label: string, warn: (text: string) => void, identity: (item: T) => string | undefined, first?: Page<T>, reconcile?: (a: T, b: T) => T): Promise<ReadPage<T>> {
  const out = new Map<string, T>();
  const seen = new Set<string>();
  let after: string | undefined;
  let nextFirst = first;
  let complete = true;
  let pageNumber = 0;
  const incomplete = (reason: string) => { complete = false; warn(`${label}: ${reason}`); };
  for (;;) {
    const page = nextFirst ?? await fetchPage(after);
    nextFirst = undefined;
    if (!page || !Array.isArray(page.nodes) || typeof page.pageInfo?.hasNextPage !== 'boolean') { incomplete('the response did not include a complete page description.'); break; }
    let added = 0;
    let omitted = false;
    for (const item of page.nodes) {
      const id = identity(item);
      if (!id) { incomplete('a resource had no stable identity.'); continue; }
      if (out.has(id)) {
        if (reconcile) {
          out.set(id, reconcile(out.get(id)!, item));
          incomplete('some issues appeared more than once. Refresh Linear to verify the full list.');
        }
        continue;
      }
      if (out.size >= cap) { omitted = true; continue; }
      out.set(id, item); added++;
    }
    if (pageNumber++ > 0 && page.nodes.length && !added) { incomplete('pagination repeated a page without adding any resources.'); break; }
    if (omitted || (out.size >= cap && page.pageInfo.hasNextPage)) { incomplete(`the ${cap.toLocaleString()}-item read limit was reached; narrow the scope before relying on a forecast.`); break; }
    if (!page.pageInfo.hasNextPage) break;
    const cursor = page.pageInfo.endCursor;
    if (!cursor || seen.has(cursor)) { incomplete('pagination stopped at a missing or repeated cursor.'); break; }
    if (!added) { incomplete('pagination repeated a page without adding any resources.'); break; }
    seen.add(cursor); after = cursor;
  }
  return { nodes: [...out.values()], complete };
}

function statusOf(issue: LIssue): TicketStatus | undefined {
  const state = issue.state;
  if (!state) return undefined;
  switch (state.type) {
    case 'completed': return 'done';
    case 'canceled':
    case 'duplicate': return 'dropped';
    case 'triage':
    case 'backlog':
    case 'unstarted':
    case 'started':
      if (/\b(?:blocked|on hold)\b/i.test(state.name) && !/\b(?:not|no longer) blocked\b/i.test(state.name)) return 'blocked';
      if (state.type !== 'started') return 'todo';
      return /\breview\b/i.test(state.name) ? 'review' : 'active';
    default: return undefined;
  }
}
const at = (raw?: string | null): number | undefined => {
  const n = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const canonical = (item: Identity): string | undefined => {
  if (typeof item.id === 'string' && item.id) return `linear:${item.id}`;
  try { const url = new URL(item.url ?? ''); return /^https?:$/.test(url.protocol) ? `url:${url.href}` : undefined; } catch { return undefined; }
};
const teamIdentity = (team?: LTeam) => team?.id ? `linear:team:${team.id}` : team?.key ? `linear:team-key:${team.key}` : undefined;
// Pages and parallel project reads can straddle edits or moves. Never
// let traversal order pick between a stale completion and a reopened issue.
function latestIssue(a: LIssue, b: LIssue): LIssue {
  const left = at(a.updatedAt);
  const right = at(b.updatedAt);
  if (left !== undefined && right !== undefined && left !== right) return left > right ? a : b;
  if (a.identifier !== b.identifier || statusOf(a) !== statusOf(b) || a.estimate !== b.estimate) {
    throw new Error('Linear returned conflicting copies of ' + a.identifier + '. Refresh Linear to verify its current state.');
  }
  return a;
}

function ticketOf(issue: LIssue, status: TicketStatus): TrackerTicket {
  const estimate = typeof issue.estimate === 'number' && Number.isFinite(issue.estimate) && issue.estimate >= 0 ? issue.estimate : undefined;
  const group = teamIdentity(issue.team);
  return {
    id: issue.identifier, canonicalId: canonical(issue), title: issue.title,
    sp: estimate, estimateUnit: group ? `${group}:estimate:${issue.team?.issueEstimationType ?? 'unknown'}${issue.team?.issueEstimationExtended ? ':extended' : ''}` : undefined,
    capacityGroup: group,
    parentId: issue.parent ? canonical(issue.parent) : undefined,
    depends: [...new Set((issue.inverseRelations?.nodes ?? []).filter((r) => r.type === 'blocks' && r.issue.identifier !== issue.identifier && (!issue.id || r.issue.id !== issue.id)).map((r) => r.issue.identifier))],
    status, rawStatus: typeof issue.state?.name === 'string' ? issue.state.name.trim() : '', url: issue.url, type: 'Issue',
    startedAt: at(issue.startedAt), doneAt: status === 'done' ? at(issue.completedAt) : undefined,
    updatedAt: at(issue.updatedAt), assignee: issue.assignee?.name,
  };
}
const teamKeys = (raw: unknown) => [...new Set(String(raw ?? '').toUpperCase().split(/[\s,]+/).filter(Boolean))];
const refs = (raw: unknown) => [...new Set(String(raw ?? '').split(/[,\n]+/).map((s) => s.trim()).filter(Boolean))];
const matches = (wanted: string[], id: string, name: string) => !wanted.length || wanted.some((s) => s.toLowerCase() === id.toLowerCase() || s.toLowerCase() === name.toLowerCase());
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const ISSUE_REF = /^[A-Z0-9]{1,10}-\d+$/;
interface ActionIssue { id: string; identifier: string; title: string; url: string; updatedAt?: string; state?: { name: string }; team: LTeam; project?: { id: string; name: string } | null; parent?: Identity | null; projectMilestone?: { id: string } | null }
const ACTION_ISSUE_FIELDS = `id identifier title url updatedAt state { name } team { ${TEAM} } project { id name } parent { id identifier } projectMilestone { id }`;
const SINGLE_ISSUE = `query TicketById($id: String!) { issue(id: $id) { ${ACTION_ISSUE_FIELDS} } }`;
const CREATE_ISSUE = `mutation CreateTicket($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${ACTION_ISSUE_FIELDS} } } }`;
const MILESTONES = `query ProjectMilestones($id: String!, $after: String) { project(id: $id) { projectMilestones(first: 100, after: $after, includeArchived: false) { nodes { id name } pageInfo { hasNextPage endCursor } } } }`;
async function linearSetupOptions(ctx: TrackerContext, browse = false): Promise<TrackerSetupOptions> {
  const diagnostics: TrackerSetupOptions['diagnostics'] = [];
  const warn = (message: string) => diagnostics.push({ code: 'SETUP_OPTIONS_INCOMPLETE', message });
  const [teams, projects] = await Promise.all([
    pages((after) => query<{ teams: Page<LTeam> }>(ctx, `query SetupTeams($after: String) { teams(first: 100, after: $after, includeArchived: true) { nodes { id key name } pageInfo { hasNextPage endCursor } } }`, { after }).then((data) => data.teams), META_CAP, 'Linear teams', warn, (team) => team.id),
    pages((after) => query<{ projects: Page<LProject> }>(ctx, PROJECTS, { after }).then((data) => data.projects), PROJECT_CAP, 'Linear projects', warn, (project) => project.id),
  ]);
  const selectedTeams = new Set(teamKeys(ctx.config.teams));
  // Membership paging is not needed to discover names; keep a possibly matching
  // shared project visible when its first membership page is incomplete.
  const visibleProjects = projects.nodes.filter((project) => !selectedTeams.size || project.teams.nodes.some((team) => selectedTeams.has(team.key)) || project.teams.pageInfo.hasNextPage);
  const pendingMembership = selectedTeams.size > 0 && projects.nodes.some((project) => project.teams.pageInfo.hasNextPage);
  const initiatives = new Map(visibleProjects.flatMap((project) => project.initiatives.nodes.filter((initiative) => UUID.test(initiative.id) && !!initiative.name).map((initiative) => [initiative.id, { id: initiative.id, label: initiative.name }] as const)));
  const pendingInitiatives = visibleProjects.some((project) => project.initiatives.pageInfo.hasNextPage);
  if (pendingMembership) diagnostics.push({ code: 'PROJECT_TEAM_MEMBERSHIP_PENDING', message: 'Some shared-project team memberships need a scope preview; their readable project names remain available here.' });
  if (pendingInitiatives) warn('Some projects have more initiative memberships than discovery shows. Enter a known initiative or preview the scope to read the rest.');
  let focus: TrackerSetupOptions['focus'];
  if (browse) {
    const wanted = refs(ctx.config.projects), groups = refs(ctx.config.initiatives);
    const ids = visibleProjects.filter(p => matches(wanted, p.id, p.name) && (!groups.length ||
      p.initiatives.nodes.some(g => matches(groups, g.id, g.name)) || p.initiatives.pageInfo.hasNextPage)).map(p => p.id);
    if (!ids.length) warn('No visible Linear projects match this selection.');
    else {
      type Choice = Pick<LIssue, 'id' | 'identifier' | 'title' | 'cycle'> & { team: { key: string }; project?: { id: string; name: string }; parent?: { identifier: string } };
      const filter = { project: { id: { in: ids } }, ...(selectedTeams.size ? { team: { key: { in: [...selectedTeams] } } } : {}) };
      try {
        const list = await pages(after => query<{ issues: Page<Choice> }>(ctx, CHOICES, { filter, after }).then(r => r.issues),
          META_CAP, 'Linear issue choices', warn, i => i.id);
        const periods = new Map<string, { id: string; label: string }>();
        const issues = list.nodes.filter(i => i.project && ids.includes(i.project.id) && (!selectedTeams.size || selectedTeams.has(i.team.key))).map(i => {
          const c = i.cycle;
          if (c && UUID.test(c.id)) periods.set(c.id, { id: c.id, label: `${i.team.key} · Cycle ${c.number}${c.name ? ' · ' + c.name : ''}${c.isActive ? ' · Current' : ''}` });
          return { id: i.identifier, label: [i.identifier, i.title, i.project?.name, i.parent?.identifier].filter(Boolean).join(' · '), parent: i.parent?.identifier };
        });
        focus = { issues, periods: [...periods.values()] };
      } catch { warn('Linear issue and cycle choices are unavailable. Try again or enter known issue keys.'); }
    }
  }
  diagnostics.push({ code: 'VISIBLE_SCOPE_ONLY', message: 'These are teams and projects visible to this key. Project/initiative scope and forecast history are checked separately by Preview.' });
  return { projects: visibleProjects.map((project) => ({ id: project.id, label: project.name })), teams: teams.nodes.map((team) => ({ id: team.id, key: team.key, label: team.name || team.key })), initiatives: [...initiatives.values()].sort((a, b) => a.label.localeCompare(b.label)), versionsByProject: {}, ...(focus ? { focus } : {}), complete: teams.complete && projects.complete && !pendingMembership && !pendingInitiatives && !diagnostics.some(d => d.code === 'SETUP_OPTIONS_INCOMPLETE'), diagnostics };
}
async function actionProject(ctx: TrackerContext, id: string): Promise<LProject> {
  if (!UUID.test(id)) throw new Error('Choose an explicit Linear project UUID.');
  const { project } = await query<{ project: LProject | null }>(ctx, PROJECT, { id });
  if (!project || project.id !== id) throw new Error('That Linear project could not be read.');
  if (!matches(refs(ctx.config.projects), project.id, project.name)) throw new Error('That project is outside the configured Linear project selection.');
  const warnings: string[] = [];
  const [teams, initiatives] = await Promise.all([
    pages((after) => query<{ project: { teams: Page<LTeam> } }>(ctx, MEMBERS('teams'), { id, after }).then((d) => d.project.teams), META_CAP, 'Project teams', (text) => warnings.push(text), (team) => team.id, project.teams),
    pages((after) => query<{ project: { initiatives: Page<LInitiative> } }>(ctx, MEMBERS('initiatives'), { id, after }).then((d) => d.project.initiatives), META_CAP, 'Project initiatives', (text) => warnings.push(text), (initiative) => initiative.id, project.initiatives),
  ]);
  if (!teams.complete || !initiatives.complete) throw new Error('The project’s team or initiative membership is incomplete. Narrow and preview the source before creating tickets.');
  if (!initiatives.nodes.some((initiative) => matches(refs(ctx.config.initiatives), initiative.id, initiative.name)) && refs(ctx.config.initiatives).length) throw new Error('That project is outside the configured Linear initiative selection.');
  if (project.completedAt || project.canceledAt) throw new Error('Choose an open Linear project.');
  return { ...project, teams: { nodes: teams.nodes, pageInfo: { hasNextPage: false } }, initiatives: { nodes: initiatives.nodes, pageInfo: { hasNextPage: false } } };
}
const allowedActionTeams = (ctx: TrackerContext, project: LProject) => project.teams.nodes.filter((team) => !teamKeys(ctx.config.teams).length || teamKeys(ctx.config.teams).includes(team.key));
async function actionIssue(ctx: TrackerContext, id: string, transport = false): Promise<ActionIssue> {
  if (!UUID.test(id) && !ISSUE_REF.test(id)) throw new Error('Use a Linear issue UUID or key such as ENG-123.');
  const issue = transport && ctx.ticketTransport?.readLinear ? await ctx.ticketTransport.readLinear(id) : (await query<{ issue: ActionIssue | null }>(ctx, SINGLE_ISSUE, { id })).issue;
  if (!issue || (!UUID.test(issue.id)) || (UUID.test(id) ? issue.id !== id : issue.identifier !== id)) throw new Error('Linear returned no matching ticket.');
  return issue;
}
async function assertActionIssueScope(ctx: TrackerContext, issue: ActionIssue): Promise<LProject> {
  if (!issue.project?.id) throw new Error('This source only tracks tickets in configured Linear projects.');
  const project = await actionProject(ctx, issue.project.id);
  if (!allowedActionTeams(ctx, project).some((team) => team.id === issue.team?.id)) throw new Error('That ticket’s team is outside the configured Linear scope.');
  return project;
}
function actionReceipt(issue: ActionIssue): TrackerTicketReceipt {
  let url: URL;
  try { url = new URL(issue.url); } catch { throw new Error('Linear returned no valid receipt link.'); }
  if (url.protocol !== 'https:' || (url.hostname !== 'linear.app' && !url.hostname.endsWith('.linear.app')) || url.username || url.password) throw new Error('Linear returned an untrusted receipt link.');
  return { provider: 'linear', id: issue.id, key: issue.identifier, title: issue.title, url: url.href, verified: true, status: issue.state?.name, updatedAt: at(issue.updatedAt), externalProject: issue.project?.id, externalTeam: issue.team.id, parent: issue.parent?.id, releaseVersion: issue.projectMilestone?.id };
}
async function milestoneOptions(ctx: TrackerContext, project: string) {
  const result = await pages((after) => query<{ project: { projectMilestones: Page<{ id: string; name: string }> } }>(ctx, MILESTONES, { id: project, after }).then((d) => d.project.projectMilestones), META_CAP, 'Project milestones', () => {}, (item) => item.id);
  if (!result.complete) throw new Error('Linear milestone metadata is incomplete.');
  return result.nodes;
}
async function linearCreateOptions(ctx: TrackerContext, selection: TrackerCreateSelection): Promise<TrackerCreateOptions> {
  const diagnostics: { code: string; message: string }[] = [];
  if (selection.externalProject) {
    const project = await actionProject(ctx, selection.externalProject);
    const teams = allowedActionTeams(ctx, project);
    if (selection.externalTeam && !teams.some((team) => team.id === selection.externalTeam)) throw new Error('Choose a configured team that belongs to that Linear project.');
    const milestones = await milestoneOptions(ctx, project.id);
    return { provider: 'linear', complete: true, projects: [{ id: project.id, label: project.name }], teams: teams.map((team) => ({ id: team.id, key: team.key, label: team.name || team.key })), issueTypes: [{ id: 'issue', label: 'Issue' }], releases: milestones.map((m) => ({ id: m.id, label: m.name, kind: 'milestone' })), diagnostics: [{ code: 'LINEAR_MILESTONES', message: 'This form supports project milestones. Linear Releases are a separate concept and are not assigned here.' }] };
  }
  const wanted = refs(ctx.config.projects);
  const listed = wanted.length && wanted.every((id) => UUID.test(id)) ? { nodes: await Promise.all(wanted.map((id) => actionProject(ctx, id))), complete: true } : await pages((after) => query<{ projects: Page<LProject> }>(ctx, PROJECTS, { after }).then((d) => d.projects), PROJECT_CAP, 'Linear projects', (message) => diagnostics.push({ code: 'OPTIONS_INCOMPLETE', message }), (project) => project.id);
  const projects = listed.nodes.filter((project) => !project.completedAt && !project.canceledAt && matches(wanted, project.id, project.name) && (!refs(ctx.config.initiatives).length || project.initiatives.nodes.some((g) => matches(refs(ctx.config.initiatives), g.id, g.name))) && allowedActionTeams(ctx, project).length);
  const complete = listed.complete && listed.nodes.every((project) => !project.teams.pageInfo.hasNextPage && !project.initiatives.pageInfo.hasNextPage);
  if (!complete) diagnostics.push({ code: 'OPTIONS_INCOMPLETE', message: 'Project options are partial. Select explicit project UUIDs and preview the scope.' });
  return { provider: 'linear', complete, projects: projects.map((project) => ({ id: project.id, label: project.name })), teams: [], issueTypes: [{ id: 'issue', label: 'Issue' }], releases: [], diagnostics };
}
async function linearCreateTicket(ctx: TrackerContext, raw: TrackerTicketCreateInput): Promise<TrackerTicketReceipt> {
  const input = cleanTicketCreateInput(raw);
  if (!input.externalTeam || !UUID.test(input.externalTeam)) throw new Error('Choose an explicit Linear team UUID.');
  if (input.issueType && input.issueType !== 'issue') throw new Error('Linear tickets use the Issue type in this create form.');
  const project = await actionProject(ctx, input.externalProject);
  if (!allowedActionTeams(ctx, project).some((team) => team.id === input.externalTeam)) throw new Error('Choose a configured team that belongs to that Linear project.');
  let parent: ActionIssue | undefined;
  if (input.parent) {
    parent = await actionIssue(ctx, input.parent);
    await assertActionIssueScope(ctx, parent);
    if (parent.project?.id !== project.id) throw new Error('The parent must belong to the selected Linear project.');
  }
  if (input.releaseVersion) {
    if (!UUID.test(input.releaseVersion) || !(await milestoneOptions(ctx, project.id)).some((m) => m.id === input.releaseVersion)) throw new Error('Choose a milestone belonging to the selected Linear project.');
  }
  const payload = { teamId: input.externalTeam, projectId: project.id, title: input.title, ...(input.description ? { description: input.description } : {}), ...(parent ? { parentId: parent.id } : {}), ...(input.releaseVersion ? { projectMilestoneId: input.releaseVersion } : {}) };
  let created: { success: boolean; issue?: ActionIssue | null };
  try { created = ctx.ticketTransport?.createLinear ? { success: true, issue: await ctx.ticketTransport.createLinear(payload) as ActionIssue } : (await query<{ issueCreate: typeof created }>(ctx, CREATE_ISSUE, { input: payload })).issueCreate; }
  catch (error) { if (error instanceof TrackerCreateNotSentError || error instanceof TrackerCreateUnconfirmedError) throw error; throw new TrackerCreateUnconfirmedError(`Linear creation was not confirmed. Do not retry automatically; check Linear first. ${error instanceof Error ? error.message : String(error)}`); }
  if (!created?.success || !created.issue || !UUID.test(created.issue.id) || !ISSUE_REF.test(created.issue.identifier ?? '')) throw new TrackerCreateUnconfirmedError('Linear returned no trustworthy creation receipt. Check Linear before trying again.');
  let receiptUrl = `https://linear.app/issue/${encodeURIComponent(created.issue.id)}`;
  try { const url = new URL(created.issue.url); if (url.protocol === 'https:' && (url.hostname === 'linear.app' || url.hostname.endsWith('.linear.app')) && !url.username && !url.password) receiptUrl = url.href; } catch { /* Retain the safe issue UUID link. */ }
  const receipt: TrackerTicketReceipt = { provider: 'linear', id: created.issue.id, key: created.issue.identifier, title: input.title, url: receiptUrl, verified: false, externalProject: project.id, externalTeam: input.externalTeam, parent: parent?.id, releaseVersion: input.releaseVersion };
  try {
    const read = await actionIssue(ctx, created.issue.id, true);
    if (read.project?.id !== project.id || read.team.id !== input.externalTeam || read.title !== input.title || (parent && read.parent?.id !== parent.id) || (input.releaseVersion && read.projectMilestone?.id !== input.releaseVersion)) return { ...receipt, verificationError: 'Created, but read-back did not match the selected title, project, team, parent or milestone. Check Linear; do not create it again.' };
    return actionReceipt(read);
  } catch { return { ...receipt, verificationError: 'Created, but Linear read-back failed. Open the receipt to verify it; do not create it again.' }; }
}

export const linearTracker: Tracker = {
  id: 'linear', label: 'Linear',
  description: 'Track project issues by team, initiative or cycle. Read access is enough.',
  defaultEnabled: false, ttlMs: 5 * 60_000,
  fields: [
    ...focusFields(false),
    { key: 'teams', label: 'Team keys (optional)', placeholder: 'ENG, MOBILE', help: 'Only issues owned by these teams, including in shared projects. Empty reads every visible team.' },
    { key: 'groupBy', label: 'Group projects by', options: [{ value: 'initiative', label: 'Initiative' }, { value: 'team', label: 'Team' }, { value: 'none', label: 'No grouping' }], help: 'A project in several initiatives stays one feature; all memberships are kept.' },
    { key: 'initiatives', label: 'Initiatives (optional)', placeholder: 'Initiative UUID, exact name', help: 'Comma-separated UUIDs or exact names. Empty includes every visible initiative and projects without one.', advanced: true },
    { key: 'projects', label: 'Projects (optional)', placeholder: 'Project UUID, exact name', help: 'Comma-separated UUIDs or exact names. UUID-only selection reads those projects directly.', advanced: true },
    { key: 'count', label: 'Count work as', options: [{ value: 'standard', label: 'Top-level issues' }, { value: 'leaves', label: 'Issues without sub-issues' }], help: 'Count one level, never both a parent and its sub-issues. A sub-issue whose parent is outside the selected scope stays visible work.', advanced: true },
  ],
  secret: { label: 'API key', help: 'Linear → Settings → Security & access → Personal API keys.', env: ['LINEAR_API_KEY'], account: () => 'linear:api.linear.app' },
  validate(config) {
    const teams = teamKeys(config.teams);
    if (teams.some((key) => !/^[A-Z0-9]{1,10}$/.test(key))) throw new Error('Team keys look like ENG or MOBILE, separated by commas.');
    const groupBy = String(config.groupBy || 'initiative');
    const count = String(config.count || 'standard');
    if (!['initiative', 'team', 'none'].includes(groupBy)) throw new Error('Group Linear projects by initiative, team or no grouping.');
    if (!['standard', 'leaves'].includes(count)) throw new Error('Count top-level issues or issues without sub-issues.');
    const initiatives = refs(config.initiatives); const projects = refs(config.projects);
    if (initiatives.length > 64 || projects.length > 64 || [...initiatives, ...projects].some((s) => s.length > 200)) throw new Error('Use at most 64 project or initiative UUIDs/names, each under 200 characters.');
    return { ...config, ...cleanFocus(config, false), teams: teams.join(', '), groupBy, count, initiatives: initiatives.join(', '), projects: projects.join(', ') };
  },
  async test(ctx) {
    const data = await query<{ viewer: { name: string }; teams: Page<LTeam> }>(ctx, `{ viewer { name } teams(first: 250, includeArchived: true) { nodes { ${TEAM} } pageInfo { hasNextPage endCursor } } }`);
    const teams = await pages((after) => query<{ teams: Page<LTeam> }>(ctx, `query Teams($after: String) { teams(first: 250, after: $after, includeArchived: true) { nodes { ${TEAM} } pageInfo { hasNextPage endCursor } } }`, { after }).then((d) => d.teams), META_CAP, 'Linear teams', (text) => ctx.warn?.(text), (team) => team.id || team.key, data.teams);
    const have = new Set(teams.nodes.map((team) => team.key));
    const missing = teamKeys(ctx.config.teams).filter((key) => !have.has(key));
    if (missing.length) throw new Error(`Signed in as ${data.viewer.name}, but no team ${missing.join(', ')}. Teams: ${[...have].join(', ')}.`);
    return `Signed in as ${data.viewer.name}. Teams: ${[...have].join(', ') || 'none'}.${teams.complete ? '' : ' Team list is incomplete.'}`;
  },
  createOptions: linearCreateOptions,
  setupOptions: linearSetupOptions,
  createTicket: linearCreateTicket,
  async readTicket(ctx, reference) { const issue = await actionIssue(ctx, reference, true); await assertActionIssueScope(ctx, issue); return actionReceipt(issue); },
  async collect(ctx) {
    const globalWarnings: string[] = [];
    const globalWarn = (text: string) => { if (!globalWarnings.includes(text)) { globalWarnings.push(text); ctx.warn?.(text); ctx.scopeIncomplete?.(text); } };
    const focus = readFocus(ctx.config, false);
    const wantedProjects = [...new Set(refs(ctx.config.projects).map(ref => UUID.test(ref) ? ref.toLowerCase() : ref))];
    let listed: ReadPage<LProject>;
    if (wantedProjects.length && wantedProjects.every((id) => UUID.test(id))) {
      const nodes = await Promise.all(wantedProjects.map((id) => query<{ project: LProject | null }>(ctx, PROJECT, { id }).then((d) => d.project)));
      if (nodes.some((p) => !p)) globalWarn('One or more selected Linear project UUIDs could not be read.');
      listed = { nodes: nodes.filter((p): p is LProject => !!p), complete: nodes.every(Boolean) };
    } else listed = await pages((after) => query<{ projects: Page<LProject> }>(ctx, PROJECTS, { after }).then((d) => d.projects), PROJECT_CAP, 'Linear projects', globalWarn, (p) => p.id);
    const wantedTeams = new Set(teamKeys(ctx.config.teams));
    const wantedInitiatives = refs(ctx.config.initiatives);
    const seenInitiatives = new Set<string>();
    const picked = listed.nodes.filter((p) => matches(wantedProjects, p.id, p.name));
    if (wantedProjects.some((ref) => !picked.some((p) => matches([ref], p.id, p.name)))) globalWarn('One or more selected Linear projects were not found in the readable project list.');
    const rows: { project: LProject; issues: LIssue[]; complete: boolean; warnings: string[] }[] = [];
    for (let i = 0; i < picked.length; i += 4) {
      const batch = await Promise.all(picked.slice(i, i + 4).map(async (project) => {
        const warnings: string[] = [];
        const warn = (text: string) => { if (!warnings.includes(text)) { warnings.push(text); ctx.warn?.(text); } };
        const [teams, initiatives] = await Promise.all([
          pages((after) => query<{ project: { teams: Page<LTeam> } }>(ctx, MEMBERS('teams'), { id: project.id, after }).then((d) => d.project.teams), META_CAP, `${project.name} teams`, warn, (t) => t.id || t.key, project.teams),
          pages((after) => query<{ project: { initiatives: Page<LInitiative> } }>(ctx, MEMBERS('initiatives'), { id: project.id, after }).then((d) => d.project.initiatives), META_CAP, `${project.name} initiatives`, warn, (g) => g.id, project.initiatives),
        ]);
        project = { ...project, teams: { nodes: teams.nodes, pageInfo: { hasNextPage: !teams.complete } }, initiatives: { nodes: initiatives.nodes, pageInfo: { hasNextPage: !initiatives.complete } } };
        const matching = wantedInitiatives.filter(ref => initiatives.nodes.some(g => matches([ref], g.id, g.name)));
        for (const ref of matching) seenInitiatives.add(ref);
        if (wantedInitiatives.length && !matching.length) {
          if (!initiatives.complete) globalWarn(`${project.name}: incomplete initiative membership may hide work in the selected initiative.`);
          return undefined;
        }
        if (wantedTeams.size && teams.complete && !teams.nodes.some((team) => wantedTeams.has(team.key))) return undefined;
        const filter = {
          ...(wantedTeams.size ? { team: { key: { in: [...wantedTeams] } } } : {}),
          ...(focus.periods.length ? { cycle: focus.current ? { isActive: { eq: true } } : { id: { in: focus.periods } } } : {}),
        };
        const issues = await pages((after) => query<{ project: { issues: Page<LIssue> } }>(ctx, focus.periods.length ? FOCUSED_ISSUES : ISSUES, { id: project.id, after, ...(Object.keys(filter).length ? { filter } : {}) }).then((d) => d.project.issues), ISSUE_CAP, `${project.name} issues`, warn, (issue) => canonical(issue), undefined, latestIssue);
        const selected = issues.nodes.filter((issue) => {
          if (!focus.accepts(issue.identifier)) return false;
          if (focus.periods.length && (!issue.cycle || (focus.current ? !issue.cycle.isActive : !focus.periods.includes(issue.cycle.id.toLowerCase())))) {
            warn(`${project.name}: Linear returned an issue without the selected cycle. Its membership could not be verified.`);
            return false;
          }
          if (!wantedTeams.size) return true;
          if (!issue.team?.key) { warn(`${project.name}: an issue has no team identity and cannot be assigned to the selected teams.`); return false; }
          return wantedTeams.has(issue.team.key);
        });
        // Keep nested queries below Linear's complexity limit; follow long dependency lists separately.
        for (let j = 0; j < selected.length; j += 4) {
          await Promise.all(selected.slice(j, j + 4).map(async (issue) => {
            if (typeof issue.inverseRelations?.pageInfo?.hasNextPage !== 'boolean' || !Array.isArray(issue.inverseRelations.nodes)) {
              warn(`${issue.identifier}: the tracker did not return a complete dependency list.`);
              return;
            }
            if (!issue.inverseRelations.pageInfo.hasNextPage) return;
            const relations = await pages((after) => query<{ issue: { inverseRelations: NonNullable<LIssue['inverseRelations']> } }>(ctx, RELATIONS, { id: issue.id ?? issue.identifier, after }).then((d) => d.issue.inverseRelations), META_CAP, `${issue.identifier} dependencies`, warn, (r) => r.id ?? `${r.type}:${canonical(r.issue) ?? r.issue.identifier}`, issue.inverseRelations);
            issue.inverseRelations = { nodes: relations.nodes, pageInfo: { hasNextPage: !relations.complete } };
          }));
        }
        if ((wantedTeams.size || focus.periods.length || focus.issues.length) && !selected.length) {
          if (!issues.complete || warnings.length) globalWarn(`${project.name}: issue selection could not be completely verified.`);
          return undefined;
        }
        return { project, issues: selected, complete: listed.complete && teams.complete && initiatives.complete && issues.complete && !warnings.length, warnings };
      }));
      rows.push(...batch.filter((row): row is NonNullable<typeof row> => !!row));
    }
    if (wantedInitiatives.some((ref) => !seenInitiatives.has(ref))) globalWarn('One or more selected Linear initiatives were not found in the readable project memberships.');
    // A Linear issue belongs to one project. A move can return the same
    // immutable ID under two projects even when its display key changed.
    const owners = new Map<string, LIssue>();
    for (const row of rows) for (const issue of row.issues) {
      const id = canonical(issue)!;
      const previous = owners.get(id);
      if (previous) globalWarn('Linear returned the same issue in multiple projects. Refresh to verify project membership.');
      owners.set(id, previous ? latestIssue(previous, issue) : issue);
    }
    for (const row of rows) row.issues = row.issues.filter(issue => owners.get(canonical(issue)!) === issue);
    const visibleKeys = new Set(rows.flatMap(r => r.issues.map(i => i.identifier)));
    const outside = focus.mode === 'exclude' ? [] : focus.issues.filter(key => !visibleKeys.has(key));
    if (outside.length) ctx.warn?.(`Issues outside the selected Linear projects, teams or cycles, or no longer visible: ${outside.join(', ')}.`);
    if (!rows.length && focus.periods.length) ctx.warn?.(focus.current ? 'No visible project issues in current cycles.' : 'No visible project issues in the selected cycles.');
    const parentIds = new Set(rows.flatMap((row) => row.issues.map((issue) => issue.parent ? canonical(issue.parent) : undefined).filter((id): id is string => !!id)));
    const leaves = ctx.config.count === 'leaves';
    return rows.map(({ project, issues, complete, warnings }) => {
      const warn = (text: string) => { if (!warnings.includes(text)) { warnings.push(text); ctx.warn?.(text); } };
      let scopeComplete = complete && !globalWarnings.length;
      let historyComplete = scopeComplete;
      let hasStatus = true;
      const tickets = issues.map((issue) => {
        const status = statusOf(issue);
        const ticket = ticketOf(issue, status ?? 'todo');
        if ((focus.issues.length || focus.periods.length) && ticket.depends.some(key => !visibleKeys.has(key))) {
          historyComplete = false;
          warn(`${issue.identifier}: a prerequisite is outside this selection. Verify it in Linear before forecasting.`);
        }
        const hasChildren = !!issue.children?.nodes?.length || (!!ticket.canonicalId && parentIds.has(ticket.canonicalId));
        if (leaves && !hasChildren && (!Array.isArray(issue.children?.nodes) || issue.children?.pageInfo?.hasNextPage !== false)) {
          throw new Error('Linear did not confirm whether ' + issue.identifier + ' has sub-issues. Refresh before counting leaf issues.');
        }
        const parentInScope = !!ticket.parentId && owners.has(ticket.parentId);
        ticket.container = leaves ? hasChildren : parentInScope;
        if (!ticket.container && !status) {
          hasStatus = false;
          scopeComplete = false;
          historyComplete = false;
          warn(project.name + ': Linear did not return a recognized workflow state. Refresh to verify open and completed totals.');
        }
        if (issue.parent && !parentInScope) warn(`${project.name}: a sub-issue's parent is outside the selected scope; that sub-issue is counted on its own.`);
        if (!issue.team?.id || !issue.team.issueEstimationType) { historyComplete = false; warn(`${project.name}: team or estimate-scale metadata is missing; estimate totals may be incomplete.`); }
        if (issue.inverseRelations?.pageInfo?.hasNextPage) { scopeComplete = false; historyComplete = false; warn(`${project.name}: some issue dependencies were not read; review them before relying on a forecast.`); }
        return ticket;
      });
      const counted = tickets.filter((t) => !t.container);
      const missingDates = counted.filter((t) => t.status === 'done' && t.doneAt === undefined).length;
      if (missingDates) { historyComplete = false; warn(`${project.name}: ${missingDates} completed issue${missingDates === 1 ? '' : 's'} have no completion date; there is no complete throughput history.`); }
      const unfinished = counted.some((t) => t.status !== 'done' && t.status !== 'dropped');
      if ((project.canceledAt || project.completedAt) && unfinished) { scopeComplete = false; historyComplete = false; warn(`${project.name}: the project is ${project.canceledAt ? 'canceled' : 'completed'} but still contains unfinished issues. Their actual statuses are kept; review the scope before using a forecast.`); }
      const byTeam = new Map<string, LTeam>();
      for (const issue of issues) if (issue.team) byTeam.set(teamIdentity(issue.team) ?? issue.team.key, issue.team);
      if (!byTeam.size) for (const team of project.teams.nodes) if (!wantedTeams.size || wantedTeams.has(team.key)) byTeam.set(teamIdentity(team) ?? team.key, team);
      const groupBy = String(ctx.config.groupBy || 'initiative');
      const groups = groupBy === 'none' ? [] : groupBy === 'team' ? [...byTeam].map(([id, team]) => ({ id, label: team.name || team.key })) : project.initiatives.nodes.map((g) => ({ id: `linear:initiative:${g.id}`, label: g.name }));
      const groupIds = groups.map((g) => g.id).sort();
      const created = at(project.createdAt);
      if (created === undefined) { historyComplete = false; warn(`${project.name}: its creation date is missing, so the start of its history is unknown.`); }
      const time = [at(project.updatedAt), ...tickets.map((t) => t.updatedAt)].filter((n): n is number => n !== undefined);
      return {
        id: `linear:${project.id}`, key: keyOf(project.name), title: project.name,
        area: groupBy === 'none' ? undefined : groups.length ? groups.map((g) => g.label).join(', ') : 'No initiative',
        areaId: groupBy === 'none' ? undefined : groupIds.length ? groupIds.join('|') : 'linear:no-initiative',
        groups, capacityGroup: byTeam.size === 1 ? [...byTeam.keys()][0] : undefined,
        scopeComplete, historyComplete, historyFrom: created,
        warnings: [...globalWarnings, ...warnings],
        url: project.url, tickets, hasStatus, open: !project.completedAt && !project.canceledAt,
        liveStatus: true, updatedAt: time.length ? Math.max(...time) : undefined,
      } satisfies TrackerFeature;
    });
  },
};
