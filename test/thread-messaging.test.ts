// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createThreadDraftStore } from '../ui/src/threadDrafts';
import { deliveryNote, recordedReply, questionFocus, createReplyObservations, currentThreadExchange, mailboxReceipt, previousThreadMessages, replyEvidence, threadReplyPreview } from '../ui/src/threadMessaging';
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

test('the reader lifts one verbatim question from long prose without discarding context', () => {
  const ask = 'May I update the fixture for the new schema?';
  const line = 'The integration tests still use an older version of the schema.';
  const paragraph = [line, 'The rollout introduced a column in the events table.', ask,
    'Only the release fixtures would change.', 'The migration tests will keep their previous revisions.'].join(' ');
  const focus = questionFocus(paragraph)!;
  assert.equal(focus.headline, ask);
  assert.equal(focus.line, line);
  assert.equal(focus.paragraphs.join(' '), paragraph);
  for (const text of [ask, paragraph + ' Or wait?', paragraph + ' See `release.md`.', paragraph + ' https://example.org',
    paragraph.replace('?', '.'), paragraph + '\n- Only after the release']) {
    assert.equal(questionFocus(text), undefined);
  }
});

test('direct reply requires a main chat, a direct route and permission, with approvals kept native', async () => {
  const { replyRoute } = await import('../ui/src/threadMessaging');
  const detail = {session: {kind:'main'}, phase:'finished', deliver:{best:'send',send:{ok:true},queue:{ok:true}}} as import('../ui/src/api').ThreadDetail;
  assert.equal(replyRoute(detail), 'send');
  detail.deliver.send.ok = false;
  assert.equal(replyRoute(detail), 'manual', 'no evidence of pickup, so never promote the mailbox');
  detail.deliver.canEnableSending = true;
  assert.equal(replyRoute(detail), 'enable');
  detail.deliver.canEnableSending = false;
  detail.deliver.best = 'queue';
  assert.equal(replyRoute(detail), 'queue');
  detail.session.tool = 'codex';
  detail.deliver.codexQueue = 'session-key';
  assert.equal(replyRoute(detail), 'codex');
  detail.phase = 'approval';
  assert.equal(replyRoute(detail), 'native');
  detail.phase = 'working';
  detail.session.kind = 'subagent';
  assert.equal(replyRoute(detail), 'native');
  detail.session.kind = 'main';
  detail.deliver.queue.ok = false;
  assert.equal(replyRoute(detail), 'native');
});

test('a clipped last ask does not follow the full prompt as a second message', () => {
  const text = 'Please audit all of these changes and report where the linked documentation needs work. '.repeat(50);
  const history = previousThreadMessages({messages: [{who:'you', text}], lastAsk:text.slice(0,2999)+'…'});
  assert.equal(history.length,1);
  assert.equal(history[0].text,text);
});

test('Something else restores the typed answer per recipient and never rebinds a changed question', () => {
  const drafts = createThreadDraftStore();
  const id = 'claude:parent';
  drafts.text(id, 'Ask for one more test.', 'q1');
  drafts.choose(id, 'First', 'q1');
  drafts.choose(id, 'Second', 'q1');
  drafts.choose('claude:child', 'Other', 'q2');
  drafts.choose(id, 'New question', 'q3');
  assert.equal(drafts.get(id).text, 'Second');
  drafts.choose(id, undefined, 'q1');
  assert.equal(drafts.get(id).text, 'Ask for one more test.');
  assert.equal(drafts.get('claude:child').text, 'Other');
  drafts.choose('claude:child', undefined, 'q2');
  assert.equal(drafts.get('claude:child').text, '');
});

test('Claude keeps message acknowledgement separate from activity, delayed pickup and newer requests', async () => {
  const {claudeFeedback,replacedClaudeReply,replyRoute}=await import('../ui/src/threadMessaging');
  const now=200_000;
  const pending={attempt:'first',started:now-1000,kind:'claude' as const,item:'old',text:'Use cache',revision:1};
  const d={session:{tool:'claude',kind:'main',live:true},phase:'asked',item:{id:'old'},
    deliver:{claudeReceipt:{attempt:'first',recorded:false},queue:{ok:true}}} as import('../ui/src/api').ThreadDetail;
  assert.equal(claudeFeedback(d,now,pending)?.kind,'paused');
  assert.equal(claudeFeedback(d,now+90_000,pending)?.kind,'unknown');
  assert.equal(claudeFeedback(d,now,pending,true)?.kind,'unknown');
  d.claudeDelivery={state:'active',at:now};
  d.claudeThreadActivity={state:'working',at:now,activity:'reading'};
  assert.equal(claudeFeedback(d,now,pending)?.kind,'running');
  assert.ok(claudeFeedback(d,now,pending)?.inline);
  assert.equal(recordedReply(d,pending),false);
  d.item=undefined;
  d.phase='working';
  d.claudeProgress={state:'working',at:now,activity:'reading'};
  assert.equal(claudeFeedback(d,now)?.kind,'running');
  assert.ok(claudeFeedback(d,now)?.inline);
  assert.equal(claudeFeedback(d,now+121_000)?.kind,'unknown');
  d.phase='asked';
  d.claudeSuperseded=true;
  d.claudeProgress={state:'completed',at:now};
  assert.equal(replacedClaudeReply(d,pending),true);
  assert.equal(claudeFeedback(d,now,pending),undefined);
  d.claudeNativePrompt=true;
  assert.equal(replyRoute(d),'native');
  d.session.updatedAt=now-100;
  d.claudePromptAt=now;
  assert.equal(claudeFeedback(d,now,pending)?.kind,'waiting');
});

