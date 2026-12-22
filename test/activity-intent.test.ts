// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseActivityIntent, activityClarification } from '../src/core/widget-sources/activity-intent';
import type { ActivityFilter } from '../src/core/widget-sources/activity';

function check(ask: string, expected: ActivityFilter) {
  const filter = parseActivityIntent(ask);
  assert.deepEqual(filter, expected, ask);
  assert.equal(activityClarification(ask, filter), undefined, ask);
}

test('mail requests combine sender, DL, case-preserving subject and local day range', () => {
  check('How many emails per day from x@test.com to ops@foo.com with subject "build failed" over the last 14 days?', {
    service:'gmail', from:'x@test.com', to:'ops@foo.com', subject:'build failed', days:14,
  });
  check('Graph the frequency of emails from Jane Doe to the Engineering DL with the subject line containing Release status for the past week.', {
    service:'gmail', from:'Jane Doe', to:'Engineering', subject:'Release status', days:7,
  });
  check('Show Gmail messages to the distribution list: helpdesk@example.org', {
    service:'gmail', to:'helpdesk@example.org', days:14,
  });
  check('I want to see emails from Alex per day over the last two weeks', {
    service:'gmail', from:'Alex', days:14,
  });
  check('Chart Gmail from:sender+team@example.test to:team@example.test subject:"To Slack from Outlook" daily for 90 days', {
    service:'gmail', from:'sender+team@example.test', to:'team@example.test', subject:'To Slack from Outlook', days:90,
  });
  check('Daily email counts with subject “Jira tickets and threads” today', {
    service:'gmail', subject:'Jira tickets and threads', days:1,
  });
  check('How often does Nia email me with “release notes” in the subject?', {
    service:'gmail', from:'Nia', subject:'release notes', days:14,
  });
  check('Chart the mail sent by Jane Doe <jane@example.org> to DL: partners', {
    service:'gmail', from:'jane@example.org', to:'partners', days:14,
  });
});

test('Slack requests isolate one channel and optional poster', () => {
  check('How many Slack messages per day in #deploy-alerts from @maya in the past 10 days?', {
    service:'slack', channel:'deploy-alerts', from:'maya', days:10,
  });
  check('Chart Slack activity from Lee in channel support for 3 weeks', {
    service:'slack', channel:'support', from:'Lee', days:21,
  });
  check('Show messages from Slack in #dev', { service:'slack', channel:'dev', days:14 });
  check('Count daily Slack posts in #dev by @sam', { service:'slack', channel:'dev', days:14, from:'sam' });
});

test('unrelated developer work, other providers and mixed sources stay out of the activity card', () => {
  for (const ask of [
    'How many unresolved Jira tickets about Gmail?', 'Chart Gmail threads', 'Show open Slack tasks',
    'Daily commits to the email service', 'Build a Gmail API client', 'What is my email?',
    'Daily Outlook emails from Sam', 'Daily Teams emails', 'Daily Gmail and Slack messages',
    'Count messages daily', 'Count e-mails sent from Yahoo Mail', 'List all mail',
  ]) assert.equal(parseActivityIntent(ask), undefined, ask);
});

test('ambiguous fields, alternative senders and unsupported filters always prompt for review', () => {
  for (const ask of [
    'Daily Gmail counts from Joe and Sam', 'Daily Gmail from:alice@example.com or from:bob@example.org',
    'Daily emails from this particular person', 'How many emails from not Joe?', 'Graph email except from Sara',
    'How many emails from?', 'Chart daily email subject:""', 'Daily emails without attachments',
    'Count daily emails with label:Urgent', 'Chart emails about traffic', 'Count starred mail',
    'Chart Slack messages', 'Chart Slack posts from #dev and #ops', 'Daily Slack in #dev containing release',
    'How many emails yesterday?', 'Hourly Gmail activity', 'Daily Gmail since June',
    'Daily emails for 91 days', 'Gmail chart over 0 days', 'Daily email from 2021-02-04 to 2021-02-05',
    'Graph emails for 3 days or 4 days', 'Chart Gmail during the last year',
    'Gmail counts for the past twenty days', 'Chart email by week', 'Emails from her per day',
    'Daily Gmail with attachments', 'Email count from Person <a@example.org> and <b@example.org>',
    'Slack channel activity', 'How many Slack channel messages today?', 'Count emails on Fridays only',
  ]) {
    const filter = parseActivityIntent(ask);
    assert.ok(filter, ask);
    assert.ok(activityClarification(ask,filter), ask);
    assert.ok(filter.days >= 1 && filter.days <= 90);
  }
});
