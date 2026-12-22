// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let FolderAccessPanel: typeof import('../ui/src/FolderAccessNotice').FolderAccessPanel;
let isFolderAccessError: typeof import('../ui/src/FolderAccessNotice').isFolderAccessError;
let recoverFolderAccess: typeof import('../ui/src/FolderAccessNotice').recoverFolderAccess;
before(async () => {
  Object.defineProperty(globalThis, 'location', {value: new URL('http://localhost'), configurable: true});
  try { ({FolderAccessPanel, isFolderAccessError, recoverFolderAccess} = await import('../ui/src/FolderAccessNotice')); }
  finally { Reflect.deleteProperty(globalThis, 'location'); }
});

test('folder access errors are distinguished from missing files and unrelated launch failures', () => {
  for (const error of ['EPERM: operation not permitted, open', 'EACCES: access denied', 'Permission denied']) assert.equal(isFolderAccessError(error), true);
  for (const error of ['ENOENT: no such file or directory', 'Unauthorized request', 'Connection refused', undefined]) assert.equal(isFolderAccessError(error), false);
});

test('native recovery actions are offered only when the host reports the capability', () => {
  const render = (canChooseFolder: boolean, canOpenSettings: boolean) => renderToStaticMarkup(createElement(FolderAccessPanel, {
    capabilities: {platform: 'darwin', canChooseFolder, canOpenSettings},
    issues: [{path: '/Users/fixture/Documents/project/.git', code: 'EPERM', operation: 'read'}],
    onAction: () => assert.fail('Rendering cannot change access'),
  }));
  const manual = render(false, false);
  assert.equal((manual.match(/<button/g) ?? []).length, 1);
  assert.match(manual, /System Settings/);
  assert.match(manual, /Documents Folder/);
  assert.equal((render(true, false).match(/<button/g) ?? []).length, 2);
  assert.equal((render(false, true).match(/<button/g) ?? []).length, 2);
  assert.equal((render(true, true).match(/<button/g) ?? []).length, 3);
});

test('partial workspace access retains blocked paths and provides accessible busy and failure feedback', () => {
  const html = renderToStaticMarkup(createElement(FolderAccessPanel, {
    compact: true, busy: 'retry', problem: 'Scan failed', status: 'A folder is still blocked',
    issues: [
      {path: '/work/project/.git', code: 'EACCES', operation: 'read'},
      {path: '/work/project/.git', code: 'EACCES', operation: 'stat'},
    ],
    capabilities: {platform: 'linux', canChooseFolder: false, canOpenSettings: false},
    onAction: () => assert.fail('Rendering cannot start a scan'),
  }));
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /disabled=""/);
  assert.match(html, /role="alert"/);
  assert.match(html, /role="status"/);
  assert.equal((html.match(/<code>/g) ?? []).length, 1);
  assert.match(html, /\/work\/project\/\.git/);
  assert.doesNotMatch(html, /System Settings|Documents Folder/);
});

test('canceling the folder picker does not scan or open settings', async () => {
  let selected = 0;
  await recoverFolderAccess('choose', {
    chooseAccessFolder: async () => { selected++; return {ok: false, canceled: true}; },
    openFolderAccessSettings: async () => assert.fail('Cancellation cannot open settings'),
  }, async () => assert.fail('Cancellation cannot start a scan'));
  assert.equal(selected, 1);
});

test('a selected folder is followed by an awaited access scan', async () => {
  const calls: string[] = [];
  await recoverFolderAccess('choose', {
    chooseAccessFolder: async () => { calls.push('choose'); return {ok: true, canceled: false, path: '/fixture'}; },
    openFolderAccessSettings: async () => assert.fail('Folder selection cannot open settings'),
  }, async () => { calls.push('scan'); });
  assert.deepEqual(calls, ['choose', 'scan']);
  const failure = new Error('Still blocked');
  await assert.rejects(() => recoverFolderAccess('choose', {
    chooseAccessFolder: async () => ({ok: true, canceled: false}),
    openFolderAccessSettings: async () => assert.fail('No settings action expected'),
  }, async () => { throw failure; }), error => error === failure);
});

test('failed selection does not scan and opening settings waits for a user initiated recheck', async () => {
  const host = {
    chooseAccessFolder: async () => ({ok: false, canceled: false}),
    openFolderAccessSettings: async () => ({ok: true}),
  };
  const noScan = async () => assert.fail('Neither action can assume access changed');
  await assert.rejects(() => recoverFolderAccess('choose', host, noScan));
  await recoverFolderAccess('settings', host, noScan);
  await assert.rejects(() => recoverFolderAccess('settings', {...host, openFolderAccessSettings: async () => ({ok: false})}, noScan));
  let scans = 0;
  await recoverFolderAccess('retry', host, async () => { scans++; });
  assert.equal(scans, 1);
});
