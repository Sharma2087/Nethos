// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Coordinator } from '../src/core/coord';
import type { Engine } from '../src/core/engine';
import type { Follower } from '../src/core/follow';
import { home } from '../src/core/home';
import type { ThreadView } from '../src/core/coord/types';
import { threadsForReview } from '../ui/src/coordinateThreads';

test('a quiet first scan offers detected projects without expanding Home recap or Ask scope', async () => {
  const projects = [
    { id: '/alpha/.git', name: 'Alpha', root: '/alpha', lastActivityAt: 1 },
    { id: 'folder:/notes', name: 'Notes', root: '/notes', lastActivityAt: 2 },
  ];
  const engine = {
    current: async () => ({ projects: projects.map(p => ({ ...p, branches: [], sessionIds: [] })), sessions: [], sources: [] }),
    summaries: () => projects.map(p => ({ ...p, counts: { active: 0 } })),
  } as unknown as Engine;
  const coord = { waitingEverywhere: async () => [], eventsEverywhere: () => [] } as unknown as Coordinator;
  const view = await home(engine, coord, { everywhere: async () => [] } as unknown as Follower);
  assert.deepEqual(view.projects, []);
  assert.deepEqual(view.discoveredProjects?.map(p => p.id), ['folder:/notes', '/alpha/.git']);
});

test('Home retains a known blocked project even when it has no recent threads', async () => {
  const projects = [
    { id: '/blocked/.git', name: 'Blocked', root: '/blocked', lastActivityAt: 1, access: {state: 'blocked'} },
    { id: '/quiet/.git', name: 'Quiet', root: '/quiet', lastActivityAt: 1 },
  ];
  const engine = {
    current: async () => ({ projects: projects.map(p => ({...p, branches: [], sessionIds: []})), sessions: [], sources: [] }),
    summaries: () => projects.map(p => ({...p, counts: {active: 0}})),
  } as unknown as Engine;
  const coord = { waitingEverywhere: async () => [], eventsEverywhere: () => [] } as unknown as Coordinator;
  const view = await home(engine, coord, { everywhere: async () => [] } as unknown as Follower);
  assert.deepEqual(view.projects.map(p => p.id), ['/blocked/.git']);
  assert.equal(view.projects[0].access?.state, 'blocked');
});

test('Home keeps recent and kept conversations in quiet projects, newest first, without ambiguous or closed links', async () => {
  const at = Date.now();
  const base = { tool:'codex', kind:'main', projectId:'harbor', branch:'feature', updatedAt:at-5000 };
  const sessions = [
    { ...base, id:'older' }, { ...base, id:'newest', updatedAt:at-1000 },
    { ...base, id:'closed', closed:true }, { ...base, id:'child', kind:'subagent' },
    { ...base, id:'last-week', updatedAt:at-7*86400000 }, { ...base, id:'kept', tracking:'kept', updatedAt:at-8*86400000 },
    { ...base, id:'other', projectId:'unknown' }, { ...base, id:'ambiguous' }, { ...base, id:'ambiguous' },
  ];
  const project = { id:'harbor', name:'Harbor', sessionIds:sessions.map(s=>s.id), branches:[], worktrees:[],
    mergePriority:{thread:'older',branch:'feature'} };
  const engine = {
    current:async()=>({projects:[project], sessions, sources:[{ok:true}]}),
    summaries:()=>[{id:project.id, name:project.name, counts:{ active:0 }}],
  } as unknown as Engine;
  const events = ['newest', 'ambiguous', 'closed', 'other', 'missing'].map(threadId => ({
    at, threadId, tool: 'codex', kind: 'asked', text: threadId,
  }));
  const coord = {waitingEverywhere:async()=>[],eventsEverywhere:()=>[
    {projectId:project.id, events:[...events,{...events[0],tool:'claude'}]},
  ]} as unknown as Coordinator;
  const view = await home(engine, coord, {everywhere:async()=>[]} as unknown as Follower);
  assert.deepEqual(view.projects.map(p=>p.id),['harbor']);
  assert.equal(view.timeline.length,6);
  assert.deepEqual(view.timeline.filter(event=>event.threadId).map(event=>[event.threadId,event.tool]),[['newest','codex']]);
  assert.deepEqual(view.recentSessions?.map(s=>[s.id,s.first]),[['newest',false],['older',true],['kept',false]]);
  const longer = await home(engine, { ...coord, settings: { lookbackDays: 10 } } as unknown as Coordinator,
    {everywhere:async()=>[]} as unknown as Follower);
  assert.deepEqual(longer.recentSessions?.map(s=>s.id), ['newest', 'older', 'last-week', 'kept']);
});

