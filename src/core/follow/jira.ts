// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { withJiraHost } from '../widget-sources/providers';
import { object, validateWidgetArguments } from '../widget-sources/provider-schema';
import type { FollowItem, FollowSource, JiraChoice, JiraOptions, JiraIssue, JiraScope, JiraChange } from './types';

export const search = 'atlassian.searchJiraIssuesUsingJql';
const get = 'atlassian.getJiraIssue';
const directory = 'atlassian.executeRead';
const user = 'atlassian.atlassianUserInfo';
const edit = 'atlassian.editJiraIssue';
type Row = Record<string, unknown>;
type Read = (name: string, args: Row) => Promise<unknown>;
const row = (x: unknown): Row => (object(x) ? x : {});
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const numberId = /^[1-9]\d{0,14}$/;
const custom = /^customfield_\d+$/;
const issueKey = /^[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,14}$/;
const pointsName = /^story points?(?: estimate)?$/i;

export function jiraScope(v: Row): JiraScope {
  const site = str(v.site)
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .split('/')[0];
  const key = str(v.key).toUpperCase();
  if (!/^[a-z0-9-]{1,63}\.atlassian\.net$/.test(site) || !/^[A-Z][A-Z0-9_]{0,49}$/.test(key))
    throw new Error('Enter a Jira Cloud site and a project key, such as HBR.');
  const choices = (list: unknown, epic: boolean) => {
    if (list === undefined) return;
    if (!Array.isArray(list) || !list.length || list.length > (epic ? 25 : 8))
      throw new Error('Choose up to 8 sprints and 25 epics per view.');
    const result = new Map<string, JiraChoice>();
    for (const entry of list) {
      const id = str(row(entry).id).toUpperCase();
      if (!(epic ? issueKey.test(id) : numberId.test(id)))
        throw new Error(epic ? 'Use an epic key like HBR-42.' : 'Choose a sprint or enter its numeric ID.');
      result.set(id, { id, name: str(row(entry).name).slice(0, 120) || (epic ? id : 'Sprint ' + id) });
    }
    return result.size ? [...result.values()] : undefined;
  };
  const sprints = choices(v.sprints, false);
  const epics = choices(v.epics, true);
  if (sprints && v.currentSprint === true) throw new Error('Choose active sprints or specific sprints.');
  return {
    service: 'jira',
    site,
    key,
    currentSprint: v.currentSprint === true,
    ...(sprints && { sprints }),
    ...(epics && { epics }),
    ...(v.allDates === true && { allDates: true }),
  };
}

function rows(value: unknown, name = 'issues'): Row[] {
  const data = row(value);
  const values = data[name] ?? row(data.data)[name];
  const list = row(values).nodes ?? values;
  if (data.error || !Array.isArray(list) || !list.every(object))
    throw new Error('Jira did not return a readable list.');
  return list;
}
function sprint(value: unknown): JiraChoice | undefined {
  const s = row(value);
  const id = String(s.id);
  if (numberId.test(id))
    return { id, name: str(s.name).slice(0, 120) || 'Sprint ' + id, state: str(s.state).toLowerCase() };
}

