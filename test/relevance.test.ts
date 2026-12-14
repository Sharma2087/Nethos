// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectTerms, relevance } from '../src/core/follow/relevance';

const terms = projectTerms(
  { name: 'Harbor', root: '/fixtures/me/Projects/Harbor' },
  [
    { key: 'PAY', title: 'PAY' },
    { key: 'BILL', title: 'Invoice Preview' },
    { key: 'SHIP', title: 'Shipping Labels' },
    { key: 'UI', title: 'Products' },
  ],
  ['acme'],
);
const item = (title: string, snippet = '', where = 'Gmail') => ({ where, title, snippet, from: 'Someone' });

test('messages are matched to a project by its own words', () => {
  assert.equal(relevance(item('PAY guard fixes: are items 1-5 all in MR !32?'), terms), 'PAY');
  assert.equal(relevance(item('Can you confirm the invoice preview v21 rollout window?'), terms), 'Invoice Preview');
  assert.equal(relevance(item('Re: demo', 'Could you share the SHIP-8 status?'), terms), 'SHIP-8');
  assert.equal(relevance(item('rollout', 'is it ready?', '#harbor-dev'), terms), 'Harbor', 'a channel named for the project');
  assert.equal(relevance(item('Renewal', 'Acme wants the quote by Friday'), terms), 'acme', 'a word you added');
});

test('common words and look-alikes do not match', () => {
  assert.equal(relevance(item('Quarterly access review', 'Please review your products and team access.'), terms), undefined, 'a one-word feature title is too common');
  assert.equal(relevance(item('Pricing page copy looks off', 'the ui is fine on mobile'), terms), undefined, 'a two-letter key needs a ticket number');
  assert.equal(relevance(item('UI-12 is blocked'), terms), 'UI-12');
  assert.equal(relevance(item('We updated the payx driver and harborside theme'), terms), undefined, 'not inside a longer word');
  assert.equal(relevance(item('the pay table is slow'), terms), undefined, 'a bare key counts only in capitals');
});

test('a project called something generic contributes no name', () => {
  assert.deepEqual(projectTerms({ name: 'api', root: '/x/web' }, []).names, []);
});
