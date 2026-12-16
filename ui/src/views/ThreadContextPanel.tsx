// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { api, type McpInSession, type ThreadContextView } from '../api';
import { since } from '../format';
import { contextLine, meterTone, runsIn, serverName, serverNote, splitServers, tokens, windowNote } from '../threadContext';
import './thread-context.css';

/** Read a thread's context when its drawer opens, and again when the thread moves on. A failure leaves the panel out. */
export function useThreadContext(id: string, stamp: unknown, enabled = true): ThreadContextView | undefined {
  const [c, setC] = useState<{ id: string; view: ThreadContextView }>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api.threadContext(id).then((view) => live && setC({ id, view }), () => live && setC(undefined));
    return () => {
      live = false;
    };
  }, [id, stamp, enabled]);
  return c?.id === id ? c.view : undefined;
}

function Bar({ percent }: { percent: number }) {
  const tone = meterTone(percent);
  return (
    <span className={`context-bar ${tone}`} aria-hidden="true">
      <span style={{ width: `${Math.max(1, Math.min(100, percent))}%` }} />
    </span>
  );
}

export function ContextDetails({ c }: { c: ThreadContextView }) {
  const line = contextLine(c);
  const note = windowNote(c);
  return (
    <>
      {c.percent !== undefined && <div className="context-strip context-wide"><Bar percent={c.percent}/></div>}
      <dl className="thread-meta-list context-stats">
        {!line ? <><dt>Context</dt><dd>Usage unavailable</dd></> :
          !!c.at && <><dt>Measured</dt><dd>{since(c.at)}</dd></>}
        {c.lastOutput !== undefined && (
          <>
            <dt>Last reply</dt>
            <dd>{tokens(c.lastOutput)} tokens</dd>
          </>
        )}
        {c.sessionTokens !== undefined && (
          <>
            <dt>Session</dt>
            <dd>{tokens(c.sessionTokens)} tokens</dd>
          </>
        )}
        {!!c.compactions && (
          <>
            <dt>Compactions</dt>
            <dd>{c.compactions}</dd>
          </>
        )}
        <dt>Runs in</dt>
        <dd>{runsIn(c.runner)}</dd>
      </dl>
      {note && <div className="context-foot">{note}</div>}
      {c.coverage && <div className="context-foot">Based on {c.coverage}.</div>}
    </>
  );
}

export function ThreadTools({ c }: { c: ThreadContextView }) {
  const name = c.runner.name;
  // The ones it has called, or that need something from you, come first; the rest fold away.
  const [first, others] = splitServers(c.session);
  const needsAttention = (server: McpInSession) => server.state === 'needs-sign-in' || server.state === 'failed';
  const ordered = [...first.filter(needsAttention), ...first.filter(server => !needsAttention(server)), ...others];
  const limit = Math.min(5, first.length || 5);
  const shown = ordered.slice(0, limit);
  const rest = ordered.slice(limit);
  const server = (m: McpInSession) => (
    <li key={m.server}>
      <span className="name" title={m.label ? m.server : undefined}>{serverName(m)}</span>
      <span className={needsAttention(m) ? 'warn-text' : 'muted'}>{serverNote(m)}</span>
    </li>
  );
  return (
    <dl className="thread-meta-list">
      {c.runner.permissions && (
        <>
          <dt>Allowed without asking</dt>
          <dd>{c.runner.permissions}</dd>
        </>
      )}
      <dt>MCP servers</dt>
      <dd>
        {c.session.length ? (
          <>
            <ul className="context-servers">{shown.map(server)}</ul>
            {rest.length > 0 && (
              <details className="context-more">
                <summary>
                  {rest.length} more servers
                </summary>
                <ul className="context-servers">{rest.map(server)}</ul>
              </details>
            )}
          </>
        ) : (
          <span className="muted">{c.runner.tool === 'cursor' ? 'Cursor’s chats are not read for tool calls.' : 'None seen in the part that was read.'}</span>
        )}
        {!!c.builtinCalls && <div className="muted">Built-in tools called {c.builtinCalls}×.</div>}
      </dd>
      {!!c.configured?.length && (
        <>
          <dt>Set up in {name}</dt>
          <dd>
            <details className="context-more">
              <summary>{c.configured.length} configured {c.configured.length === 1 ? 'server' : 'servers'}</summary>
              <div>{c.configured.join(', ')}</div>
              {c.configuredFrom && <div className="muted">From {c.configuredFrom}. Names only.</div>}
            </details>
          </dd>
        </>
      )}
      <dt>Nethos</dt>
      <dd>
        {c.nethos.calls
          ? `${c.nethos.calls} tool call${c.nethos.calls === 1 ? '' : 's'}${c.nethos.seenAt ? ` · Last used ${since(c.nethos.seenAt)}` : ''}`
          : 'No calls recorded for this thread.'}
      </dd>
      {(c.direct.length > 0 || c.throughAgent.length > 0) && (
        <>
          <dt>Nethos reads for this project</dt>
          <dd>
            {c.direct.length > 0 && <div>{c.direct.join(', ')}</div>}
            {c.throughAgent.length > 0 && <div>{c.throughAgent.join(', ')} via Claude Code</div>}
          </dd>
        </>
      )}
    </dl>
  );
}
