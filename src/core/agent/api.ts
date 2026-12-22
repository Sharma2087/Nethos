// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { PROFILE } from '../profile';
import { productEnv } from '../product-env';
import Anthropic from '@anthropic-ai/sdk';
import type { AgentEvent, AgentProvider, ToolHost } from './types';
import { claudeContent } from './image-content';
import { loadSettings } from '../settings';
import { run } from '../util';

const KEYCHAIN = { service: PROFILE.service, account: 'anthropic-api-key' };

/** API key from the environment, else the macOS Keychain entry Nethos saved. */
export async function readApiKey(): Promise<string | undefined> {
  if (productEnv('NO_SECRETS') === '1') return undefined;
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  const res = await run('security', ['find-generic-password', '-s', KEYCHAIN.service, '-a', KEYCHAIN.account, '-w'], { timeoutMs: 5000 });
  return res.code === 0 ? res.stdout.trim() || undefined : undefined;
}

export async function saveApiKey(key: string): Promise<boolean> {
  if (productEnv('NO_SECRETS') === '1') return false;
  if (!key) {
    await run('security', ['delete-generic-password', '-s', KEYCHAIN.service, '-a', KEYCHAIN.account], { timeoutMs: 5000 });
    return true;
  }
  const res = await run('security', ['add-generic-password', '-U', '-s', KEYCHAIN.service, '-a', KEYCHAIN.account, '-w', key], { timeoutMs: 5000 });
  return res.code === 0;
}

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'branch_detail',
    description:
      'Commits on a branch that are not on the base branch, the diff size, every checkout of it with uncommitted files, and its sessions. Use when the digest is not enough to say what a branch contains.',
    eager_input_streaming: true,
    input_schema: { type: 'object', properties: { branch: { type: 'string', description: 'Exact branch name from the digest' } }, required: ['branch'] },
  },
  {
    name: 'session_excerpt',
    description: 'The latest messages of one Claude, Codex or Cursor session, to see what it was actually doing. Pass the id shown in the digest (e.g. "claude:…").',
    eager_input_streaming: true,
    input_schema: { type: 'object', properties: { session_id: { type: 'string' } }, required: ['session_id'] },
  },
  {
    name: 'search_sessions',
    description: 'Find sessions in this project whose title or prompts mention a word or phrase.',
    eager_input_streaming: true,
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
];

function stringArg(input: unknown, key: string): string | undefined {
  const v = (input as Record<string, unknown> | null)?.[key];
  return typeof v === 'string' && v.trim() ? v : undefined;
}

/** Single-project requests retain their original schemas; scope is only offered by an across host. */
export function apiTools(host: ToolHost): Anthropic.Beta.BetaTool[] {
  if (!host.projectDigest) return TOOLS;
  const project = { type: 'string', description: "The project's name or id, as the digest writes it. Required when the selected scope has more than one project." };
  return [
    ...TOOLS.map((tool) => ({ ...tool, input_schema: { ...tool.input_schema, properties: { ...(tool.input_schema.properties as Record<string, unknown>), project } } })),
    { name: 'project_digest', description: 'The detailed digest of one project inside the selected scope.', eager_input_streaming: true, input_schema: { type: 'object', properties: { project }, required: ['project'] } },
  ];
}

/** Dispatch is kept separate from the remote API so scope forwarding is testable without a key. */
export async function runApiTool(host: ToolHost, name: string, input: unknown, emit: (e: AgentEvent) => void): Promise<string> {
  const project = stringArg(input, 'project');
  if (name === 'branch_detail') {
    const branch = stringArg(input, 'branch');
    if (!branch) throw new Error('branch is required');
    emit({ type: 'status', text: `Looking at ${project ? `${project} · ` : ''}${branch}` });
    return host.branchDetail(branch, project);
  }
  if (name === 'session_excerpt') {
    const id = stringArg(input, 'session_id');
    if (!id) throw new Error('session_id is required');
    emit({ type: 'status', text: `Reading ${project ? `${project} · ` : ''}session ${id.slice(0, 20)}` });
    return host.sessionExcerpt(id, project);
  }
  if (name === 'search_sessions') {
    const query = stringArg(input, 'query');
    if (!query) throw new Error('query is required');
    emit({ type: 'status', text: `Searching ${project ? `${project} · ` : ''}for “${query}”` });
    return host.searchSessions(query, project);
  }
  if (name === 'project_digest' && host.projectDigest) {
    if (!project) throw new Error('project is required');
    emit({ type: 'status', text: `Reading ${project} · project digest` });
    return host.projectDigest(project);
  }
  throw new Error(`Unknown tool ${name}`);
}

