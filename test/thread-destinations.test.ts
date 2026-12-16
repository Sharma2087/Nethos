// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Project, Session, Snapshot } from '../src/core/types';
import type { ThreadDetail } from '../src/core/coord/types';
const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-native-route-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
let destinations: typeof import('../src/core/coord/destinations');
let delivery: typeof import('../src/core/coord/deliver');
before(async () => {
  destinations = await import('../src/core/coord/destinations');
  delivery = await import('../src/core/coord/deliver');
});

function chat(extra: Partial<Session> = {}): Session {
  return { id: 'codex:qa-session-alpha', nativeId: 'qa-session-alpha', title: 'Check compatibility',
    projectId: 'harbor', tool: 'codex', kind: 'main', cwd: '/qa/harbor', updatedAt: 100,
    meta: { originator: 'codex_app' }, ...extra };
}
function launcher(result = { code: 0, stdout: '', stderr: '' }) {
  const calls: { command: string; args: string[] }[] = [];
  return { calls, isFolder: (dir: string) => dir.startsWith('/qa/'), claudeBinary: () => '/qa/claude',
    run: async (command: string, args: string[]) => { calls.push({ command, args }); return result; } };
}

test('chat links are bound to provider, native identity, project and checkout despite identical titles', async () => {
  const host = launcher();
  const original = chat();
  const [link] = destinations.threadDestinations(original, host);
  assert.equal(link.label, 'Open this chat in Codex');
  for (const other of [chat({ id: 'codex:qa-session-beta', nativeId: 'qa-session-beta' }),
    chat({ projectId: 'another-project' }), chat({ worktreePath: '/qa/second' }),
    chat({ meta: { originator: 'exec' } }), chat({ nativeId: '../untrusted' })]) {
    await assert.rejects(destinations.requestDestination(other, link.key, host), /destination changed/);
  }
  assert.equal(host.calls.length, 0);
  assert.deepEqual(await destinations.requestDestination(original, link.key, host), { kind: 'chat', message: 'Requested this chat in Codex.' });
  assert.deepEqual(host.calls, [{ command: 'open', args: ['-b', 'com.openai.codex', 'codex://threads/qa-session-alpha'] }]);
});

test('a refused native Claude request leaves fallback selection with the user', async () => {
  const s = chat({ id: 'claude:qa-session-alpha', tool: 'claude', meta: { desktopRecord: true } });
  const host = launcher({code: 0, stdout: 'Download Claude Desktop to continue', stderr: ''});
  const [exact, app] = destinations.threadDestinations(s, host);
  assert.deepEqual([exact.label, app.label], ['Open this chat in Claude', 'Open Claude']);
  await assert.rejects(destinations.requestDestination(s, exact.key, host), /did not confirm/);
  assert.deepEqual(host.calls, [{ command: '/qa/claude', args: ['--desktop', '--resume', 'qa-session-alpha'] }]);
  const result = await destinations.requestDestination(s, app.key, host);
  assert.equal(result.kind, 'app');
  assert.match(result.message, /Choose the conversation/);
  assert.deepEqual(host.calls[1], { command: 'open', args: ['-b', 'com.anthropic.claudefordesktop'] });
});

test('Claude must name the selected chat before the UI reports a launch request', async () => {
  const s = chat({ id: 'claude:qa-session-alpha', tool: 'claude', meta: { entrypoint: 'cli' } });
  for (const stdout of ['', 'Opening session qa-session-beta in Claude Desktop']) {
    const host = launcher({ code: 0, stdout, stderr: '' });
    const [route] = destinations.threadDestinations(s, host);
    await assert.rejects(destinations.requestDestination(s, route.key, host), /did not confirm/);
  }
  const host = launcher({ code: 0, stdout: 'Opening session qa-session-alpha in Claude Desktop', stderr: '' });
  const [route] = destinations.threadDestinations(s, host);
  assert.equal((await destinations.requestDestination(s, route.key, host)).message, 'Requested this chat in Claude.');
});

