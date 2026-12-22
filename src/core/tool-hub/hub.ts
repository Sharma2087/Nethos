// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readSecret, removeSecret, saveSecret } from '../keychain';
import { object, validateWidgetArguments } from '../widget-sources/provider-schema';
import { assertTaskListStart, mapTaskResult, taskSample, validateTaskArgs } from '../widget-sources/tasks';
import type { WidgetToolRef, WidgetInventory } from '../widget-sources/providers';
import type { TaskBinding } from '../widget-sources/types';
import { connectionService, type ProjectDefaults } from './defaults';
import { serviceNames } from '../tools-discovery';
import type { ActivityFilter } from '../widget-sources/activity';
import { savedMessages } from './saved-messages';
import { adapters } from './adapters';
import {
  HubError,
  type Adapter,
  type Connection,
  type Discovery,
  type Grants,
  type HubRequest,
  type HubView,
  type Scope,
} from './types';

type Vault = {
  get: (id: string) => Promise<string | undefined>;
  set: (id: string, secret: string) => Promise<boolean>;
};
type Pending = { data: Discovery; scope: string; timer: NodeJS.Timeout };
const key = (s: Scope) =>
  createHash('sha256')
    .update(JSON.stringify([s.id, s.root]))
    .digest('hex');
const account = (row: Connection) =>
  'tool-hub:' +
  createHash('sha256')
    .update(JSON.stringify([row.rootKey, row.id, row.provider, row.endpoint]))
    .digest('hex');
const vault: Vault = {
  get: async (id) => (await readSecret(id)).value,
  set: (id, value) => (value ? saveSecret(id, value) : removeSecret(id)),
};
const providers = ['gmail', 'linear', 'mcp', 'claude', 'codex'];
const human = (err: unknown) =>
  err instanceof HubError ? err.message : 'The read failed. Check the account, permissions and selected tool.';
const expired = 'This selection expired. Check the connection again.';
function grants(v: unknown): Grants {
  if (
    !object(v) ||
    typeof v.manual !== 'boolean' ||
    typeof v.widgets !== 'boolean' ||
    typeof v.scheduled !== 'boolean' ||
    (v.scheduled && !v.widgets)
  )
    throw new HubError('Scheduled reads require widget permission.');
  return { manual: v.manual, widgets: v.widgets, scheduled: v.scheduled };
}
function view(id: string, payload: unknown) {
  const items = Array.isArray(payload)
    ? payload
    : object(payload)
      ? Object.values(payload).find(Array.isArray)
      : undefined;
  const lines: string[] = [];
  for (const item of (items ?? []).slice(0, 8)) {
    if (!object(item)) continue;
    const parts = ['identifier', 'subject', 'title', 'name', 'from', 'status', 'state', 'team']
      .map((k) => item[k])
      .filter((v) => typeof v === 'string' || typeof v === 'number');
    if (parts.length)
      lines.push(
        parts
          .join(' · ')
          .replace(/[\x00-\x1f]/g, ' ')
          .slice(0, 320),
      );
  }
  return {
    id,
    lines,
    summary:
      items?.length === 0
        ? 'No matching rows.'
        : lines.length
          ? 'Preview · first ' + lines.length + ' results'
          : 'Read complete. Map the returned fields in a project widget.',
  };
}

