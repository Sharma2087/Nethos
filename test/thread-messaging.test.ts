// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createThreadDraftStore } from '../ui/src/threadDrafts';
import { createReplyObservations, currentThreadExchange, mailboxReceipt, previousThreadMessages, replyEvidence, threadReplyPreview } from '../ui/src/threadMessaging';
import type { Engine } from '../src/core/engine';
import type { Project, Session, Snapshot, Turn } from '../src/core/types';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-thread-messaging-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';

test('thread drafts survive drawer subscriptions closing and stay isolated by exact recipient', () => {
  const drafts = createThreadDraftStore();
  assert.equal(drafts.get('claude:alpha'), drafts.get('claude:alpha'), 'React snapshots are stable until changed');
  let alphaUpdates = 0; let betaUpdates = 0;
  const close = drafts.subscribe('claude:alpha', () => alphaUpdates++);
  drafts.subscribe('codex:beta', () => betaUpdates++);
  drafts.text('claude:alpha', 'Private alpha draft'); drafts.pick('claude:alpha', 'opus', 'high');
  drafts.text('codex:beta', 'Independent beta draft');
  assert.deepEqual([alphaUpdates, betaUpdates], [2, 1]);
  close();
  assert.deepEqual([drafts.get('claude:alpha').text, drafts.get('claude:alpha').model, drafts.get('claude:alpha').effort], ['Private alpha draft', 'opus', 'high']);
  assert.equal(drafts.get('codex:beta').text, 'Independent beta draft');
  assert.equal(createThreadDraftStore().get('claude:alpha').text, '', 'a new window store has no retained draft');
});

test('late delivery completion clears only the unchanged submitted revision and never a newer or different draft', () => {
  const drafts = createThreadDraftStore();
  drafts.text('a', 'First message'); const submitted = drafts.get('a');
  drafts.text('b', 'Do not erase beta');
  drafts.text('a', 'Changed while request was in flight'); drafts.text('a', 'First message');
  assert.equal(drafts.submitted('a', submitted.revision), false, 'even identical retyped text is a newer draft');
  assert.equal(drafts.get('a').text, 'First message'); assert.equal(drafts.get('b').text, 'Do not erase beta');
  const next = drafts.get('a'); assert.equal(drafts.submitted('a', next.revision), true);
  assert.equal(drafts.get('a').text, ''); assert.equal(drafts.get('b').text, 'Do not erase beta');
});

test('generated drafts never overwrite user edits or reappear after delivery or deliberate clearing', () => {
  const drafts = createThreadDraftStore();
  drafts.seed('a', 'Generated one'); assert.equal(drafts.get('a').text, 'Generated one');
  drafts.text('a', 'User answer'); drafts.seed('a', 'Generated two'); assert.equal(drafts.get('a').text, 'User answer');
  drafts.text('a', ''); drafts.seed('a', 'Generated three'); assert.equal(drafts.get('a').text, '');
  drafts.redraft('a'); drafts.seed('a', 'Explicitly requested redraft'); assert.equal(drafts.get('a').text, 'Explicitly requested redraft');
  drafts.submitted('a', drafts.get('a').revision); drafts.seed('a', 'Explicitly requested redraft'); assert.equal(drafts.get('a').text, '');
});

test('mailbox receipt labels distinguish check-in return from acknowledged read or exact-chat identity', () => {
  assert.match(mailboxReceipt({ status: 'queued' }).detail, /does not start or wake/);
  const returned = mailboxReceipt({ status: 'delivered', deliveredBy: 'thread' });
  assert.equal(returned.label, 'Returned at check-in'); assert.match(returned.detail, /no confirmation.*read or acted/);
  assert.match(mailboxReceipt({ status: 'delivered', deliveredBy: 'checkout' }).detail, /exact chat is not verified/);
  assert.equal(mailboxReceipt({ status: 'cancelled' }).label, 'Cancelled');
  assert.equal(mailboxReceipt({ status: 'expired' }).label, 'Expired after seven days');
});

