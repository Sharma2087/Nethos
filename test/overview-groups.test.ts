// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import type { CoordView, Session } from '../ui/src/api';
import { overviewActivity } from '../ui/src/overviewFocus';
import { overviewGroups } from '../ui/src/overviewGroups';

const now = 100 * 86_400_000;
function thread(id: string, age: number, changes: Partial<Session> = {}): Session {
  return {
    id, nativeId: id, tool: 'claude', title: id, cwd: '/sample', kind: 'main',
    updatedAt: now - age, projectId: 'work',
    status: { status: 'handed-back', reason: 'reply', seenAt: now, since: now - age, sources: [], strength: 'single' },
    ...changes,
  };
}
function withStatus(s: Session, status: NonNullable<Session['status']>['status']) {
  return { ...s, status: { ...s.status!, status } };
}
function roots(groups: ReturnType<typeof overviewGroups>) {
  return groups.visible.map(r => r.entry.session.id);
}

test('Recent groups only matching descendants once and orders the family by its latest update', () => {
  const parent = thread('parent', 5000);
  const lane = thread('lane', 4000, { parentId: parent.id, meta: { desktopSpawn: true } });
  const newest = thread('child', 100, { parentId: lane.id, kind: 'subagent' });
  const old = thread('old', 40 * 86_400_000, { parentId: parent.id, kind: 'side' });
  const fork = thread('independent', 200, { parentId: parent.id });
  const sessions = [parent, lane, newest, old, fork];
  const all = new Map(sessions.map(s => [s.id, s]));
  for (const visible of [sessions, [parent, lane, fork]]) {
    const focus = overviewActivity(visible, undefined, now, all);
    const recent = overviewGroups(focus, 'recent', 3);
    assert.deepEqual(roots(recent), ['parent', 'independent']);
    assert.equal(recent.latest.get(parent.id), newest.updatedAt);
    assert.deepEqual(recent.tree.get(parent.id), [lane]);
    assert.deepEqual(recent.tree.get(lane.id), [newest]);
    assert.equal(recent.selected.size, 4);
    assert.equal(overviewGroups(focus, 'all', 3).tree.get(parent.id)?.length, 2);
  }
  const search = overviewGroups(overviewActivity([parent], undefined, now, all), 'all');
  assert.equal(search.tree.size, 0);
});

test('Codex work with a filtered-out parent stays directly reachable, including old active and paused turns', () => {
  const parent = thread('parent', 15 * 86_400_000, { tool: 'codex' });
  const job = (id: string) => thread(id, 10 * 86_400_000, { tool: 'codex', kind: 'subagent', parentId: parent.id });
  const running = withStatus(job('running'), 'working');
  const paused = withStatus(job('paused'), 'self-waiting');
  const all = new Map([parent, running, paused].map(s => [s.id, s]));
  const focus = overviewActivity([parent], undefined, now, all);
  assert.deepEqual(roots(overviewGroups(focus, 'running', 3)), ['running']);
  assert.deepEqual(roots(overviewGroups(focus, 'recent', 3)), ['paused', 'running']);
  assert.deepEqual(roots(overviewGroups(focus, 'current', 3)).sort(), ['paused', 'running']);
  assert.deepEqual(roots(overviewGroups(focus, 'finished', 3)), ['parent']);
  assert.equal(overviewGroups(focus, 'finished', 3).tree.size, 0);
});

test('Each verified recipient stays directly visible without a duplicate under the parent', () => {
  const parent = withStatus(thread('parent', 100), 'needs-you');
  const lane = withStatus(thread('lane', 200, { parentId: parent.id, meta: { desktopSpawn: true } }), 'needs-you');
  const sessions = [parent, lane];
  const coord = {
    generatedAt: now,
    items: sessions.map(s => ({ id: s.id, threadId: s.id, tool: s.tool, title: s.title, kind: 'asked',
      at: s.updatedAt, question: 'Keep ' + s.id + '?', status: 'open', options: [] })),
    threads: sessions.map(s => ({ ...s, phase: 'asked', item: s.id, waitsOn: [], question: { text: 'Keep ' + s.id + '?' } })),
  } as unknown as CoordView;
  const focus = overviewActivity(sessions, coord, now);
  for (const scope of ['recent', 'all', 'current', 'waiting']) {
    const groups = overviewGroups(focus, scope, 3);
    assert.deepEqual(roots(groups).sort(), ['lane', 'parent']);
    assert.equal(groups.tree.size, 0);
    assert.equal(groups.parents.get(lane.id), parent);
  }
});