// Board membership comes from the board API. Issue history alone would omit empty sprints.
export async function jiraChoices(scope: JiraScope, call: Read, hasBoards: boolean): Promise<JiraOptions> {
  const { site: cloudId, key } = scope;
  const notes: string[] = [];
  const epics: JiraChoice[] = [];
  const sprints = new Map<string, JiraChoice>();
  try {
    const listEpics = (filter: string) => call(search, {
      cloudId,
      jql: 'project = "' + key + '" AND ' + filter + ' ORDER BY updated DESC',
      fields: ['summary'],
      maxResults: 50,
    });
    // Team-managed projects can rename their epic-level issue type.
    const result = await listEpics('hierarchyLevel = 1').catch(() => listEpics('issuetype = Epic'));
    for (const item of rows(result)) {
      const id = str(item.key);
      if (issueKey.test(id) && id.startsWith(key + '-'))
        epics.push({ id, name: str(row(item.fields).summary).slice(0, 120) || id });
    }
    if (row(result).isLast === false || row(row(row(result).issues).pageInfo).hasNextPage === true)
      notes.push('Showing 50 recent epics. You can also enter a key.');
  } catch {
    notes.push('Couldn’t list epics. Enter an epic key.');
  }
  if (hasBoards) {
    try {
      const response = await call(directory, {
        cloudId,
        name: 'listJiraBoards',
        inputs: { projectKeyOrId: key, maxResults: 50 },
      });
      const list = rows(response, 'values').filter((b) => numberId.test(String(b.id)) && b.type !== 'kanban');
      let partial = list.length > 6 || row(response).isLast === false;
      for (const board of list.slice(0, 6)) {
        try {
          for (let startAt = 0; startAt < 150; startAt += 50) {
            const page = await call(directory, {
              cloudId,
              name: 'listJiraBoardSprints',
              inputs: { boardId: Number(board.id), startAt, maxResults: 50 },
            });
            for (const entry of rows(page, 'values')) {
              const s = sprint(entry);
              if (s) sprints.set(s.id, s);
            }
            if (row(page).isLast !== false) break;
            if (startAt === 100) partial = true;
          }
        } catch {
          partial = true;
        }
      }
      if (partial) notes.push('Some sprints are missing. You can enter a sprint ID.');
    } catch {
      notes.push('Couldn’t list boards. Enter a sprint ID.');
    }
  } else notes.push('Sprint lookup unavailable. You can enter a sprint ID.');
  return {
    epics,
    sprints: [...sprints.values()].sort((a, b) => rank(a) - rank(b) || Number(b.id) - Number(a.id)),
    notes,
  };
}
function rank(s: JiraChoice) {
  return s.state === 'active' ? 0 : s.state === 'future' ? 1 : s.state === 'closed' ? 3 : 2;
}

function scopeConditions(scope: JiraScope, days?: number, sprintId?: string) {
  const conditions = ['project = "' + scope.key + '"'];
  if (!scope.allDates && days !== undefined) conditions.push('updated >= "-' + days + 'd"');
  if (scope.currentSprint) conditions.push('sprint in openSprints()');
  if (sprintId) conditions.push('sprint = ' + sprintId);
  else if (scope.sprints?.length) conditions.push('sprint in (' + scope.sprints.map((s) => s.id).join(',') + ')');
  if (scope.epics?.length) {
    const keys = scope.epics.map((e) => '"' + e.id + '"').join(', ');
    conditions.push('(parent in (' + keys + ') OR key in (' + keys + '))');
  }
  return conditions;
}

export function jiraQuery(scope: JiraScope, days: number, sprintId?: string) {
  return scopeConditions(scope, days, sprintId).join(' AND ') + ' ORDER BY updated DESC';
}

function outsideEpics(scope: JiraScope, key: string, fields: Row) {
  const parent = str(row(fields.parent).key);
  return scope.epics && (parent || fields.parent === null) && !scope.epics.some((e) => e.id === key || e.id === parent);
}

type FieldIds = { points?: string; sprint?: string };
function singleIssue(value: unknown): Row {
  const data = row(value);
  if (data.issues === undefined) return data;
  const result = rows(value);
  if (result.length !== 1) throw new Error('Jira did not return a single issue.');
  return result[0];
}
function editableFields(result: Row) {
  return row(result.editableFields ?? row(result.editmeta).fields);
}
function fieldIds(editable: Row): FieldIds {
  const unique = (test: (v: Row) => boolean) => {
    const keys = Object.keys(editable).filter((k) => custom.test(k) && test(row(editable[k])));
    return keys.length === 1 ? keys[0] : undefined;
  };
  return {
    points: unique((v) => [v.name, v.untranslatedName].some((n) => pointsName.test(str(n))) &&
      (row(v.schema).inputType ?? row(v.schema).type) === 'number'),
    sprint: unique((v) => [v.name, v.untranslatedName].includes('Sprint') ||
      str(row(v.schema).custom ?? row(v.schema).fieldType).endsWith(':gh-sprint')),
  };
}

export function issueMetadata(fields: Row, scope: JiraScope, ids: FieldIds = {}, selected?: JiraChoice): JiraIssue {
  return readMetadata(fields, scope, ids, selected).info;
}