export const anthropicApiProvider: AgentProvider = {
  id: 'anthropic-api',
  label: 'Anthropic API (key)',
  description: 'Calls the Claude API with a key from ANTHROPIC_API_KEY or the Keychain. Uses the digest plus three read-only lookups.',
  supportsThreadAsk: true,
  supportsImages: true,

  async available() {
    return (await readApiKey()) ? { ok: true, detail: 'API key found' } : { ok: false, detail: 'No API key. Add one in Settings or set ANTHROPIC_API_KEY.' };
  },

  async ask(input, emit, signal, host) {
    const apiKey = await readApiKey();
    if (!apiKey) return emit({ type: 'error', message: 'No Anthropic API key configured' });
    const settings = loadSettings().agent;
    const client = new Anthropic({ apiKey });

    // The digest sits in the cached system prefix, so follow-up questions re-read it cheaply.
    const system: Anthropic.Beta.BetaTextBlockParam[] = [
      { type: 'text', text: input.system },
      { type: 'text', text: input.context, cache_control: { type: 'ephemeral' } },
    ];
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      ...input.history.map((h): Anthropic.Beta.BetaMessageParam => ({ role: h.role, content: h.text })),
      { role: 'user', content: claudeContent(input.question, input.images) },
    ];

    let inputTokens = 0;
    let outputTokens = 0;
    for (let turn = 0; turn < 8; turn++) {
      if (signal.aborted) return;
      const stream = client.beta.messages.stream(
        {
          model: input.model || settings.anthropicModel || 'claude-opus-5-5',
          max_tokens: 16000,
          // The API takes three levels; a pick outside them (xhigh, max) keeps the level set for the API.
          output_config: { effort: input.effort === 'low' || input.effort === 'medium' || input.effort === 'high' ? input.effort : settings.anthropicEffort },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system,
          ...(input.quick || input.transcriptOnly ? {} : { tools: apiTools(host) }),
          messages,
        },
        { signal },
      );
      stream.on('text', (delta) => emit({ type: 'text', text: delta }));

      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await stream.finalMessage();
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof Anthropic.AuthenticationError) return emit({ type: 'error', message: 'The API key was rejected.' });
        if (err instanceof Anthropic.RateLimitError) return emit({ type: 'error', message: 'Rate limited by the API. Try again shortly.' });
        if (err instanceof Anthropic.APIError) return emit({ type: 'error', message: `API error ${err.status}: ${err.message}` });
        return emit({ type: 'error', message: String((err as Error).message ?? err) });
      }
      inputTokens += (message.usage.input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
      outputTokens += message.usage.output_tokens ?? 0;
      input.reportUsage?.(message.model,{inputTokens,outputTokens});

      if (message.stop_reason === 'refusal') return emit({ type: 'error', message: 'The model declined to answer this question.' });
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content });
        continue;
      }
      const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      if (message.stop_reason !== 'tool_use' || uses.length === 0) break;

      messages.push({ role: 'assistant', content: message.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = await Promise.all(
        uses.map(async (u): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          try {
            const out = await runApiTool(host, u.name, u.input, emit);
            return { type: 'tool_result', tool_use_id: u.id, content: out || '(nothing found)' };
          } catch (e) {
            return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: String((e as Error).message ?? e) };
          }
        }),
      );
      messages.push({ role: 'user', content: results });
      emit({ type: 'text', text: '\n\n' });
    }
    emit({ type: 'done', usage: { inputTokens, outputTokens } });
  },
};
