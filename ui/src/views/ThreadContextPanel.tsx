// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { api, type McpInSession, type ThreadContextView } from '../api';
import { since } from '../format';
import { contextLine, meterTone, runsIn, serverName, serverNote, splitServers, tokens, usable, windowNote } from '../threadContext';
import './thread-context.css';

/** Read a thread's context when its drawer opens, and again when the thread moves on. A failure leaves the panel out. */
export function useThreadContext(id: string, stamp: unknown): ThreadContextView | undefined {
  const [c, setC] = useState<{ id: string; view: ThreadContextView }>();
  useEffect(() => {
    let live = true;
    api.threadContext(id).then((view) => live && setC({ id, view }), () => live && setC(undefined));
    return () => {
      live = false;
    };
  }, [id, stamp]);
  return c?.id === id ? c.view : undefined;
}

function Bar({ percent, wide }: { percent: number; wide?: boolean }) {
  const tone = meterTone(percent);
  return (
    <span className={`context-bar ${tone}`} role="img" aria-label={`Context ${Math.round(percent)}% full`} style={wide ? undefined : {}}>
      <span style={{ width: `${Math.max(1, Math.min(100, percent))}%` }} />
    </span>
  );
}

/** One line under the thread's title: how full its context is, what it runs in, how many MCP servers it has. */
export function ContextStrip({ c }: { c: ThreadContextView }) {
  const line = contextLine(c);
  const servers = usable(c.session).length;
  const tone = meterTone(c.percent);
  return (
    <div className="context-strip" title="Read from the tool’s own files. Open “Context and tools” below for the detail.">
      {c.percent !== undefined && <Bar percent={c.percent} />}
      <span>
        Context <span className="num">{line ?? 'not recorded'}</span>
        {tone !== 'ok' && <span className={`tag ${tone === 'risk' ? 'risk' : 'warn'}`} style={{ marginLeft: 6 }}>{tone === 'risk' ? 'nearly full' : 'filling up'}</span>}
      </span>
      <span className="sep">·</span>
      <span>{runsIn({ ...c.runner, version: undefined })}</span>
      {servers > 0 && (
        <>
          <span className="sep">·</span>
          <span>
            {servers} MCP server{servers === 1 ? '' : 's'}
          </span>
        </>
      )}
    </div>
  );
}

/** The body of the "Context and tools" section. */
export function ContextDetails({ c }: { c: ThreadContextView }) {
  const line = contextLine(c);
  const note = windowNote(c);
  const name = c.runner.name;
  // The ones it has called, or that need something from you, come first; the rest fold away.
  const [first, others] = splitServers(c.session);
  const shown = first.length ? first : others.slice(0, 5);
  const rest = first.length ? others : others.slice(5);
  const server = (m: McpInSession) => (
    <li key={m.server}>
      <span className="name" title={m.label ? m.server : undefined}>{serverName(m)}</span>
      <span className="muted">{serverNote(m)}</span>
    </li>
  );
  return (
    <>
      <dl className="thread-meta-list">
        <dt>Context</dt>
        <dd>
          {c.percent !== undefined && (
            <div className="context-strip context-wide" style={{ marginTop: 0, marginBottom: 3 }}>
              <Bar percent={c.percent} wide />
            </div>
          )}
          {line ? `${line}${c.at ? ` · as of ${since(c.at)}` : ''}` : `${name} has not recorded how full this thread’s context is.`}
          {note && <div className="muted">{note}</div>}
        </dd>
        {c.lastOutput !== undefined && (
          <>
            <dt>Last reply</dt>
            <dd>{tokens(c.lastOutput)} tokens</dd>
          </>
        )}
        {c.sessionTokens !== undefined && (
          <>
            <dt>Whole session</dt>
            <dd>{tokens(c.sessionTokens)} tokens spent</dd>
          </>
        )}
        {!!c.compactions && (
          <>
            <dt>Summarised</dt>
            <dd>
              {c.compactions} time{c.compactions === 1 ? '' : 's'}, to make room
            </dd>
          </>
        )}
        <dt>Runs in</dt>
        <dd>{runsIn(c.runner)}</dd>
        {c.runner.model && (
          <>
            <dt>Model</dt>
            <dd>
              {c.runner.model}
              {c.runner.effort ? ` · ${c.runner.effort}` : ''}
            </dd>
          </>
        )}
        {c.runner.permissions && (
          <>
            <dt>May do unasked</dt>
            <dd>{c.runner.permissions}</dd>
          </>
        )}
        <dt>MCP servers in this thread</dt>
        <dd>
          {c.session.length ? (
            <>
              <ul className="context-servers">{shown.map(server)}</ul>
              {rest.length > 0 && (
                <details className="context-more">
                  <summary>
                    {rest.length} more it has tools from and has not called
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
              <div className="context-chips">
                {c.configured.map((n) => (
                  <span key={n} className="tag">
                    {n}
                  </span>
                ))}
              </div>
              {c.configuredFrom && <div className="muted">From {c.configuredFrom}. Names only.</div>}
            </dd>
          </>
        )}
        <dt>Nethos’s tool server</dt>
        <dd>
          {c.nethos.calls
            ? `This thread checks in: ${c.nethos.calls} call${c.nethos.calls === 1 ? '' : 's'}${c.nethos.seenAt ? `, the last ${since(c.nethos.seenAt)}` : ''}.`
            : 'This thread has not called Nethos. Connect its agent under Connected tools.'}
        </dd>
        {(c.direct.length > 0 || c.throughAgent.length > 0) && (
          <>
            <dt>Nethos reads for this project</dt>
            <dd>
              {c.direct.length > 0 && <div>Directly: {c.direct.join(', ')}</div>}
              {c.throughAgent.length > 0 && <div>Through Claude Code: {c.throughAgent.join(', ')}</div>}
            </dd>
          </>
        )}
      </dl>
      <div className="context-foot">Read from {c.coverage}. Nothing here is asked of a model.</div>
    </>
  );
}
