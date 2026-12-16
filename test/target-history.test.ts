// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { historyStart, targetHistory } from '../src/core/health/history';
import type { BaseHealth } from '../src/core/health';
import { TargetHistory } from '../ui/src/views/TargetHistory';

test('target MR history follows nested target merges and excludes branch syncs, unrelated projects and other targets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'target-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const now = new Date(2026, 11, 15, 16).getTime();
  let date = historyStart(now, 10) - 1000;
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], {
    input:'', encoding:'utf8', env: { ...process.env, GIT_COMMITTER_DATE: new Date(date).toISOString() },
  }).trim();
  git('init', '--bare', '-q');
  const tree = git('mktree');
  const commit = (message:string, ...parents:string[]) =>
    git('commit-tree',tree,...parents.flatMap(p => ['-p',p]),'-m',message);
  const merge = (id:number, first:string, second:string, target='stable', repo='team/group/app', end='') =>
    commit("Merge branch 'feature/" + id + "' into '" + target + "'\n\nSee merge request " + repo + '!' + id + end, first, second);
  const root = commit('base');
  const feature = commit('work', root);
  const old = merge(1,root,feature);
  date += 1000;
  const early = merge(2,old,feature);
  date = now - 3600000;
  const first = merge(3,early,feature,'stable','team/group/app','\n\n[skip ci]');
  const sync = commit("Merge branch 'stable' into 'integration'",feature,first);
  const other = merge(4,sync,early,'elsewhere');
  const foreign = merge(5,other,old,'stable','team/other');
  const duplicate = merge(3,foreign,early);
  const manual = commit("Merge branch 'foo' into 'stable'\n\nSee merge request team/group/app!7\n\nMention only",duplicate,feature);
  const head = merge(6,manual,first);
  const remote = { name:'work', url:'git@gitlab.com:team/group/app.git', head };
  const remotes = [{name:'origin',url:'git@github.com:team/app.git',head:old},remote];
  const read = () => targetHistory(dir,'stable',sync,'work/stable',remotes,now);
  const history = await read();
  assert.equal(history.ref,'work/stable');
  assert.equal(history.kind,'gitlab');
  assert.deepEqual(history.entries.map(c=>c.request).sort(),[2,3,6]);
  const landings = history.entries.filter(c=>c.at>=historyStart(now,7));
  assert.equal(landings.length,2);
  const render = (value:typeof history) => renderToStaticMarkup(createElement(TargetHistory, {
    health:{ history:value, ci: [
      { target:{ remote:'other',provider:'gitlab',host:'elsewhere.example',project:'other/app' } },
      { target:{ remote:'work',provider:'gitlab',host:'gitlab.com',project:'team/group/app' } },
    ], sync:[{remote:'work',ahead:0,behind:5}], landings } as BaseHealth,
  }));
  assert.match(render(history),/3 merged MRs/);
  assert.ok(render(history).includes('href="https://gitlab.com/team/group/app/-/merge_requests/3"'));
  assert.doesNotMatch(render(history),/elsewhere.example/);
  assert.match(render(history),/Local 5 commits behind/);
  assert.match(render(history),/work\/stable/);
  assert.doesNotMatch(render(history),/!4\b|!5\b|!7\b/);
  const untracked = await targetHistory(dir,'stable',sync,'work/other',remotes,now);
  assert.equal(untracked.ref,'stable');
  assert.equal(untracked.kind,'merges');
  assert.deepEqual(untracked.entries.map(c=>c.sha),[sync]);
  const missing = await targetHistory(dir,'stable',sync,'work/stable',[{...remote,head:undefined}],now);
  assert.match(render(missing),/Target revision unavailable/);
  assert.doesNotMatch(render(missing),/0 MR|No matching|Nothing landed/);
  writeFileSync(join(dir,'shallow'),root+'\n');
  assert.match((await read()).issue ?? '', /incomplete/);
});

test('a missing Git object never looks like zero merges', async () => {
  const history = await targetHistory(tmpdir(),'master','a'.repeat(40),undefined,[],Date.now());
  assert.ok(history.issue);
});
