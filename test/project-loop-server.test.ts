// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Project, Snapshot } from '../src/core/types';
import type { ThreadView } from '../src/core/coord/types';
import type { CheckView } from '../src/core/loops/codex-check';
import type { LoopDraft } from '../src/core/loops/preview';
import type { AgentProvider, AskInput } from '../src/core/agent/types';

test('window-only workflow preview and one supervised synthetic Codex answer on an isolated server', async (t) => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-loop-api-'));
  const dir = path.join(scratch, 'data');
  mkdirSync(dir);
  process.env.NETHOS_DATA = dir;
  process.env.NETHOS_NO_SECRETS = '1';
  const { startServer } = await import('../src/server');
  const { Engine } = await import('../src/core/engine');
  const { Coordinator } = await import('../src/core/coord');
  const { Follower } = await import('../src/core/follow');
  const { saveSettings, DEFAULT_SETTINGS } = await import('../src/core/settings');
  const fake = path.join(scratch, 'fake-codex');
  const count = path.join(scratch, 'responses');
  const waitForHelp = path.join(scratch,'delay-help');
  const started = path.join(scratch,'started');
  writeFileSync(
    fake,
    '#!' +
      process.execPath +
      '\n' +
      `
if(process.argv[2]==='--version') { console.log('1.2.3'); process.exit(0); }
if(process.argv[2]==='--help') {
  while (require('node:fs').existsSync(${JSON.stringify(waitForHelp)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
  console.log('app-server\\nacp\\n--no-session-persistence --session-id --input-format --output-format --permission-prompts --restricted --safe-mode --strict-mcp-config'); process.exit(0); }
require('node:fs').appendFileSync(${JSON.stringify(started)},'start\\n');
const send = frame => process.stdout.write(JSON.stringify(frame)+'\\n');
const th='scratch-thread', turn='scratch-turn', item='scratch-item';
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const f=JSON.parse(line);
  if(f.method==='initialize') send({id:f.id,result:{}});
  if(f.method==='thread/start') {
    if(!f.params.ephemeral || f.params.cwd!==process.cwd() || f.params.approvalPolicy!=='never') process.exit(1);
    send({id:f.id,result:{thread:{id:th,cwd:process.cwd(),ephemeral:true},model:'sample',cwd:process.cwd(),approvalPolicy:'never',sandbox:{type:'readOnly'}}});
  }
  if(f.method==='turn/start') {
    if(f.params.threadId!==th || f.params.collaborationMode.mode!=='plan') process.exit(1);
    send({id:f.id,result:{turn:{id:turn}}});
    send({method:'turn/started',params:{threadId:th,turn:{id:turn}}});
    send({method:'item/tool/requestUserInput',id:10,params:{threadId:th,turnId:turn,itemId:item,isBlocking:true,
      questions:[{id:'header',question:'Which header should the Harbor beta keep?',options:[{label:'Legacy'},{label:'New'}]}]}});
  }
  if(f.id===10 && f.result?.answers?.header?.answers?.[0]==='Legacy'){
    require('node:fs').appendFileSync(${JSON.stringify(count)},'answer\\n');
    send({method:'serverRequest/resolved',params:{threadId:th,requestId:10}});
    send({method:'item/agentMessage/delta',params:{threadId:th,turnId:turn,itemId:'reply',delta:'Kept Legacy.'}});
    send({method:'turn/completed',params:{threadId:th,turn:{id:turn,status:'completed'}}});
  }
});`,
    { mode: 0o700 },
  );
  symlinkSync(fake, path.join(scratch, 'cursor-agent'));
  const oldPath = process.env.PATH;
  process.env.PATH = scratch + path.delimiter + oldPath;
  t.after(() => { process.env.PATH = oldPath; });
  const project = {
    id: 'harbor',
    name: 'Harbor',
    root: scratch,
    slug: 'harbor',
    sessionIds: ['codex:observed'],
    branches: [],
    worktrees: [],
  } as unknown as Project;
  const other = { ...project, id: 'atlas', name: 'Atlas', sessionIds: [] };
  const view: ThreadView = {
    id: 'codex:observed',
    title: 'Compatibility',
    cwd: scratch,
    tool: 'codex',
    since: 1,
    updatedAt: 2,
    phase: 'asked',
    live: false,
    question: { text: 'Which header?', options: ['Legacy'] },
    waitsOn: [],
    send: { ok: false, why: 'Observed thread' },
  };
  const session = { id: view.id, nativeId: 'observed', kind: 'main', tool: 'codex', title: view.title, updatedAt: view.updatedAt, projectId: project.id, cwd: scratch };
  const snapshot = { generatedAt: 1, projects: [project, other], sessions: [session], sources: [{ tool: 'codex', ok: true }] } as unknown as Snapshot;
  t.mock.method(Engine.prototype, 'start', () => {});
  let beforeSnapshot: (() => void) | undefined;
  t.mock.method(Engine.prototype, 'current', async () => { beforeSnapshot?.(); return snapshot; });
  t.mock.method(Coordinator.prototype, 'threadsEverywhere', () => new Map([[project.id, [view]]]));
  t.mock.method(Follower.prototype, 'start', () => {});
  saveSettings({
    ...DEFAULT_SETTINGS,
    refreshSeconds: 0,
    sources: { claude: false, codex: false, cursor: false },
    agent: { ...DEFAULT_SETTINGS.agent, codexPath: fake, claudePath: fake },
    memory: { autoTidy: false },
  });
  const server = await startServer({ port: 0, uiDir: scratch, scratchLoopChecks: true });
  let closed = false;
  t.after(() => { if (!closed) server.close(); rmSync(scratch, { recursive: true, force: true }); });
  const rec = JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8')).recordToken;
  const base = 'http://127.0.0.1:' + server.port + '/api/';
  const req = (route: string, method = 'GET', body?: unknown, token = server.token) =>
    fetch(base + route, {
      method,
      headers: { 'x-nethos-token': token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const route = 'project-loop?project=harbor',
    probe = 'project-loop/check?project=harbor';
  const statusRoute = 'record/workflow?project=Harbor';
  assert.equal((await req(statusRoute, 'GET', undefined, rec)).status, 503);
  server.engine.snapshot = snapshot;
  assert.equal((await (await req(statusRoute, 'GET', undefined, rec)).json()).mode, 'unconfigured');
  assert.equal((await req('record/workflow?project=Missing', 'GET', undefined, rec)).status, 404);
  assert.equal((await req(statusRoute, 'POST', {}, rec)).status, 405);
  const brief = 'memory/shared?project=harbor';
  assert.equal((await req(brief, 'GET', undefined, rec)).status, 401);
  const save = {action:'save',revision:'0',goal:'Keep the old client working',description:''};
  assert.equal((await req(brief, 'POST', save, rec)).status, 401);
  assert.equal((await req(brief, 'POST', save)).status, 200);
  assert.equal((await (await req(brief)).json()).goal, save.goal);
  assert.equal((await req(brief, 'POST', save)).status, 409);
  assert.equal((await (await req('memory/shared?project=atlas')).json()).goal, '');
  assert.match((await (await req(route+'&memory=1')).json())[0].detail, /Keep the old client working/);
  await t.test('named agent tools collect a scoped request and return a proposal through the desktop server', async () => {
    const { runTool } = await import('../src/cli/mcp');
    const { call, findServer } = await import('../src/cli/client');
    assert.equal(findServer()?.port, server.port);
    const who = {cwd:scratch,thread:session.id,scope:'worker' as const};
    const tool = (name:string, args:Record<string,unknown> = {}) =>
      runTool(name,args,who,(method,what,params,body)=>call(method,what,'mcp',params,body));
    const read = async () => (await req(brief)).json();
    const current = await read();
    const ask = {action:'ask',thread:who.thread,text:'Which test remains?',revision:current.revision};
    const queued = await (await req(brief,'POST',ask)).json();
    const requestId = queued.questions[0].id;
    const pickup = await tool('my_context');
    assert.match(pickup, /Which test remains\?/);
    assert.ok(pickup.includes(requestId));
    assert.equal((await read()).receipts[0].thread,who.thread);
    for (const text of ['x'.repeat(241), 'one\ntwo']) {
      await assert.rejects(tool('note',{kind:'handoff',text,requestId}),
        {status:400,code:'bad-request',message:/one line.*240/});
      assert.equal((await read()).questions[0].reply,undefined);
    }
    const proposal = 'Verify the beta client in staging.';
    assert.match(await tool('note',{kind:'handoff',text:proposal,requestId}),/human review/);
    const replied = await read();
    assert.equal(replied.questions[0].reply.text,proposal);
    assert.equal(replied.pins.length,0);
    assert.ok(!(await tool('my_context')).includes(proposal));
    assert.equal((await req(brief,'POST',{action:'accept',id:requestId,text:proposal,revision:replied.revision})).status,200);
    assert.ok((await tool('my_context')).includes(proposal));
    assert.equal((await read()).questions.length,0);
  });
  const draft: LoopDraft = {
    revision: 0,
    goal: 'Keep compatibility',
    check: 'Replay passes',
    preview: true,
    ids: [view.id],
    scopes: [],
    rules: [{ question: 'Which header?', answer: 'Legacy' }],
    referenceIds: [],
  };
  const noteDraft = { ...draft, meetingNotes: [{ title: 'Rollout meeting', text: 'Preserve the beta client for one release.' }] };
  assert.equal((await req(route, 'PUT', noteDraft, rec)).status, 401);
  assert.equal((await req(route, 'PUT', {...noteDraft, keepAwake:true}, rec)).status, 401);
  assert.equal((await req(route, 'PUT', {...noteDraft, keepAwake:true})).status, 400);
  assert.equal((await req(probe, 'POST', { action: 'start' }, rec)).status, 401);
  assert.equal((await req('record/project-loop', 'PUT', draft, rec)).status, 404);
  assert.equal((await (await req(route)).json()).policy.preview, false);
  assert.equal((await (await req(route, 'PUT', noteDraft)).json()).rows[0].candidate, 'Legacy');
  const report = await (await req(route)).json();
  const note = report.policy.references[0];
  assert.equal(note.detail, noteDraft.meetingNotes[0].text);
  assert.equal(note.note.version, 1);
  assert.deepEqual((await (await req('project-loop?project=atlas')).json()).policy.references, []);
  const output = await (await req('record/workflow?project=' + encodeURIComponent(scratch), 'GET', undefined, rec)).json();
  assert.deepEqual(output.threads, [{ title: view.title, tool: 'codex', status: 'Suggested reply', group: 'needs', observedAt: view.updatedAt }]);
  assert.equal(output.needsReview, 1);
  assert.equal(output.mode, 'preview');
  assert.equal(output.goal, noteDraft.goal);
  assert.equal(output.check, noteDraft.check);
  for (const hidden of [note.label, note.detail, note.id, 'Legacy', view.id, view.cwd, 'Which header?'])
    assert.ok(!JSON.stringify(output).includes(hidden));
  const foreignNote = { ...noteDraft, preview: false, ids: [], meetingNotes: [{ ...noteDraft.meetingNotes[0], id: note.id }] };
  assert.equal((await req('project-loop?project=atlas', 'PUT', foreignNote)).status, 400);
  const { PROVIDERS } = await import('../src/core/agent');
  const calls: AskInput[] = [];
  const fixtureReviewer: AgentProvider = {
    id: 'fixture-review', label: 'Fixture review', description: 'Local test only', supportsThreadAsk: true,
    available: async () => ({ ok: true, detail: 'Fixture' }),
    async ask(input, emit) { calls.push(input); emit({type:'done'}); },
  };
  PROVIDERS.push(fixtureReviewer);
  t.after(() => { PROVIDERS.splice(PROVIDERS.indexOf(fixtureReviewer), 1); });
  t.mock.method(Engine.prototype, 'sessionExcerpt', async (id: string) => {
    assert.equal(id, view.id);
    return 'Which header?';
  });
  const askQuestion = { projectId: project.id, threadId: view.id, question: 'What did we agree?', provider: fixtureReviewer.id };
  await (await req('ask', 'POST', askQuestion)).text();
  await (await req('ask', 'POST', { ...askQuestion, loopRevision: report.policy.revision })).text();
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].context.includes(note.detail), 'An ordinary thread question should retain its own scope.');
  const pinnedReference = JSON.parse(calls[1].context).workflow.references[0];
  assert.equal(pinnedReference.excerpt, note.detail);
  assert.equal(pinnedReference.source, 'Meeting note');
  assert.equal(calls[1].transcriptOnly, true);
  assert.equal(calls[1].quick, true);
  assert.equal(report.summary.needsYou, 1);
  assert.equal(report.reviewRows[0].id, view.id);
  const guard = { thread:view.id, project: project.id, revision: report.policy.revision, observedAt: view.updatedAt, question: 'Which header?' };
  const review = { thread: view.id, guard };
  const suggested = await (await req('project-loop/review-reply', 'POST', review)).json();
  assert.deepEqual(suggested, { ...review, text: 'Legacy' });
  assert.equal((await req('project-loop/review-reply', 'POST', review, rec)).status, 401);
  assert.equal((await req('record/project-loop/review-reply', 'POST', review, rec)).status, 404);
  assert.equal((await req('project-loop/review-reply', 'POST', { ...review, guard: { ...guard, project: other.id } })).status, 400);
  assert.equal((await req('project-loop/review-reply', 'POST', { ...review, thread: 'codex:outside' })).status, 400);
  const reviewed = { thread: view.id, text: 'Legacy', reviewGuard: guard };
  for (const action of ['thread/queue', 'thread/message']) {
    assert.equal((await req(action, 'POST', reviewed, rec)).status, 401);
    assert.equal((await req(action, 'POST', { ...reviewed, reviewGuard: { ...guard, observedAt: 0 } })).status, 400);
  }
  // Change the question during the mailbox destination lookup, after the server accepted the guard.
  let lookups = 0;
  const previousQuestion = view.question!;
  beforeSnapshot = () => { if (++lookups === 2) view.question = { text: 'Use the new header?', options: ['New'] }; };
  const changed = await req('thread/queue', 'POST', reviewed);
  beforeSnapshot = undefined;
  assert.equal(changed.status, 400);
  assert.match((await changed.json()).error, /question changed/);
  const { readRecord } = await import('../src/core/record/store');
  assert.deepEqual(readRecord(project.slug, 'messages'), []);
  view.question = previousQuestion;
  const queued = await req('thread/queue', 'POST', reviewed);
  assert.equal(queued.status, 200);
  assert.equal((await queued.json()).message.text, 'Legacy');

  const { ProjectLoops } = await import('../src/core/loops/store');
  const savedLoops = new ProjectLoops(path.join(dir, 'project-loops'));
  lookups = 0;
  beforeSnapshot = () => {
    if (++lookups === 2) savedLoops.save(project, [view], snapshot.sources, { ...draft, revision: guard.revision, rules: [] }, []);
  };
  const changedPolicy = await req('thread/message', 'POST', reviewed);
  beforeSnapshot = undefined;
  assert.equal(changedPolicy.status, 400);
  assert.match((await changedPolicy.json()).error, /workflow changed/);

  for (const [endpoint, method] of [['providers', 'GET'], ['rehearsal', 'POST']]) {
    assert.equal((await req('project-loop/' + endpoint + '?project=harbor', method, undefined, rec)).status, 401);
    assert.equal((await req('project-loop/' + endpoint + '?project=missing', method)).status, 404);
    assert.equal((await req('record/project-loop/' + endpoint, method, undefined, rec)).status, 404);
  }
  const providers = await (await req('project-loop/providers?project=harbor')).json();
  assert.deepEqual(providers.map((p: {provider: string}) => p.provider), ['claude', 'codex', 'cursor']);
  assert.ok(providers.every((p: {version:string; unattended:boolean}) => p.version === '1.2.3' && p.unattended === false));
  const samples = await Promise.all(['harbor','atlas'].map(async id => (await req('project-loop/rehearsal?project=' + id, 'POST')).json()));
  assert.deepEqual(samples[0], samples[1]);
  assert.equal(samples[0].project, 'Harbor');
  assert.equal(samples[0].summary.unconfirmed, 1);
  assert.equal(samples[0].summary.ready, 1);
  assert.equal((await req(route, 'PUT', draft)).status, 400);
  assert.equal((await req('project-loop?project=atlas', 'PUT', draft)).status, 400);
  assert.deepEqual(
    (await (await req('project-loop/active')).json()).map((p: Project) => p.id),
    ['harbor'],
  );
  assert.equal((await req(probe, 'POST', { action: 'start', provider: 'unknown' })).status, 400);
  const starts = await Promise.all([req(probe, 'POST', { action: 'start', provider: 'codex' }), req(probe, 'POST', { action: 'start' })]);
  assert.deepEqual(starts.map(r => r.status).sort(), [200, 400]);
  assert.equal((await starts.find(r => r.status === 200)!.json()).provider, 'codex');
  const state = async (phase: string) => {
    for (let i = 0; i < 150; i++) {
      const status: CheckView = await (await req(probe)).json();
      if (status.phase === phase) return status;
      assert.notEqual(status.phase, 'failed', status.detail);
      await delay(10);
    }
    throw new Error('Timed out awaiting ' + phase);
  };
  const question = await state('question');
  const answer = { action: 'answer', run: question.run, request: question.request, answer: 'Legacy' };
  assert.equal((await req('project-loop/check?project=atlas', 'POST', answer)).status, 400);
  assert.equal((await req(probe, 'POST', answer, rec)).status, 401);
  const both = await Promise.all([req(probe, 'POST', answer), req(probe, 'POST', answer)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  const done = await state('finished');
  assert.equal(done.output, 'Kept Legacy.');
  assert.equal(done.version,'1.2.3');
  assert.ok(done.evidence.reservedAt);
  assert.ok(done.evidence.closedAt);
  assert.ok(done.evidence.finishedAt);
  assert.equal(done.evidence.matchedAt,undefined);
  const atlasCheck = 'project-loop/check?project=atlas';
  const atlasStart = await req(atlasCheck,'POST',{action:'start',provider:'codex'});
  assert.equal(atlasStart.status,200);
  const atlasRun = (await atlasStart.json()).run;
  assert.equal((await req(atlasCheck,'POST',{action:'stop',run:done.run})).status,400);
  assert.equal((await req(probe,'POST',{action:'stop',run:atlasRun})).status,400);
  assert.equal((await req(atlasCheck,'POST',{action:'stop',run:atlasRun},rec)).status,401);
  const ended = await req(atlasCheck,'POST',{action:'stop',run:atlasRun});
  assert.equal((await ended.json()).phase,'stopped');
  const saved = await (await req(probe)).json();
  assert.equal(saved.run,done.run);
  assert.equal(saved.phase,'finished');
  assert.equal(saved.output,'');
  assert.equal(saved.request,undefined);
  assert.equal((await req(probe,'POST',answer)).status,400);
  assert.equal(readFileSync(count, 'utf8'), 'answer\n');

  // A start disabled during CLI discovery must stay stopped even if help later succeeds.
  writeFileSync(waitForHelp,'hold');
  const pendingStart = req(atlasCheck,'POST',{action:'start',provider:'codex'});
  let preparing: CheckView | undefined;
  for(let i=0; i<100; i++) {
    const current = await (await req(atlasCheck)).json();
    if (current?.phase === 'connecting' && current.run !== atlasRun) { preparing = current; break; }
    await delay(10);
  }
  assert.ok(preparing);
  try {
    const cancelled = await (await req(atlasCheck,'POST',{action:'stop',run:preparing.run})).json();
    assert.equal(cancelled.phase,'stopping');
  } finally { unlinkSync(waitForHelp); }
  const result = await (await pendingStart).json();
  assert.equal(result.phase,'stopped');
  assert.ok(result.previous.some((entry:CheckView)=>entry.run===atlasRun && entry.phase==='stopped'));
  assert.equal(readFileSync(started,'utf8'),'start\nstart\n');
  server.close();
  closed = true;
  const reopened=await startServer({port:0,uiDir:scratch,scratchLoopChecks:true});
  try {
    const restored=await fetch('http://127.0.0.1:'+reopened.port+'/api/'+probe,{headers:{'x-nethos-token':reopened.token}});
    const oldCheck=await restored.json();
    assert.equal(oldCheck.phase,'finished');
    assert.equal(oldCheck.run,done.run);
    assert.equal(oldCheck.request,undefined);
    assert.equal(oldCheck.output,'');
    assert.deepEqual(oldCheck.evidence,done.evidence);
    assert.equal(readFileSync(started,'utf8'),'start\nstart\n');
  } finally { reopened.close(); }
});