test('response notices follow actual transcript text or reply timestamp changes, not activity timestamps', () => {
  const observations = createReplyObservations();
  assert.equal(replyEvidence({ reply: '' }), undefined);
  assert.deepEqual(replyEvidence({ reply: 'Observed answer' }), { text: 'Observed answer' });
  assert.deepEqual(replyEvidence({ reply: 'Observed answer', replyAt: NaN }), { text: 'Observed answer' });
  assert.equal(observations.observe('a', replyEvidence({ reply: 'First answer', replyAt: 1000 })), false);
  assert.equal(observations.observe('a', replyEvidence({ reply: 'First answer', replyAt: 1000 })), false);
  assert.equal(observations.observe('b', replyEvidence({ reply: 'Other thread', replyAt: 2000 })), false);
  assert.equal(observations.observe('a', replyEvidence({ reply: 'Updated answer', replyAt: 3000 })), true);
  assert.equal(observations.observe('a', undefined), false, 'missing content never fabricates a new reply');
});

test('previous messages show the full last prompt without repeating the current reply', () => {
  const lastAsk = 'Please keep the old API behavior while we roll out the new endpoint. This should apply when the caller upgrades independently.';
  const reply = 'The old API stays compatible during the rollout.';
  assert.deepEqual(previousThreadMessages({ reply, lastAsk, lastAskAt: 2000, messages: [
    { who: 'thread', text: 'Do we need to coordinate the rollout?' },
    { who: 'you', text: lastAsk.slice(0, 80) + '…' },
    { who: 'thread', text: reply },
  ] }), [
    { who: 'thread', text: 'Do we need to coordinate the rollout?' },
    { who: 'you', text: lastAsk, at: 2000 },
  ]);
  assert.deepEqual(previousThreadMessages({ lastAsk: 'Fallback prompt', messages: [] }), [{ who: 'you', text: 'Fallback prompt', at: undefined }]);
});

test('the current reply preview bounds both long paragraphs and line-heavy responses', () => {
  assert.deepEqual(threadReplyPreview('Short reply'), { text: 'Short reply', clipped: false });
  const paragraph = threadReplyPreview('Fixture sentence. '.repeat(100));
  assert.ok(paragraph.clipped && paragraph.text.length <= 421);
  const lines = threadReplyPreview(Array.from({ length: 12 }, (_, i) => 'Line ' + (i + 1)).join('\n'));
  assert.ok(lines.clipped && !lines.text.includes('Line 5'));
});

test('the current exchange presents the pending question once with the surrounding reply intact', () => {
  const question = 'Should I go ahead and rename those three as well?';
  const original = 'I renamed the first group. Three older fixtures still use the original names.\n\n' + question;
  for (const expanded of [false, true]) {
    assert.deepEqual(currentThreadExchange(original, question, expanded), { text: original, question: '', clipped: false });
    assert.deepEqual(currentThreadExchange(question, question, expanded), { text: question, question: '', clipped: false });
  }
  assert.deepEqual(currentThreadExchange('I found three older fixtures.', question, false), {
    text: 'I found three older fixtures.', question, clipped: false,
  });
  assert.deepEqual(currentThreadExchange(undefined, question, false), {text:'', question, clipped:false});
  const context = 'Completed the rename. '.repeat(18).trim();
  const longReply = context + '\n\n' + question;
  const compact = currentThreadExchange(longReply, question, false);
  assert.deepEqual(compact,{text:context,question,clipped:true},'a partial question is replaced with the complete question');
  assert.deepEqual(currentThreadExchange(longReply,question,true),{text:longReply,question:'',clipped:true});
});

