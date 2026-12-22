// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Session } from '../src/core/types';
import { claudeContext, claudeThreadContext, claudeWindow, codexConfigured, codexContext, codexThreadContext, cursorConfigured, cursorThreadContext } from '../src/core/sources/threadContext';

// Hand-written records in the shapes the tools write. No real transcript is used.
const T = '2026-11-25T08:00:00.000Z';
const session = (extra: Partial<Session> = {}): Session => ({ id: 'claude:t1-000001', tool: 'claude', nativeId: 't1-000001', kind: 'main', title: 'T', cwd: '/w', updatedAt: 1, ...extra });
const assistant = (usage: Record<string, unknown> | undefined, content: unknown[] = [], extra: Record<string, unknown> = {}) => ({ type: 'assistant', timestamp: T, version: '2.1.330', isSidechain: false, message: { model: 'claude-test-9', usage, content }, ...extra });
const use = (name: string) => ({ type: 'tool_use', id: 'x', name, input: {} });
const delta = (a: Record<string, unknown>) => ({ type: 'attachment', isSidechain: false, attachment: { type: 'deferred_tools_delta', addedNames: [], removedNames: [], ...a } });

test('Claude Code: context in use is what the last request sent, and its tools come from its own listings', () => {
  const c = claudeContext(
    [
      delta({ addedNames: ['mcp__github__list_issues', 'mcp__github__get_issue', 'mcp__nethos__my_context', 'Bash', 'mcp__old__gone'], needsAuthMcpServers: ['figma'], failedMcpServers: [{ name: 'aws' }] }),
      { type: 'attachment', attachment: { type: 'mcp_instructions_delta', addedNames: ['nethos', 'notes'] } },
      assistant({ input_tokens: 10, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 5_000, output_tokens: 700 }, [use('mcp__github__list_issues'), use('Bash')]),
      { type: 'user', isCompactSummary: true, message: { content: 'summary' } },
      // A subagent's request and a synthetic message are not this thread's context.
      assistant({ input_tokens: 999_999, output_tokens: 1 }, [use('mcp__secret__x')], { isSidechain: true }),
      { type: 'assistant', timestamp: T, message: { model: '<synthetic>', usage: { input_tokens: 5 }, content: [] } },
      delta({ removedNames: ['mcp__old__gone'], pendingMcpServers: ['slow'] }),
      assistant({ input_tokens: 4, cache_read_input_tokens: 120_000, cache_creation_input_tokens: 2_000, output_tokens: 1_500 }, [use('mcp__nethos__my_context'), use('mcp__nethos__claim'), use('Read')]),
    ],
    session({ model: 'claude-test-9', effort: 'high', meta: { entrypoint: 'claude-desktop' } }),
    'the whole transcript',
  );
  assert.deepEqual([c.used, c.window, c.windowFrom, c.percent, c.lastOutput, c.compactions, c.builtinCalls], [122_004, 200_000, 'assumed', 61, 1_500, 1, 2]);
  assert.equal(c.at, Date.parse(T));
  assert.deepEqual(c.runner, { tool: 'claude', name: 'Claude Code', app: 'desktop app', version: '2.1.330', model: 'claude-test-9', effort: 'high' });
  assert.deepEqual(c.session, [
    { server: 'nethos', tools: 1, calls: 2, state: 'listed' },
    { server: 'github', tools: 2, calls: 1, state: 'listed' },
    { server: 'notes', calls: 0, state: 'listed' },
    // The newest listing decides who is waiting: the earlier sign-in and failure notes are gone with it.
    { server: 'slow', calls: 0, state: 'pending' },
  ]);
  assert.ok(!JSON.stringify(c).includes('secret'), 'a subagent’s tools are not the thread’s');

  // No request in the part read: no numbers, and nothing invented.
  const empty = claudeContext([delta({ addedNames: ['mcp__a__b'] })], session(), 'x');
  assert.deepEqual([empty.used, empty.window, empty.percent], [undefined, undefined, undefined]);
  assert.equal(empty.session[0].server, 'a');
});

test('Claude Code: the window is known for catalogued models, seen when exceeded, and otherwise said to be assumed', () => {
  assert.deepEqual(claudeWindow('claude-fable-5-2', 50_000), { window: 1_000_000, windowFrom: 'model' });
  assert.deepEqual(claudeWindow('claude-sonnet-4-6', 50_000), { window: 200_000, windowFrom: 'model' });
  assert.deepEqual(claudeWindow('claude-sonnet-4-6[1m]', 50_000), { window: 1_000_000, windowFrom: 'model' });
  assert.deepEqual(claudeWindow('some-new-model', 50_000), { window: 200_000, windowFrom: 'assumed' });
  assert.deepEqual(claudeWindow('some-new-model', 350_000), { window: 1_000_000, windowFrom: 'observed' });
  assert.deepEqual(claudeWindow(undefined, undefined), { window: 200_000, windowFrom: 'assumed' });
});

