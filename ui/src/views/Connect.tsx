// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark, serviceMark } from '../BrandMark';
import { useRef, useState } from 'react';
import { api, type FollowView, type McpServer, type Project } from '../api';
import { Icon } from '../icons';
import { IntegrationRow, SetupHeading, type IntegrationKind } from './IntegrationRow';
import { Spinner } from '../bits';
import { since } from '../format';

type Notify = (m: string) => void;
type Draft = Partial<McpServer> & { secret?: string; argsText?: string };

// The Inbox selects individual read tools from Atlassian's flat tool list.
export const ATLASSIAN_INBOX_URL = 'https://mcp.atlassian.com/v2/mcp?tools=all';

/** Ready-made starting points; each one only fills the form. */
const PRESETS: { key: string; kind: IntegrationKind; label: string; note: string; draft?: Draft }[] = [
  {
    key: 'google', kind: 'mail',
    label: 'Gmail, Calendar, Drive',
    note: 'Enable Google services on the Claude account you use with Claude Code.',
  },
  {
    key: 'atlassian', kind: 'issues',
    label: 'Jira and Confluence',
    note: 'Use Atlassian’s MCP server with browser sign-in.',
    draft: { name: 'atlassian', transport: 'http', url: ATLASSIAN_INBOX_URL, auth: 'oauth' },
  },
  {
    key: 'slack', kind: 'channels',
    label: 'Slack',
    note: 'Connect Slack to Claude Code through its MCP server.',
    draft: { name: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', auth: 'oauth', callbackPort: 3118 },
  },
  {
    key: 'company', kind: 'tool',
    label: 'Custom MCP server',
    note: 'Add a server using a web address or a command on this Mac.',
    draft: { transport: 'http', auth: 'oauth' },
  },
];

/** "a b 'c d'" → ['a', 'b', 'c d']. */
function splitArgs(s: string): string[] {
  return [...s.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

const stateLabel: Record<string, string> = {
  connected: 'Connected',
  'needs-sign-in': 'Needs sign-in',
  pending: 'Waiting for approval in Claude Code',
  failed: 'Can’t connect',
  'signing-in': 'Finish signing in in your browser…',
};

function ServerForm({ project, view, setView, start, close, notify }: { project: Project; view: FollowView; setView: (v: FollowView) => void; start: Draft; close: () => void; notify: Notify }) {
  const [d, setD] = useState<Draft>({ header: 'Authorization', scheme: 'Bearer', ...start, argsText: (start.args ?? []).join(' ') });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const set = (patch: Draft) => setD({ ...d, ...patch });
  const http = d.transport !== 'stdio';
  const editing = !!start.addedAt;
  const save = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const { argsText, ...rest } = d;
      const v = await api.followDo(project.id, 'mcp', { ...rest, args: splitArgs(argsText ?? ''), replacing: editing ? start.name : undefined });
      setView(v);
      const added = v.servers.find((s) => s.name === d.name);
      notify(added?.status?.state === 'connected' ? `${d.name} is connected. Pick its read-only tools in a Claude Code source.` : `${d.name} added to Claude Code.`);
      close();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mcp-form">
      <div className="tracker-form">
        <label className="tf">
          <span className="tf-label">Name</span>
          <input className="field" value={d.name ?? ''} placeholder="bugs" onChange={(e) => set({ name: e.target.value.replace(/[^\w-]/g, '') })} spellCheck={false} />
        </label>
        <div className="tf">
          <span className="tf-label">Where it runs</span>
          <div className="seg small">
            <button className={http ? 'sel' : ''} onClick={() => set({ transport: 'http', auth: d.auth === 'none' || d.auth === 'token' ? d.auth : 'oauth' })}>
              Web address
            </button>
            <button className={!http ? 'sel' : ''} onClick={() => set({ transport: 'stdio', auth: d.envVar ? 'token' : 'none' })}>
              Command on this Mac
            </button>
          </div>
        </div>
        {http ? (
          <>
            <label className="tf full">
              <span className="tf-label">Address</span>
              <input className="field" value={d.url ?? ''} placeholder="https://mcp.example.com/mcp" onChange={(e) => set({ url: e.target.value.trim() })} spellCheck={false} />
            </label>
            <div className="tf">
              <span className="tf-label">How it signs in</span>
              <div className="seg small">
                {(['oauth', 'token', 'none'] as const).map((a) => (
                  <button key={a} className={d.auth === a ? 'sel' : ''} onClick={() => set({ auth: a })}>
                    {a === 'oauth' ? 'Browser' : a === 'token' ? 'Token' : 'None'}
                  </button>
                ))}
              </div>
            </div>
            {d.auth === 'oauth' && (
              <>
                <label className="tf">
                  <span className="tf-label">Client id (if the server needs one)</span>
                  <input className="field" value={d.clientId ?? ''} placeholder="Slack: your Slack app’s client id" onChange={(e) => set({ clientId: e.target.value.trim() })} spellCheck={false} />
                </label>
                {d.clientId && (
                  <label className="tf">
                    <span className="tf-label">Callback port</span>
                    <input className="field" value={d.callbackPort ?? ''} placeholder="3118" onChange={(e) => set({ callbackPort: Number(e.target.value.replace(/\D/g, '')) || undefined })} />
                  </label>
                )}
              </>
            )}
            {d.auth === 'token' && (
              <>
                <label className="tf">
                  <span className="tf-label">Header</span>
                  <span className="fc-input">
                    <input className="field" value={d.header ?? ''} onChange={(e) => set({ header: e.target.value.trim() })} spellCheck={false} style={{ flex: 1 }} />
                    <label className="muted ck">
                      <input type="checkbox" checked={d.scheme === 'Bearer'} onChange={(e) => set({ scheme: e.target.checked ? 'Bearer' : '' })} /> Bearer
                    </label>
                  </span>
                </label>
                <label className="tf">
                  <span className="tf-label">Token</span>
                  <input className="field" type="password" value={d.secret ?? ''} placeholder={editing ? 'Leave empty to keep the saved one' : 'Paste it here'} onChange={(e) => set({ secret: e.target.value })} autoComplete="off" />
                </label>
              </>
            )}
          </>
        ) : (
          <>
            <label className="tf full">
              <span className="tf-label">Command</span>
              <span className="fc-input">
                <input className="field" value={d.command ?? ''} placeholder="npx" onChange={(e) => set({ command: e.target.value.trim() })} spellCheck={false} style={{ width: 160 }} />
                <input className="field" value={d.argsText ?? ''} placeholder="-y @acme/bugs-mcp --read-only" onChange={(e) => set({ argsText: e.target.value })} spellCheck={false} style={{ flex: 1 }} />
              </span>
            </label>
            <label className="tf">
              <span className="tf-label">Secret it needs (optional)</span>
              <input className="field" value={d.envVar ?? ''} placeholder="Variable, e.g. BUGS_API_KEY" onChange={(e) => set({ envVar: e.target.value.replace(/[^\w]/g, ''), auth: e.target.value ? 'token' : 'none' })} spellCheck={false} />
            </label>
            {d.envVar && (
              <label className="tf">
                <span className="tf-label">Value</span>
                <input className="field" type="password" value={d.secret ?? ''} placeholder={editing ? 'Leave empty to keep the saved one' : 'Paste it here'} onChange={(e) => set({ secret: e.target.value })} autoComplete="off" />
              </label>
            )}
          </>
        )}
      </div>
      <div className="tf-help mcp-safe">
        {project.id === '~everywhere' ? 'Available to Claude Code across all your projects on this Mac.' : 'Available to Claude Code in this project folder.'}
        {d.auth === 'token' ? ' The secret goes to your macOS Keychain; Claude Code reads it through a small script each time it connects, so it is never in a config file and never seen by a model.' : ''}
        {d.auth === 'oauth' ? ' Claude Code keeps the sign-in.' : ''}
      </div>
      {d.auth === 'token' && !view.trusted && (
        <div className="tracker-result bad">Open Claude Code in this folder once and accept its trust prompt; until then it won’t read the token.</div>
      )}
      <div className="tracker-actions">
        <button className="btn small primary" onClick={save} disabled={busy || !d.name || (http ? !d.url : !d.command)}>
          {busy ? <Spinner /> : editing ? 'Save' : 'Add to Claude Code'}
        </button>
        <button className="btn small ghost" onClick={close}>
          Cancel
        </button>
        {err && <span className="tracker-result bad">{err}</span>}
      </div>
    </div>
  );
}

/** The MCP servers this project's Claude Code can use, and how to add one. */
export function ConnectPanel({
  project,
  view,
  setView,
  notify,
  close,
  followSlack,
}: {
  project: Project;
  view: FollowView;
  setView: (v: FollowView) => void;
  notify: Notify;
  close: () => void;
  followSlack?: () => void;
}) {
  const [form, setForm] = useState<Draft>();
  const trigger = useRef<HTMLElement | null>(null);
  function edit(draft: Draft) {
    trigger.current = document.activeElement as HTMLElement;
    setForm(draft);
  }
  function closeForm() {
    setForm(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  const [busy, setBusy] = useState<string>();
  const act = async (name: string, action: 'mcp-test' | 'mcp-sign-in' | 'mcp-remove', done?: string) => {
    setBusy(`${action}:${name}`);
    try {
      setView(await api.followDo(project.id, action, { name }));
      if (done) notify(done);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <div className="card mcp-panel integration-editor">
      <SetupHeading key={form ? 'edit' : 'list'} title={form ? form.addedAt ? 'Edit ' + form.name : 'Set up ' + (form.name === 'atlassian' ? 'Atlassian MCP' : form.name === 'slack' ? 'Slack MCP' : 'an MCP server') : 'Connect tools'} scope={project.id === '~everywhere' ? 'All projects' : project.name} close={close}/>
      <div hidden={!!form}>
        <p className="setup-description">Connect a service to Claude Code, then choose its read-only tools in an Inbox source.</p>
        <div className="integration-list">
          {PRESETS.map(p => <IntegrationRow key={p.key} brand={p.key === 'company' ? 'mcp' : p.key} kind={p.kind} title={p.label} actions={p.draft ?
            <button className="btn small" onClick={() => edit(p.draft!)}>{p.key === 'company' ? 'Add server' : p.key === 'slack' ? 'Set up Slack MCP' : 'Set up Atlassian'}</button> :
            <a className="btn small" href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Open connectors <Icon name="arrowUpRight" size={13}/></a>}>
            <p>{p.note}</p>
          </IntegrationRow>)}
        </div>
        {followSlack && <div className="mcp-direct">
          <IntegrationRow brand="slack" kind="channels" title="Direct Slack channels" actions={<button className="btn small" onClick={followSlack}>Choose channels</button>}>
            <p>Optional. Use a Slack token instead of an agent connection.</p>
          </IntegrationRow>
        </div>}
      </div>
      {form && <ServerForm project={project} view={view} setView={setView} start={form} close={closeForm} notify={notify} />}

      {!form && view.servers.length > 0 && (
        <div className="mcp-list">
          {view.servers.map((s) => {
            const st = s.status?.state;
            return (
              <div key={s.name} className="src-row">
                <BrandMark name={serviceMark(s.name) ?? 'mcp'} size={18}/>
                <span className={`src-dot${st === 'connected' ? ' on' : st === 'failed' ? ' bad' : ''}`} />
                <div className="src-main">
                  <div>
                    <b>{s.name}</b>{' '}
                    <span className="muted">
                      · {s.transport === 'http' ? s.url : [s.command, ...(s.args ?? [])].join(' ')} · {s.auth === 'oauth' ? 'browser sign-in' : s.auth === 'token' ? 'secret in Keychain' : 'no sign-in'}
                    </span>
                  </div>
                  <div className={`muted src-status${st === 'failed' ? ' bad' : ''}`}>
                    {st ? stateLabel[st] : 'Not checked yet'}
                    {s.status?.detail ? ` · ${s.status.detail}` : ''}
                    {s.status?.checkedAt && st !== 'signing-in' ? ` · ${since(s.status.checkedAt)}` : ''}
                  </div>
                </div>
                {s.auth === 'oauth' && st !== 'connected' && (
                  <button className="btn small" disabled={st === 'signing-in'} onClick={() => act(s.name, 'mcp-sign-in', 'Your browser opens to sign in.')}>
                    {st === 'signing-in' ? <Spinner /> : 'Sign in'}
                  </button>
                )}
                <button className="btn small ghost" disabled={!!busy} onClick={() => act(s.name, 'mcp-test')}>
                  {busy === `mcp-test:${s.name}` ? <Spinner /> : 'Check'}
                </button>
                <button className="btn small ghost" onClick={() => edit({ ...s, secret: '' })}>
                  Edit
                </button>
                <button
                  className="btn small ghost"
                  disabled={!!busy}
                  onClick={() => window.confirm(`Remove ${s.name} from Claude Code in this folder, and its secret from the Keychain?`) && act(s.name, 'mcp-remove', `Removed ${s.name} from Claude Code`)}
                >
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="tf-help mcp-foot">
        Existing servers and account connectors appear when you choose tools for a source.
      </div>
    </div>
  );
}