test('client, session kind, folder and activity determine the precise available action', () => {
  const host = launcher();
  const claude = chat({ id: 'claude:qa-session-alpha', tool: 'claude', meta: { entrypoint: 'cli' } });
  const kinds = (s: Session) => destinations.threadDestinations(s, host).map(d => d.kind);
  assert.deepEqual(kinds(claude), ['chat', 'terminal']);
  assert.deepEqual(kinds({ ...claude, live: true }), ['terminal']);
  assert.deepEqual(kinds({ ...claude, busy: true }), ['terminal']);
  assert.deepEqual(kinds({ ...claude, cwd: '/gone' }), []);
  assert.deepEqual(kinds(chat({ tool: 'cursor' })), ['checkout']);
  assert.deepEqual(kinds(chat({ tool: 'cursor', cwd: '/gone' })), []);
  assert.deepEqual(kinds(chat({ kind: 'side' })), ['app']);
  assert.deepEqual(kinds(chat({ nativeId: '' })), ['app']);
  assert.deepEqual(kinds(chat({ meta: {} })), ['terminal']);
  assert.deepEqual(kinds(chat({ meta: { originator: 'codex_cli_rs' } })), ['chat', 'terminal']);
  assert.deepEqual(destinations.threadDestinations({ ...claude, meta: { desktopRecord: true } }, { ...host, claudeBinary: () => undefined }).map(d => d.kind), ['app']);
});

test('an app launcher failure does not open a different destination or start a turn', async () => {
  const s = chat();
  const host = launcher({code: 1, stderr: 'No handler for this URL', stdout: ''});
  await assert.rejects(destinations.requestDestination(s, destinations.threadDestinations(s, host)[0].key, host), /No handler/);
  assert.equal(host.calls.length, 1);
  for (const x of [chat({closed:true}), chat({busy:true}), chat({kind:'side'}), chat({live:true})])
    assert.equal(delivery.canSend(x, true).ok, false);
});

test('the Codex queue requires an exact open main thread and an unambiguous destination', () => {
  const nativeId = '01912345-0123-4567-890a-0123456789ab';
  const s = chat({id:'codex:' + nativeId, nativeId, cwd:scratch, live:true});
  const key = delivery.codexQueueTarget(s, 'working');
  assert.ok(key);
  for (const change of [{live:false}, {tool:'claude'}, {kind:'review'}, {closed:true}, {id:'codex:other'},
    {id:'codex:exact-title',nativeId:'exact-title'}, {waiting:'Review permissions'}, {projectId:undefined},
    {status:{strength:'stale'}}] as Partial<Session>[]) {
    assert.equal(delivery.codexQueueTarget({...s,...change},'working'),undefined);
  }
  assert.equal(delivery.codexQueueTarget(s,'approval'),undefined);
  assert.notEqual(delivery.codexQueueTarget({...s,branch:'other'},'working'),key);
});

test('native Codex queue accepts one literal follow-up without opening, resuming or silently using the mailbox', async t => {
  const [{Coordinator}, {saveSettings, DEFAULT_SETTINGS}] = await Promise.all([import('../src/core/coord'), import('../src/core/settings')]);
  const bin = path.join(scratch,'fake-codex'), log = path.join(scratch,'queue-log');
  writeFileSync(bin, '#!' + process.execPath + '\n' + `
    const args = process.argv.slice(2);
    if (args.join(' ') === 'queue --help') { console.log('codex queue --thread ID --message TEXT'); process.exit(0); }
    require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(args)+'\\n');
    if (args.at(-1).includes('FAIL')) { console.error(args.at(-1)); process.exit(1); }`, {mode:0o700});
  saveSettings({...DEFAULT_SETTINGS, agent:{...DEFAULT_SETTINGS.agent, codexPath:bin}});
  t.after(()=>saveSettings(DEFAULT_SETTINGS));
  const nativeId = '01912345-0123-4567-890a-0123456789ab';
  const s = chat({id:'codex:' + nativeId, nativeId, cwd:scratch, live:true});
  const project: Project = { id:'harbor', slug:'harbor', name:'Harbor', root:scratch, commonDir:'', baseBranch:'main', branches:[], worktrees:[], remotes:[], signals:[], sessionIds:[s.id], lastActivityAt:100 };
  const snapshot = {generatedAt:Date.now(),projects:[project],sessions:[s],sources:[]} as unknown as Snapshot;
  const settings = {coord:{ ...DEFAULT_SETTINGS.coord, send:false }};
  const coord = new Coordinator({snapshot,current:async()=>snapshot,settings} as unknown as import('../src/core/engine').Engine);
  const initial = await coord.thread(s.id);
  assert.equal(initial.deliver.codexQueue,undefined);
  assert.ok(initial.deliver.canEnableSending);
  settings.coord.send = true;
  const target = (await coord.thread(s.id)).deliver.codexQueue!;
  assert.ok(target);
  const reply = '--resume\nCheck "same name" and $PATH';
  const post = (text: string) => coord.queueCodex(s.id,target,text,()=>{});
  s.branch = 'changed';
  await assert.rejects(post(reply), /changed/);
  s.branch = undefined;
  await assert.rejects(coord.queueCodex(s.id,target,reply,()=>{ throw new Error('stale draft'); }), /stale draft/);
  await post(reply);
  assert.deepEqual(JSON.parse(readFileSync(log,'utf8')), ['queue','--thread',nativeId,'--message='+reply]);
  assert.deepEqual((await coord.thread(s.id)).deliver.queued,[]);
  await assert.rejects(post('FAIL private message'), e => /before retrying/.test(String(e)) && !String(e).includes('private message'));
  settings.coord.send = false;
  await assert.rejects(post(reply),/changed/);
  assert.equal(readFileSync(log,'utf8').trim().split('\n').length,2);
});