test('Codex: its own running counts, window, turn settings and MCP calls', () => {
  const c = codexContext(
    [
      { type: 'session_meta', payload: { cli_version: '0.170.0', originator: 'Codex Desktop', context_window: 400_000 } },
      { type: 'turn_context', payload: { model: 'gpt-test', effort: 'medium', approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' } } },
      { type: 'response_item', payload: { type: 'function_call', name: 'js', namespace: 'mcp__browser' } },
      { type: 'response_item', payload: { type: 'function_call', name: 'shell' } },
      { type: 'response_item', payload: { type: 'custom_tool_call', name: 'mcp__nethos__claim' } },
      { type: 'event_msg', timestamp: T, payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 100_000, output_tokens: 900, total_tokens: 100_900 }, total_token_usage: { total_tokens: 2_000_000 }, model_context_window: 475_000 } } },
      { type: 'compacted', payload: {} },
      { type: 'event_msg', payload: { type: 'token_count', info: null } },
    ],
    { tool: 'codex', meta: {} },
    'the whole session file',
  );
  assert.deepEqual([c.used, c.window, c.windowFrom, c.percent, c.lastOutput, c.sessionTokens, c.compactions, c.builtinCalls], [100_900, 475_000, 'reported', 21.2, 900, 2_000_000, 1, 1]);
  assert.deepEqual(c.runner, { tool: 'codex', name: 'Codex', app: 'desktop app', version: '0.170.0', model: 'gpt-test', effort: 'medium', permissions: 'sandbox workspace write, approvals on request' });
  assert.deepEqual(c.session, [{ server: 'browser', calls: 1, state: 'used' }, { server: 'nethos', calls: 1, state: 'used' }]);
  // With no count in the part read there is no percentage.
  assert.equal(codexContext([{ type: 'session_meta', payload: { context_window: 400_000 } }], { tool: 'codex', meta: { originator: 'codex_exec' } }, 'x').percent, undefined);
});

test('set-up lists carry server names only, never what is configured inside them', () => {
  const toml = 'model = "gpt"\n[mcp_servers.github]\ncommand = "gh"\n[mcp_servers.github.env]\nGITHUB_TOKEN = "ghp_SECRETSECRET"\n[mcp_servers."my notes"]\nurl = "https://x"\n[projects."/a"]\ntrust_level = "trusted"\n';
  assert.deepEqual(codexConfigured(toml), ['github', 'my notes']);
  assert.deepEqual(cursorConfigured('{"mcpServers":{"linear":{"env":{"KEY":"SECRET"}},"db":{}}}'), ['db', 'linear']);
  assert.deepEqual(cursorConfigured('not json'), []);
});

test('reading real files: a Claude transcript, a Codex session with its config, and a Cursor chat', async t => {
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-context-')));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const lines = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

  const claude = path.join(tmp, 'c.jsonl');
  writeFileSync(claude, lines([delta({ addedNames: ['mcp__github__list_issues'] }), { type: 'api-request-blob', blob: 'x'.repeat(5000) }, assistant({ input_tokens: 1, cache_read_input_tokens: 300_000, output_tokens: 10 }, [use('mcp__github__list_issues')])]));
  const c = await claudeThreadContext(session({ transcriptPath: claude, model: 'unknown-model' }));
  assert.deepEqual([c?.used, c?.window, c?.windowFrom, c?.coverage], [300_001, 1_000_000, 'observed', 'the whole transcript']);
  assert.deepEqual(c?.session, [{ server: 'github', tools: 1, calls: 1, state: 'listed' }]);
  assert.equal(await claudeThreadContext(session({ transcriptPath: path.join(tmp, 'missing.jsonl') })), undefined);

  const home = path.join(tmp, 'codex');
  mkdirSync(home);
  writeFileSync(path.join(home, 'config.toml'), '[mcp_servers.linear]\nurl = "https://x"\n[mcp_servers.linear.env]\nTOKEN = "SECRET"\n');
  const rollout = path.join(tmp, 'r.jsonl');
  writeFileSync(rollout, lines([{ type: 'session_meta', payload: { cli_version: '0.170.0', originator: 'codex_cli_rs' } }, { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: 50_000 }, model_context_window: 200_000 } } }]));
  const x = await codexThreadContext(session({ id: 'codex:x1', tool: 'codex', transcriptPath: rollout }), home);
  assert.deepEqual([x?.percent, x?.runner.app, x?.configured, x?.configuredFrom], [25, 'terminal', ['linear'], 'Codex’s config']);
  assert.ok(!JSON.stringify(x).includes('SECRET'));
  // Crossing the header boundary used to discard the first reported token count.
  truncateSync(rollout, 256 * 1024 + 1);
  const larger = await codexThreadContext(session({ id: 'codex:x1', tool: 'codex', transcriptPath: rollout }), home);
  assert.deepEqual([larger?.percent, larger?.coverage], [25, 'the whole session file']);

  const cursorHome = path.join(tmp, 'home');
  mkdirSync(path.join(cursorHome, '.cursor'), { recursive: true });
  mkdirSync(path.join(tmp, 'repo', '.cursor'), { recursive: true });
  writeFileSync(path.join(cursorHome, '.cursor', 'mcp.json'), '{"mcpServers":{"linear":{}}}');
  writeFileSync(path.join(tmp, 'repo', '.cursor', 'mcp.json'), '{"mcpServers":{"db":{"env":{"PASSWORD":"SECRET"}}}}');
  const u = cursorThreadContext(session({ id: 'cursor:u1', tool: 'cursor', cwd: path.join(tmp, 'repo'), meta: { mode: 'agent', contextPercent: 41.26 } }), cursorHome);
  assert.deepEqual([u.percent, u.used, u.runner.permissions, u.configured], [41.3, undefined, 'agent mode', ['db', 'linear']]);
  assert.ok(!JSON.stringify(u).includes('SECRET'));
  assert.equal(cursorThreadContext(session({ tool: 'cursor', meta: {} }), cursorHome).percent, undefined);
});

