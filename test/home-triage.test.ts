// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Coordinator } from '../src/core/coord';
import type { Engine } from '../src/core/engine';
import type { Follower } from '../src/core/follow';
import { home } from '../src/core/home';

test('Home keeps a waiting thread’s recorded branch and opens that exact conversation', async t => {
  const projectId = 'harbor';
  const checkout = { path: '/fixture/harbor', branch: 'main', exists: true, detached: false };
  const session = { id: 'codex:cache', tool: 'codex', projectId, worktreePath: checkout.path, branch: 'main', reportedBranch: 'feature/cache' };
  const duplicate = { ...session, id: 'codex:duplicate' };
  const sessions = [session, duplicate, duplicate, { ...session, id: 'codex:closed', closed: true }, { ...session, id: 'codex:elsewhere', projectId: 'other' }];
  const snapshot = { projects: [{ id: projectId, name: 'Harbor', branches: [], worktrees: [checkout] }], sessions, sources: [] };
  const items = [...new Set(sessions.map(s => s.id)), 'codex:missing'].map(threadId => ({
    id: 'waiting-' + threadId, threadId, tool: 'codex', title: 'Choose an implementation', question: 'Which implementation?',
    at: 1, branch: 'last-known',
  }));
  const engine = { current: async () => snapshot, summaries: () => [] } as unknown as Engine;
  const coord = { waitingEverywhere: async () => [{ projectId, items, threads: [] }], eventsEverywhere: () => [] } as unknown as Coordinator;
  const follower = { everywhere: async () => [] } as unknown as Follower;
  const page = await home(engine, coord, follower);
  const current = page.needs.find(x => x.id === 'waiting-codex:cache')!;
  assert.deepEqual([current.threadId, current.reportedBranch, current.checkoutBranch], ['codex:cache', 'feature/cache', 'main']);
  assert.deepEqual(page.needs.filter(x => !x.threadId).map(x => x.id).sort(), [
    'waiting-codex:closed', 'waiting-codex:duplicate', 'waiting-codex:elsewhere', 'waiting-codex:missing',
  ]);

  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost/'), configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'location'); });
  const { Need } = await import('../ui/src/views/Home');
  const { NeedRow } = await import('../ui/src/views/Inbox');
  const threads: string[] = [];
  const projects: string[][] = [];
  const actions = {
    openThread: (id: string) => threads.push(id),
    open: (id: string, tab?: string) => projects.push([id, tab ?? '']),
    done: () => assert.fail('A waiting agent row must not complete an inbox item'),
  };
  const row = Need({ ...actions, x: current });
  assert.match(row.props.where, /reported feature\/cache · checkout main/);
  NeedRow(row.props).props.onClick();
  const stale = page.needs.find(x => x.id === 'waiting-codex:closed')!;
  const fallback = Need({ ...actions, x: stale });
  NeedRow(fallback.props).props.onClick();
  assert.deepEqual(threads, ['codex:cache']);
  assert.deepEqual(projects, [[projectId, 'coord']]);
  let destination:unknown[]=[];
  const message=Need({...actions,x:{...current,type:'message',id:'source:ticket'},open:(...args)=>{destination=args;}});
  NeedRow(message.props).props.onClick();
  assert.deepEqual(destination,[projectId,'inbox',undefined,'source:ticket']);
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
