// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeActivity, returningRequest } from '../ui/src/homeActivity';
import { decisionSnippet, home } from '../src/core/home';
import type { Coordinator } from '../src/core/coord';
import type { Engine } from '../src/core/engine';
import type { Follower } from '../src/core/follow';

test('Home includes the choices that a short question refers to, within the preview budget', () => {
  const context = 'Two caches fit: an in-memory map or a file on disk.';
  const question = 'Which one do you want?';
  assert.equal(decisionSnippet(question, [], context + '\n\n' + question), context + ' ' + question);
  assert.equal(decisionSnippet(question, ['**Memory**', 'Disk']), question + ' Memory · Disk');
});

test('Home preserves a self-contained question and avoids unrelated or oversized context', () => {
  const question = 'Can you approve the migration?';
  assert.equal(decisionSnippet(question, [], 'Earlier details.\n\n' + question), question);
  assert.equal(decisionSnippet('Which one?', [], 'Earlier details.\n\nA different question?'), 'Which one?');
  assert.equal(decisionSnippet('Proceed?', [], 'Long background. '.repeat(100) + '\n\nProceed?'), 'Proceed?');
  assert.equal(decisionSnippet('Q'.repeat(300), []).length, 220);
});

test('Home distinguishes disabled and unreadable sources from an observed zero', async () => {
  const view = async (sources: { ok: boolean; disabled?: boolean; detail: string }[]) => {
    const engine = { current: async () => ({ projects: [], sessions: [], sources }), summaries: () => [] } as unknown as Engine;
    const coord = { waitingEverywhere: async () => [], eventsEverywhere: () => [] } as unknown as Coordinator;
    const follower = { everywhere: async () => [] } as unknown as Follower;
    return (await home(engine, coord, follower)).threadCoverage;
  };
  const off = { ok: true, disabled: true, detail: 'Off' };
  const missing = { ok: false, detail: 'Store unavailable' };
  assert.equal(await view([off, off]), 'off');
  assert.equal(await view([off, missing]), 'unavailable');
  assert.equal(await view([{ ok: true, detail: '0 threads' }, off]), undefined);
});

test('Home starts with a decision, respects a selected filter and falls back when it clears', () => {
  const counts = {recent:8, waiting:2, messages:0, working:1, merge:0, health:1};
  assert.equal(homeActivity(counts, undefined, 'combined').current, 'waiting');
  assert.equal(homeActivity(counts, 'recent', 'combined').current, 'recent');
  assert.equal(homeActivity(counts, 'health', 'combined').current, 'health');
  assert.equal(homeActivity({...counts,waiting:0}, 'waiting', 'combined').current, 'recent');
  assert.equal(homeActivity({...counts,waiting:0}, undefined, 'requests').current, undefined);
});

test('returning to Home follows the open request or the next surviving request in reading order', () => {
  const order = ['plan', 'errors', 'mobile', 'checks'];
  assert.equal(returningRequest(order, 'errors', ['mobile', 'errors']), 'errors');
  assert.equal(returningRequest(order, 'errors', ['new', 'checks', 'mobile']), 'mobile');
  assert.equal(returningRequest(order, 'errors', ['plan', 'checks']), 'checks');
  assert.equal(returningRequest(order, 'checks', ['plan', 'errors', 'mobile', 'forms']), 'forms');
  assert.equal(returningRequest(order, 'checks', ['mobile', 'plan']), 'mobile');
  assert.equal(returningRequest(order, 'plan', ['new']), 'new');
  assert.equal(returningRequest(order, 'plan', []), undefined);
});

test('A separate Needs you section keeps its own rows and a reachable shortcut when it is the only activity', () => {
  const counts = {recent:0, waiting:1, messages:0, working:0, merge:0, health:0};
  const shortcuts = homeActivity(counts, 'waiting', 'activity');
  assert.equal(shortcuts.current, undefined);
  assert.deepEqual(shortcuts.available, [['waiting','Waiting on you',1]]);
  assert.equal(homeActivity({...counts,working:1}, 'waiting', 'activity').current, 'working');
  assert.equal(homeActivity({...counts,recent:2}, 'recent', 'requests').current, 'waiting');
});
