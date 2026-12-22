// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { inspectLoopProvider } from './providers';
import { run } from '../util';
import { codexBinary } from '../agent/cli';
import { modelUsage } from '../agent/usage';
import type { ModelReport } from '../agent/types';
import { newCheckView, transitionCheck, type CheckView, type CheckRecording } from './check-receipts';
export type { CheckView } from './check-receipts';

/** One supervised protocol check in a new scratch thread. Never resume or steer an existing chat. */
export const CHECK_QUESTION = 'Which header should the Harbor beta keep?';
export const CHECK_OPTIONS = ['Legacy', 'New'];
type Frame = { id?: number | string; method?: string; params?: any; result?: any; error?: { message?: string } };

/** A JSON-RPC response has no separate server acknowledgement. Resolution and completion are independent evidence. */
export class CodexCheck {
  get run() {
    return this.view.run;
  }
  private thread = '';
  private turn = '';
  private earlyTurn = '';
  private started = false;
  private earlyFrames: Frame[] = [];
  private closedRequests = new Set<string | number>();
  private request?: { id: string | number; item: string; question: string; key: string };
  private submitted = false;
  private resolved = false;
  private done = false;
  private outputItem = '';
  constructor(
    private cwd: string,
    private send: (frame: Frame) => void,
    private record: (v: CheckView) => void,
    private finish: () => void,
    private onDelta: () => void = () => {},
    public view: CheckView = newCheckView('Connecting to Codex'),
  ) {}
  private update(phase: CheckView['phase'], detail: string, request?: string) {
    const next = transitionCheck(this.view, phase, detail, request);
    try {
      this.record(next);
    } catch {
      this.view = {
        ...this.view,
        at: Date.now(),
        phase: this.submitted ? 'unconfirmed' : 'failed',
        request: undefined,
        detail: 'The scratch receipt could not be saved.',
      };
      if (!this.done) {
        this.done = true;
        this.finish();
      }
      return false;
    }
    this.view = next;
    return true;
  }
  start() {
    this.send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'nethos_scratch', version: '1' }, capabilities: { experimentalApi: true } },
    });
  }
  close(detail: string, stopped = false) {
    if (this.done) return;
    this.done = true;
    try {
      this.update(this.submitted ? 'unconfirmed' : stopped ? 'stopped' : 'failed', detail);
    } finally {
      this.finish();
    }
  }
  receive(f: Frame) {
    if (this.done) return;
    if (f.error) return this.close('Codex rejected the scratch protocol request.');
    const a = f.params;
    if (!f.method && f.id === 1 && !this.started) {
      this.started = true;
      this.send({ method: 'initialized' });
      this.send({
        id: 2,
        method: 'thread/start',
        params: {
          cwd: this.cwd,
          ephemeral: true,
          sandbox: 'read-only',
          approvalPolicy: 'never',
          developerInstructions:
            'This is a synthetic product question check. Use only request_user_input. Do not read or write files or use connectors or other tools.',
        },
      });
    } else if (!f.method && f.id === 2 && this.started && !this.thread) {
      const r = f.result;
      if (
        r?.cwd !== this.cwd ||
        r?.thread?.cwd !== this.cwd ||
        typeof r?.thread?.id !== 'string' ||
        !r.thread.id ||
        typeof r.model !== 'string' ||
        !r.model ||
        r.thread.ephemeral !== true ||
        r.sandbox?.type !== 'readOnly' ||
        r.sandbox.networkAccess === true ||
        r.approvalPolicy !== 'never'
      )
        return this.close('Codex did not confirm an isolated read-only scratch thread.');
      this.thread = r.thread.id;
      this.send({
        id: 3,
        method: 'turn/start',
        params: {
          threadId: this.thread,
          collaborationMode: { mode: 'plan', settings: { model: r.model, developer_instructions: null } },
          input: [
            {
              type: 'text',
              text:
                'Ask exactly one blocking product question using request_user_input. Use the question "' +
                CHECK_QUESTION +
                '" with options "Legacy" and "New". After the answer, report the selected option and finish.',
              text_elements: [],
            },
          ],
        },
      });
      this.update('working', 'Requested a scratch turn');
    } else if (!f.method && f.id === 3 && this.thread && !this.turn) {
      const turn = f.result?.turn?.id;
      if (typeof turn !== 'string' || !turn || (this.earlyTurn && this.earlyTurn !== turn))
        return this.close('The turn identity could not be verified.');
      this.turn = turn;
      for (const early of this.earlyFrames.splice(0)) this.receive(early);
    } else if (a?.threadId === this.thread && this.thread) {
      if (f.method === 'turn/started') {
        if (
          typeof a.turn?.id !== 'string' ||
          !a.turn.id ||
          (this.turn && a.turn.id !== this.turn) ||
          (this.earlyTurn && this.earlyTurn !== a.turn.id)
        )
          return this.close('A different turn is active.');
        this.earlyTurn = a.turn.id;
        if (this.view.phase === 'working') this.update('working', 'Codex started the scratch turn');
      } else if (f.method === 'serverRequest/resolved') {
        this.closedRequests.add(a.requestId);
        if (!this.request || this.resolved || a.requestId !== this.request.id) return;
        this.resolved = true;
        this.update(
          'resolved',
          this.submitted ? 'Codex closed the question. Waiting for the turn result.' : 'The question was resolved before Nethos answered.',
        );
      } else if (!this.turn && this.earlyTurn && (a.turnId === this.earlyTurn || a.turn?.id === this.earlyTurn) && this.earlyFrames.length < 32) {
        this.earlyFrames.push(f);
      } else if (f.method === 'item/tool/requestUserInput') {
        if (f.id !== undefined && this.closedRequests.has(f.id)) return this.close('The question was already answered.');
        const q = Array.isArray(a.questions) && a.questions.length === 1 && a.questions[0];
        const options = q?.options;
        if (
          !this.turn ||
          a.turnId !== this.turn ||
          this.request ||
          !((typeof f.id === 'string' && f.id.length > 0 && f.id.length < 500) || Number.isSafeInteger(f.id)) ||
          typeof a.itemId !== 'string' ||
          !a.itemId ||
          a.isBlocking !== true ||
          q?.isSecret ||
          q?.isOther ||
          typeof q?.id !== 'string' ||
          !q.id ||
          q.question !== CHECK_QUESTION ||
          !Array.isArray(options) ||
          options.length !== 2 ||
          !options.every((o: any, i: number) => o?.label === CHECK_OPTIONS[i])
        )
          return this.close('The request did not match the approved scratch question.');
        this.request = { id: f.id!, item: a.itemId, question: q.id, key: randomUUID() };
        this.update('question', CHECK_QUESTION, this.request.key);
      } else if (f.method && f.id !== undefined) {
        return this.close('The provider requested another tool, decision or permission.');
      } else if (
        a.turnId === this.turn &&
        this.turn &&
        f.method === 'item/agentMessage/delta' &&
        typeof a.delta === 'string' &&
        typeof a.itemId === 'string'
      ) {
        const output = ((a.itemId === this.outputItem ? this.view.output : '') + a.delta).slice(-1500);
        this.outputItem = a.itemId;
        this.view = { ...this.view, output };
        this.onDelta();
      } else if (this.turn && f.method === 'turn/completed' && a.turn?.id === this.turn) {
        if (a.turn.status !== 'completed' || !this.submitted || !this.resolved)
          return this.close('Scratch turn ended without a verified request resolution.');
        this.done = true;
        try {
          this.update('finished', 'Scratch turn finished after the question was resolved.');
        } finally {
          this.finish();
        }
      }
    } else if (f.method && f.id !== undefined) this.close('The request could not be bound to this scratch thread.');
  }
  answer(run: string, request: string, answer: string) {
    const r = this.request;
    if (
      run !== this.run ||
      !this.turn ||
      this.done ||
      this.submitted ||
      this.resolved ||
      !r ||
      request !== r.key ||
      this.view.phase !== 'question' ||
      !CHECK_OPTIONS.includes(answer)
    )
      throw new Error('This scratch question is no longer available.');
    // Persist the reservation before the write. A failed write still consumes this attempt.
    if (!this.update('submitted', 'Submitting answer · awaiting provider resolution')) throw new Error('The scratch receipt could not be saved.');
    this.submitted = true;
    try {
      this.send({ id: r.id, result: { answers: { [r.question]: { answers: [answer] } } } });
    } catch {
      this.close('Delivery unconfirmed. The request will not be retried.');
    }
  }
}