function readMetadata(fields: Row, scope: JiraScope, ids: FieldIds, selected?: JiraChoice) {
  // Current Atlassian MCP uses a map keyed by field name. A present entry
  // without a value means empty. Omitted fields give no evidence either way.
  const customFields = row(fields.customFields);
  function field(id: string | undefined, pattern: RegExp) {
    const matches = Object.entries(customFields).filter(([name, v]) => id ? row(v).id === id : pattern.test(name));
    if (matches.length === 1 && object(matches[0][1])) {
      const entry = matches[0][1];
      return { id: str(entry.id), value: entry.value ?? null };
    }
    if (id && Object.hasOwn(fields, id)) return { id, value: fields[id] };
  }
  const info: JiraIssue = {};
  const points = field(ids.points, pointsName);
  const value = points ? points.value : ids.points ? undefined : fields.storyPoints;
  if (value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)) {
    info.points = value;
    if (points && custom.test(points.id)) info.pointsId = points.id;
  }
  const sf = field(ids.sprint, /^sprint$/i);
  const raw = sf ? sf.value : fields.sprint;
  const history = Array.isArray(raw) ? raw : [raw];
  const entries = history.map(sprint).filter((s): s is JiraChoice => !!s);
  const current = entries
    .filter((s) =>
      scope.currentSprint ? s.state === 'active' : !scope.sprints || scope.sprints.some((c) => s.id === c.id),
    )
    .sort((a, b) => rank(a) - rank(b) || Number(b.id) - Number(a.id))[0];
  if (selected) info.sprint = entries.find((s) => s.id === selected.id) ??
    (raw === undefined ? { id: selected.id, name: selected.name } : undefined);
  else if (current) info.sprint = current;
  else if (!scope.currentSprint && (raw === null || (Array.isArray(raw) && raw.length === 0))) info.sprint = null;
  const parent = row(fields.parent);
  const key = str(parent.key);
  const parentType = row(row(parent.fields).issuetype ?? parent.issuetype);
  const epic = parentType.hierarchyLevel === 1 ||
    (parentType.hierarchyLevel == null && /^epic$/i.test(str(parentType.name)));
  if (issueKey.test(key) && epic)
    info.epic = { id: key, name: str(row(parent.fields).summary || parent.summary).slice(0, 120) || key };
  if (fields.assignee === null) info.unassigned = true;
  if (object(fields.assignee)) info.assignee = str(fields.assignee.displayName).slice(0, 90);
  // A search index may lag a sprint transition. Missing fields alone are not evidence of a move.
  const sprintMismatch = !info.sprint && (scope.currentSprint || !!selected) &&
    (raw === null || (entries.length === history.length &&
      (selected !== undefined || entries.every((s) => s.state === 'closed' || s.state === 'future'))));
  return { info, sprintMismatch };
}

export type JiraClient = {
  call: Read;
  pins: Record<string, string>;
  supports: (name: string, field: string) => boolean;
};
export function jiraHost<T>(
  root: string,
  pins: Record<string, string> | undefined,
  visit: (client: JiraClient) => Promise<T>,
) {
  return withJiraHost(root, async (tools, invoke) => {
    if (!tools.has(search) || (pins && pins[search] !== tools.get(search)?.fingerprint))
      throw new Error('The Jira connection changed. Edit the source and preview again.');
    const verified: Record<string, string> = {};
    for (const [name, tool] of tools) if (!pins || pins[name] === tool.fingerprint) verified[name] = tool.fingerprint;
    const supports = (name: string, field: string) => {
      const prop = row(tools.get(name)?.schema.properties)[field];
      if (!verified[name] || !object(prop)) return false;
      if (name === edit && field === 'fields')
        return prop.type === 'array' && row(prop.items).additionalProperties === true;
      if (name === edit && field === 'assignee') return object(row(prop.properties).id);
      return true;
    };
    const call: Read = async (name, args) => {
      const target = tools.get(name);
      if (!target || !verified[name]) throw new Error('This Jira operation is unavailable. Preview the source again.');
      let schema = target.schema;
      if (name === edit && args.fields) {
        // MCP declares the dynamic field value as an additional property.
        // Only recognize our single numeric value, without relaxing widget validation.
        const props = row(schema.properties),
          fields = row(props.fields),
          items = row(fields.items);
        if (fields.type !== 'array' || items.additionalProperties !== true)
          throw new Error('This connector cannot set estimates.');
        schema = {
          ...schema,
          properties: {
            ...props,
            fields: {
              ...fields,
              items: { ...items, properties: { id: { type: 'string' }, value: { type: 'number' } } },
            },
          },
        };
      }
      // executeRead has dynamic inputs. withJiraHost validates the specific
      // read and its connector schema together before dispatch.
      if (name !== directory) validateWidgetArguments(args, schema);
      return invoke(name, args);
    };
    return visit({ pins: verified, supports, call });
  });
}

