// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { landedOnBase, mergedName, type BranchHead } from '../src/core/landed';

test('merge subjects name the branch they landed', () => {
  assert.equal(mergedName("Merge branch 'fix/a' into 'main_stable'"), 'fix/a');
  assert.equal(mergedName("Merge remote-tracking branch 'gitlab/main_stable' into feature/x"), 'gitlab/main_stable');
  assert.equal(mergedName('Merge pull request #12 from acme/feature/login'), 'feature/login');
  assert.equal(mergedName('merge(main_stable): land feature/SHIP-shipping-labels abcdef012 (SHIP-1)'), 'feature/SHIP-shipping-labels');
  assert.equal(mergedName('merge(ui): PORTAL redesign (claude/portal-layout-fade01) into main_stable'), 'claude/portal-layout-fade01');
  assert.equal(mergedName('Merge fix/example-deeplink into main_stable (integration checkpoint)'), 'fix/example-deeplink');
  assert.equal(mergedName('Merge gitlab main_stable (123abcdef) into feature/x'), undefined);
  assert.equal(mergedName('merge(discovery): MR !33 the demo logging fixes into main_stable'), undefined);
});

test('what landed on base, how, and which branches never had a commit', async () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-landed-')));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, env }).toString().trim();
  let n = 0;
  const commit = (msg: string) => {
    writeFileSync(path.join(dir, `f${n++}.txt`), msg);
    g('add', '-A');
    g('commit', '-q', '-m', msg);
  };
  g('init', '-q', '-b', 'main');
  commit('start');
  g('branch', 'empty'); // made from base, never committed to
  g('switch', '-q', '-c', 'feat');
  commit('feat 1');
  commit('feat 2');
  g('switch', '-q', 'main');
  g('merge', '-q', '--no-ff', 'feat', '-m', "Merge branch 'feat'");
  g('switch', '-q', '-c', 'gone');
  commit('gone 1');
  g('switch', '-q', 'main');
  g('merge', '-q', '--no-ff', 'gone', '-m', "Merge branch 'gone' into main");
  g('branch', '-q', '-D', 'gone');
  g('switch', '-q', '-c', 'ff');
  commit('ff 1');
  g('switch', '-q', 'main');
  g('merge', '-q', '--ff-only', 'ff');
  g('switch', '-q', '-c', 'pick');
  commit('pick 1');
  g('switch', '-q', 'main');
  commit('base moves on');
  g('cherry-pick', 'pick');
  g('branch', 'synced'); // made at base's tip, nothing of its own

  const head = (b: string): BranchHead => ({ name: b, head: g('rev-parse', b), lastCommitAt: Number(g('log', '-1', '--format=%ct', b)) * 1000, ahead: 0, exists: true, isBase: b === 'main' });
  const branches = ['main', 'empty', 'feat', 'ff', 'pick', 'synced'].map(head);
  const { landed, noCommits } = await landedOnBase(dir, path.join(dir, '.git'), 'main', g('rev-parse', 'main'), branches, Date.now() - 86_400_000, []);
  const by = new Map(landed.map((l) => [l.branch, l]));

  assert.deepEqual([...noCommits].sort(), ['empty', 'synced']);
  assert.equal(by.get('feat')?.how, 'merge');
  assert.equal(by.get('feat')?.subject, "Merge branch 'feat'");
  assert.equal(by.get('ff')?.how, 'direct', 'a fast-forward lands its own commits on base');
  assert.equal(by.get('pick')?.how, 'copy', 'a cherry-picked copy has nothing base lacks but is not in its history');
  assert.equal(by.get('gone')?.deleted, true, 'a deleted branch is named by its merge commit');
  assert.ok(!by.has('empty') && !by.has('synced') && !by.has('main'));
});
