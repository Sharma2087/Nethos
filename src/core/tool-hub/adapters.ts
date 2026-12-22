// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { Client, StreamableHTTPClientTransport, type Tool } from '@modelcontextprotocol/client';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { productEnv } from '../product-env';
import { checkWithClaude, findTools, looksReadOnly } from '../follow/claude';
import { countTaskPages } from '../widget-sources/pages';
import { callWidgetTool, discoverWidgetTools, readWidgetTaskCounts } from '../widget-sources/providers';
import { CodexSourceError } from '../widget-sources/provider-rpc';
import {
  canonical,
  object,
  supportedWidgetInput,
  validateWidgetArguments,
} from '../widget-sources/provider-schema';
import { nativeServices } from './native';
import { HubError, type Adapter, type Choice, type Connection } from './types';

const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
export function destination(input: unknown) {
  const fail = new HubError(
    'Enter a trusted HTTPS server address without credentials, query parameters or fragments.',
  );
  if (typeof input !== 'string' || input.length > 512) throw fail;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw fail;
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    isIP(url.hostname) ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
    /\.(?:localhost|local|internal)$/.test(url.hostname)
  )
    throw fail;
  return url.href;
}

const eligible = (name: string) =>
  /^[a-zA-Z0-9_.-]{1,160}$/.test(name) &&
  looksReadOnly(name.replace(/\.|__+/g, '_')) &&
  !/credential|password|private[_-]?key|secret|access[_-]?token/i.test(name);
export function mcpChoice(endpoint: string, tool: Tool): Choice | undefined {
  if (
    !eligible(tool.name) ||
    tool.annotations?.readOnlyHint !== true ||
    tool.annotations.destructiveHint === true ||
    !supportedWidgetInput(tool.inputSchema)
  )
    return;
  return {
    server: new URL(endpoint).host,
    name: tool.name,
    description: tool.description?.slice(0, 300) ?? '',
    schema: tool.inputSchema,
    fingerprint: hash([
      endpoint,
      tool.name,
      tool.inputSchema,
      tool.outputSchema,
      tool.annotations,
      tool.description,
    ]),
  };
}

// Every refresh repeats discovery on the very transport used for the call.
export async function withMcp<T>(
  endpoint: string,
  secret: string,
  signal: AbortSignal,
  use: (choices: Choice[], call: (tool: Choice, args: Record<string, unknown>) => Promise<unknown>) => Promise<T>,
  http: typeof fetch = fetch,
) {
  const address = destination(endpoint);
  const client = new Client({ name: 'Nethos', version: '0.1.0' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(address), {
    requestInit: { headers: secret ? { Authorization: 'Bearer ' + secret } : {}, redirect: 'error' },
    fetch: async (resource, init) => {
      if (new URL(resource instanceof Request ? resource.url : resource).href !== address)
        throw new HubError('The MCP address changed.');
      const response = await http(resource, {
        ...init,
        credentials: 'omit',
        redirect: 'error',
        signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      });
      if (!response.body) return response;
      let total = 0;
      const stream = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, out) {
            total += chunk.byteLength;
            if (total > 2 * 1024 * 1024) throw new HubError('The MCP response was too large.');
            out.enqueue(chunk);
          },
        }),
      );
      return new Response(stream, { status: response.status, headers: response.headers });
    },
  });
  const options = { signal, timeout: 18000 };
  try {
    await client.connect(transport, options);
    const choices: Choice[] = [],
      names = new Set<string>();
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const page = await client.listTools(cursor ? { cursor } : {}, options);
      for (const tool of page.tools) {
        if (names.has(tool.name) || names.size >= 1000)
          throw new HubError(
            'Review this server’s tool catalog. Names must be unique and the catalog limited to 1,000 tools.',
          );
        names.add(tool.name);
        const choice = mcpChoice(address, tool);
        if (choice) choices.push(choice);
      }
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    if (cursor) throw new HubError('This server returned an incomplete catalog.');
    return await use(choices, async (tool, args) => {
      validateWidgetArguments(args, tool.schema);
      const result = await client.callTool({ name: tool.name, arguments: args }, options);
      if (result.isError) throw new HubError('The MCP read failed. Check its filters and permissions.');
      if (result.structuredContent) return result.structuredContent;
      const part = result.content.length === 1 ? result.content[0] : undefined;
      if (part?.type === 'text') {
        try {
          return JSON.parse(part.text);
        } catch {
          throw new HubError('This tool returned text. Choose a tool that returns structured rows.');
        }
      }
      throw new HubError('Choose a tool that returns structured rows.');
    });
  } finally {
    if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}

