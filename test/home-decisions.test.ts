// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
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
