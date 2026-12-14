// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import { childEnv, claudeBinary } from '../agent/cli';
import { recordedClient } from '../sources/recorded-client';
import type { Session } from '../types';
import { run } from '../util';

export interface ThreadDestination {
  kind: 'chat' | 'app' | 'checkout' | 'terminal';
  key: string;
  label: string;
}
interface Route {
  destination: ThreadDestination;
  request: () => Promise<string>;
}

function isFolder(folder: string): boolean {
  try { return path.isAbsolute(folder) && statSync(folder).isDirectory(); }
  catch { return false; }
}
const local = { run, claudeBinary, isFolder };

/** Resolve again at click time. Keys bind the displayed action to this project, chat and folder. */
function routes(s: Session, host: typeof local): Route[] {
  const folder = s.worktreePath ?? s.cwd;
  const desktop = recordedClient(s.tool, s.tool === 'claude' ? s.meta?.entrypoint : s.meta?.originator, s.meta?.desktopRecord);
  const result: Route[] = [];
  function add(kind: ThreadDestination['kind'], label: string, command: string, args: string[], receipt: string, cli = false) {
    const key = createHash('sha256').update(JSON.stringify([s.id, s.projectId, s.nativeId, folder, kind, command, args])).digest('hex');
    result.push({ destination: { kind, key, label }, request: async () => {
      const r = await host.run(command, args, cli ? { cwd: folder, env: childEnv(command), timeoutMs: 15_000 } : {});
      if (r.code !== 0) throw new Error(r.stderr.trim() || 'The destination could not be opened.');
      if (cli && !(r.stdout + '\n' + r.stderr).includes('Opening session ' + s.nativeId + ' in Claude Desktop'))
        throw new Error('Claude did not confirm a request for this chat. Check its existing window.');
      return receipt;
    }});
  }
  const nativeId = typeof s.nativeId === 'string' && /^[a-z\d][\w-]{7,79}$/i.test(s.nativeId);
  const main = s.kind === 'main' && nativeId && s.id === s.tool + ':' + s.nativeId;
  const terminal = desktop === 'terminal';
  const available = !!folder && host.isFolder(folder);
  if (s.tool === 'codex' && main && (desktop === 'desktop app' || terminal)) {
    add('chat', 'Open this chat in Codex', 'open', ['-b', 'com.openai.codex', 'codex://threads/' + s.nativeId], 'Requested this chat in Codex.');
  }
  if (s.tool === 'claude' && main && available && !s.live && !s.busy && (desktop === 'desktop app' || terminal)) {
    const bin = host.claudeBinary();
    if (bin) add('chat', 'Open this chat in Claude', bin, ['--desktop', '--resume', s.nativeId], 'Requested this chat in Claude.', true);
  }
  if (s.tool === 'cursor' && available)
    add('checkout', 'Open checkout in Cursor', 'open', ['-a', 'Cursor', folder], 'Requested this checkout in Cursor. Choose the conversation there.');
  else if (desktop === 'desktop app' && (s.tool === 'claude' || s.tool === 'codex')) {
    const name = s.tool === 'claude' ? 'Claude' : 'Codex';
    add('app', 'Open ' + name, 'open', ['-b', s.tool === 'claude' ? 'com.anthropic.claudefordesktop' : 'com.openai.codex'], 'Requested ' + name + '. Choose the conversation there.');
  } else if (available && s.tool !== 'cursor')
    add('terminal', 'Open checkout in Terminal', 'open', ['-a', 'Terminal', folder], 'Requested Terminal at the checkout. Use the session in its original terminal to reply.');
  return result;
}

export function threadDestinations(s: Session, host = local): ThreadDestination[] {
  return routes(s, host).map(route => route.destination);
}

export async function requestDestination(s: Session, key: unknown, host = local) {
  const route = routes(s, host).find(r => r.destination.key === key);
  if (!route) throw new Error('The destination changed. Check the current options and try again.');
  return { kind: route.destination.kind, message: await route.request() };
}