function paired(choices: Choice[], c: Connection) {
  const selected = choices.find((t) => t.fingerprint === c.fingerprint && t.name === c.tool);
  if (!selected) throw new HubError('This MCP tool changed. Review its new definition before reconnecting.');
  return selected;
}

const direct = nativeServices();
function enabled() {
  if (productEnv('NO_SECRETS') === '1')
    throw new HubError('Live connections are turned off in this scratch workspace.');
}
export const adapters: Adapter = {
  async activity(_scope, c, secret, signal, since) {
    enabled();
    return direct.activity(c, secret, signal, since);
  },
  async discover(scope, draft, signal) {
    enabled();
    const provider = draft.provider;
    if (provider === 'gmail' || provider === 'linear') return direct.discover(draft, signal);
    if (provider === 'mcp') {
      const endpoint = destination(draft.endpoint),
        secret = draft.secret ?? '';
      if (typeof secret !== 'string' || secret.length > 4096 || /[\r\n]/.test(secret))
        throw new HubError('Enter a valid bearer token.');
      return withMcp(endpoint, secret, signal, async (choices) => ({
        provider,
        endpoint,
        choices,
        credential: secret || undefined,
      }));
    }
    if (provider === 'codex') {
      const inventory = await discoverWidgetTools('codex', scope.root, signal).catch(error => {
        // Only protocol errors with deliberately public messages cross into setup.
        // Raw CLI diagnostics can contain credentials and remain private.
        if (error instanceof CodexSourceError) throw new HubError(error.message);
        throw error;
      });
      const choices = inventory.tools
        .filter(t => t.callable && eligible(t.tool))
        .map(t => ({ server:t.server, name:t.tool, description:t.description, fingerprint:t.fingerprint, schema:t.inputSchema }));
      if (!choices.length && inventory.message) throw new HubError(inventory.message);
      return {
        provider,
        choices,
      };
    }
    const found = await findTools(scope.root, undefined, signal);
    const choices: Choice[] = [];
    for (const tool of found) {
      if (
        !tool.readOnly ||
        !/^mcp__[\w-]+__[\w-]+$/.test(tool.name) ||
        !eligible(tool.name.split('__').slice(2).join('_'))
      )
        continue;
      if (choices.some((c) => c.name === tool.name)) continue;
      choices.push({
        server: tool.server,
        name: tool.name,
        description:
          'Claude Code checks this source for conversations or issues needing attention in the last 7 days.',
        fingerprint: hash(['claude', tool.name]),
        schema: {
          type: 'object',
          properties: { watch: { type: 'string', minLength: 3, maxLength: 400 } },
          required: ['watch'],
          additionalProperties: false,
        },
      });
    }
    return { provider, choices };
  },
  async count(scope, c, secret, signal, binding) {
    enabled();
    if (c.provider === 'codex') {
      return readWidgetTaskCounts(
        {
          ...binding,
          tool: { provider: 'codex', server: c.server, tool: c.tool, fingerprint: c.fingerprint },
          args: c.args,
        },
        scope.root,
        signal,
      );
    }
    if (c.provider === 'mcp') {
      return withMcp(c.endpoint!, secret, signal, async (choices, call) => {
        const selected = paired(choices, c);
        return countTaskPages({ ...binding, args: c.args }, selected.schema, async (args) => call(selected, args));
      });
    }
    throw new HubError('This provider does not support reading pages.');
  },
  async read(scope, c, secret, signal, preview) {
    enabled();
    if (c.provider === 'gmail' || c.provider === 'linear') return direct.read(c, secret, signal, preview);
    if (c.provider === 'codex')
      return callWidgetTool(
        { provider: 'codex', server: c.server, tool: c.tool, fingerprint: c.fingerprint },
        c.args,
        scope.root,
        signal,
      );
    if (c.provider === 'mcp')
      return withMcp(c.endpoint!, secret, signal, async (choices, call) => {
        return call(paired(choices, c), c.args);
      });
    if (
      c.provider !== 'claude' ||
      !/^mcp__[\w-]+__[\w-]+$/.test(c.tool) ||
      hash(['claude', c.tool]) !== c.fingerprint ||
      !looksReadOnly(c.tool)
    )
      throw new HubError('Recheck this Claude Code tool.');
    const items = await checkWithClaude(
      scope.root,
      'Selected connection',
      {
        id: c.id,
        label: c.label,
        tools: [c.tool],
        kind: 'claude',
        enabled: true,
        everyMin: 30,
        lookbackDays: 7,
        watch: String(c.args.watch),
      },
      Date.now() - 7 * 86400000,
      [],
      undefined,
      undefined,
      signal,
    );
    return {
      items: items.map((item) => ({
        id: item.id,
        project: c.label,
        status: item.kind,
        ...(preview ? { title: item.title, from: item.from } : {}),
      })),
    };
  },
};