export async function startCodexCheck(changed: () => void, recording: CheckRecording, signal: AbortSignal) {
  const bin = codexBinary();
  if (!bin) throw new Error('Codex CLI is unavailable.');
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'nethos-supervised-check-')));
  try {
    const opts = { cwd, timeoutMs: 5_000, maxBuffer: 256 * 1024 };
    const [version, help] = await Promise.all([run(bin, ['--version'], opts), run(bin, ['--help'], opts)]);
    const capability = inspectLoopProvider('codex', version.code ? '' : version.stdout, help.code ? '' : help.stdout);
    signal.throwIfAborted();
    recording.identify(capability.version);
    if (capability.status !== 'unverified') throw new Error(capability.detail);
  } catch (error) {
    rmSync(cwd, { recursive: true, force: true });
    throw error;
  }
  let child: ChildProcessWithoutNullStreams | undefined;
  let timeout: NodeJS.Timeout;
  let stderr = '';
  let pendingUpdate: NodeJS.Timeout | undefined;
  let requested: {thread:string; model:string} | undefined;
  let usage: ModelReport | undefined;
  const check = new CodexCheck(
    cwd,
    (frame) => {
      if (!child?.stdin.writable) throw new Error('The scratch connection is closed.');
      child.stdin.write(JSON.stringify(frame) + '\n');
      if (frame.method === 'turn/start') requested = {thread:frame.params.threadId,model:frame.params.collaborationMode.settings.model};
    },
    (v) => {
      queueMicrotask(changed);
      recording.save(v);
    },
    () => {
      clearTimeout(timeout);
      clearTimeout(pendingUpdate);
      child?.stdin.end();
      const owned = child;
      const stop = setTimeout(() => {
        if (owned && owned.exitCode === null && owned.signalCode === null) owned.kill('SIGKILL');
      }, 1500);
      stop.unref();
    },
    () => {
      if (!pendingUpdate)
        pendingUpdate = setTimeout(() => {
          pendingUpdate = undefined;
          changed();
        }, 100);
    },
    recording.initial,
  );
  child = spawn(bin, ['app-server', '--listen', 'stdio://'], { cwd, stdio: 'pipe' });
  timeout = setTimeout(() => check.close('The scratch check reached its two-minute limit.'), 120_000);
  timeout.unref();
  child.stdin.on('error', () => check.close('The scratch connection stopped accepting input.'));
  child.on('error', () => check.close('The scratch Codex process could not be started.'));
  child.on('close', () => {
    check.close(
      stderr.includes('sqlite state runtime') ? 'Codex could not initialize its local state database.' : 'The scratch provider connection closed.',
    );
    if (requested) modelUsage.record({provider:'codex-cli',model:requested.model,purpose:'Provider check',usage,failed:check.view.phase !== 'finished'});
    rmSync(cwd, { recursive: true, force: true });
  });
  child.stderr.on('data', (d) => {
    stderr = (stderr + String(d)).slice(-4096);
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const frame = JSON.parse(line);
      if (requested && frame?.method === 'thread/tokenUsage/updated' && frame.params?.threadId === requested.thread) {
        const total = frame.params.tokenUsage?.total;
        if (total) usage = { inputTokens:total.inputTokens, outputTokens:total.outputTokens };
      }
      check.receive(frame);
    } catch {
      check.close('The scratch provider response or receipt could not be read.');
    }
  });
  check.start();
  return check;
}
