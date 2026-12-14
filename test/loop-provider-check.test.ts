// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScratchProviderSession } from '../src/core/loops/providers-check';
import { inspectLoopProvider } from '../src/core/loops/providers';
import { CHECK_OPTIONS, CHECK_QUESTION } from '../src/core/loops/codex-check';

test('capability inspection keeps CLI resume, session control and live delivery distinct', () => {
  assert.equal(inspectLoopProvider('cursor', '2026.01.23-916f423', 'Usage: agent [prompt...]; --resume; ACP is interesting').status, 'unavailable');
  assert.equal(inspectLoopProvider('cursor', '2026.11.20-abc', 'Commands:\n  acp    use ACP\n').status, 'unverified');
  assert.equal(inspectLoopProvider('codex', 'codex-cli 0.166.0', '  app-server  ').unattended, false);
  assert.equal(inspectLoopProvider('claude', '2.1.318 (Claude Code)', '--resume --input-format').status, 'unavailable');
});

function fixture(provider: 'claude' | 'cursor', failReservation = false) {
  const writes: any[] = [],
    history: string[] = [];
  let closed = 0;
  const s = new ScratchProviderSession(
    provider,
    '/scratch',
    'claude-session',
    (m) => writes.push(m),
    (v) => {
      if (failReservation && v.phase === 'submitted') throw new Error('disk full');
      history.push(v.phase);
    },
    () => {
      closed++;
    },
  );
  s.start();
  if (provider === 'claude') {
    s.receive({ type: 'system', subtype: 'init', session_id: 'claude-session', cwd: '/scratch', tools: ['AskUserQuestion'] });
  } else {
    s.receive({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } });
    s.receive({ jsonrpc: '2.0', id: 2, result: { sessionId: 'cursor-session', modes: { currentModeId: 'ask' } } });
    s.receive({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'cursor-session', update: { sessionUpdate: 'tool_call', toolCallId: 'call' } },
    });
  }
  return { s, writes, history, closed: () => closed };
}
const claudeAsk = () => ({
  type: 'control_request',
  request_id: 'request',
  request: {
    subtype: 'can_use_tool',
    tool_name: 'AskUserQuestion',
    tool_use_id: 'call',
    input: {
      questions: [
        { question: CHECK_QUESTION, header: 'Header', multiSelect: false, options: CHECK_OPTIONS.map((label) => ({ label, description: label })) },
      ],
    },
  },
});
const cursorAsk = () => ({
  jsonrpc: '2.0',
  id: 10,
  method: 'cursor/ask_question',
  params: {
    toolCallId: 'call',
    questions: [{ id: 'q', prompt: CHECK_QUESTION, options: CHECK_OPTIONS.map((label, index) => ({ id: 'id' + index, label })) }],
  },
});
test('Claude permits only the expected choice and verifies the tool result before completion', () => {
  const { s, writes, history, closed } = fixture('claude');
  s.receive(claudeAsk());
  const request = s.view.request!;
  s.answer(s.run, request, 'New');
  assert.throws(() => s.answer(s.run, request, 'Legacy'));
  const response = writes.at(-1).response;
  assert.equal(response.request_id, 'request');
  assert.deepEqual(response.response.updatedInput.answers, { [CHECK_QUESTION]: 'New' });
  s.receive({
    type: 'user',
    session_id: 'claude-session',
    message: { content: [{ type: 'tool_result', tool_use_id: 'call' }] },
    tool_use_result: { answers: { [CHECK_QUESTION]: 'New' } },
  });
  s.receive({ type: 'result', session_id: 'claude-session', subtype: 'success', is_error: false });
  assert.deepEqual(history, ['working', 'question', 'submitted', 'resolved', 'finished']);
  assert.equal(closed(), 1);
  assert.ok(s.view.evidence.matchedAt);
  assert.ok(s.view.evidence.finishedAt);
});
test('Claude escalates approval, nested agent, changed question, superseded request and wrong-answer receipts', () => {
  for (const variant of ['approval', 'agent', 'wording', 'cancel', 'early result', 'mismatch']) {
    const { s, writes } = fixture('claude');
    const ask = claudeAsk();
    if (variant === 'approval') ask.request.tool_name = 'Bash';
    if (variant === 'agent') Object.assign(ask.request, { agent_id: 'another-agent' });
    if (variant === 'wording') ask.request.input.questions[0].question = 'Approve this operation?';
    if (variant === 'early result')
      s.receive({ type: 'user', session_id: 'claude-session', message: { content: [{ type: 'tool_result', tool_use_id: 'call' }] } });
    s.receive(ask);
    if (variant === 'cancel') s.receive({ type: 'control_cancel_request', request_id: 'request' });
    if (variant === 'mismatch') {
      s.answer(s.run, s.view.request!, 'New');
      s.receive({
        type: 'user',
        session_id: 'claude-session',
        message: { content: [{ type: 'tool_result', tool_use_id: 'call' }] },
        tool_use_result: { answers: { [CHECK_QUESTION]: 'Legacy' } },
      });
      assert.equal(s.view.phase, 'unconfirmed');
    } else {
      assert.throws(() => s.answer(s.run, s.view.request!, 'Legacy'));
      assert.equal(writes.length, 1);
    }
  }
});
test('Cursor ACP scopes a question to its owned tool call and returns exact option IDs', () => {
  const { s, writes, history, closed } = fixture('cursor');
  s.receive(cursorAsk());
  s.answer(s.run, s.view.request!, 'New');
  assert.deepEqual(writes.at(-1), {
    jsonrpc: '2.0',
    id: 10,
    result: { outcome: { outcome: 'answered', answers: [{ questionId: 'q', selectedOptionIds: ['id1'] }] } },
  });
  s.receive({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId: 'cursor-session', update: { sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed' } },
  });
  s.receive({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn' } });
  assert.deepEqual(history, ['working', 'question', 'submitted', 'resolved', 'finished']);
  assert.equal(closed(), 1);
  assert.equal(s.view.evidence.matchedAt, undefined);
  assert.ok(s.view.evidence.finishedAt);
});
test('Cursor requires the current owned call, rejects plans and permissions, and consumes an uncertain send', () => {
  for (const variant of ['foreign', 'unbound', 'resolved', 'human-first', 'duplicate IDs', 'plan', 'permission', 'disconnect']) {
    const { s, writes } = fixture('cursor');
    const ask = cursorAsk();
    if (variant === 'foreign') Object.assign(ask.params, { sessionId: 'another' });
    if (variant === 'unbound') ask.params.toolCallId = 'foreign';
    if (variant === 'resolved')
      s.receive({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: 'cursor-session', update: { sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed' } },
      });
    if (variant === 'duplicate IDs') ask.params.questions[0].options[1].id = 'id0';
    if (variant === 'plan') ask.method = 'cursor/create_plan';
    if (variant === 'permission') ask.method = 'session/request_permission';
    s.receive(ask);
    const key = s.view.request!;
    if (variant === 'human-first')
      s.receive({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: 'cursor-session', update: { sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed' } },
      });
    if (variant === 'disconnect') {
      s.answer(s.run, key, 'Legacy');
      s.close('Connection closed');
    }
    assert.throws(() => s.answer(s.run, key, 'Legacy'));
    assert.equal(writes.filter((f) => f.result).length, variant === 'disconnect' ? 1 : 0, variant);
  }
});
test('a receipt write failure closes the owned scratch process before any answer leaves it', () => {
  for (const provider of ['claude', 'cursor'] as const) {
    const { s, writes, closed } = fixture(provider, true);
    s.receive(provider === 'claude' ? claudeAsk() : cursorAsk());
    assert.throws(() => s.answer(s.run, s.view.request!, 'Legacy'), /receipt/);
    assert.equal(s.view.phase, 'failed');
    assert.equal(closed(), 1);
    assert.equal(writes.filter((f) => f.result || f.type === 'control_response').length, 0);
  }
});

test('a batch result cannot attribute the selected option to a specific Claude tool', () => {
  const { s } = fixture('claude');
  s.receive(claudeAsk());
  s.answer(s.run, s.view.request!, 'Legacy');
  s.receive({
    type: 'user',
    session_id: 'claude-session',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: 'call' },
        { type: 'tool_result', tool_use_id: 'other' },
      ],
    },
    tool_use_result: { answers: { [CHECK_QUESTION]: 'Legacy' } },
  });
  assert.equal(s.view.phase, 'unconfirmed');
  assert.equal(s.view.evidence.matchedAt, undefined);
});
