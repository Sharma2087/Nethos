// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { childEnv, claudeBinary } from '../agent/cli';
import { saveSecret } from '../keychain';
import { PROFILE } from '../profile';
import { DATA_DIR } from '../settings';
import { HOME, run } from '../util';
import type { McpServer, McpStatus } from './types';

/**
 * MCP servers you connect from Nethos are added to Claude Code itself, in local scope: private
 * to you, for this project's folder only, never in the repository. Nethos keeps no credentials
 * of its own here:
 * - Browser sign-in (OAuth): Claude Code signs in and keeps the tokens.
 * - A token: kept in the macOS Keychain. Claude Code's config holds only the path of a small
 *   script (`headersHelper`) that reads it from the Keychain each time Claude Code connects.
 * - A command on this Mac with a secret: the same script exports it and starts the command.
 * Nothing here is ever part of a prompt.
 */

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const HEADER = /^[A-Za-z0-9-]{1,40}$/;
const ENV = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;
/** Printable, no quotes or backslashes: safe inside the JSON the helper prints. */
const SECRET = /^[\x21\x23-\x5b\x5d-\x7e]{1,4000}$/;

const account = (slug: string, name: string) => `mcp:${slug.replace(/[^\w-]/g, '_')}:${name}`;
const helperPath = (slug: string, name: string) => path.join(DATA_DIR, 'mcp', slug.replace(/[^\w-]/g, '_'), `${name}.sh`);
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The script Claude Code runs. It holds no secret: it asks the Keychain each time. */
export function helperScript(s: McpServer, acct: string): string {
  const read = `/usr/bin/security find-generic-password -s ${PROFILE.service} -a ${shq(acct)} -w`;
  const head = `#!/bin/sh\n# Written by Nethos for the MCP server "${s.name}". Holds no secret; reads it from the macOS Keychain.\n`;
  if (s.transport === 'http') return `${head}t=$(${read}) || exit 1\nprintf '{"${s.header}":"${s.scheme ? `${s.scheme} ` : ''}%s"}' "$t"\n`;
  return `${head}${s.envVar}=$(${read}) || exit 1\nexport ${s.envVar}\nexec "$@"\n`;
}

/** What `claude mcp add-json` gets: no secret, ever. */
export function serverConfig(s: McpServer, helper?: string): Record<string, unknown> {
  if (s.transport === 'http')
    return {
      type: 'http',
      url: s.url,
      ...(s.auth === 'token' && helper ? { headersHelper: shq(helper) } : {}),
      ...(s.auth === 'oauth' && s.clientId ? { oauth: { clientId: s.clientId, ...(s.callbackPort ? { callbackPort: s.callbackPort } : {}) } } : {}),
    };
  return helper ? { type: 'stdio', command: helper, args: [s.command, ...(s.args ?? [])] } : { type: 'stdio', command: s.command, args: s.args ?? [] };
}

/** Checks and normalizes what the form sent. */
export function cleanServer(raw: Partial<McpServer>, hasSecret: boolean): McpServer {
  const name = String(raw.name ?? '').trim();
  if (!NAME.test(name)) throw new Error('Name: letters, digits, - and _ only, up to 40.');
  if (raw.transport === 'stdio') {
    const command = String(raw.command ?? '').trim();
    if (!command) throw new Error('Give the command that starts the server.');
    const args = (raw.args ?? []).map(String).filter(Boolean).slice(0, 30);
    const envVar = raw.envVar ? String(raw.envVar).trim() : '';
    if (envVar && !ENV.test(envVar)) throw new Error('The variable name: letters, digits and _ only.');
    if (hasSecret && !envVar) throw new Error('Name the environment variable the secret goes in.');
    return { name, transport: 'stdio', command, args, auth: envVar ? 'token' : 'none', envVar: envVar || undefined, addedAt: Date.now() };
  }
  let url: URL;
  try {
    url = new URL(String(raw.url ?? '').trim());
  } catch {
    throw new Error('Give the server’s address, like https://mcp.example.com/mcp.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The address must start with https://.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const auth = raw.auth === 'token' || raw.auth === 'none' ? raw.auth : 'oauth';
  if (auth === 'token' && url.protocol !== 'https:' && !local) throw new Error('A token only goes over https.');
  const header = String(raw.header || 'Authorization').trim();
  if (auth === 'token' && !HEADER.test(header)) throw new Error('Header name: letters, digits and - only.');
  const clientId = auth === 'oauth' && raw.clientId ? String(raw.clientId).trim() : '';
  if (clientId && !/^[\w.-]{1,100}$/.test(clientId)) throw new Error('That client id doesn’t look right.');
  const port = clientId && raw.callbackPort ? Number(raw.callbackPort) : 0;
  if (port && !(Number.isInteger(port) && port >= 1024 && port <= 65535)) throw new Error('Callback port: a number from 1024 to 65535.');
  return {
    name,
    transport: 'http',
    url: url.toString(),
    auth,
    header: auth === 'token' ? header : undefined,
    scheme: auth === 'token' ? (raw.scheme === '' ? '' : 'Bearer') : undefined,
    clientId: clientId || undefined,
    callbackPort: port || undefined,
    addedAt: Date.now(),
  };
}

function bin(): string {
  const b = claudeBinary();
  if (!b) throw new Error('Claude Code CLI not found. Set its path in Settings.');
  return b;
}

const claudeMcp = (root: string, args: string[], timeoutMs = 60_000) => {
  const b = bin();
  return run(b, ['mcp', ...args], { cwd: root, env: childEnv(b), timeoutMs });
};

/** Claude Code only runs a headersHelper in a folder you have trusted (opened Claude Code in once). */
export function trusted(root: string): boolean {
  const file = process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(HOME, '.claude.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8')).projects?.[root]?.hasTrustDialogAccepted === true;
  } catch {
    return false;
  }
}

