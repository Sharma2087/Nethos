// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark } from '../BrandMark';
import { codexService, type DetectedService } from '../../../src/core/tools-discovery';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { Spinner } from '../bits';
import { since } from '../format';
import type {
  Catalog,
  Draft,
  Grants,
  HubRequest,
  HubView,
  Provider,
  Scope,
} from '../../../src/core/tool-hub/types';
import { argumentFields, readArguments } from './widgetSourceForm';
import { ArgumentInput } from './ConnectorWidgetSetup';
import './tool-hub.css';

const routes: Record<Provider, { name: string; via: string; detail: string; action: string }> = {
  gmail: {
    name: 'Gmail',
    via: 'Direct account',
    detail:
      'Use your Google Desktop OAuth client with the Gmail API enabled. Google will ask you to select a mailbox and allow metadata access. Previews include sender, subject and read status. Message bodies stay out of the hub.',
    action: 'Continue with Google',
  },
  linear: {
    name: 'Linear',
    via: 'Direct account',
    detail:
      'Use a personal API key limited to reads. Verify your account and workspace before reading issues assigned to you.',
    action: 'Verify account',
  },
  claude: {
    name: 'Claude Code',
    via: 'Agent tools',
    detail:
      'Find read tools available to Claude Code in this project. Discovery and reads use Claude. Your filter guides the model, which can see results from the selected tool. Check the active account in Claude Code.',
    action: 'Find Claude tools',
  },
  codex: {
    name: 'Codex',
    via: 'Agent tools',
    detail:
      'Find compatible read tools through the local Codex app server. Check the active account in Codex before using it. Nethos saves one tool and its exact filters.',
    action: 'Find Codex tools',
  },
  mcp: {
    name: 'Custom MCP',
    via: 'HTTPS server',
    detail:
      'Use a trusted Streamable HTTP endpoint. Only tools advertised as read-only with compatible inputs are listed. A server can mislabel a tool. Use a token limited to reads.',
    action: 'Find MCP tools',
  },
};
const types = Object.keys(routes) as Provider[];
const off = { manual: false, widgets: false, scheduled: false };
const readNames: Partial<Record<Provider, string>> = { gmail: 'Inbox metadata', linear: 'My assigned issues' };
const permissionNames: Record<keyof Grants, string> = {
  manual: 'Read now',
  widgets: 'Project widgets',
  scheduled: 'Scheduled refresh',
};
const uses = Object.keys(off) as (keyof Grants)[];
function Badge({ provider }: { provider: Provider }) {
  return <BrandMark name={provider} size={19}/>;
}
function Permissions({
  value,
  change,
  disabled = false,
}: {
  value: Grants;
  change: (next: Grants) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="th-grants" disabled={disabled}>
      <legend>Allow this connection to read for</legend>
      {uses.map((use) => (
        <label key={use}>
          <input
            type="checkbox"
            checked={value[use]}
            disabled={use === 'scheduled' && !value.widgets}
            onChange={(e) =>
              change({
                ...value,
                [use]: e.target.checked,
                ...(use === 'widgets' && !e.target.checked ? { scheduled: false } : {}),
              })
            }
          />
          {permissionNames[use]}
        </label>
      ))}
      <p>
        {value.scheduled
          ? 'Widgets can read in the background on their own schedules. Provider usage may apply.'
          : value.widgets
            ? 'Widgets refresh only when you request it. Background reads are off.'
            : value.manual
              ? 'Manual previews only. Enable project widgets to allow scheduling.'
              : 'All reads are paused.'}
      </p>
    </fieldset>
  );
}
function Identity({ source }: { source: Pick<Catalog, 'account' | 'endpoint' | 'provider'> }) {
  return source.account ? (
    <span className="th-account">
      <Icon name="check" size={14} />
      {source.account.display} · Verified by {routes[source.provider].name}
    </span>
  ) : (
    <span className="th-note">{source.endpoint ?? routes[source.provider].name} · Account unverified</span>
  );
}
type Send = (req: Omit<HubRequest, 'project'>, message: string) => Promise<HubView | undefined>;
export type HubIntent = { project: string; service: string; title: string };
function Setup({ send, busy, cancel, target }: { send: Send; busy: string; cancel: () => void; target?: HubIntent }) {
  const [draft, set] = useState<Draft>({ provider: target ? 'codex' : 'gmail' });
  const [catalog, show] = useState<Catalog>();
  const [choice, select] = useState(0);
  const [label, name] = useState('');
  const [grants, allow] = useState<Grants>({ ...off, manual: true });
  const [inputs, update] = useState<Record<string, string>>({});
  const [problem, warn] = useState('');
  const [trusted, trust] = useState(false);
  const [fileError, setFileError] = useState('');
  const [importing, setImporting] = useState(false);
  async function importDesktop(file: File) {
    setFileError('');
    setImporting(true);
    try {
      if (file.size > 65536) throw Error();
      const { installed } = JSON.parse(await file.text());
      if (
        typeof installed?.client_id !== 'string' ||
        typeof installed?.client_secret !== 'string' ||
        !installed.client_id.endsWith('.apps.googleusercontent.com') ||
        !installed.client_secret
      )
        throw Error();
      set({ provider: 'gmail', clientId: installed.client_id, secret: installed.client_secret });
    } catch {
      set({ provider: 'gmail' });
      setFileError('Choose a Google Desktop client JSON file or enter its two fields below.');
    } finally {
      setImporting(false);
    }
  }
  const provider = draft.provider;
  const info = routes[provider];
  const matches = (item: Catalog['choices'][number]) => !target || codexService(item.server, item.name) === target.service;
  const tool = catalog?.choices[choice];
  const fields = tool ? argumentFields(tool.schema) : [];
  async function find() {
    warn('');
    const result = await send(
      { action: 'discover', draft },
      provider === 'gmail' ? 'Waiting for Google sign-in…' : 'Checking ' + info.name + '…',
    );
    set({ provider, endpoint: draft.endpoint, clientId: draft.clientId });
    if (!result?.catalog) return;
    const found = result.catalog;
    const first = found.choices.findIndex(matches);
    if (first < 0) {
      warn('No matching reads are available. Check the connection in Codex and try again.');
      return;
    }
    // Save the original catalog index, even when showing a single service.
    select(first);
    show(found);
    name(
      (target ? target.title + ' · Codex' : found.account
        ? info.name + ' · ' + found.account.display
        : info.name + ' · ' + found.choices[0].server
      ).slice(0, 72),
    );
  }
  async function save() {
    warn('');
    let args;
    try {
      args = readArguments(fields, inputs);
    } catch (e) {
      warn((e as Error).message);
      return;
    }
    await send({ action: 'save', ticket: catalog!.ticket, choice, label, args, grants }, 'Saving connection…');
  }
  return (
    <div className="th-setup">
      <div className="th-line">
        <h3>{target ? target.title + ' through Codex' : catalog ? '2 · Review access' : '1 · Choose a connection'}</h3>
        <button className="btn small ghost" disabled={busy === 'Saving connection…'} onClick={cancel}>
          Cancel
        </button>
      </div>
      <fieldset disabled={!!busy || importing} className="th-form">
        {!catalog ? (
          <>
            {!target && <div className="th-options" role="group" aria-label="Provider">
              {types.map((k) => (
                <button
                  type="button"
                  key={k}
                  aria-pressed={k === provider}
                  onClick={() => {
                    if (k !== provider) {
                      set({ provider: k });
                      trust(false);
                      setFileError('');
                    }
                  }}
                >
                  <Badge provider={k} />
                  <span>
                    <strong>{routes[k].name}</strong>
                    <small>{routes[k].via}</small>
                  </span>
                </button>
              ))}
            </div>}
            <p>{target ? 'Choose a read and its filters. You can run it on demand or use it in a project widget.' : info.detail}</p>
            {problem && <p role="alert">{problem}</p>}
            {provider === 'gmail' && (
              <div className="th-actions">
                <label className="th-import">
                  <span>Load Desktop JSON</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    aria-label="Load Desktop JSON"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void importDesktop(file);
                    }}
                  />
                </label>
                <small>Or enter both fields below. Already connected? Try Claude Code or Codex above.</small>
              </div>
            )}
            {fileError && (
              <p className="th-error" role="alert">
                {fileError}
              </p>
            )}
            <div className="th-inputs">
              {provider === 'mcp' && (
                <label>
                  Server address
                  <input
                    className="field"
                    type="url"
                    spellCheck={false}
                    placeholder="https://tools.example.org/mcp"
                    value={draft.endpoint ?? ''}
                    onChange={(e) => {
                      set({ ...draft, endpoint: e.target.value });
                      trust(false);
                    }}
                  />
                </label>
              )}
              {provider === 'gmail' && (
                <label>
                  Desktop client ID
                  <input
                    className="field"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="…apps.googleusercontent.com"
                    value={draft.clientId ?? ''}
                    onChange={(e) => set({ ...draft, clientId: e.target.value })}
                  />
                </label>
              )}
              {['gmail', 'linear', 'mcp'].includes(provider) && (
                <label>
                  {provider === 'gmail'
                    ? 'Client secret'
                    : provider === 'linear'
                      ? 'Personal API key'
                      : 'Bearer token (optional)'}
                  <input
                    type="password"
                    className="field"
                    autoComplete="new-password"
                    value={draft.secret ?? ''}
                    onChange={(e) => set({ ...draft, secret: e.target.value })}
                  />
                </label>
              )}
            </div>
            {provider === 'mcp' && (
              <label className="th-confirm">
                <input type="checkbox" checked={trusted} onChange={(e) => trust(e.target.checked)} />I trust this
                server to handle the selected reads.
              </label>
            )}
            <div className="th-actions">
              <button
                className="btn primary"
                onClick={find}
                disabled={
                  (provider === 'mcp' && (!trusted || !draft.endpoint?.trim())) ||
                  (provider === 'gmail' && (!draft.clientId?.trim() || !draft.secret)) ||
                  (provider === 'linear' && !draft.secret)
                }
              >
                {target ? 'Find ' + target.title + ' reads' : info.action}
              </button>
              <small>
                {provider === 'claude' || provider === 'codex'
                  ? 'Uses the existing host sign-in.'
                  : 'Credentials go to macOS Keychain when saved.'}
              </small>
            </div>
          </>
        ) : (
          <>
            <div className="th-provider">
              <Badge provider={provider} />
              <div>
                <strong>{info.name}</strong>
                <Identity source={catalog} />
              </div>
            </div>
            {!catalog.account && (
              <p>This name is a label. Check the account at the source before enabling a schedule.</p>
            )}
            <div className="th-inputs">
              <label>
                Connection name
                <input className="field" maxLength={72} value={label} onChange={(e) => name(e.target.value)} />
              </label>
              <label>
                Allowed read
                <select
                  className="field"
                  value={choice}
                  onChange={(e) => {
                    select(Number(e.target.value));
                    update({});
                    warn('');
                  }}
                >
                  {catalog.choices.map((t, i) => matches(t) && (
                    <option key={i} value={i}>
                      {readNames[provider] ?? t.server + ' · ' + t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p>{tool?.description}</p>
            {!!fields.length && (
              <>
                <p>
                  {provider === 'claude'
                    ? 'Describe what to watch for over the last seven days. Claude receives this instruction on each read.'
                    : 'These filters apply to every read.'}{' '}
                  Filters are saved locally. Keep credentials out of them.
                </p>
                <div className="th-inputs">
                  {fields.map((field) => (
                    <ArgumentInput
                      key={field.name}
                      field={field}
                      value={inputs[field.name] ?? ''}
                      change={(v) => update({ ...inputs, [field.name]: v })}
                    />
                  ))}
                </div>
              </>
            )}
            <Permissions value={grants} change={allow} />
            {provider === 'claude' && (
              <p>
                Each read sends your instruction and selected tool results through Claude Code. Model usage
                applies.
              </p>
            )}
            {problem && (
              <p className="th-error" role="alert">
                {problem}
              </p>
            )}
            <div className="th-actions">
              <button className="btn primary" disabled={!label.trim()} onClick={save}>
                Save connection
              </button>
              <small>Review within five minutes. You can pause reads at any time.</small>
            </div>
          </>
        )}
      </fieldset>
    </div>
  );
}

export type HubDirectory = Pick<HubView, 'connections' | 'defaults'> & {
  project: string;
  root: string;
  busy: boolean;
  loadFailed: boolean;
  refresh: () => void;
  defaultError?: { service: DetectedService; message: string };
  setDefault: (service: DetectedService, route: string) => void;
};
type ReportRows = (view: HubDirectory) => void;
function HubProject({ scope, selector, reportRows, request }: { scope: Scope; selector: React.ReactNode; reportRows?:ReportRows; request?:HubIntent }) {
  const [{ connections: rows, defaults }, setDirectory] = useState<Pick<HubView, 'connections' | 'defaults'>>({connections:[]});
  const [defaultError, setDefaultError] = useState<HubDirectory['defaultError']>();
  const [adding, open] = useState(false);
  const [target, setTarget] = useState<HubIntent>();
  const handled = useRef<HubIntent>();
  const [editing, edit] = useState('');
  const [removing, confirm] = useState('');
  const [busy, progress] = useState('');
  const [error, report] = useState('');
  const [preview, show] = useState<HubView['preview']>();
  const [ready, loaded] = useState(false);
  const task = useRef<AbortController | null>(null);
  const staged = useRef('');
  const project = scope.id;
  function release() {
    task.current?.abort();
    task.current = null;
    if (staged.current) {
      void api.toolHub({ action: 'cancel', project, ticket: staged.current }).catch(() => {});
      staged.current = '';
    }
  }
  function close() {
    release();
    open(false);
    setTarget(undefined);
    progress('');
    report('');
    show(undefined);
    edit('');
    confirm('');
  }
  const send: Send = useCallback(async (req, message) => {
    if (task.current) return;
    const ctrl = new AbortController();
    task.current = ctrl;
    progress(message);
    setDefaultError(undefined);
    if (req.action !== 'default') {
      report('');
      show(undefined);
    }
    try {
      const data = await api.toolHub({ ...req, project }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (data.catalog) staged.current = data.catalog.ticket;
      if (req.action === 'save') {
        staged.current = '';
        open(false);
      }
      if (req.action === 'remove') {
        edit('');
        confirm('');
      }
      setDirectory({connections:data.connections, defaults:data.defaults});
      loaded(true);
      if (req.action !== 'default') show(data.preview);
      return data;
    } catch (e) {
      if (ctrl.signal.aborted) return;
      if (req.action === 'default' && req.service) {
        setDefaultError({service:req.service, message:(e as Error).message || 'Couldn’t save the widget default.'});
        return;
      }
      report((e as Error).message || 'Could not read the connection.');
      if (req.id) {
        try {
          const data = await api.toolHub({ project, action: 'list' }, ctrl.signal);
          if (!ctrl.signal.aborted) setDirectory({connections:data.connections, defaults:data.defaults});
        } catch {
          /* Keep the original error. */
        }
      }
    } finally {
      if (task.current === ctrl) {
        task.current = null;
        progress('');
      }
    }
  }, [project]);
  // Share the same request queue with the directory. A late list or permission change
  // must never overwrite a newer choice, even when the advanced panel is collapsed.
  useEffect(() => {
    if (!ready && !error) return;
    reportRows?.({
      project, root:scope.root, connections:rows, defaults, busy:!!busy, loadFailed:!ready, defaultError,
      refresh: () => { if (!adding && !editing) void send({action:'list'}, 'Loading connections…'); },
      setDefault: (service, route) => { void send({action:'default', service, route}, 'Saving widget default…'); },
    });
  }, [reportRows, project, scope.root, rows, defaults, busy, ready, error, defaultError, adding, editing, send]);
  function reload() {
    close();
    void send({ action: 'list' }, 'Loading connections…');
  }
  useEffect(() => {
    reload();
    return release;
  }, [project]);
  useEffect(() => {
    if (!request || request.project !== project || request === handled.current || !ready || busy) return;
    handled.current = request;
    if (adding || editing) {
      report('Finish or cancel this setup before adding another connection.');
      return;
    }
    close();
    setTarget(request);
    open(true);
  }, [request, project, ready, busy, adding, editing]);
  const schedules = rows.filter((r) => r.grants.scheduled).length;
  return (
    <>
      <div className="th-line th-head">
        <div>
          <h2 id="th-title">Saved connections</h2>
          <p>
            {rows.length
              ? rows.length + ' saved · ' + schedules + ' allowed to refresh on schedule'
              : 'Save a filter and decide whether you can use it manually, in widgets or on a schedule.'}
          </p>
        </div>
        <div className="th-actions">
          {selector}
          {!adding && (
            <button
              className="btn primary"
              disabled={!ready || !!busy}
              onClick={() => {
                close();
                open(true);
              }}
            >
              <Icon name="plus" size={15} />
              Add connection
            </button>
          )}
        </div>
      </div>
      {adding && <Setup send={send} busy={busy} cancel={close} target={target} />}
      {busy && (
        <div className="th-actions th-status" role="status">
          <Spinner />
          {busy}
          {busy === 'Reading…' && (
            <button className="btn small" onClick={reload}>
              Stop read
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="th-actions th-error th-status" role="alert">
          {error}
          {!adding && (
            <button className="btn small" onClick={reload}>
              Reload
            </button>
          )}
        </div>
      )}
      {rows.map((row) => {
        const { id, revision, provider, label, tool, server, last, grants } = row;
        const active = uses.filter((k) => grants[k]);
        const disabled = !!busy || adding;
        const update = (next: Grants) =>
          void send({ action: 'update', id, revision, grants: next }, 'Updating access…');
        return (
          <article className="th-row" key={id} aria-label={label}>
            <div className="th-line">
              <div className="th-provider">
                <Badge provider={provider} />
                <div>
                  <strong>{label}</strong>
                  <Identity source={row} />
                  <small>
                    {readNames[provider] ??
                      routes[provider].name + ' · ' + (provider === 'claude' ? tool : server + ' / ' + tool)}
                  </small>
                </div>
              </div>
              <div className="th-actions">
                {grants.manual && (
                  <button
                    className="btn small"
                    disabled={disabled}
                    onClick={() => {
                      edit('');
                      confirm('');
                      void send({ action: 'read', id, revision }, 'Reading…');
                    }}
                  >
                    Read now
                  </button>
                )}
                <button
                  className="btn small"
                  disabled={disabled}
                  aria-expanded={editing === id}
                  onClick={() => {
                    show(undefined);
                    confirm('');
                    edit(editing === id ? '' : id);
                  }}
                >
                  <Icon name="sliders" size={14} />
                  Permissions
                </button>
              </div>
            </div>
            <div className="th-access">
              {active.length ? (
                active.map((use) => <span key={use}>{use === 'manual' ? 'On demand' : permissionNames[use]}</span>)
              ) : (
                <span>Paused</span>
              )}
              <small>
                {last
                  ? (last.ok ? 'Last read ' : 'Failed ') +
                    since(last.at) +
                    (last.use === 'manual' ? '' : ' · ' + permissionNames[last.use])
                  : 'No reads yet'}
              </small>
            </div>
            {last?.error && !error && <p className="th-error">{last.error}</p>}
            {preview?.id === id && (
              <div className="th-result" aria-live="polite">
                <div className="th-line">
                  <strong>{preview.summary}</strong>
                  <button className="btn small ghost" onClick={() => show(undefined)}>
                    Dismiss
                  </button>
                </div>
                {preview.lines.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
            {editing === id && (
              <div className="th-result">
                {Object.keys(row.args).length > 0 && (
                  <details>
                    <summary>Saved filters</summary>
                    <pre>{JSON.stringify(row.args, null, 2)}</pre>
                  </details>
                )}
                {provider === 'claude' && (
                  <p>Claude sees your instruction and tool results. Reads consume model usage.</p>
                )}
                <Permissions value={grants} change={update} disabled={disabled || !!removing} />
                {grants.widgets && (
                  <p>Ask for a widget in {scope.name}’s Overview. This connection uses the filters saved here.</p>
                )}
                {removing === id ? (
                  <>
                    <p>
                      Remove “{label}” and its local credential, if any? Existing widget counts remain. Revoke
                      provider access separately.
                    </p>
                    <div className="th-actions">
                      <button className="btn small" disabled={disabled} onClick={() => confirm('')}>
                        Keep connection
                      </button>
                      <button
                        className="btn small th-remove"
                        disabled={disabled}
                        onClick={() => void send({ action: 'remove', id, revision }, 'Removing connection…')}
                      >
                        Confirm removal
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="th-actions">
                    {!!active.length && (
                      <button className="btn small" disabled={disabled} onClick={() => update(off)}>
                        Pause all reads
                      </button>
                    )}
                    <button className="btn small ghost th-remove" disabled={disabled} onClick={() => confirm(id)}>
                      Remove connection
                    </button>
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
      <p className="th-foot">
        These permissions apply only to saved connections in {scope.name}. Agent settings and Inbox rules stay the same.
      </p>
    </>
  );
}

export function ToolHub({ projects, initialProject, report, request }: { projects: Scope[]; initialProject?: string; report?:ReportRows; request?:HubIntent }) {
  const [id, choose] = useState(() => projects.find((p) => p.id === initialProject)?.id ?? projects[0]?.id ?? '');
  const selected = projects.find((p) => p.id === id) ?? projects[0];
  return (
    <section className="tools-hub" aria-labelledby="th-title">
      {selected ? (
        <HubProject
          key={JSON.stringify([selected.id, selected.root])}
          scope={selected} reportRows={report} request={request}
          selector={
            projects.length > 1 && <select
              aria-label="Tools hub project"
              className="field"
              value={selected.id}
              onChange={(e) => choose(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          }
        />
      ) : (
        <>
          <h2 id="th-title">Saved connections</h2>
          <p>Add a project to connect an account or a tool.</p>
        </>
      )}
    </section>
  );
}
