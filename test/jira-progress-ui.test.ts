// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { JiraProgressView } from '../src/core/work/jira-progress-types';

let JiraProgress: typeof import('../ui/src/views/JiraProgress').JiraProgress;
let applyJiraProgress: typeof import('../ui/src/views/JiraProgress').applyJiraProgress;
before(async () => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  try { ({ JiraProgress, applyJiraProgress } = await import('../ui/src/views/JiraProgress')); }
  finally { Reflect.deleteProperty(globalThis, 'location'); }
});

const preview: JiraProgressView = {
  enabled: true, auto: false, site: 'example.atlassian.net', key: 'PAY-13', title: 'Retry payment',
  status: 'Review', branch: 'feature/PAY-13', preview: 'opaque-handle', canEnable: true,
  comment: 'Merge request !12 is open.\nCI passed on the source commit.', transition: 'Resolved',
};
function render(mode: 'updates' | 'stop', overrides: Partial<JiraProgressView> = {}, unavailable = false) {
  return renderToStaticMarkup(createElement(JiraProgress, {
    project: 'sample', initial: {...preview, ...overrides}, mode, unavailable,
    detail: {session: {id: 'codex:1', nativeId: '1', tool: 'codex', kind: 'main', title: 'Payments', cwd: '/test', updatedAt: 100}},
    stopNotice: 'Queued messages may still be delivered.',
    stop: async () => assert.fail('Rendering cannot change tracking'),
    close: () => assert.fail('Rendering cannot close the dialog'),
  }));
}

test('Jira shows the exact comment and its destination, separating a single post from automatic milestones', () => {
  const html = render('updates');
  for (const text of [preview.comment!, preview.site!, preview.key!, preview.branch!, 'Post comment',
    'Turn on automatic comments', 'No per-commit posts or status changes', 'Finish in Jira…']) {
    assert.ok(html.includes(text), text);
  }
  assert.doesNotMatch(html, /opaque-handle|type="checkbox"|Stop tracking only/);
});

test('Jira completion requires explicit selection and defaults to local stop even with a verified transition', () => {
  const html = render('stop', {auto: true});
  assert.match(html, /Queued messages may still be delivered/);
  assert.match(html, /Automatic comments pause/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /Move PAY-13 to Resolved/);
  assert.match(html, /Stop tracking only/);
  assert.doesNotMatch(html, /checked=|Post comment|Change issue|Comment preview/);
  for (const state of [{transition: undefined}, {done: true}, {preview: undefined}]) {
    const local = render('stop', state);
    assert.match(local, /Stop tracking only/);
    assert.doesNotMatch(local, /type="checkbox"|Move PAY-13/);
  }
});

test('uncertain updates offer local acknowledgement and keep the Jira link visible', async () => {
  const html=render('updates',{keyFixed:true,canAcknowledge:true,comment:undefined,transition:undefined,
    url:'https://example.atlassian.net/browse/PAY-13',canEnable:false,note:'Check the issue in Jira.'});
  assert.match(html,/Open PAY-13 in Jira/);
  assert.match(html,/I checked Jira · Skip this update/);
  assert.doesNotMatch(html,/Post comment|Change issue|Finish in Jira/);
  let called=0;
  await applyJiraProgress('acknowledge',preview.preview,async request=>{
    assert.equal(request.action,'acknowledge');
    called++;
    return {auto:false,enabled:true};
  },async()=>assert.fail('A check cannot stop tracking'));
  assert.equal(called,1);
});

test('Unverified issue selections and stale previews cannot post, enable or finish', () => {
  const missing = render('updates', {key: undefined});
  assert.match(missing, /Jira issue key/);
  assert.match(missing, /Check issue/);
  const readOnly = render('updates', {preview: undefined, note: 'Track only. Change ticket actions in Jira settings.'});
  assert.match(readOnly, /Track only/);
  for (const html of [missing, readOnly, render('updates', {site: undefined}), render('updates', {}, true), render('stop', {}, true)]) {
    assert.doesNotMatch(html, /Post comment|Turn on automatic comments|Finish in Jira|Move PAY-13/);
  }
});

test('Local stop makes no Jira request and enabling comments never posts the current preview', async () => {
  let stopped = 0;
  const stop = async () => { stopped++; };
  const never = async () => assert.fail('No Jira write expected');
  const result = await applyJiraProgress('stop', preview.preview, never, stop);
  assert.equal(result.stopped, true);
  const enabled = await applyJiraProgress('enable', preview.preview, async request => {
    assert.deepEqual(request, {action: 'enable', preview: 'opaque-handle'});
    return {...preview, auto: true};
  }, stop);
  assert.equal(enabled.view?.auto, true);
  assert.equal(enabled.view?.preview, undefined);
  await assert.rejects(applyJiraProgress('post', enabled.view?.preview, never, stop), /Check Jira again/);
  await applyJiraProgress('disable', undefined, async request => {
    assert.deepEqual(request, {action: 'disable'});
    return preview;
  }, stop);
  assert.equal(stopped, 1);
});

test('Timeouts, partial replies and an already-done flag cannot trigger a local stop', async () => {
  const stop = async () => assert.fail('Tracking must stay on');
  await assert.rejects(applyJiraProgress('finish', preview.preview, async () => { throw new Error('timeout'); }, stop), /timeout/);
  await assert.rejects(applyJiraProgress('finish', preview.preview, async () => ({} as JiraProgressView), stop), /Could not confirm/);
  const pending = await applyJiraProgress('finish', preview.preview, async () => ({...preview, done: true}), stop);
  assert.match(pending.error!, /Tracking is still on/);
  assert.equal(pending.view?.preview, undefined);
});

test('Verified Jira completion runs before local stop and a failed stop can be retried locally', async () => {
  const calls: string[] = [];
  const send = async () => { calls.push('finish'); return {...preview, finished: true, receipt: 'PAY-13 moved to Resolved.'}; };
  const partial = await applyJiraProgress('finish', preview.preview, send, async receipt => {
    assert.equal(receipt, 'PAY-13 moved to Resolved.');
    calls.push('stop');
    throw new Error('Thread changed');
  });
  assert.match(partial.error!, /Jira was updated/);
  assert.equal(partial.stopped, undefined);
  assert.equal(partial.view?.preview, undefined);
  await applyJiraProgress('stop', undefined, send, async () => { calls.push('stop'); });
  assert.deepEqual(calls, ['finish', 'stop', 'stop']);
});

test('An unbound branch gives one next step without inviting an unverifiable key', () => {
  const html = render('updates', {
    key: undefined, branch: undefined, preview: undefined, note: 'Choose a tracked thread with one verified feature branch.',
  });
  assert.match(html, /Choose a tracked thread/);
  assert.doesNotMatch(html, /Check issue|Jira issue key|Post comment|Finish in Jira|Turn on/);
});

test('A previous opt-in can always be disabled without rebinding or requesting a fresh preview', () => {
  const html = render('updates', {auto: true, preview: undefined, receipt: 'Last comment verified.'}, true);
  assert.match(html, /Last comment verified/);
  assert.match(html, /aria-label="Turn off automatic comments">Turn off/);
  assert.doesNotMatch(html, /Change issue|Jira issue key|Post comment/);
});