// ---- The words the drawer shows ----
import { contextLine, meterTone, runsIn, serverName, serverNote, splitServers, tokens, usable, windowNote } from '../ui/src/threadContext';
import { ago, since } from '../ui/src/format';
import { fileList } from '../ui/src/workstreams';

test('the context line: numbers when the tool has them, a percentage when that is all, and never a guess', () => {
  assert.deepEqual([950, 12_400, 361_000, 999_600, 1_000_000, 2_340_000, 200_000, 348_921_811, 2_867_859_760].map(tokens), ['950', '12.4K', '361K', '1M', '1M', '2.3M', '200K', '349M', '2.9B']);
  assert.equal(contextLine({ used: 361_000, window: 1_000_000, percent: 36.1 }), '361K of 1M · 36%');
  assert.equal(contextLine({ used: 50_000 }), '50K tokens in context');
  assert.equal(contextLine({ percent: 41.3 }), '41% of its context window');
  assert.equal(contextLine({}), undefined);
  assert.deepEqual([undefined, 10, 69.9, 70, 89.9, 90, 100].map(meterTone), ['ok', 'ok', 'ok', 'warn', 'warn', 'risk', 'risk']);
  const runner = { tool: 'claude', name: 'Claude Code' };
  assert.equal(windowNote({ used: 1, windowFrom: 'assumed', runner }), 'Claude Code does not record the window size; the usual 200K is assumed.');
  assert.match(windowNote({ used: 1, windowFrom: 'observed', runner }) ?? '', /inferred/);
  assert.equal(windowNote({ used: 1, windowFrom: 'reported', runner }), undefined);
  assert.equal(windowNote({ windowFrom: 'assumed', runner }), undefined, 'no numbers, no note about them');
  assert.equal(runsIn({ tool: 'claude', name: 'Claude Code', app: 'desktop app', version: '2.1.330' }), 'Claude Code · desktop app · version 2.1.330');
  assert.equal(runsIn({ tool: 'cursor', name: 'Cursor', app: 'Cursor' }), 'Cursor');
  assert.equal(serverNote({ server: 'github', tools: 2, calls: 1, state: 'listed' }), '2 tools · called 1×');
  assert.equal(serverNote({ server: 'notes', calls: 0, state: 'listed' }), 'not called yet');
  assert.equal(serverNote({ server: 'figma', calls: 0, state: 'needs-sign-in' }), 'needs sign-in');
  assert.equal(usable([{ server: 'a', calls: 0, state: 'listed' }, { server: 'b', calls: 2, state: 'used' }, { server: 'c', calls: 0, state: 'failed' }]).length, 2);
  const [first, rest] = splitServers([{ server: 'a', calls: 0, state: 'listed' }, { server: 'b', calls: 2, state: 'used' }, { server: 'c', calls: 0, state: 'failed' }]);
  assert.deepEqual([first.map((m) => m.server), rest.map((m) => m.server)], [['b', 'c'], ['a']], 'what it called or what is broken comes first');
  assert.equal(serverName({ server: '1a59c906-04da-521d-bda7-7f71b9f9e01c', calls: 0, state: 'listed' }), 'connector 1a59c906…');
  assert.equal(serverName({ server: '1a59c906-04da-521d-bda7-7f71b9f9e01c', label: 'claude.ai Gmail', calls: 0, state: 'listed' }), 'claude.ai Gmail');
});

test('times are always a length of time, so "… ago" never follows a date', () => {
  const now = Date.UTC(2026, 10, 25);
  const DAY = 86_400_000;
  assert.deepEqual([30_000, 5 * 60_000, 3 * 3_600_000, 12 * DAY, 40 * DAY, 164 * DAY, 800 * DAY].map((d) => ago(now - d, now)), ['now', '5m', '3h', '12d', '6w', '5mo', '2y']);
  assert.equal(since(now - 164 * DAY, now), '5mo ago');
  assert.equal(since(now - 10_000, now), 'just now');
  assert.equal(since(undefined, now), '—');
});

test('a long list of conflicting files is a few names and a count', () => {
  assert.equal(fileList(['src/a/payroll.ts']), '1 file: payroll.ts');
  assert.equal(fileList(['a/x.ts', 'b/y.ts', 'c/z.ts']), '3 files: x.ts, y.ts, z.ts');
  assert.equal(fileList(Array.from({ length: 15 }, (_, i) => `backend/db/f${i}.py`)), '15 files: f0.py, f1.py, f2.py, and 12 more');
});