export async function jiraRead(src: FollowSource, scope: JiraScope, since: number, client: JiraClient) {
  const { call, supports } = client;
  const cloudId = scope.site;
  const items = new Map<string, FollowItem>();
  const fields = ['summary', 'status', 'updated', 'parent', 'assignee', 'issuetype'];
  const ranges = scope.sprints?.length ? scope.sprints : [undefined];
  const idsByType = new Map<string, FieldIds>();
  const pointsByIssue = new Map<string, string | undefined>();
  let sprintId: string | undefined;
  let partial = false;
  let unavailable = false;
  let sprintChanged = false;
  if (supports(get, 'includeEditableFields') || supports(directory, 'inputs')) {
    const candidates = rows(await call(search, {
      cloudId, jql: jiraQuery(scope, src.lookbackDays), maxResults: 8, fields: ['issuetype'],
    }));
    if (!candidates.length) return { items: [], coverage: undefined };
    // Estimate fields can differ between issue types in the same project.
    for (const sample of candidates) {
      const key = str(sample.key);
      if (!issueKey.test(key) || !key.startsWith(scope.key + '-')) throw new Error('Unexpected Jira project.');
      const issueTypeId = String(row(row(sample.fields ?? sample).issuetype).id ?? '');
      if (idsByType.has(issueTypeId) || idsByType.size >= 4) continue;
      let ids: FieldIds = {};
      if (numberId.test(issueTypeId) && supports(directory, 'inputs')) {
        try {
          const meta = await call(directory, {
            cloudId,
            name: 'getJiraIssueTypeMetaWithFields',
            inputs: { projectIdOrKey: scope.key, issueTypeId, requiredFieldsOnly: false, maxResults: 100 },
          });
          ids = fieldIds(Object.fromEntries(rows(meta, 'fields').map((f) => [str(f.fieldId ?? f.key ?? f.id), f])));
        } catch {
          /* Older hosts can expose IDs on individual issues instead. */
        }
      }
      if ((!ids.points || (!ids.sprint && !sprintId)) && supports(get, 'includeEditableFields')) {
        try {
          const result = singleIssue(
            await call(get, { cloudId, issueIdOrKey: key, fields: ['updated'], includeEditableFields: true }),
          );
          if (result.key === key) {
            const fallback = fieldIds(editableFields(result));
            ids.points ??= fallback.points;
            ids.sprint ??= fallback.sprint;
          }
        } catch {
          unavailable = true;
        }
      }
      idsByType.set(issueTypeId, ids);
      sprintId ??= ids.sprint;
    }
  }
  const customIds = new Set([...idsByType.values()].flatMap((ids) => Object.values(ids).filter(Boolean)));
  for (const selected of ranges) {
    const jql = jiraQuery(scope, src.lookbackDays, selected?.id);
    const result = await call(search, {
      cloudId,
      jql,
      maxResults: 50,
      fields: [...fields, ...customIds],
      ...(supports(search, 'view') && { view: 'full' }),
    });
    const issues = rows(result);
    partial ||=
      row(result).isLast === false ||
      row(row(row(result).issues).pageInfo).hasNextPage === true ||
      issues.length === 50;
    for (const issue of issues) {
      const key = str(issue.key);
      if (!issueKey.test(key) || !key.startsWith(scope.key + '-'))
        throw new Error('Jira returned an issue outside this project.');
      const f = row(issue.fields ?? issue);
      const title = str(f.summary).slice(0, 140);
      const at = typeof f.updated === 'number' ? f.updated : Date.parse(str(f.updated));
      if (!title || !Number.isFinite(at) || at <= 0 || at > Date.now() + 300_000)
        throw new Error('Missing Jira title or update date.');
      if (!scope.allDates && at < since) continue;
      const typeId = String(row(f.issuetype).id ?? '');
      const ids = idsByType.get(typeId) ?? (!typeId && idsByType.size === 1 ? [...idsByType.values()][0] : {});
      const { info: jira, sprintMismatch } = readMetadata(f, scope, { ...ids, sprint: ids.sprint ?? sprintId }, selected);
      if (outsideEpics(scope, key, f)) {
        throw new Error('Jira returned an issue outside the selected epics.');
      }
      if (sprintMismatch) {
        sprintChanged = true;
        continue;
      }
      const previous = items.get(key);
      if (
        previous &&
        (previous.at > at ||
          (previous.at === at &&
            rank(previous.jira?.sprint || { id: '', name: '' }) <= rank(jira.sprint || { id: '', name: '' })))
      )
        continue;
      pointsByIssue.set(key, ids.points);
      items.set(key, {
        id: src.id + ':jira:' + cloudId + ':' + key,
        sourceId: src.id,
        where: key,
        title,
        at,
        kind: 'new',
        jira,
        snippet: str(row(f.status).name || f.status).slice(0, 100),
        url: 'https://' + cloudId + '/browse/' + key,
      });
    }
  }
  // Some hosts drop all null custom fields in search results. Ask Jira to
  // confirm empties in batches, without guessing from the absence of a field.
  async function verifyEmpty(field: 'points' | 'sprint', id: string) {
    const unknown = [...items.values()].filter((i) => i.jira?.[field] === undefined &&
      (field !== 'points' || pointsByIssue.get(i.where) === id));
    for (let i = 0; i < unknown.length; i += 50) {
      const batch = unknown.slice(i, i + 50);
      const keys = batch.map((x) => '"' + x.where + '"').join(',');
      const jql =
        'project = "' +
        scope.key +
        '" AND key in (' +
        keys +
        ') AND cf[' +
        id.slice('customfield_'.length) +
        '] IS EMPTY';
      try {
        const matches = rows(await call(search, { cloudId, jql, fields: ['updated'], maxResults: 50 }));
        for (const x of matches) {
          const item = batch.find((i) => i.where === x.key);
          if (!item?.jira || item.at !== Date.parse(str(row(x.fields).updated))) continue;
          if (field === 'points') {
            item.jira.points = null;
            item.jira.pointsId = id;
          } else item.jira.sprint = null;
        }
      } catch {
        unavailable = true;
        break;
      }
    }
  }
  for (const id of new Set(pointsByIssue.values())) if (id) await verifyEmpty('points', id);
  if (sprintId && !scope.currentSprint && !scope.sprints) await verifyEmpty('sprint', sprintId);
  const coverage = [
    partial && (ranges.length > 1 ? 'Up to 50 recent issues per sprint.' : 'Up to 50 recent issues.'),
    unavailable && 'Some Jira fields are unavailable.',
    sprintChanged && 'Some sprint memberships changed. Refresh to check them again.',
  ]
    .filter(Boolean)
    .join(' ');
  return { items: [...items.values()], coverage: coverage || undefined };
}

