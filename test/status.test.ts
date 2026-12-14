// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { claudeTurn } from '../src/core/sources/claude';
import type { Session, Turn } from '../src/core/types';

// Resolve inside each test so the fixture commit can run before the implementation exists.
const api = () => require('../src/core/status') as typeof import('../src/core/status');
const minute = 60_000, now = 1_800_000_000_000;
const base: Session = { id: 'codex:demo', nativeId: 'demo', tool: 'codex', kind: 'main', cwd: '/sample', title: 'Sample', updatedAt: now - minute };
const run = (s: Partial<Session> = {}, turn?: Turn, previous?: ReturnType<ReturnType<typeof api>['threadStatus']>, degraded?: string[]) =>
  api().threadStatus({ session: { ...base, ...s }, turn, previous, degraded, now, lookbackMs: 3 * 24 * 60 * minute });
const started = now - 120 * minute, asked = now - 80 * minute;
const opened: Turn = { open: true, lastAskAt: started };
const ended: Turn = { open: false, endedAt: asked, reply: 'The sample is ready.' };

for (const [name, session, turn, status, strength, since, reason] of [
  ['lock alone', { live: true, activity: 'live' }, undefined, 'open-idle', 'single', now, /open/i],
  ['no evidence', {}, undefined, 'quiet', 'single', now, /recent/i],
  ['Codex recent write', { live: true }, opened, 'working', 'confirmed', started, /turn/i],
  ['Codex old write', { live: true, updatedAt: now - 6 * minute }, opened, 'working', 'single', started, /write/i],
  ['Claude busy and turn', { tool: 'claude', busy: true, live: true }, opened, 'working', 'confirmed', started, /turn/i],
  ['Cursor busy alone', { tool: 'cursor', busy: true }, undefined, 'working', 'single', now, /busy/i],
  ['cleared session with a dangling open turn', { tool: 'claude', live: true, busy: false }, opened, 'stopped', 'single', now, /idle/i],
  ['write after turn end', { live: true, updatedAt: now }, ended, 'handed-back', 'single', asked, /ended/i],
  ['ordinary reply followed by silence', {}, ended, 'handed-back', 'single', asked, /ended/i],
  ['explicit question', {}, { ...ended, reply: 'Which version should ship?' }, 'needs-you', 'single', asked, /question/i],
  ['frozen busy flag', { tool: 'claude', busy: true, updatedAt: now - 121 * minute }, opened, 'unknown', 'single', now, /busy.*write/i],
  ['two-hour turn waiting for approval', { tool: 'cursor', waiting: 'permission', live: true }, { ...opened, pending: { tool: 'Write', since: asked } }, 'needs-you', 'confirmed', asked, /approval/i],
  ['pending plan', {}, { ...opened, pending: { tool: 'Plan', plan: true, since: asked } }, 'needs-you', 'single', asked, /plan/i],
] as const) test('thread status: ' + name, () => {
  const v = run(session, turn, undefined);
  assert.equal(v.status, status); assert.equal(v.strength, strength); assert.equal(v.since, since); assert.match(v.reason ?? '', reason);
});

test('reader degradation keeps the last reading, its clock and its sources', () => {
  const prev = run({ live: true }, opened);
  for (const kind of ['live state','turn']) {
    assert.deepEqual(run({}, undefined, prev, [kind]), { ...prev, strength: 'stale' });
    assert.equal(run({}, undefined, undefined, [kind]).status, 'unknown');
  }
});

test('hand-written transcript and its broken counterpart', () => {
  const fixture = (name: string) => readFileSync('test/fixtures/sources/' + name, 'utf8').trim().split('\n').map(s => JSON.parse(s));
  const good = run({}, claudeTurn(fixture('status-finished.jsonl')));
  assert.equal(good.status, 'handed-back');
  const broken = fixture('broken/status-finished.jsonl');
  assert.equal(broken[0].type, 'future_turn_envelope');
  assert.equal(run({}, undefined, good, ['turn']).strength, 'stale');
});