test('backend reply time comes only from a completed transcript turn with reply text', async (t) => {
  const [{ Coordinator }, { claudeSource }] = await Promise.all([import('../src/core/coord'), import('../src/core/sources/claude')]);
  const now = Date.now();
  const session: Session = { id: 'claude:replytime01', nativeId: 'replytime01', tool: 'claude', kind: 'main', title: 'Synthetic response', cwd: DATA, branch: 'main', projectId: 'scratch', updatedAt: now };
  const project: Project = { id: 'scratch', slug: 'reply-time-scratch', name: 'Scratch', root: DATA, commonDir: '', baseBranch: 'main', branches: [], worktrees: [], remotes: [], sessionIds: [session.id], signals: [], lastActivityAt: now };
  const snapshot = { projects: [project], sessions: [session], generatedAt: now, sources: [] } as unknown as Snapshot;
  const engine = { snapshot, current: async () => snapshot, work: async () => undefined, settings: { coord: { lookbackDays: 7, send: false, autoDraft: false, draftsPerHour: 0 } } } as unknown as Engine;
  let turn: Turn = { open: false, reply: 'A real synthetic transcript answer', endedAt: now - 1000 };
  const originalTurn = claudeSource.turn; const originalExcerpt = claudeSource.excerpt;
  claudeSource.turn = async () => turn; claudeSource.excerpt = async () => '';
  t.after(() => { claudeSource.turn = originalTurn; claudeSource.excerpt = originalExcerpt; });
  const coord = new Coordinator(engine);
  assert.equal((await coord.thread(session.id)).replyAt, now - 1000);
  turn = { open: false, reply: 'Reply without a source timestamp' }; session.updatedAt++;
  assert.equal((await coord.thread(session.id)).replyAt, undefined, 'session activity cannot become reply time');
  turn = { open: true, reply: 'Partial content', endedAt: now - 1000 }; session.updatedAt++;
  assert.equal((await coord.thread(session.id)).replyAt, undefined, 'an open turn cannot reuse an earlier completion timestamp');
  turn = { open: false, reply: 'Completed new response', endedAt: now + 500 }; session.updatedAt++;
  await coord.observe(snapshot, project);
  assert.equal((await coord.thread(session.id)).replyAt, now + 500, 'the watched-thread path preserves the same actual timestamp');
  turn = { open: false, reply: 'New response after the watched snapshot', endedAt: now + 1500 }; session.updatedAt++;
  assert.equal((await coord.thread(session.id)).replyAt, now + 1500, 'a newer transcript invalidates an older watched view immediately');
});

test('a historical clipboard handoff earns draft attribution only when the observed answer matches', async t => {
  const [{ Coordinator }, { claudeSource }, { readDecisions, writeState }] = await Promise.all([
    import('../src/core/coord'), import('../src/core/sources/claude'), import('../src/core/coord/store')]);
  const now = Date.now();
  const scenarios = [
    { recorded: 'Keep the old format.', observed: 'Use the new format.', via: 'tool' },
    { recorded: 'Keep the old format.', observed: 'Keep the old format.', via: 'draft' },
  ];
  const sessions: Session[] = scenarios.map((_, i) => ({
    id: 'claude:scratch-answer-' + i, nativeId: 'scratch-answer-' + i, tool: 'claude', kind: 'main',
    title: 'Check compatibility', cwd: DATA, projectId: 'handed', updatedAt: now,
  }));
  const project: Project = { id: 'handed', slug: 'historical-hand-off', name: 'Harbor', root: DATA, baseBranch: 'main', commonDir: '', branches: [], worktrees: [], remotes: [], signals: [], sessionIds: sessions.map(s => s.id), lastActivityAt: now };
  const snapshot = { projects: [project], sessions, generatedAt: now, sources: [] } as unknown as Snapshot;
  const engine = { snapshot, current: async () => snapshot, work: async () => undefined, settings: { coord: { lookbackDays: 7, send: false, autoDraft: false } } } as unknown as Engine;
  writeState(project, { version: 1, since: now - 2000, drafts: [], events: [], branches: {}, features: {}, threads: {},
    items: sessions.map((s, i) => ({ id: 'old-' + i, threadId: s.id, tool: s.tool, title: s.title, kind: 'asked', question: 'Which format?', at: now - 2000, options: [], status: 'handed', answer: scenarios[i].recorded })) });
  const originalTurn = claudeSource.turn;
  t.after(() => { claudeSource.turn = originalTurn; });
  claudeSource.turn = async s => ({ open: false, reply: 'Done.', endedAt: now,
    lastAsk: scenarios[sessions.indexOf(s)].observed, lastAskAt: now - 1000 });
  await new Coordinator(engine).observe(snapshot, project);
  for (const [i, s] of sessions.entries()) assert.equal(readDecisions(project).find(d => d.threadId === s.id)?.via, scenarios[i].via);
});
