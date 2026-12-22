// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { claudeBinary } from '../agent/cli';
import { claudeReport, modelUsage } from '../agent/usage';
import type { ModelReport } from '../agent/types';
import { run } from '../util';
import { CHECK_OPTIONS, CHECK_QUESTION, type CheckView } from './codex-check';
import { newCheckView, transitionCheck, type CheckRecording } from './check-receipts';
import { cursorLoopBinary, inspectLoopProvider } from './providers';

type Provider = 'claude' | 'cursor';
type Frame = Record<string, any>;
type RequestId = string | number;
const validId = (id: unknown): id is RequestId => (typeof id === 'string' && id.length > 0 && id.length < 500) || Number.isSafeInteger(id);
const challenge =
  'Use your structured multiple-choice question tool exactly once. Ask "' +
  CHECK_QUESTION +
  '" and offer exactly Legacy and New in that order. After the user answers, report the selected option and finish.';

export interface LoopProviderCheckHandle {
  readonly run: string;
  readonly view: CheckView;
  answer(run: string, request: string, answer: string): void;
  close(reason: string, stopped?: boolean): void;
}

/** One new process, one scratch checkout, one session, one tool call, one supervised answer. */
export class ScratchProviderSession implements LoopProviderCheckHandle {
  get run() {
    return this.view.run;
  }
  private session = '';
  private terminal = false;
  private submitted = false;
  private resolved = false;
  private option = '';
  private request?: { key: string; id: RequestId; call: string; response: (choice: string) => Frame };
  private cursorStage: 'initialize' | 'new' | 'prompt' = 'initialize';
  private cursorCalls = new Set<string>();
  private closedCalls = new Set<string>();
  constructor(
    private provider: Provider,
    private cwd: string,
    readonly claudeSession: string,
    private send: (frame: Frame) => void,
    private record: (view: CheckView) => void,
    private finish: () => void,
    private delta: () => void = () => {},
    public view: CheckView = newCheckView('Connecting to the scratch provider'),
  ) {}
  private change(phase: CheckView['phase'], detail: string, request?: string, matched = false) {
    const next = transitionCheck(this.view, phase, detail, request, matched);
    try {
      this.record(next);
    } catch {
      this.view = {
        ...this.view,
        at: Date.now(),
        phase: this.submitted ? 'unconfirmed' : 'failed',
        detail: 'The scratch receipt could not be saved.',
        request: undefined,
      };
      if (!this.terminal) {
        this.terminal = true;
        this.finish();
      }
      return false;
    }
    this.view = next;
    return true;
  }
  start() {
    if (this.provider === 'claude')
      this.send({ type: 'user', parent_tool_use_id: null, session_id: this.claudeSession, message: { role: 'user', content: challenge } });
    else
      this.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: 'nethos-scratch', version: '1' },
        },
      });
  }
  close(reason: string, stopped = false) {
    if (this.terminal) return;
    this.terminal = true;
    try {
      this.change(this.submitted ? 'unconfirmed' : stopped ? 'stopped' : 'failed', reason);
    } finally {
      this.finish();
    }
  }
  private complete() {
    if (!this.submitted || !this.resolved) return this.close('Turn ended before a matching tool receipt was observed.');
    this.terminal = true;
    try {
      this.change('finished', 'The scratch turn finished after the question closed.');
    } finally {
      this.finish();
    }
  }
  private pending(id: unknown, call: unknown, text: unknown, options: unknown, response: (choice: string) => Frame) {
    if (
      !validId(id) ||
      typeof call !== 'string' ||
      !call ||
      this.closedCalls.has(call) ||
      this.request ||
      text !== CHECK_QUESTION ||
      !Array.isArray(options) ||
      options.length !== CHECK_OPTIONS.length ||
      !options.every((v, i) => v === CHECK_OPTIONS[i])
    ) {
      return this.close('The request did not match the single approved scratch question.');
    }
    this.request = { key: randomUUID(), id, call, response };
    this.change('question', CHECK_QUESTION, this.request.key);
  }
  answer(runId: string, key: string, choice: string) {
    const r = this.request;
    if (
      this.terminal ||
      !r ||
      this.resolved ||
      this.submitted ||
      this.view.phase !== 'question' ||
      runId !== this.run ||
      key !== r.key ||
      !CHECK_OPTIONS.includes(choice)
    )
      throw new Error('The scratch question is no longer available.');
    if (!this.change('submitted', 'Submitting the selected option')) throw new Error('The scratch receipt could not be saved.');
    this.submitted = true;
    this.option = choice;
    try {
      this.send(r.response(choice));
    } catch {
      this.close('Delivery unconfirmed after the scratch connection closed.');
    }
  }
  receive(frame: unknown) {
    if (this.terminal) return;
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return this.close('Malformed provider event.');
    if (this.provider === 'claude') this.claude(frame as Frame);
    else this.cursor(frame as Frame);
  }
  private claude(f: Frame) {
    if (f.session_id !== undefined && f.session_id !== this.claudeSession) return this.close('A different session reported activity.');
    if (f.type === 'system' && f.subtype === 'init') {
      if (
        this.session ||
        f.session_id !== this.claudeSession ||
        f.cwd !== this.cwd ||
        !Array.isArray(f.tools) ||
        f.tools.length !== 1 ||
        f.tools[0] !== 'AskUserQuestion'
      )
        return this.close('Claude did not confirm the isolated session and question-only tool list.');
      this.session = f.session_id;
      this.change('working', 'Claude started the scratch turn');
    } else if (f.type === 'control_request') {
      const r = f.request,
        input = r?.input,
        q = Array.isArray(input?.questions) && input.questions.length === 1 && input.questions[0];
      if (
        !this.session ||
        r?.subtype !== 'can_use_tool' ||
        r.tool_name !== 'AskUserQuestion' ||
        f.parent_tool_use_id ||
        r.parent_tool_use_id ||
        r.agent_id ||
        !q ||
        q.multiSelect !== false ||
        !Array.isArray(q.options) ||
        input.answers !== undefined
      )
        return this.close('Claude requested another tool, approval, or multiple answers.');
      this.pending(
        f.request_id,
        r.tool_use_id,
        q.question,
        q.options.map((o: Frame) => o?.label),
        (choice) => ({
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: f.request_id,
            response: { behavior: 'allow', updatedInput: { questions: input.questions, answers: { [q.question]: choice } } },
          },
        }),
      );
    } else if (f.type === 'control_cancel_request') {
      if (!this.request || f.request_id === this.request.id) this.close('Claude withdrew the question.');
    } else if (f.type === 'user' && this.session && f.session_id === this.session && !f.parent_tool_use_id && Array.isArray(f.message?.content)) {
      const results = f.message.content.filter((b: Frame) => b?.type === 'tool_result' && typeof b.tool_use_id === 'string');
      for (const b of results) this.closedCalls.add(b.tool_use_id);
      const matching = results.find((b: Frame) => b.tool_use_id === this.request?.call);
      if (!matching || this.resolved) return;
      // Claude's structured result is attached to the message, not to an individual content block.
      if (!this.submitted || results.length !== 1 || matching.is_error || f.tool_use_result?.answers?.[CHECK_QUESTION] !== this.option)
        return this.close('The question closed without a matching selected-option receipt.');
      this.resolved = true;
      this.change('resolved', 'Claude recorded the selected option. Waiting for its turn to finish.', undefined, true);
    } else if (f.type === 'assistant' && this.session && !f.parent_tool_use_id && Array.isArray(f.message?.content)) {
      this.append(
        f.message.content
          .filter((b: Frame) => b?.type === 'text' && typeof b.text === 'string')
          .map((b: Frame) => b.text)
          .join(''),
      );
    } else if (f.type === 'result') {
      if (!this.session || f.session_id !== this.session || f.is_error || f.subtype !== 'success')
        return this.close('Claude ended the scratch turn without success.');
      this.complete();
    }
  }
  private cursor(f: Frame) {
    if (f.jsonrpc !== '2.0' || f.error) return this.close('Cursor ACP could not complete the scratch request.');
    const p = f.params;
    if (p?.sessionId !== undefined && p.sessionId !== this.session) return this.close('A different Cursor session reported activity.');
    if (!f.method) {
      if (f.id === 1 && this.cursorStage === 'initialize' && f.result?.protocolVersion === 1) {
        this.cursorStage = 'new';
        this.send({ jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: this.cwd, mcpServers: [] } });
      } else if (
        f.id === 2 &&
        this.cursorStage === 'new' &&
        typeof f.result?.sessionId === 'string' &&
        f.result.sessionId &&
        f.result.modes?.currentModeId === 'ask'
      ) {
        this.session = f.result.sessionId;
        this.cursorStage = 'prompt';
        this.send({
          jsonrpc: '2.0',
          id: 3,
          method: 'session/prompt',
          params: { sessionId: this.session, prompt: [{ type: 'text', text: challenge }] },
        });
        this.change('working', 'Requested a turn in the new Cursor scratch session');
      } else if (f.id === 3 && this.cursorStage === 'prompt' && f.result?.stopReason === 'end_turn') this.complete();
      else this.close('Cursor did not confirm the expected scratch session, mode or turn.');
      return;
    }
    if (f.method === 'session/update' && this.session && p?.sessionId === this.session) {
      const u = p.update;
      if (u?.sessionUpdate === 'tool_call' && typeof u.toolCallId === 'string') this.cursorCalls.add(u.toolCallId);
      if (
        (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') &&
        typeof u.toolCallId === 'string' &&
        (u.status === 'completed' || u.status === 'failed')
      )
        this.closedCalls.add(u.toolCallId);
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') this.append(u.content.text);
      if (
        u?.sessionUpdate === 'tool_call_update' &&
        this.request &&
        u.toolCallId === this.request.call &&
        (u.status === 'completed' || u.status === 'failed')
      ) {
        if (!this.submitted || u.status !== 'completed') return this.close('The question closed before an answer could be verified.');
        if (this.resolved) return;
        this.resolved = true;
        this.change('resolved', 'Cursor closed the question. Waiting for the turn result.');
      }
    } else if (f.method === 'cursor/ask_question' && this.session) {
      const q = Array.isArray(p?.questions) && p.questions.length === 1 && p.questions[0];
      const options = q?.options;
      if (
        !this.cursorCalls.has(p?.toolCallId) ||
        this.closedCalls.has(p.toolCallId) ||
        typeof q?.id !== 'string' ||
        !q.id ||
        q.allowMultiple ||
        !Array.isArray(options) ||
        !options.every((o) => typeof o?.id === 'string' && o.id) ||
        new Set(options.map((o) => o.id)).size !== options.length
      )
        return this.close('Cursor did not bind a single-choice question to the owned scratch session.');
      this.pending(
        f.id,
        p.toolCallId,
        q.prompt,
        options.map((o) => o.label),
        (choice) => ({
          jsonrpc: '2.0',
          id: f.id,
          result: {
            outcome: { outcome: 'answered', answers: [{ questionId: q.id, selectedOptionIds: [options.find((o) => o.label === choice).id] }] },
          },
        }),
      );
    } else if (f.id !== undefined) this.close('The provider requested another tool, permission, or plan approval.');
  }
  private append(text: unknown) {
    if (typeof text !== 'string' || !text) return;
    this.view = { ...this.view, output: (this.view.output + text).slice(-1500) };
    this.delta();
  }
}

