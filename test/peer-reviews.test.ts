// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PeerReviews } from '../src/core/coord/peer-reviews';
import { peerReviewBrief, suggestedReviewer } from '../ui/src/peerReviewBrief';
import type { Session } from '../src/core/types';

test('second opinions default to another provider and use only the selected visible exchange', () => {
  assert.equal(suggestedReviewer('claude'), 'codex');
  assert.equal(suggestedReviewer('codex'), 'claude');
  const detail = { session: { tool: 'codex', title: 'Checkout' } as Session, lastAsk: 'Test empty cart', reply: 'a'.repeat(20000), verifiedBranch: 'review/cart', messages: [{ text: 'private history' }], waitsOn: ['other project'] };
  const brief = peerReviewBrief(detail);
  assert.match(brief, /Test empty cart/); assert.match(brief, /review\/cart/); assert.match(brief, /Excerpt shortened/);
  assert.doesNotMatch(brief, /private history|other project/); assert.ok(brief.length < 16000);
  const switched = peerReviewBrief({...detail, session: {...detail.session, reportedBranch:'feature/cart'}, verifiedBranch:'main', checkoutBranch:'main'});
  assert.match(switched, /Branch reported by the agent: feature\/cart/);
  assert.match(switched, /Current checkout: main/); assert.doesNotMatch(switched, /Linked branch: main/);
});

test('briefs and pasted findings survive restart and retries without crossing source threads or overwriting results', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'peer-reviews-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new PeerReviews(root);
  const item = { action: 'prepare', id: '00000000-0000-4000-8000-000000000001', reviewer: 'claude', brief: 'Check the empty cart behavior.' };
  const reply = {action: 'attach', id: item.id, findings: 'Check the missing item case.'};
  const thread = 'codex:one';
  assert.deepEqual(store.list(thread), []);
  store.save(thread, item); store.save(thread, item);
  assert.equal(store.list(thread).length, 1);
  assert.equal(store.list(thread)[0].findings, undefined);
  assert.throws(() => store.save(thread, {...item, brief: 'different'}));
  assert.throws(() => store.save('codex:two', reply));
  assert.throws(() => store.save(thread, {...reply, findings: ' '}));
  store.save(thread, reply); store.save(thread, reply);
  assert.throws(() => store.save(thread, {...reply, findings:'another answer'}));
  assert.throws(() => store.save(thread, {...item, id:'../record'}));
  assert.throws(() => store.save(thread, {...item, reviewer:'external'}));
  assert.equal(new PeerReviews(root).list(thread)[0].findings, reply.findings);
  assert.deepEqual(store.list('codex:two'), []);
});