// Public calls can request a preview, never a raw tool call, caller-supplied
// command, credential lookup, widget privilege or scheduled privilege.
export class ToolHub {
  private records: Connection[] = [];
  private defaults: Record<string,ProjectDefaults> = {};
  private pending = new Map<string, Pending>();
  private running = new Map<string, Set<AbortController>>();
  private lifetime = new AbortController();
  private failed = false;
  private editing = false;
  constructor(
    private file: string,
    private project: (id: string) => Promise<Scope | undefined>,
    private adapter: Adapter = adapters,
    private secrets: Vault = vault,
  ) {
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8'));
        if (data.version !== 1 || !Array.isArray(data.connections)) throw Error();
        const ids = new Set<string>();
        for (const row of data.connections) {
          if (
            !providers.includes(row.provider) ||
            typeof row.id !== 'string' ||
            ids.has(row.id) ||
            !row.rootKey ||
            !row.project ||
            !row.label
          )
            throw Error();
          ids.add(row.id);
          grants(row.grants);
          validateTaskArgs(row.args);
        }
        if (data.defaults !== undefined) {
          if (!object(data.defaults)) throw Error();
          for (const [id,prefs] of Object.entries(data.defaults)) {
            if (!/^[0-9a-f]{64}$/.test(id) || !object(prefs) || Object.entries(prefs).some(([service,route]) =>
              !Object.hasOwn(serviceNames,service) || typeof route !== 'string' || !route || route.length > 100)) throw Error();
          }
          this.defaults = data.defaults;
        }
        this.records = data.connections;
      } catch {
        this.failed = true;
      }
    }
  }
  private async scope(id: string) {
    if (this.failed || this.lifetime.signal.aborted)
      throw new HubError('Tools hub is unavailable. Check the saved connections file.');
    const scope = typeof id === 'string' && (await this.project(id));
    if (!scope || scope.id !== id || !scope.root) throw new HubError('Select an available project.');
    // Snapshot the location before any await. The engine may update a project in place.
    return { id: scope.id, name: scope.name, root: scope.root };
  }
  private list(scope: Scope) {
    const hash = key(scope);
    return this.records.filter((c) => c.project === scope.id && c.rootKey === hash);
  }
  private preferences(scope: Scope) {
    const defaults = this.defaults[key(scope)];
    return defaults && Object.keys(defaults).length ? {defaults:{...defaults}} : {};
  }
  private save(records: Connection[], defaults = this.defaults) {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = this.file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify({ version: 1, connections: records, defaults }), { mode: 0o600, flag: 'wx' });
    renameSync(temp, this.file);
    this.records = records;
    this.defaults = defaults;
  }
  private drop(ticket: string) {
    const entry = this.pending.get(ticket);
    if (entry) {
      clearTimeout(entry.timer);
      this.pending.delete(ticket);
    }
  }
  private async discover(scope: Scope, req: HubRequest, signal: AbortSignal) {
    const draft = req.draft;
    if (!draft || !providers.includes(draft.provider)) throw new HubError('Select a supported connection.');
    if (this.pending.size >= 16) throw new HubError('Close outstanding setup panels or wait five minutes.');
    const result = await this.adapter.discover(scope, draft, signal).catch((e) => {
      if (e instanceof HubError) throw e;
      throw new HubError('Connection failed. Check the address, host sign-in or credential and try again.');
    });
    if (signal.aborted || key(await this.scope(scope.id)) !== key(scope)) throw new HubError(expired);
    if (result.provider !== draft.provider || !result.choices.length)
      throw new HubError(
        'No compatible read tools were found. Check this provider’s connections or try a direct account.',
      );
    const ticket = randomUUID();
    const timer = setTimeout(() => this.drop(ticket), 300000);
    timer.unref();
    this.pending.set(ticket, { data: result, scope: key(scope), timer });
    return {
      ticket,
      provider: result.provider,
      account: result.account,
      endpoint: result.endpoint,
      choices: result.choices,
    };
  }
  async request(req: HubRequest, abort?: AbortSignal): Promise<HubView> {
    const scope = await this.scope(req.project);
    const list = () => this.list(scope);
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(240000), ...(abort ? [abort] : [])]);
    if (req.action === 'list') return { connections: list(), ...this.preferences(scope) };
    if (req.action === 'discover')
      return { catalog: await this.discover(scope, req, signal), connections: list(), ...this.preferences(scope) };
    const ticket = req.ticket ?? '';
    const staged = this.pending.get(ticket);
    if (req.action === 'cancel') {
      if (staged?.scope === key(scope)) this.drop(ticket);
      return { connections: list(), ...this.preferences(scope) };
    }
    const row = list().find((r) => r.id === req.id && r.revision === req.revision);
    if (req.action === 'read') {
      if (!row) throw new HubError('The connection changed. Refresh it first.');
      const data = await this.execute(scope, row, 'manual', signal);
      return { preview: view(row.id, data), connections: list(), ...this.preferences(scope) };
    }
    if (this.editing) throw new HubError('A connection is being saved. Try again.');
    this.editing = true;
    try {
      if (req.action === 'default') {
        const {service,route} = req;
        if (!service || !Object.hasOwn(serviceNames,service) || typeof route !== 'string') throw new HubError('Choose a service and a source.');
        if (route && route !== 'codex' && route !== 'claude' &&
          !list().some(c => c.id === route && c.grants.widgets && connectionService(c) === service))
          throw new HubError('Choose a connection with widget access in this project.');
        const next = {...this.defaults}, id = key(scope), values = {...next[id]};
        if (route) values[service] = route;
        else delete values[service];
        if (Object.keys(values).length) next[id] = values;
        else delete next[id];
        this.save(this.records,next);
      } else if (req.action === 'save') {
        if (!staged || staged.scope !== key(scope)) throw new HubError(expired);
        const data = staged.data;
        const tool = Number.isInteger(req.choice) ? data.choices[req.choice!] : undefined;
        if (!tool) throw new HubError('Select one of the available read operations.');
        const label = typeof req.label === 'string' ? req.label.trim() : '';
        if (
          !label ||
          label.length > 72 ||
          /[\x00-\x1f]/.test(label) ||
          list().some((c) => c.label.toLowerCase() === label.toLowerCase())
        )
          throw new HubError('Give this connection a unique name in this project.');
        let args: Record<string, unknown>;
        try {
          args = validateTaskArgs(req.args ?? {});
          validateWidgetArguments(args, tool.schema);
          if (
            data.provider === 'claude' &&
            (!args.watch || typeof args.watch !== 'string' || args.watch.trim().length < 3)
          )
            throw new Error();
          if (req.grants?.widgets) assertTaskListStart(args);
        } catch {
          throw new HubError('Check the required filters and field types. Keep credentials out of filters.');
        }
        const c: Connection = {
          id: randomUUID(),
          project: scope.id,
          rootKey: key(scope),
          provider: data.provider,
          label,
          account: data.account,
          endpoint: data.endpoint,
          server: tool.server,
          tool: tool.name,
          fingerprint: tool.fingerprint,
          credential: !!data.credential,
          args,
          grants: grants(req.grants),
          revision: 1,
          addedAt: Date.now(),
        };
        if (data.credential && !(await this.secrets.set(account(c), data.credential)))
          throw new HubError('Could not save the connection in Keychain.');
        try {
          if (
            signal.aborted ||
            key(await this.scope(scope.id)) !== key(scope) ||
            this.pending.get(ticket) !== staged
          )
            throw new HubError(expired);
          this.save([...this.records, c]);
          this.drop(ticket);
        } catch (e) {
          this.drop(ticket);
          if (data.credential && !(await this.secrets.set(account(c), ''))) {
            throw new HubError('Connection was not saved. Check the unused Keychain entry ' + account(c) + '.');
          }
          throw e;
        }
      } else if (row && (req.action === 'update' || req.action === 'remove')) {
        const remove = req.action === 'remove';
        const permissions = remove ? { manual: false, widgets: false, scheduled: false } : grants(req.grants);
        if (permissions.widgets) {
          try {
            assertTaskListStart(row.args);
          } catch {
            throw new HubError('Create a connection starting on the first page before enabling widgets.');
          }
        }
        this.save(
          this.records.map((c) => (c.id !== row.id ? c : { ...c, grants: permissions, revision: c.revision + 1 })),
        );
        for (const controller of this.running.get(row.id) ?? []) controller.abort();
        if (remove) {
          if (row.credential && !(await this.secrets.set(account(row), '')))
            throw new HubError('Reads paused. Retry removal to clear the Keychain entry.');
          this.save(this.records.filter((c) => c.id !== row.id));
        }
      } else throw new HubError('This connection changed. Reload and review its permissions.');
    } finally {
      this.editing = false;
    }
    return { connections: list(), ...this.preferences(scope) };
  }

  private execute(scope: Scope, row: Connection, use: keyof Grants, signal?: AbortSignal) {
    return this.withAccess(scope, row, use, signal, (secret, stop) =>
      this.adapter.read(scope, row, secret, stop, use === 'manual'),
    );
  }
  private async withAccess<T>(
    scope: Scope,
    row: Connection,
    use: keyof Grants,
    signal: AbortSignal | undefined,
    read: (secret: string, stop: AbortSignal) => Promise<T>,
  ) {
    const permitted = () =>
      this.list(scope).some(
        (r) =>
          r.id === row.id &&
          r.revision === row.revision &&
          r.grants[use] &&
          (use !== 'scheduled' || r.grants.widgets),
      );
    if (!permitted()) throw new HubError('This read is disabled. Check permissions in Tools hub.');
    const ctl = new AbortController(),
      set = this.running.get(row.id) ?? new Set<AbortController>();
    if (set.size >= 3) throw new HubError('This connection is busy. Wait for the current read to finish.');
    set.add(ctl);
    this.running.set(row.id, set);
    const stop = AbortSignal.any([
      ctl.signal,
      this.lifetime.signal,
      AbortSignal.timeout(180000),
      ...(signal ? [signal] : []),
    ]);
    const current = () => {
      if (stop.aborted || !permitted()) throw new HubError('The read stopped or its permissions changed.');
    };
    let error: string | undefined;
    try {
      const secret = row.credential ? await this.secrets.get(account(row)) : undefined;
      if (row.credential && !secret) throw new HubError('Keychain access is unavailable. Check the connection.');
      if (row.credential && key(await this.scope(scope.id)) !== key(scope))
        throw new HubError('The project location changed.');
      current();
      const result = await read(secret ?? '', stop);
      if (key(await this.scope(scope.id)) !== key(scope)) throw new HubError('The project location changed.');
      current();
      if (
        (!object(result) && !Array.isArray(result)) ||
        Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024
      )
        throw new HubError('Choose a smaller, structured result.');
      return result;
    } catch (e) {
      error = human(e);
      throw new HubError(error);
    } finally {
      set.delete(ctl);
      if (!set.size) this.running.delete(row.id);
      if (permitted() && !this.lifetime.signal.aborted) {
        const last = { at: Date.now(), use, ok: !error, error };
        this.save(this.records.map((c) => (c.id === row.id ? { ...c, last } : c)));
      }
    }
  }

  async assignedIssueCount(project:string, route:string, team:string, pin:string|undefined, signal:AbortSignal) {
    const scope=await this.scope(project);
    const row=this.list(scope).find(r=>r.id===route && r.provider==='linear' && r.tool==='assigned_issues');
    if (!row) throw new HubError('Check your Linear connection in Tools hub.');
    const identity=createHash('sha256').update(JSON.stringify([row.rootKey,row.id,row.account?.id,row.fingerprint,team])).digest('hex');
    if (pin && pin!==identity) throw new HubError('The Linear connection changed. Preview the widget again.');
    return this.withAccess(scope,row,'widgets',signal,async (secret,stop)=>{
      const result=await this.adapter.read(scope,row,secret,stop,false);
      if (!object(result) || !Array.isArray(result.items) || result.items.length!==result.total)
        throw new HubError('Linear returned an incomplete result.');
      const ids=new Set<string>();
      let total=0;
      for (const item of result.items) {
        if (!object(item) || typeof item.team!=='string' || typeof item.id!=='string' || !item.id || ids.has(item.id))
          throw new HubError('Linear could not verify this team’s issues.');
        ids.add(item.id);
        if (item.team.toUpperCase()===team.toUpperCase()) total++;
      }
      return {total,complete:true,pin:identity};
    });
  }

  async activity(project:string, route:string, filter:ActivityFilter, since:number, pin:string|undefined, signal:AbortSignal) {
    const scope = await this.scope(project);
    const row = this.list(scope).find(c => c.id === route && connectionService(c) === filter.service);
    if (!row) throw new HubError('Review the source for this project in Connected tools.');
    const identity = createHash('sha256').update(JSON.stringify([row.rootKey,row.id,row.fingerprint,row.account?.id,row.args])).digest('hex');
    if (pin && pin !== identity) throw new HubError('This source changed. Preview the widget again.');
    return this.withAccess(scope,row,'widgets',signal,async (secret,stop) => {
      if (row.provider === 'gmail' && this.adapter.activity)
        return {...await this.adapter.activity(scope,row,secret,stop,since), pin:identity};
      if (row.provider !== 'mcp' && row.provider !== 'codex')
        throw new HubError('This read counts threads. Choose a message search in Connected tools.');
      const result = await this.adapter.read(scope,row,secret,stop,false);
      return {events:savedMessages(result,filter,row),complete:false,pin:identity};
    });
  }

  async inventory(project: string): Promise<WidgetInventory> {
    const scope = await this.scope(project);
    const items = this.list(scope).filter((c) => c.grants.widgets);
    return {
      ...this.preferences(scope),
      provider: 'hub',
      servers: items.map((c) => c.label),
      tools: items.map((c) => ({
        provider: 'hub',
        server: c.label,
        service: connectionService(c),
        sourceServer: c.server,
        tool: c.tool,
        fingerprint: c.id,
        callable: true,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        description:
          c.server +
          ' · ' +
          (c.account?.display ?? 'Account unverified') +
          ' · ' +
          (c.grants.scheduled ? 'Scheduled reads allowed' : 'Manual refresh only'),
      })),
      ...(!items.length
        ? { message: 'Enable widget reads for this project in Connected tools → Tools hub.' }
        : {}),
    };
  }
  private async resolve(project: string, ref: WidgetToolRef, args: unknown) {
    const scope = await this.scope(project);
    const row = this.list(scope).find(
      (c) => c.id === ref.fingerprint && ref.provider === 'hub' && c.tool === ref.tool && c.label === ref.server,
    );
    if (!row || !object(args) || Object.keys(args).length)
      throw new HubError('Review the saved connection in Tools hub. Its filters are fixed.');
    return { row, scope };
  }
  async sample(project: string, ref: WidgetToolRef, args: unknown, signal?: AbortSignal) {
    const { scope, row } = await this.resolve(project, ref, args);
    assertTaskListStart(row.args);
    const sample = taskSample(await this.execute(scope, row, 'widgets', signal), {
      live: !!this.adapter.count && (row.provider === 'mcp' || row.provider === 'codex'),
    });
    // The two fixed adapters can supply a mapping even on an empty inbox.
    if (row.provider === 'gmail' || row.provider === 'claude') {
      const inbox = row.provider === 'gmail';
      sample.fixedRead = { scope: inbox ? 'INBOX' : row.label, kind: row.provider };
      sample.collections = [
        {
          path: 'items',
          fields: [
            { path: 'id', kind: 'text', suggested: 'id' },
            { path: 'project', kind: 'text', suggested: 'scope' },
            {
              path: 'status',
              kind: 'text',
              suggested: 'status',
              values: inbox ? ['unread', 'read'] : ['ask', 'new'],
            },
          ],
        },
      ];
    }
    return sample;
  }
  async counts(project: string, binding: TaskBinding, scheduled: boolean, signal?: AbortSignal) {
    const { scope, row } = await this.resolve(project, binding.tool, binding.args);
    assertTaskListStart(row.args);
    return this.withAccess(scope, row, scheduled ? 'scheduled' : 'widgets', signal, async (secret, stop) => {
      if (this.adapter.count && (row.provider === 'mcp' || row.provider === 'codex')) {
        return this.adapter.count(scope, row, secret, stop, binding);
      }
      const payload = await this.adapter.read(scope, row, secret, stop, false);
      try {
        return mapTaskResult(binding, payload);
      } catch {
        throw new HubError('Check the status and project fields. This read did not produce a complete task list.');
      }
    });
  }
  close() {
    this.lifetime.abort();
    for (const ticket of this.pending.keys()) this.drop(ticket);
  }
}