test('an open Claude conversation gives a concrete next step and never sends a live approval', async () => {
  const { replyRoute } = await import('../ui/src/threadMessaging');
  const d = {session:{tool:'claude',kind:'main',live:true}, phase:'finished',
    deliver:{best:'native',send:{ok:false},queue:{ok:true}}} as import('../ui/src/api').ThreadDetail;
  assert.equal(replyRoute(d), 'manual');
  assert.doesNotMatch(deliveryNote(d,replyRoute(d),'Claude'), /Close it there|Check again/);
  d.deliver.sendTarget = 'exchange';
  d.deliver.waitForClaude = true;
  assert.equal(replyRoute(d),'wait');
  assert.match(deliveryNote(d,replyRoute(d),'Claude'), /5 minutes/);
  d.deliver.claudeInbox = 'verified';
  assert.equal(replyRoute(d),'claude');
  d.session.busy = true;
  assert.equal(replyRoute(d),'manual');
  d.session.busy = false;
  const outgoing = {text:'yes',started:5,revision:1,kind:'claude' as const,attempt:'first'};
  d.deliver.claudeReceipt = {attempt:'first',recorded:false};
  assert.equal(recordedReply(d,outgoing),false);
  d.deliver.claudeReceipt.recorded = true;
  assert.equal(recordedReply(d,{...outgoing,attempt:'second'}),false);
  assert.equal(recordedReply(d,outgoing),true);
  d.session.waiting = 'Permission';
  assert.equal(replyRoute(d), 'native');
  d.session.waiting = undefined;
  d.checkoutBranch = 'another';
  d.session.reportedBranch = 'old';
  assert.equal(replyRoute(d), 'native');
});

test('only a new matching prompt confirms a request, even for a repeated short answer', () => {
  const outgoing = {text:'yes', started:200, revision:1, previousAskAt:100, kind:'codex' as const};
  assert.equal(recordedReply({lastAsk:'yes'},outgoing),false);
  assert.equal(recordedReply({lastAsk:'yes',lastAskAt:100},outgoing),false);
  assert.equal(recordedReply({lastAsk:'yes',lastAskAt:199},outgoing),false);
  assert.equal(recordedReply({lastAsk:'yes please',lastAskAt:205},outgoing),false);
  assert.equal(recordedReply({lastAsk:'yes\n',lastAskAt:205},outgoing),true);
});

test('switching readers preserves the active submit and a late receipt cannot clear newer text', () => {
  const store = createThreadDraftStore();
  store.text('one','yes',undefined,'codex','token 1');
  const saved = store.begin('one','codex')!;
  assert.equal(store.begin('one','codex'),undefined);
  assert.equal(store.get('two').submitting,undefined);
  store.text('one','different text',undefined,'codex','token 2');
  assert.equal(store.get('one').target,'token 1');
  assert.equal(store.submitted('one',saved.revision),false);
  store.finish('one',{kind:'codex',text:'yes',started:200,revision:saved.revision});
  assert.equal(store.get('one').text,'different text');
  store.text('one','yes');
  assert.equal(store.begin('one','queue'),undefined,'an identical unconfirmed reply cannot fall back to the mailbox');
  store.clearReceipt('one',store.get('one').receipt);
  assert.ok(store.begin('one','codex'));
});

test('a transcript receipt uses the time of the user prompt, even between scans', async () => {
  const { claudeSource } = await import('../src/core/sources/claude');
  const { codexSource } = await import('../src/core/sources/codex');
  const started = Date.now() - 1000;
  const at = started + 80;
  const timestamp = new Date(at).toISOString();
  for (const source of [claudeSource, codexSource]) {
    const transcriptPath = path.join(DATA, source.id + '-receipt.jsonl');
    const record = source.id === 'claude'
      ? { timestamp, type:'user', message:{role:'user',content:'check status'} }
      : { timestamp, type:'response_item', payload:{type:'message', role:'user', content:[{type:'input_text',text:'check status'}]} };
    writeFileSync(transcriptPath, JSON.stringify(record)+'\n');
    const messages = await source.messages!({ transcriptPath, tool:source.id, updatedAt:started - 10 } as Session);
    assert.deepEqual(messages, [{who:'you', text:'check status', at}]);
  }
});