test('Home groups recent lanes by recorded ancestry and leaves requests, independent forks and merge priority visible', async () => {
  const now = Date.now();
  const lane = (id: string, age: number, parentId = 'parent') => ({
    id, title: id, tool: 'claude', projectId: 'p', kind: 'main', branch: id, updatedAt: now - age,
    parentId, meta: { desktopSpawn: true },
  });
  const sessions = [
    lane('parent', 7 * 86400000, ''), lane('middle', 4000), lane('newest', 100, 'middle'),
    lane('question', 300), lane('first', 400), lane('sibling', 500), { ...lane('fork', 200), meta: {} },
  ];
  const project = { id: 'p', name: 'Test', sessionIds: sessions.map(s => s.id), branches: [], worktrees: [],
    mergePriority: { thread: 'first', branch: 'first' } };
  const snapshot = { projects: [project], sessions, generatedAt: now, sources: [{ok:true}] };
  const engine = { current: async () => snapshot, summaries: () => [{ id: 'p', counts: { active: 1 } }] } as unknown as Engine;
  const approval = { id:'ask', kind:'approval', threadId:'question', tool:'claude', question:'Confirm?', status:'open' };
  const thread = { id:'question', tool:'claude', live:true, item:'ask', phase:'approval' };
  const coord = { waitingEverywhere: async () => [{ projectId:'p', items:[approval], threads:[thread] }], eventsEverywhere: () => [] } as unknown as Coordinator;
  const view = await home(engine, coord, { everywhere: async () => [] } as unknown as Follower);
  assert.deepEqual(view.recentSessions?.map(row => row.id), ['newest', 'fork', 'question', 'first']);
  const lead = view.recentSessions![0];
  assert.equal(lead.parentId, 'middle');
  assert.equal(lead.parentTitle, 'middle');
  assert.deepEqual(lead.related?.map(row => [row.id, row.branch]), [['sibling','sibling'], ['middle','middle']]);
  assert.equal(view.recentSessions![2].parentTitle, 'parent');
});