test('scratch window opens its selected synthetic chat only, and a launch leaves delivery history unchanged', async t => {
  const [{startServer}, {Engine}, {Follower}, {saveSettings, DEFAULT_SETTINGS}] = await Promise.all([
    import('../src/server'), import('../src/core/engine'), import('../src/core/follow'), import('../src/core/settings')]);
  const log = path.join(scratch, 'launch-log');
  writeFileSync(path.join(scratch, 'open'), '#!' + process.execPath + '\nrequire("fs").appendFileSync(' + JSON.stringify(log) + ',JSON.stringify(process.argv.slice(2))+"\\n")', {mode: 0o700});
  const previous = process.env.PATH;
  process.env.PATH = scratch + path.delimiter + previous;
  t.after(() => { process.env.PATH = previous; });
  const a = chat({cwd: scratch}), b = chat({cwd: scratch, id: 'codex:qa-session-beta', nativeId: 'qa-session-beta'});
  const project: Project = { id:'harbor', slug:'harbor', name:'Harbor', root:scratch, commonDir:'', baseBranch:'main', branches:[], worktrees:[], remotes:[], signals:[], sessionIds:[a.id,b.id], lastActivityAt:100 };
  const snapshot = { generatedAt:100, projects:[project], sessions:[a,b], sources:[] } as unknown as Snapshot;
  t.mock.method(Engine.prototype,'start', () => {});
  t.mock.method(Follower.prototype,'start', () => {});
  t.mock.method(Engine.prototype,'current', async () => snapshot);
  saveSettings({...DEFAULT_SETTINGS,refreshSeconds:0,sources:{claude:false,codex:false,cursor:false}});
  const server = await startServer({port:0,uiDir:scratch});
  t.after(() => server.close());
  const record = JSON.parse(readFileSync(path.join(scratch, 'run.json'), 'utf8')).recordToken;
  const base = 'http://127.0.0.1:' + server.port + '/api/thread';
  const detail = async (id: string): Promise<ThreadDetail> => (await fetch(base + '?id=' + encodeURIComponent(id), {headers:{'x-nethos-token':server.token}})).json() as Promise<ThreadDetail>;
  const open = (thread: string, destination: string, token = server.token) => fetch(base + '/open', {
    method:'POST', headers:{'x-nethos-token':token, 'content-type':'application/json'}, body:JSON.stringify({thread,destination}) });
  const initial = await detail(a.id);
  const key = initial.destinations[0].key;
  assert.equal((await open(a.id,key,record)).status,401);
  assert.equal((await open(b.id,key)).status,400);
  assert.equal((await open(a.id,'')).status,400);
  const launched = await open(a.id,key);
  assert.equal(launched.status,200);
  assert.equal((await launched.json()).kind,'chat');
  assert.deepEqual(readFileSync(log,'utf8').trim(),JSON.stringify(['-b', 'com.openai.codex', 'codex://threads/qa-session-alpha']));
  assert.deepEqual((await detail(a.id)).deliver.queued,initial.deliver.queued);
});
