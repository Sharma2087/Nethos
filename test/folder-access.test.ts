// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FolderAccess, suggestedAccessFolder, type FolderAccessChoice } from '../src/server/folder-access';

const windowToken = 'window-fixture-token';

test('folder recovery only accepts the window header, and reads never invoke native actions', async () => {
  let native = 0;
  const controller = new FolderAccess({
    platform: 'darwin',
    suggestedFolder: () => '/fixture/project',
    refresh: async () => { throw Error('A capability read must not rescan.'); },
    openSettings: async () => { native++; },
    chooseFolder: async () => { native++; return { canceled: true }; },
  });
  for (const route of ['/api/folder-access', '/api/folder-access/settings', '/api/folder-access/choose']) {
    for (const header of [undefined, '', 'record-fixture-token', [windowToken]]) {
      assert.equal((await controller.route(route === '/api/folder-access' ? 'GET' : 'POST', route, header, windowToken))?.status, 401);
    }
  }
  assert.deepEqual((await controller.route('GET', '/api/folder-access', windowToken, windowToken))?.body,
    { platform: 'darwin', canChooseFolder: true, canOpenSettings: true });
  assert.equal((await controller.route('GET', '/api/folder-access/choose', windowToken, windowToken))?.status, 405);
  assert.equal((await controller.route('POST', '/api/folder-access', windowToken, windowToken))?.status, 405);
  assert.equal(await controller.route('POST', '/api/folder-access/unknown', windowToken, windowToken), undefined);
  assert.equal(native, 0);
});

test('standalone recovery reports missing native controls and preserves manual instructions', async () => {
  const controller = new FolderAccess({ platform: 'darwin', suggestedFolder: () => undefined,
    refresh: async () => { throw Error('No native action was selected.'); } });
  assert.deepEqual((await controller.route('GET', '/api/folder-access', windowToken, windowToken))?.body,
    { platform: 'darwin', canChooseFolder: false, canOpenSettings: false });
  for (const action of ['settings', 'choose']) {
    const response = await controller.route('POST', '/api/folder-access/' + action, windowToken, windowToken);
    assert.equal(response?.status, 501);
    assert.match(String(response?.body.error), /Nethos|System Settings/);
  }
});

test('folder selection is canceled without a scan, or returns the rescan count without claiming all access is granted', async () => {
  let refreshes = 0;
  let chosen: FolderAccessChoice = { canceled: true };
  let suggested: string | undefined;
  const controller = new FolderAccess({
    suggestedFolder: () => '/fixture/project',
    chooseFolder: async value => { suggested = value; return chosen; },
    refresh: async () => { refreshes++; return { projects: 2, remaining: 1 }; },
  });
  assert.deepEqual((await controller.route('POST', '/api/folder-access/choose', windowToken, windowToken))?.body, { ok: true, canceled: true });
  assert.equal(refreshes, 0);
  chosen = { canceled: false, path: '/fixture/project' };
  assert.deepEqual((await controller.route('POST', '/api/folder-access/choose', windowToken, windowToken))?.body,
    { ok: true, canceled: false, path: '/fixture/project', projects: 2, remaining: 1 });
  assert.equal(suggested, '/fixture/project');
  assert.equal(refreshes, 1);
});

test('folder recovery bounds native dialog concurrency and releases a failed or canceled selection', async () => {
  let finish: (choice: FolderAccessChoice) => void = () => {};
  let calls = 0;
  const controller = new FolderAccess({
    suggestedFolder: () => 'not-an-absolute-path',
    chooseFolder: value => {
      assert.equal(value, undefined);
      calls++;
      return new Promise(resolve => { finish = resolve; });
    },
    refresh: async () => { throw Error('Canceled selections do not rescan.'); },
  });
  const pending = controller.route('POST', '/api/folder-access/choose', windowToken, windowToken);
  assert.equal((await controller.route('POST', '/api/folder-access/choose', windowToken, windowToken))?.status, 409);
  assert.equal(calls, 1);
  finish({ canceled: true });
  assert.equal((await pending)?.status, 200);
  const second = controller.route('POST', '/api/folder-access/choose', windowToken, windowToken);
  finish({ canceled: false, path: 'relative-result' });
  assert.equal((await second)?.status, 500);
  const third = controller.route('POST', '/api/folder-access/choose', windowToken, windowToken);
  finish({ canceled: true });
  assert.equal((await third)?.status, 200);
  assert.equal(calls, 3);
});

test('native failures and shutdown do not expose internal errors or start a recovery scan', async () => {
  let closing = false;
  let native = 0;
  const controller = new FolderAccess({
    suggestedFolder: () => undefined,
    closing: () => closing,
    openSettings: async () => { native++; throw Error('internal-private-launch-token'); },
    chooseFolder: async () => { native++; return { canceled: false, path: '/fixture/project' }; },
    refresh: async () => { throw Error('internal-private-launch-token'); },
  });
  for (const action of ['settings', 'choose']) {
    const response = await controller.route('POST', '/api/folder-access/' + action, windowToken, windowToken);
    assert.equal(response?.status, 500);
    assert.doesNotMatch(JSON.stringify(response?.body), /internal-private-launch-token/);
  }
  assert.equal(native, 2);
  closing = true;
  assert.equal((await controller.route('POST', '/api/folder-access/choose', windowToken, windowToken))?.status, 409);
  assert.equal(native, 2);
});

test('a suggested folder comes only from reported access issues and avoids Git implementation files', () => {
  const issue = (path: string) => ({ path, code: 'EPERM' as const, operation: 'read' as const });
  assert.equal(suggestedAccessFolder(), undefined);
  assert.equal(suggestedAccessFolder([issue('relative/path')]), undefined);
  assert.equal(suggestedAccessFolder([issue('/fixture/project/.git')]), '/fixture/project');
  assert.equal(suggestedAccessFolder([issue('/fixture/project/.git/worktrees/task/commondir')]), '/fixture/project');
  assert.equal(suggestedAccessFolder([issue('/fixture/project')]), '/fixture/project');
  assert.equal(suggestedAccessFolder([issue('/fixture/project/.github')]), '/fixture/project/.github');
});