test('Home keeps a waiting thread’s recorded branch and opens that exact conversation', async t => {
  const projectId = 'harbor';
  const checkout = { path: '/fixture/harbor', branch: 'main', exists: true, detached: false };
  const session = { id: 'codex:cache', tool: 'codex', projectId, worktreePath: checkout.path, branch: 'main', reportedBranch: 'feature/cache' };
  const duplicate = { ...session, id: 'codex:duplicate' };
  const sessions = [session, duplicate, duplicate, { ...session, id: 'codex:closed', closed: true }, { ...session, id: 'codex:elsewhere', projectId: 'other' }];
  const snapshot = { generatedAt: Date.now(), projects: [{ id: projectId, name: 'Harbor', branches: [], worktrees: [checkout] }], sessions, sources: [] };
  const items = [...new Set(sessions.map(s => s.id)), 'codex:missing'].map(threadId => ({
    id: 'waiting-' + threadId, threadId, tool: 'codex', title: 'Choose an implementation', kind:'approval', question: 'Which implementation?',
    at: snapshot.generatedAt - 120_000, branch: 'last-known', status: 'open',
  }));
  const turns = items.map(item => ({ id: item.threadId, tool: item.tool, phase: item.kind, item: item.id, live: true }));
  const engine = { current: async () => snapshot, summaries: () => [] } as unknown as Engine;
  const coord = { waitingEverywhere: async () => [{ projectId, items, threads: turns }], eventsEverywhere: () => [] } as unknown as Coordinator;
  const follower = { everywhere: async () => [] } as unknown as Follower;
  const page = await home(engine, coord, follower);
  const current = page.needs.find(x => x.id === 'waiting-codex:cache')!;
  assert.equal(current.snippet, 'Which implementation?');
  assert.equal(current.approval, true);
  assert.deepEqual([current.threadId, current.reportedBranch, current.checkoutBranch], ['codex:cache', 'feature/cache', 'main']);
  assert.deepEqual(page.needs.filter(x => !x.threadId).map(x => x.id).sort(), [
    'waiting-codex:closed', 'waiting-codex:duplicate', 'waiting-codex:elsewhere', 'waiting-codex:missing',
  ]);

  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { Activity, Need } = await import('../ui/src/views/Home');
  const { NeedRow } = await import('../ui/src/views/Inbox');
  const threads: string[] = [];
  const projects: string[][] = [];
  const actions = {
    openThread: (id: string) => threads.push(id),
    open: (id: string, tab?: string) => projects.push([id, tab ?? '']),
    done: () => assert.fail('A waiting agent row must not complete an inbox item'),
  };
  // The default Activity list renders HomeRow, not the standalone Need below.
  const activityRows = (needs: typeof page.needs, fixed = false) => {
    const html = renderToStaticMarkup(createElement(Activity, {
      ...actions, home: { ...page, needs }, fixed, select: () => {},
    }));
    return Array.from(html.matchAll(/<button[^>]*class="home-read\b[^"]*"[^>]*>(.*?)<\/button>/gs),
      ([,body]) => body.replace(/<[^>]+>/g, ''));
  };
  await t.test('Recent sessions distinguishes identical titles and shows a shared branch only once', async () => {
    const { RecentConversation } = await import('../ui/src/views/RecentConversation');
    const recentSessions = ['feat/errors', 'fix/mobile', 'db/locks'].map((branch, i) => ({
      id: 'thread-' + i, title: 'Check compatibility', project: 'Harbor', tool: 'codex' as const, at: current.at,
      reportedBranch: branch, checkoutBranch: i === 2 ? 'main' : branch, branch,
    }));
    const rows = recentSessions.map(session => renderToStaticMarkup(
      createElement(RecentConversation, { session, openThread: actions.openThread })).replace(/<[^>]+>/g, ''));
    assert.deepEqual(rows.map(row => row.match(/feat\/errors|fix\/mobile|db\/locks|main/g)), [['feat/errors'], ['fix/mobile'], ['db/locks', 'main']]);
  });
  await t.test('Activity distinguishes identical questions and leads with the task for a plan approval', () => {
    const questions = ['feat/errors', 'fix/mobile'].map(branch => ({
      ...current, id: 'ask-' + branch, threadId: 'codex:' + branch, title: 'Check compatibility',
      snippet: 'Keep the old error format?', approval: false, branch, reportedBranch: branch, checkoutBranch: branch,
    }));
    const plan = { ...current, where: 'claude', threadId: 'claude:plan', title: 'Verify migration',
      snippet: 'a plan to accept', branch: 'db/locks', reportedBranch: 'db/locks', blocking: true, why: 'Pinned for review' };
    const message = { type: 'message' as const, projectId, project: 'Harbor', id: 'mail:release',
      title: 'Release notes', where: 'Gmail', from: 'Alex', ask: true, at: current.at };
    const rows = activityRows([plan, ...questions, message]);
    assert.equal(rows.length, 4);
    assert.match(rows[0], /^Verify migration.*plan.*in Claude Code.*Harbor/i);
    assert.match(rows[0], /reported.*db\/locks.*checkout.*main/i);
    assert.ok(rows[0].includes(plan.why));
    for (const [i, question] of questions.entries()) {
      const row = rows[i+1];
      assert.ok(row.startsWith(question.snippet));
      assert.match(row, /Codex.*Harbor/);
      assert.ok(row.includes(question.branch));
    }
    assert.match(rows[3], /^Release notes.*Alex/);
    assert.doesNotMatch(rows[3], /Opens project Threads/);
  });
  await t.test('Activity identifies fallback routes for missing, ambiguous, closed and unrelated sessions', () => {
    const rows = activityRows(page.needs, true);
    assert.equal(rows.length, page.needs.length);
    for (const [i, item] of page.needs.entries()) {
      assert.equal(rows[i].includes('Opens project Threads'), !item.threadId, item.id);
      if (!item.threadId) {
        assert.match(rows[i], /last seen.*last-known/i);
        assert.doesNotMatch(rows[i], /feature\/cache/);
      }
    }
  });
  const row = Need({ ...actions, x: current });
  assert.match(row.props.where, /reported feature\/cache · checkout main/);
  NeedRow(row.props).props.onClick();
  // Closed, ambiguous, unrelated and missing sessions all fall back to the project's Threads view.
  for (const stale of page.needs.filter(x => !x.threadId)) {
    const fallback = Need({ ...actions, x: stale });
    NeedRow(fallback.props).props.onClick();
  }
  assert.deepEqual(threads, ['codex:cache']);
  assert.deepEqual(projects, Array.from({length:4}, () => [projectId, 'chats']));
  let destination:unknown[]=[];
  const message=Need({...actions,x:{...current,type:'message',id:'source:ticket'},open:(...args)=>{destination=args;}});
  NeedRow(message.props).props.onClick();
  assert.deepEqual(destination,[projectId,'inbox',undefined,'source:ticket']);
});