test('unresolved tool and transcript disagreement for more than two scans', () => {
  const s = { tool: 'claude' as const, busy: true, live: true };
  let previous = run(s, ended);
  for (let i = 1; i <= 2; i++) previous = api().threadStatus({ session: { ...base, ...s }, turn: ended, now: now + i * minute, lookbackMs: 86400000, previous });
  assert.equal(previous.status, 'unknown'); assert.match(previous.reason ?? '', /busy.*ended/i);
});

test('deterministic total vocabulary and project counts', () => {
  let seed = 199; const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  for (let i=0; i<500; i++) {
    const s = { live: random() < .5, busy: random() < .5, updatedAt: now - random() * 86400000 };
    const t = random() < .5 ? opened : ended;
    assert.deepEqual(run(s,t), run(s,t));
    assert.ok(Object.hasOwn(api().STATUS_WORDS,run(s,t).status));
  }
  assert.equal(Object.keys(api().STATUS_WORDS).length,8);
  const statuses = [run({live:true},opened),run({live:true}),run({},ended),run({}, {...ended, reply:'Proceed?'})];
  assert.deepEqual(api().projectCounts(statuses), { working:1,needsYou:1,selfWaiting:0,handedBack:1,stopped:0,openIdle:1 });
});
test('a background shell without a matching outcome cannot be called finished', () => {
  const records = [
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'shell'}]},toolUseResult:{backgroundTaskId:'job1'}},
    {type:'assistant',message:{content:[{type:'text',text:'Submitted.'}]},timestamp:new Date(asked).toISOString()},
  ];
  const notice=(id:string)=>({type:'user',message:{content:'<task-notification><task-id>'+id+'</task-id><status>completed</status></task-notification>'}});
  assert.equal(run({tool:'claude'},claudeTurn([...records,notice('job2')])).status,'unknown');
  assert.equal(run({tool:'claude'},claudeTurn([...records,notice('job1')])).status,'handed-back');
});