/** Adds the server to Claude Code for this folder, the secret to the Keychain, and the helper beside Nethos's data. */
/** local: this project's folder only. user: every project (servers added from Everywhere). */
export type Scope = 'local' | 'user';

export async function addServer(root: string, slug: string, raw: Partial<McpServer>, secret: string, replacing?: McpServer, scope: Scope = 'local'): Promise<McpServer> {
  const s = cleanServer(raw, !!secret);
  const needsSecret = s.auth === 'token';
  if (secret && !SECRET.test(secret)) throw new Error('That token has characters a header can’t carry (quotes, backslashes or spaces).');
  // Editing may keep the saved secret, but only under the same name and when it already had one.
  const keeps = replacing && replacing.auth === 'token' && replacing.name === s.name;
  if (needsSecret && !secret && !keeps) throw new Error(s.transport === 'http' ? 'Paste the token.' : 'Paste the secret.');
  const acct = account(slug, s.name);
  const helper = helperPath(slug, s.name);
  if (secret && !(await saveSecret(acct, secret))) throw new Error('Couldn’t save to the Keychain.');
  if (needsSecret) {
    mkdirSync(path.dirname(helper), { recursive: true, mode: 0o700 });
    writeFileSync(helper, helperScript(s, acct), { mode: 0o700 });
    chmodSync(helper, 0o700);
  }
  if (replacing) await claudeMcp(root, ['remove', '--scope', scope, replacing.name]);
  const res = await claudeMcp(root, ['add-json', '--scope', scope, s.name, JSON.stringify(serverConfig(s, needsSecret ? helper : undefined))]);
  if (res.code !== 0) {
    if (secret && !replacing) await saveSecret(acct, '');
    throw new Error((res.stderr || res.stdout).trim().slice(0, 300) || 'Claude Code didn’t add it.');
  }
  // A renamed server leaves nothing behind under its old name.
  if (replacing && replacing.name !== s.name) await forget(slug, replacing.name);
  return s;
}

async function forget(slug: string, name: string): Promise<void> {
  await saveSecret(account(slug, name), '');
  rmSync(helperPath(slug, name), { force: true });
}

/** Only servers Nethos added are ever removed. */
export async function removeServer(root: string, slug: string, s: McpServer, scope: Scope = 'local'): Promise<void> {
  await claudeMcp(root, ['remove', '--scope', scope, s.name]);
  await forget(slug, s.name);
}

/** Asks Claude Code to connect, the same way a check will. */
export async function testServer(root: string, name: string): Promise<McpStatus> {
  const res = await claudeMcp(root, ['get', name], 45_000);
  const out = `${res.stdout}\n${res.stderr}`;
  const status = out.match(/Status:\s*(.+)/)?.[1]?.trim() ?? '';
  const issue = out.match(/Issue:\s*(.+)/)?.[1]?.trim();
  const state: McpStatus['state'] = /connected/i.test(status) && !/fail/i.test(status) ? 'connected' : /auth/i.test(status + (issue ?? '')) ? 'needs-sign-in' : /pending/i.test(status) ? 'pending' : 'failed';
  return { state, detail: issue ?? (state === 'failed' ? (status || out.trim().split('\n').pop() || 'No answer').slice(0, 200) : undefined), checkedAt: Date.now() };
}

/** Browser sign-in: Claude Code opens the page and keeps the tokens. Resolves when it finishes. */
export async function signIn(root: string, name: string): Promise<void> {
  const res = await claudeMcp(root, ['login', name], 5 * 60_000);
  if (res.code !== 0) throw new Error((res.stderr || res.stdout).trim().slice(0, 300) || 'Sign-in didn’t finish.');
}

export const helperExists = (slug: string, name: string) => existsSync(helperPath(slug, name));
