// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync, chmodSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { judgeThread, plain } from '../src/core/follow/slack';

// Everything that reads settings or the data folder is imported after this, so it lands in a temp folder.
const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-follow-')));
process.env.NETHOS_DATA = DATA;
process.env.SLACK_USER_TOKEN = 'xoxp-test';

const m = (user: string, text = '', ts = '1') => ({ user, text, ts });

test('Slack threads: who is waiting on whom', () => {
  assert.equal(judgeThread([m('UA', 'hi')], 'UME')?.why, 'no reply from you yet');
  assert.deepEqual(judgeThread([m('UA', 'review <@UME>?')], 'UME'), { kind: 'ask', why: 'mentions you' });
  assert.equal(judgeThread([m('UA', 'q?'), m('UME', 'answer')], 'UME'), undefined, 'your last word clears it');
  assert.deepEqual(judgeThread([m('UA', 'q?'), m('UME', 'answer'), m('UA', 'and the other one?')], 'UME'), { kind: 'ask', why: 'asked after your reply' });
  assert.deepEqual(judgeThread([m('UA', 'q?'), m('UME', 'answer'), m('UA', 'thanks')], 'UME'), { kind: 'new', why: 'new reply after yours' });
  assert.equal(judgeThread([m('UME', 'heads up'), m('UA', 'ok'), m('UB', 'ok')], 'UME')?.kind, 'new', 'replies to your own post are new, not ignored');
  assert.equal(judgeThread([m('UA', 'a'), m('UB', 'b')], 'UME')?.why, '1 reply, none from you');
  assert.equal(judgeThread([m('UA', 'q?'), m('UME', 'done'), m('UA', 'see <https://x.dev/a?b=1|this>')], 'UME')?.kind, 'new', 'a ? inside a link is not a question');
  assert.equal(judgeThread([{ ts: '1', bot_id: 'B1', text: 'deploy done' }], 'UME'), undefined, 'bots never wait on you');
  assert.equal(judgeThread([m('UA', 'joined'), { ...m('UA'), subtype: 'channel_join' }], 'UME')?.why, 'no reply from you yet');
});

test('Slack markup reads as plain text', () => {
  const who = new Map([['UME', 'Alex']]);
  assert.equal(plain('<@UME> see <#C1|harbor-dev> and <https://x.dev/a|the doc> &amp; <!here>', who), '@Alex see #harbor-dev and the doc & @here');
  assert.equal(plain('<@UX> at <https://x.dev>', who), '@someone at https://x.dev');
});