test('a removed transcript retains its last reading across scans and restart', async () => {
  const fs = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { StatusScan } = await import('../src/core/status-scan');
  const dir = await fs.mkdtemp(join(tmpdir(), 'status-loss-'));
  try {
    const file = join(dir, 'sample.jsonl');
    await fs.copyFile('test/fixtures/sources/status-finished.jsonl', file);
    const first: Session = { ...base, tool: 'claude', transcriptPath: file };
    const scanner = new StatusScan(join(dir, 'status.json'));
    const health = [{ tool: 'claude', label: 'Claude Code', ok: true, detail: '', durationMs: 1, sessions: 1 }];
    await scanner.publish([first], health, now, now - 86400000, 86400000);
    assert.equal(first.status?.status, 'handed-back');
    await fs.unlink(file);
    for (const reader of [scanner, new StatusScan(join(dir, 'status.json'))]) {
      const omitted: Session[] = [];
      await reader.publish(omitted, health, now + minute, now - 86400000, 86400000);
      assert.deepEqual(omitted[0].status, { ...first.status, strength: 'stale' });
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Home, project summary, record status, widget and CLI agree for the same project', async () => {
  const { Engine } = await import('../src/core/engine');
  const { home } = await import('../src/core/home');
  const { recordRoute } = await import('../src/server/record');
  const { renderStatus } = await import('../src/cli/render');
  const { compute } = await import('../src/core/widgets/metrics');
  const states = [run({live:true}, opened), run({}, {...ended,reply:'Proceed?'}), run({live:true}), run({live:true})];
  const sessions = states.map((status,i) => ({ ...base, id: 'dummy'+i, live:true, activity:'live', status }));
  const p = { id:'demo', name:'Demo', root:'/sample', slug:'demo', def:'demo', sessionIds:sessions.map(s => s.id), branches:[], worktrees:[], landed:[], signals:[] };
  const snap = { projects:[p], sessions, sources:[], generatedAt:now };
  const engine = { current:async () => snap, summaries:Engine.prototype.summaries };
  const summary = engine.summaries(snap as never)[0];
  assert.equal(summary.counts.open,4);
  const page = await home(engine as never, { waitingEverywhere:async () => [], eventsEverywhere:() => [] } as never, { everywhere:async () => [] } as never);
  let record: Parameters<typeof renderStatus>[0] | undefined;
  await recordRoute({ engine, startedAt:now, version:'fixture' } as never, {method:'GET',headers:{}} as never, {} as never,
    new URL('http://fixture.invalid/api/record/status?cwd=/sample'), async () => ({}), (_,code,body) => { assert.equal(code,200); record = body as typeof record; });
  assert.ok(record?.here);
  const metric = compute({metric:'project_status',view:'table'} as never, { now, all:[p], projects:[{...p,working:summary.counts.working,waiting:summary.counts.needsYou}], home:page, work:new Map() } as never).data;
  assert.equal(metric.kind,'table');
  if (metric.kind !== 'table') return;
  for (const value of [summary.counts,page.totals,record.here]) assert.deepEqual([value.working,value.needsYou],[1,1]);
  assert.deepEqual([metric.rows[0].working,metric.rows[0].waiting],[1,1]);
  assert.match(renderStatus(record), /1 working, 1 need you, 4 open/);
});

test('status chips age, stop pulsing, and retain their distinct clocks', async () => {
  const { statusChip } = await import('../ui/src/format');
  const current = run({live:true},opened);
  assert.equal(statusChip(current,now).pulse,true);
  assert.equal(statusChip(current,now).clock,'2h');
  assert.match(statusChip(current,now+3*minute).word,/Working · last seen 3 min ago/);
  assert.equal(statusChip(current,now+3*minute).pulse,false);
  assert.match(statusChip(current,now+10*minute).word,/^Not seen since/);
  assert.doesNotMatch(statusChip(current,now+86400000).word,/Working/);
});

test('UI cannot count open tools as working', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  async function visit(dir: string): Promise<void> {
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      const file = dir+'/'+entry.name;
      if (entry.isDirectory()) await visit(file);
      else if (/\.tsx?$/.test(file)) assert.doesNotMatch(await readFile(file,'utf8'), /counts\.live\b|activity\s*===\s*['"]live['"]/, file);
    }
  }
  await visit('ui/src');
});

test('all readers count unfamiliar envelopes without publishing content or unbounded names', async () => {
  const { countUnknown, combineUnknown } = await import('../src/core/sources/unknown-records');
  for (const tool of ['claude','codex','cursor']) {
    const many = Array.from({length:31},(_,i) => ({type:'new_record_'+i,text:'private example'}));
    const counts = countUnknown(tool, many)!;
    assert.equal(counts.total,31); assert.equal(Object.keys(counts.kinds).length,20);
    assert.doesNotMatch(JSON.stringify(counts), /private/);
    assert.equal(combineUnknown([counts,counts])?.total,62);
  }
});
test('timeline path and command formatting is bounded', async () => {
  const { timelineText } = await import('../src/core/coord');
  const { HOME } = await import('../src/core/util');
  const line = timelineText('Typed: cd '+HOME+'/fixture/'+'x'.repeat(140));
  assert.ok(line.includes('~/fixture/')); assert.equal(line.slice(7).length,80);
});

test('reader drift is attributed to the affected thread and a transient bad read keeps last good', async t => {
  const fs = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { StatusScan } = await import('../src/core/status-scan');
  const dir = await fs.mkdtemp(join(tmpdir(),'status-format-'));
  t.after(() => fs.rm(dir,{recursive:true, force:true}));
  const file = join(dir,'one.jsonl'), other = join(dir,'two.jsonl');
  const health: import('../src/core/types').SourceHealth[] = [{tool:'claude',label:'Claude Code',sessions:2,detail:'',durationMs:1,ok:true}];
  for (const dest of [file,other]) await fs.copyFile('test/fixtures/sources/status-finished.jsonl', dest);
  const scan = new StatusScan(join(dir,'cache.json'));
  async function read(at: number) {
    const pair: Session[] = [file,other].map((p,i) => ({...base,id:'claude:qa'+i,tool:'claude',transcriptPath:p}));
    await scan.publish(pair,health,at,now-86400000,86400000);
    return pair.map(s => s.status!);
  }
  const [good] = await read(now);
  const broken = await fs.readFile('test/fixtures/sources/broken/status-finished.jsonl','utf8');
  await fs.writeFile(file,broken);
  assert.deepEqual((await read(now+minute))[0], {...good,strength:'stale'});
  await fs.writeFile(file,(broken.trim()+'\n').repeat(11));
  const [changed,healthy] = await read(now+minute*2);
  assert.equal(changed.status,'unknown'); assert.equal(healthy.status,'handed-back');
  assert.equal(health[0].unknown?.total,11);
});

test('unfamiliar metadata alongside a readable turn preserves the reply and live approval', async t => {
  const fs = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { StatusScan } = await import('../src/core/status-scan');
  const dir = await fs.mkdtemp(join(tmpdir(),'status-mixed-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const noise = Array.from({length:13},() => JSON.stringify({type:'api-request-blob'})).join('\n')+'\n';
  const file = join(dir,'readable.jsonl'), broken = join(dir,'unknown.jsonl');
  await fs.writeFile(file,await fs.readFile('test/fixtures/sources/status-finished.jsonl','utf8')+'\n'+noise);
  await fs.writeFile(broken,noise);
  const make = (id:string, transcriptPath:string):Session => ({...base,tool:'claude',id,transcriptPath});
  const pair = [make('claude:finished',file),{...make('claude:approval',broken),live:true,waiting:'permission'},make('claude:uncertain',broken)];
  const health: import('../src/core/types').SourceHealth[] = [{tool:'claude',label:'Claude Code',sessions:3,detail:'',durationMs:1,ok:true}];
  await new StatusScan(join(dir,'cache.json')).publish(pair,health,now,now-86400000,86400000);
  assert.deepEqual(pair.map(s=>s.status?.status),['handed-back','needs-you','unknown']);
  assert.equal(health[0].unknown?.total,39);
});

test('a finished message on an open branch cannot authorize merging or cleanup', async () => {
  const { isReady, applyLifecycle } = await import('../src/core/lifecycle');
  const { threadCheck } = await import('../src/core/record/ready');
  const { loadSettings } = await import('../src/core/settings');
  const s: Session = {...base,live:true,status:run({live:true},ended)};
  const branch = { name:'feature/example', sessionIds:[s.id], worktrees:[], exists:true, ahead:3, lastActivityAt:now-6*3600000 };
  const project = { id:'example', sessionIds:[s.id], branches:[branch], worktrees:[] } as unknown as import('../src/core/types').Project;
  const map = new Map([[s.id,s]]);
  applyLifecycle(project,map,loadSettings(),now);
  assert.equal(project.branches[0].state,'active');
  assert.deepEqual(project.branches[0].openTools,['codex']);
  assert.equal(isReady(project.branches[0]),false);
  assert.equal(threadCheck('finished',true,true).state,'fail');
  s.status = run({}, {...ended,reply:'Which branch?'});
  applyLifecycle(project,map,loadSettings(),now);
  assert.deepEqual(project.branches[0].needsYou,{count:1,since:asked});
});

test('two missed scans use the configured cadence', async () => {
  const { statusChip } = await import('../ui/src/format');
  const s = {...run({live:true},opened), scanMs:30_000};
  assert.equal(statusChip(s,now+59_999).pulse,true);
  assert.match(statusChip(s,now+60_000).word,/last seen 1 min ago/);
  assert.equal(statusChip(s,now+60_000).pulse,false);
});

test('a Codex lock or an unexpected busy flag cannot create a working turn', () => {
  assert.equal(run({live:true,busy:true}).status,'open-idle');
  assert.equal(run({busy:true}).status,'quiet');
});