test('Home and Coordinate count only fresh, explicit requests and keep inferred replies in recent sessions', async () => {
  const now = Date.now();
  const prompt = 'Which store should remain?';
  const status = { status: 'needs-you', seenAt: now, strength: 'single' };
  const question = { text: prompt, options: [] };
  const rows = [
    { id: 'choice', question },
    { id: 'approval', phase: 'approval', live: true },
    { id: 'plan', phase: 'approval', waiting: 'a plan to accept' },
    { id: 'inferred', reply: 'Let me know if you want anything else.' },
    { id: 'stale', question, status: { ...status, strength: 'stale' } },
    { id: 'old-scan', question, status: { ...status, seenAt: now - 600_000 } },
    { id: 'unknown', question, status: { ...status, status: 'unknown' } },
    { id: 'resumed', phase: 'working', question },
    { id: 'conflicting', question, status: { ...status, disagreement: { scans: 1, at: now } } },
    { id: 'answered', awaitingReceipt: true, question },
    { id: 'closed-prompt', phase: 'approval' },
  ];
  const turns = rows.map(row => ({ phase: 'asked', tool: 'codex', status, item: 'item-' + row.id, ...row }));
  const items = turns.map(t => ({ id: t.item, threadId: t.id, status: 'open', tool: t.tool, question: prompt, kind: t.phase }));
  const sessions = turns.map(t => ({ id: t.id, projectId: 'p', kind: 'main', tool: t.tool, updatedAt: now }));
  const project = { id: 'p', name: 'Project', sessionIds: sessions.map(s => s.id), branches: [], worktrees: [] };
  const snapshot = { projects: [project], sessions, generatedAt: now, sources: [{ok:true}] };
  const engine = { current: async () => snapshot, summaries: () => [{ id: 'p', counts: { active: 1 } }] } as unknown as Engine;
  const coord = { waitingEverywhere: async () => [{ projectId: 'p', items, threads: turns }], eventsEverywhere: () => [] } as unknown as Coordinator;
  const read = () => home(engine, coord, { everywhere: async () => [] } as unknown as Follower);
  const view = await read();
  const confirmed = ['approval', 'choice', 'plan'];
  assert.deepEqual(view.needs.map(n => n.threadId).sort(), confirmed);
  assert.deepEqual(threadsForReview(turns as unknown as ThreadView[], now).map(t => t.id).sort(), confirmed);
  assert.equal(view.projects[0].waiting, confirmed.length);
  assert.equal(view.totals.waiting, confirmed.length);
  assert.ok(view.recentSessions?.some(s => s.id === 'inferred'));
  items[0].question = 'A different request?';
  items[1].threadId = 'another-thread';
  items[2].status = 'handed';
  assert.equal((await read()).totals.waiting, 0);
  items[0].question = prompt;
  snapshot.generatedAt = now - 600_000;
  assert.equal((await read()).totals.waiting, 0);
});

test('Timeline distinguishes messages with identical subjects using their saved IDs', async () => {
  const engine = { current: async () => ({ projects: [], sources: [], sessions: [] }), summaries: () => [] } as unknown as Engine;
  const coord = { waitingEverywhere: async () => [], eventsEverywhere: () => [] } as unknown as Coordinator;
  const items = ['mail:first', 'mail:second'].map((id, i) => ({
    id, sourceId: 'mail', title: 'Release notes', at: Date.now() - i * 1000, where: 'Gmail', kind: 'new',
  }));
  const follower = { everywhere: async () => [{ projectId: '~everywhere', items, list: [], sources: 1 }] } as unknown as Follower;
  const page = await home(engine, coord, follower);
  assert.deepEqual(page.timeline.map(e => e.messageId), ['mail:first', 'mail:second']);
});

test('Home counts the newest reply once, preserves both source links and keeps scan commands private',async()=>{
  const now=Date.now();
  const detail='The format may have changed: sqlite3 /private/fake.sqlite SELECT id from threads';
  const engine={current:async()=>({projects:[],sessions:[],sources:[{ok:false,label:'Codex',detail}]}),summaries:()=>[]} as unknown as Engine;
  const coord={waitingEverywhere:async()=>[],eventsEverywhere:()=>[]} as unknown as Coordinator;
  const base={title:'Release',where:'Gmail',sourceId:'mail',id:'mail:gmail:acct:1234'};
  const follower={everywhere:async()=>[
    {projectId:'one',items:[{...base,kind:'ask',at:now-5000}],list:[],sources:1},
    {projectId:'~everywhere',items:[{...base,kind:'new',at:now}],list:[],sources:1},
  ]} as unknown as Follower;
  const result=await home(engine,coord,follower);
  assert.equal(result.needs.length,2);
  assert.deepEqual(result.needs.filter(x=>!x.also).map(x=>x.projectId),['~everywhere']);
  assert.equal(result.totals.replies,1);
  assert.equal(result.totals.asks,0);
  assert.deepEqual(result.timeline.map(x=>x.at),[now]);
  assert.match(result.trouble[0],/Codex/);
  assert.doesNotMatch(result.trouble[0],/sqlite|private|select/i);
});