export async function startProviderScratchCheck(
  provider: Provider,
  changed: () => void,
  recording: CheckRecording,
  signal: AbortSignal,
): Promise<LoopProviderCheckHandle> {
  const bin = provider === 'claude' ? claudeBinary() : cursorLoopBinary();
  if (!bin) throw new Error('The selected provider CLI is unavailable.');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-provider-check-')));
  const cwd = path.join(root, 'workspace');
  mkdirSync(cwd, { mode: 0o700 });
  const opts = { cwd, timeoutMs: 5000, maxBuffer: 256 * 1024 };
  // Native clients can update user settings even in nonpersistent sessions. Limit file writes to the throwaway checkout.
  const profile = '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath ' + JSON.stringify(cwd) + ') (literal "/dev/null"))';
  const guard = '/usr/bin/sandbox-exec';
  try {
    const [version, help] = await Promise.all([run(bin, ['--version'], opts), run(bin, ['--help'], opts)]);
    const capabilities = inspectLoopProvider(provider, version.code ? '' : version.stdout, help.code ? '' : help.stdout);
    signal.throwIfAborted();
    recording.identify(capabilities.version);
    if (capabilities.status !== 'unverified') throw new Error(capabilities.detail);
    const guarded = await run(guard, ['-p', profile, '/usr/bin/true'], opts);
    signal.throwIfAborted();
    if (guarded.code !== 0) throw new Error('The system could not isolate provider writes to the scratch folder.');
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  const session = randomUUID();
  const args =
    provider === 'claude'
      ? [
          '-p',
          '--verbose',
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--permission-prompts',
          'host',
          '--permission-prompt-tool',
          'stdio',
          '--permission-mode',
          'manual',
          '--restricted',
          '--safe-mode',
          '--strict-mcp-config',
          '--tools',
          'AskUserQuestion',
          '--no-session-persistence',
          '--session-id',
          session,
        ]
      : ['--mode', 'ask', '--sandbox', 'enabled', 'acp'];
  let child: ChildProcessWithoutNullStreams;
  let deadline: NodeJS.Timeout;
  let timer: NodeJS.Timeout | undefined;
  let requested = false;
  let model: string | undefined;
  let usage: ModelReport | undefined;
  const check = new ScratchProviderSession(
    provider,
    cwd,
    session,
    (frame) => {
      if (!child.stdin.writable) throw new Error('Provider connection is closed.');
      child.stdin.write(JSON.stringify(frame) + '\n');
      if (frame.type === 'user' || frame.method === 'session/prompt') requested = true;
    },
    (view) => {
      queueMicrotask(changed);
      recording.save(view);
    },
    () => {
      clearTimeout(deadline);
      clearTimeout(timer);
      child.stdin.end();
      const stop = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 1500);
      stop.unref();
    },
    () => {
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          changed();
        }, 100);
    },
    recording.initial,
  );
  child = spawn(guard, ['-p', profile, bin, ...args], { cwd, stdio: 'pipe' });
  child.stderr.resume();
  child.stdin.on('error', () => check.close('The scratch provider stopped accepting input.'));
  child.on('error', () => check.close('The scratch provider could not be started.'));
  child.on('close', () => {
    check.close('The scratch provider connection closed.');
    if (requested) modelUsage.record({provider:provider+'-cli', model, purpose:'Provider check', usage, failed:check.view.phase !== 'finished'});
    rmSync(root, { recursive: true, force: true });
  });
  deadline = setTimeout(() => check.close('The scratch check reached its two-minute limit.'), 120_000);
  deadline.unref();
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const frame = JSON.parse(line);
      if (provider === 'claude' && frame?.session_id === session) {
        if (frame.type === 'assistant' && typeof frame.message?.model === 'string') model = frame.message.model;
        if (frame.type === 'result') usage = claudeReport(frame);
      }
      check.receive(frame);
    } catch {
      check.close('Could not read the provider response or save its receipt.');
    }
  });
  try {
    check.start();
  } catch {
    check.close('The scratch provider could not start its session.');
  }
  return check;
}