test('Claude Code sources may only use tools that read', async () => {
  const { looksReadOnly } = await import('../src/core/follow/claude');
  for (const t of ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__get_thread', 'mcp__slack__slack_read_channel', 'mcp__atlassian__getJiraIssue', 'mcp__atlassian__searchJiraIssuesUsingJql', 'mcp__outlook__list-mail-messages'])
    assert.equal(looksReadOnly(t), true, t);
  for (const t of [
    'mcp__claude_ai_Gmail__send_message',
    'mcp__claude_ai_Gmail__create_draft',
    'mcp__claude_ai_Gmail__label_thread',
    'mcp__slack__slack_send_message',
    'mcp__atlassian__editJiraIssue',
    'mcp__atlassian__addCommentToJiraIssue',
    'mcp__outlook__send-mail',
    'mcp__x__atlassianUserInfo',
    // Reach any address, or write under a reading name.
    'mcp__fetch__fetch',
    'mcp__x__fetch_url',
    'mcp__x__find_and_replace',
    'mcp__x__get_or_insert',
    'mcp__x__query_and_approve',
  ])
    assert.equal(looksReadOnly(t), false, t);
});

test('Claude Code checks: no built-in tools, dontAsk, writers denied, and the prompt survives the list flags', async () => {
  const { claudeArgs, checkWithClaude, gateScript } = await import('../src/core/follow/claude');
  const args = claudeArgs('the prompt', {}, ['mcp__a__get_x', 'mcp__a__list_y'], ['mcp__a__send_z'], '/tmp/x y/gate.sh');
  assert.equal(args[args.length - 1], 'the prompt');
  assert.ok(args.includes(`--settings=${JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: "'/tmp/x y/gate.sh'" }] }] } })}`));

  // The gate: only the picked tools pass, whatever settings allow; a second tool name in the input is refused.
  const { execFileSync } = await import('node:child_process');
  const gdir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-gate-test-')));
  writeFileSync(path.join(gdir, 'gate.sh'), gateScript(['mcp__g__search_threads', 'bad name; rm -rf /']), { mode: 0o700 });
  const gate = (input: object) => {
    try {
      execFileSync('/bin/sh', [path.join(gdir, 'gate.sh')], { input: JSON.stringify(input), stdio: ['pipe', 'ignore', 'ignore'] });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };
  assert.equal(gate({ tool_name: 'mcp__g__search_threads', tool_input: { q: 'x' } }), 0);
  assert.equal(gate({ tool_name: 'mcp__g__send_message', tool_input: {} }), 2);
  assert.equal(gate({ tool_name: 'mcp__g__send_message', tool_input: { tool_name: 'mcp__g__search_threads' } }), 2);
  assert.equal(gate({ tool_input: {} }), 2);
  // --json-schema answers through Claude Code's StructuredOutput tool; refusing it leaves no answer.
  assert.equal(gate({ tool_name: 'StructuredOutput', tool_input: { items: [] } }), 0);
  writeFileSync(path.join(gdir, 'none.sh'), gateScript([]), { mode: 0o700 });
  const none = (input: object) => {
    try {
      execFileSync('/bin/sh', [path.join(gdir, 'none.sh')], { input: JSON.stringify(input), stdio: ['pipe', 'ignore', 'ignore'] });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };
  assert.equal(none({ tool_name: 'StructuredOutput', tool_input: { tools: [] } }), 0, 'finding tools still answers');
  assert.equal(none({ tool_name: 'mcp__g__search_threads', tool_input: {} }), 2, 'and still calls nothing');
  assert.ok(!gateScript(['bad name; rm -rf /']).includes('rm -rf'), 'only real tool names reach the script');
  assert.deepEqual(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 4), ['--tools', '', '--permission-mode', 'dontAsk']);
  assert.ok(args.includes('--allowedTools=mcp__a__get_x,mcp__a__list_y'));
  assert.ok(args.includes('--disallowedTools=mcp__a__send_z'));

  // A stand-in for the CLI: records what it was given and answers like `claude -p --output-format json`.
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-fakeclaude-')));
  const bin = path.join(dir, 'claude');
  const answer = {
    type: 'result',
    is_error: false,
    result: '',
    structured_output: {
      items: [
        { id: 't-1', where: 'Gmail', title: 'Invoice question', from: 'Ana', at: '2026-11-03T10:00:00Z', url: 'javascript:alert(1)', kind: 'ask', why: 'asked you about the invoice' },
        { id: 't-1', where: 'Gmail', title: 'Original', at: '2026-11-02T10:00:00Z', kind: 'new' },
        { id: 'old', where: 'Gmail', title: 'Old mail', at: '2026-10-01T10:00:00Z', kind: 'new' },
        { id: 't-2', where: '', title: 'Release notes', at: 'not a date', url: 'https://mail.example.com/t-2', kind: 'urgent' },
      ],
    },
  };
  writeFileSync(bin, `#!/bin/sh\nprintf '%s\\0' "$@" > "${dir}/args"\ncat <<'JSON'\n${JSON.stringify(answer)}\nJSON\n`);
  chmodSync(bin, 0o755);
  const src = { id: 's1', kind: 'claude' as const, label: 'Billing email', enabled: true, everyMin: 30, lookbackDays: 3, watch: 'billing mail', tools: ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__send_message'] };
  const found = ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__get_thread', 'not a tool; rm -rf'];
  const items = await checkWithClaude(dir, 'Harbor', src, Date.parse('2026-11-01T00:00:00Z'), found, bin);
  const given = readFileSync(path.join(dir, 'args'), 'utf8').split('\0').slice(0, -1);
  assert.ok(given.includes('--allowedTools=mcp__claude_ai_Gmail__search_threads'), 'the write tool never reaches the allow list');
  assert.ok(given.includes('--disallowedTools=mcp__claude_ai_Gmail__send_message,mcp__claude_ai_Gmail__get_thread'), 'every other tool is denied; junk names never get through');
  assert.ok(given.some((a) => a.startsWith('--settings=') && a.includes('PreToolUse')), 'the gate is always on');
  assert.match(given[given.length - 1], /billing mail[\s\S]*since 2026-11-01[\s\S]*Never send/);

  assert.equal(items.length,2);
  assert.match(given[given.length-1], /replies on older threads/);
  assert.equal(items[0].title,'Invoice question');
  assert.equal(items[0].id, 's1:t-1');
  assert.equal(items[0].url, undefined, 'only http(s) links are kept');
  assert.equal(items[0].at, Date.parse('2026-11-03T10:00:00Z'));
  assert.equal(items[1].where, 'Billing email');
  assert.equal(items[1].kind, 'new');
  assert.equal(items[1].at, 0, 'no date: the follower keeps the earlier time or uses now');

  writeFileSync(bin, `#!/bin/sh\necho '{"structured_output":{"status":"unavailable"}}'\n`);
  await assert.rejects(checkWithClaude(dir, 'Harbor', src, 0, found, bin), /usable list/, 'an incomplete reply cannot replace saved results with a successful empty read');
  await assert.rejects(checkWithClaude(dir, 'Harbor', { ...src, tools: ['mcp__claude_ai_Gmail__send_message'] }, 0, [], bin), /read-only tool/);
});

test('Following Slack: checks, marks done, and brings a thread back when someone writes again', async () => {
  const now = Math.floor(Date.now() / 1000);
  const ts = (n: number) => `${now - n}.000100`;
  const history = [
    { ...m('UANA', 'Can you review the runbook, <@UME>?', ts(600)) },
    { ...m('UBEN', 'Is the merge check safe?', ts(500)), reply_count: 1 },
    { ...m('UBEN', 'AENR phase G landed', ts(400)), reply_count: 2 },
    { ts: ts(300), bot_id: 'B1', text: 'deploy finished' },
    { ...m('UME', 'My own update', ts(200)) },
    // Started five days ago, outside the three-day look-back; Ana asks today.
    { ...m('UBEN', 'Old design question', ts(5 * 86_400)), reply_count: 1, latest_reply: ts(100) },
  ];
  const replies: Record<string, object[]> = {
    [ts(600)]: [history[0]],
    [ts(500)]: [history[1], m('UME', 'Yes, it writes nothing', ts(450))],
    [ts(400)]: [history[2], m('UME', 'Nice', ts(350)), m('UBEN', 'Thanks!', ts(340))],
    [ts(5 * 86_400)]: [history[5], m('UANA', '<@UME> is this still the plan? <https://x.dev/a?b=1|doc>', ts(100))],
  };
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const method = url.pathname.split('/').pop()!;
    calls.push(method);
    const ok = (body: object) => res.end(JSON.stringify({ ok: true, ...body }));
    if (req.headers.authorization !== 'Bearer xoxp-test') return res.end(JSON.stringify({ ok: false, error: 'invalid_auth' }));
    if (method === 'auth.test') return ok({ user_id: 'UME', user: 'me', team: 'Acme', url: 'https://acme.slack.com/' });
    if (method === 'conversations.list') return ok({ channels: [{ id: 'C0DEV0001', name: 'harbor-dev' }] });
    if (method === 'conversations.history') return ok({ messages: history });
    if (method === 'conversations.replies') return ok({ messages: replies[url.searchParams.get('ts')!] ?? [] });
    if (method === 'users.info') return ok({ user: { name: url.searchParams.get('user')!.toLowerCase(), profile: { display_name: { UANA: 'Ana', UBEN: 'Ben', UME: 'Me' }[url.searchParams.get('user')!] } } });
    res.end(JSON.stringify({ ok: false, error: 'unknown_method' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.NETHOS_SLACK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  try {
    const { Follower } = await import('../src/core/follow');
    const project = { id: 'p1', slug: 'harbor-test', name: 'Harbor', root: DATA };
    const snap = { projects: [project] };
    const follower = new Follower({ current: async () => snap, snapshot: snap } as never);
    // An empty replacement must never double as a request to delete the shared token.
    await assert.rejects(follower.saveSlackToken('p1', '  '), /Enter a Slack token/);
    // Every Slack read below goes to the local server, never to slack.com.
    let v = await follower.saveSource('p1', { kind: 'slack', channels: ['#harbor-dev'] });
    assert.equal(v.sources[0].label, '#harbor-dev');
    assert.equal(v.slack.from, 'env');
    await (follower as unknown as { check: (p: object, id: string) => Promise<void> }).check(project, v.sources[0].id);
    v = await follower.view('p1');
    assert.equal(v.sources[0].status.error, undefined);
    assert.deepEqual(
      v.items.map((i) => [i.title, i.kind, i.why, i.from]),
      [
        ['Old design question', 'ask', 'mentions you', 'Ana'],
        ['AENR phase G landed', 'new', 'new reply after yours', 'Ben'],
        ['Can you review the runbook, @Me?', 'ask', 'mentions you', 'Ana'],
      ],
    );
    const runbook = v.items[2];
    assert.equal(runbook.url, `https://acme.slack.com/archives/C0DEV0001/p${ts(600).replace('.', '')}`);
    assert.ok(!calls.some((c) => !/^(auth\.test|conversations\.(list|history|replies)|users\.info)$/.test(c)), `only reads: ${[...new Set(calls)]}`);

    v = await follower.markDone('p1', [runbook.id], true);
    assert.deepEqual(v.items.map((i) => i.title), ['Old design question', 'AENR phase G landed']);
    assert.equal(v.done, 1);

    // Ana writes again: the thread is back.
    history[0] = { ...history[0], reply_count: 1 } as (typeof history)[0];
    replies[ts(600)] = [history[0], m('UANA', 'Still need you on section 3', `${now + 5}.000100`)];
    await (follower as unknown as { check: (p: object, id: string) => Promise<void> }).check(project, v.sources[0].id);
    v = await follower.view('p1');
    assert.equal(v.items.length, 3);
    assert.equal(v.items.find((i) => i.id === runbook.id)?.snippet, 'Still need you on section 3');

    const home = await follower.everywhere();
    assert.deepEqual(home.map((h) => [h.projectId, h.items.length, h.sources, h.errors]), [['p1', 3, 1, 0]]);
    assert.ok(readFileSync(path.join(DATA, 'follow', 'harbor-test.json'), 'utf8').includes('"done"'));
    assert.ok(!readFileSync(path.join(DATA, 'follow', 'harbor-test.json'), 'utf8').includes('xoxp'), 'the token is never written to the data folder');
  } finally {
    server.close();
  }
});

test('Home snippets: markdown marks go, identifiers stay', async () => {
  const { plainText } = await import('../src/core/home');
  assert.equal(plainText('**Fix** `PORTAL-FU-20` on main_stable now?\n\n- [MR](https://x) ready\n```\ncode\n```'), 'Fix PORTAL-FU-20 on main_stable now? MR ready');
});

test('Connecting MCP servers: checked input, no secret in Claude Code’s config, a helper that only reads the Keychain', async () => {
  const { cleanServer, helperScript, serverConfig } = await import('../src/core/follow/mcp');
  assert.throws(() => cleanServer({ name: 'bad name', transport: 'http', url: 'https://x.dev/mcp' }, false), /Name/);
  assert.throws(() => cleanServer({ name: 'jira', transport: 'http', url: 'ftp://x.dev' }, false), /https/);
  assert.throws(() => cleanServer({ name: 'jira', transport: 'http', url: 'http://bugs.corp/mcp', auth: 'token' }, true), /only goes over https/);
  assert.throws(() => cleanServer({ name: 'jira', transport: 'http', url: 'https://x.dev', auth: 'token', header: 'X Bad' }, true), /Header/);
  assert.throws(() => cleanServer({ name: 'bugs', transport: 'stdio', command: 'npx' }, true), /environment variable/);
  assert.equal(cleanServer({ name: 'local', transport: 'http', url: 'http://127.0.0.1:9/mcp', auth: 'token' }, true).auth, 'token', 'plain http is fine on this Mac');

  const slack = cleanServer({ name: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', clientId: '123.456', callbackPort: 3118 }, false);
  assert.deepEqual(serverConfig(slack), { type: 'http', url: 'https://mcp.slack.com/mcp', oauth: { clientId: '123.456', callbackPort: 3118 } });

  const bugs = cleanServer({ name: 'bugs', transport: 'http', url: 'https://bugs.example.com/mcp', auth: 'token', header: 'X-Api-Key', scheme: '' }, true);
  const helper = '/fixtures/me/Library/Application Support/Nethos/data/mcp/p/bugs.sh';
  assert.deepEqual(serverConfig(bugs, helper), { type: 'http', url: 'https://bugs.example.com/mcp', headersHelper: `'${helper}'` }, 'quoted: Claude Code runs it through a shell');
  const script = helperScript(bugs, 'mcp:p:bugs');
  assert.match(script, /security find-generic-password -s Nethos -a 'mcp:p:bugs' -w/);
  assert.match(script, /printf '\{"X-Api-Key":"%s"\}' "\$t"/);

  const local = cleanServer({ name: 'tracker', transport: 'stdio', command: 'npx', args: ['-y', '@acme/tracker-mcp'], envVar: 'TRACKER_KEY' }, true);
  assert.deepEqual(serverConfig(local, '/h/tracker.sh'), { type: 'stdio', command: '/h/tracker.sh', args: ['npx', '-y', '@acme/tracker-mcp'] });
  assert.match(helperScript(local, 'mcp:p:tracker'), /TRACKER_KEY=\$\(.*\) \|\| exit 1\nexport TRACKER_KEY\nexec "\$@"/);
});

test('Slack mentions anywhere: search finds the thread, and it lands in Everywhere', async () => {
  const now = Math.floor(Date.now() / 1000);
  const ts = (n: number) => `${now - n}.000200`;
  const root = { ...m('UBEN', 'Release plan for Q4', ts(3000)), reply_count: 2 };
  const queries: string[] = [];
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const method = url.pathname.split('/').pop()!;
    calls.push(method);
    const ok = (body: object) => res.end(JSON.stringify({ ok: true, ...body }));
    if (method === 'auth.test') return ok({ user_id: 'UME', user: 'me', team: 'Acme', url: 'https://acme.slack.com/' });
    if (method === 'search.messages') {
      queries.push(url.searchParams.get('query')!);
      return ok({
        messages: {
          matches: [
            // A mention inside a thread: the permalink names the thread.
            { ts: ts(100), channel: { id: 'C0OPS0001', name: 'ops' }, permalink: `https://acme.slack.com/archives/C0OPS0001/p1?thread_ts=${ts(3000)}&cid=C0OPS0001` },
            { ts: ts(90), channel: { id: 'C0OPS0001', name: 'ops' }, permalink: `https://acme.slack.com/archives/C0OPS0001/p2?thread_ts=${ts(3000)}&cid=C0OPS0001` },
          ],
          paging: { pages: 1 },
        },
      });
    }
    if (method === 'conversations.replies') return ok({ messages: [root, m('UME', 'Draft is up', ts(2000)), m('UANA', '<@UME> can we cut scope?', ts(100))] });
    if (method === 'users.info') return ok({ user: { profile: { display_name: { UANA: 'Ana', UBEN: 'Ben', UME: 'Me' }[url.searchParams.get('user')!] } } });
    res.end(JSON.stringify({ ok: false, error: 'unknown_method' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.NETHOS_SLACK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  try {
    const { Follower, EVERYWHERE } = await import('../src/core/follow');
    const snap = { projects: [] };
    const follower = new Follower({ current: async () => snap, snapshot: snap } as never);
    let v = await follower.saveSource(EVERYWHERE, { kind: 'slack', slackMode: 'mentions', lookbackDays: 30 });
    assert.equal(v.sources[0].label, 'Slack mentions');
    assert.equal(v.sources[0].channels, undefined);
    await (follower as unknown as { check: (p: object, id: string) => Promise<void> }).check({ id: EVERYWHERE, slug: '_everywhere' }, v.sources[0].id);
    v = await follower.view(EVERYWHERE);
    assert.equal(v.sources[0].status.error, undefined);
    // Two mentions in one thread make one item.
    assert.deepEqual(v.items.map((i) => [i.title, i.kind, i.where, i.from]), [['Release plan for Q4', 'ask', '#ops', 'Ana']]);
    assert.match(queries[0], /^<@UME> after:\d{4}-\d{2}-\d{2}$/);
    assert.ok(!calls.some((c) => !/^(auth\.test|search\.messages|conversations\.replies|users\.info)$/.test(c)), `only reads: ${[...new Set(calls)]}`);
    const every = await follower.everywhere();
    assert.equal(every[0].projectId, EVERYWHERE);
    assert.equal(every[0].list[0].slackMode, 'mentions');
  } finally {
    server.close();
  }
});

test('Connected tools: claude mcp list lines, every state', async () => {
  const { parseMcpList, toolKey } = await import('../src/core/tools');
  const out = [
    'Checking MCP server health…',
    '',
    'claude.ai Gmail: https://gmail.mcp.claude.com/mcp - ✔ Connected',
    'plugin:design:slack: https://mcp.slack.com/mcp (HTTP) - ! Needs authentication',
    'bugs: http://127.0.0.1:4555/mcp (HTTP) - ✘ Failed to connect — HTTP 401: token rejected',
    'local-tool: node /fixtures/me/tool.js --port 3 - ✔ Connected',
    'pending: npx thing - ⏸ Pending approval',
  ].join('\n');
  assert.deepEqual(
    parseMcpList(out).map((t) => [t.name, t.key, t.target, t.state, t.detail]),
    [
      ['claude.ai Gmail', 'claude_ai_Gmail', 'https://gmail.mcp.claude.com/mcp', 'connected', undefined],
      ['plugin:design:slack', 'plugin_design_slack', 'https://mcp.slack.com/mcp', 'needs-sign-in', undefined],
      ['bugs', 'bugs', 'http://127.0.0.1:4555/mcp', 'failed', 'HTTP 401: token rejected'],
      ['local-tool', 'local-tool', 'node /fixtures/me/tool.js --port 3', 'connected', undefined],
      ['pending', 'pending', 'npx thing', 'pending', undefined],
    ],
  );
  assert.equal(toolKey('claude.ai Google Drive'), 'claude_ai_Google_Drive');

  const { setRelevant, hiddenTools } = await import('../src/core/tools');
  setRelevant('p1', 'claude_ai_Gmail', false);
  setRelevant('p1', 'bugs', false);
  setRelevant('p1', 'bugs', true);
  assert.deepEqual(hiddenTools(), { p1: ['claude_ai_Gmail'] });
  setRelevant('p1', 'claude_ai_Gmail', true);
  assert.deepEqual(hiddenTools(), {});
});

test('Home layout: only known sections, sane sizes, saved where the data lives', async () => {
  const { cleanLayout, loadLayout, saveLayout, DEFAULT_LAYOUT } = await import('../src/core/home');
  assert.deepEqual(loadLayout(), DEFAULT_LAYOUT);
  const raw = {
    sections: [
      { id: 'numbers', type: 'numbers', cols: 40 },
      { id: 'numbers', type: 'needs', cols: 6 },
      { id: 'b', type: 'branches', cols: 1, height: 20, states: ['ready', 'merged', 'x'] },
      { id: 's-1', type: 'source', cols: 6.4, height: 480, projectId: '~everywhere', sourceId: 'abc123', only: 'ask', preset: 'slack-waiting', extra: 'dropped' },
      { id: 'bad id!', type: 'needs', cols: 6 },
      { id: 'x', type: 'script', cols: 6 },
    ],
  };
  const clean = cleanLayout(raw);
  assert.deepEqual(clean.sections, [
    { id: 'numbers', type: 'numbers', cols: 12 },
    { id: 'b', type: 'branches', cols: 3, height: 140, states: ['ready'] },
    { id: 's-1', type: 'source', cols: 6, height: 480, projectId: '~everywhere', sourceId: 'abc123', only: 'ask', preset: 'slack-waiting' },
  ]);
  saveLayout(raw);
  assert.deepEqual(loadLayout(), clean);
  assert.ok(readFileSync(path.join(DATA, 'home-layout.json'), 'utf8').includes('"s-1"'));
  // Everything removed is a layout too.
  saveLayout({ sections: [] });
  assert.deepEqual(loadLayout().sections, []);
});

test('Appearance defaults to light and remembers an explicit system or dark preference', async () => {
  const { cleanAppearance, loadAppearance, saveAppearance } = await import('../src/core/appearance');
  assert.deepEqual(loadAppearance(), { theme: 'light', glass: false });
  for (const entry of [null, {}, { theme: 'neon', glass: 'yes' }]) {
    assert.deepEqual(cleanAppearance(entry), { theme: 'light', glass: false });
  }
  saveAppearance({ theme: 'system' });
  assert.deepEqual(loadAppearance(), { theme: 'system', glass: false });
  assert.deepEqual(saveAppearance({ theme: 'dark', glass: true, extra: '<script>' }), { theme: 'dark', glass: true });
  assert.deepEqual(loadAppearance(), { theme: 'dark', glass: true });
  assert.deepEqual(JSON.parse(readFileSync(path.join(DATA, 'appearance.json'), 'utf8')), { theme: 'dark', glass: true });
});

test('sky backdrops round-trip independently of theme and glass, with Off compatible with older preferences', async () => {
  const { cleanAppearance, loadAppearance, saveAppearance } = await import('../src/core/appearance');
  for (const sky of ['sunrise', 'daylight', 'evening', 'aurora', 'auto']) {
    const look = { theme: 'dark', glass: true, sky };
    assert.deepEqual(saveAppearance(look), look);
    assert.deepEqual(loadAppearance(), look);
  }
  for (const sky of ['off', '', 'unknown', null, {}]) {
    assert.deepEqual(cleanAppearance({ theme: 'light', glass: true, sky }), { theme: 'light', glass: true });
  }
  assert.deepEqual(saveAppearance({ theme: 'dark', glass: true }), { theme: 'dark', glass: true });
  assert.equal(loadAppearance().sky, undefined);
});

test('only the automatic backdrop follows the four local time boundaries', async () => {
  const { skyAt } = await import('../src/core/appearance-options');
  for (const [hour, sky] of [[0,'aurora'],[4,'aurora'],[5,'sunrise'],[8,'sunrise'],[9,'daylight'],
    [16,'daylight'],[17,'evening'],[20,'evening'],[21,'aurora'],[23,'aurora']] as const) {
    assert.equal(skyAt('auto',hour),sky);
    assert.equal(skyAt('evening',hour),'evening');
    assert.equal(skyAt(undefined,hour),undefined);
  }
});