export function parseChange(value: unknown): JiraChange {
  const v = row(value);
  if (v.action === 'assign') return { action: 'assign' };
  if (
    v.action === 'points' &&
    typeof v.points === 'number' &&
    Number.isFinite(v.points) &&
    v.points >= 0 &&
    v.points <= 10000
  )
    return { action: 'points', points: v.points };
  throw new Error('Enter a point estimate between 0 and 10,000.');
}

export async function jiraAction(
  client: JiraClient,
  scope: JiraScope,
  item: FollowItem,
  change?: JiraChange,
  stillCurrent?: () => boolean,
) {
  const { call, supports, pins } = client;
  const cloudId = scope.site;
  const issueIdOrKey = item.where;
  const pointId = item.jira?.pointsId;
  const unavailable = { points: false, assign: false };
  if (
    !item.jira ||
    !issueKey.test(issueIdOrKey) ||
    !issueIdOrKey.startsWith(scope.key + '-') ||
    item.id !== item.sourceId + ':jira:' + cloudId + ':' + issueIdOrKey ||
    !supports(get, 'includeEditableFields') ||
    !pins[edit]
  ) {
    if (change) throw new Error('Check this issue in Jira.');
    return unavailable;
  }
  const fields = ['updated', 'assignee', ...(pointId && custom.test(pointId) ? [pointId] : [])];
  const lookup = async (access: boolean) => {
    const result = singleIssue(
      await call(get, {
        cloudId,
        issueIdOrKey,
        fields,
        includeEditableFields: access,
        ...(access && supports(get, 'expand') && { expand: 'editmeta' }),
        ...(supports(get, 'view') && { view: 'full' }),
      }),
    );
    if (result.key !== issueIdOrKey || !object(result.fields)) throw new Error('Jira did not return this issue.');
    return {
      fields: result.fields,
      editable: editableFields(result),
      data: issueMetadata(result.fields, scope, { points: pointId }),
    };
  };
  const before = await lookup(true);
  if (Date.parse(str(before.fields.updated)) !== item.at)
    throw new Error('This issue changed. Refresh the source first.');
  const canSet = (key: string) => {
    const ops = row(before.editable[key]).operations;
    return Array.isArray(ops) && ops.includes('set');
  };
  const points =
    !!pointId &&
    fieldIds(before.editable).points === pointId &&
    canSet(pointId) &&
    before.data.points === null &&
    item.jira.points === null &&
    supports(edit, 'fields');
  const assign =
    !!item.jira.unassigned &&
    before.fields.assignee === null &&
    canSet('assignee') &&
    supports(edit, 'assignee') &&
    !!pins[user];
  if (!change) return { points, assign };
  const action = parseChange(change);
  let accountId = '';
  let patch: Row;
  if (action.action === 'assign' && assign) {
    accountId = str(row(await call(user, {})).accountId);
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(accountId) || accountId === '-1')
      throw new Error('Couldn’t verify your Atlassian account.');
    patch = { assignee: { id: accountId } };
  } else if (action.action === 'points' && points) patch = { fields: [{ id: pointId, value: action.points }] };
  else throw new Error('This Jira field is no longer available. Refresh the source.');
  // Closing a sprint need not update its issues. Confirm the live scope before writing.
  if (scope.currentSprint || scope.sprints || scope.epics) {
    const moved = 'This issue’s scope may have changed. Refresh the source first.';
    const selected = scope.sprints?.find((s) => s.id === item.jira?.sprint?.id);
    if (scope.sprints && !selected) throw new Error(moved);
    const conditions = scopeConditions(scope, undefined, selected?.id);
    const sprint = fieldIds(before.editable).sprint;
    const matches = rows(await call(search, {
      cloudId,
      jql: [...conditions, 'key = "' + issueIdOrKey + '"'].join(' AND '),
      fields: ['updated', ...(scope.epics ? ['parent'] : []), ...(sprint ? [sprint] : [])],
      maxResults: 1,
    }));
    const fields = row(matches[0]?.fields ?? matches[0]);
    if (matches.length !== 1 || matches[0].key !== issueIdOrKey || Date.parse(str(fields.updated)) !== item.at)
      throw new Error(moved);
    const { info, sprintMismatch } = readMetadata(fields, scope, { sprint }, selected);
    if (outsideEpics(scope, issueIdOrKey, fields) || sprintMismatch ||
        (scope.currentSprint && info.sprint && item.jira.sprint && info.sprint.id !== item.jira.sprint.id))
      throw new Error(moved);
  }
  if (!stillCurrent?.()) throw new Error('The source changed. Refresh before editing.');
  try {
    await call(edit, { cloudId, issueIdOrKey, ...patch });
    const after = await lookup(false);
    const assignee = row(after.fields.assignee);
    if (
      action.action === 'assign'
        ? (assignee.accountId ?? assignee.id) !== accountId
        : after.data.points !== action.points
    )
      throw new Error('No matching change.');
  } catch {
    throw new Error('Couldn’t verify the update. Check Jira before trying again.');
  }
  return unavailable;
}
