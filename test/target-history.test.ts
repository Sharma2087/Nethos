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

test('the week begins at local midnight six dates before today, including across clock changes', () => {
  for (const [month, day] of [[2, 11], [10, 4]]) {
    const now = new Date(2026, month, day, 19, 30);
    const cutoff = new Date(2026, month, day - 6);
    assert.equal(historyStart(now.getTime(), 7), cutoff.getTime());
  }
});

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
  date = historyStart(now, 7);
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
  const render = (value:typeof history, localDetails = false) => renderToStaticMarkup(createElement(TargetHistory, {
    localDetails,
    health:{ history:value, ci: [
      { target:{ remote:'other',provider:'gitlab',host:'elsewhere.example',project:'other/app' } },
      { target:{ remote:'work',provider:'gitlab',host:'gitlab.com',project:'team/group/app' } },
    ], sync:[{remote:'work',ahead:0,behind:5}], landings } as BaseHealth,
  }));
  const overview = render(history);
  assert.match(overview,/2 merged MRs/);
  assert.match(overview,/Last 7 days/);
  assert.ok(overview.includes('href="https://gitlab.com/team/group/app/-/merge_requests/3"'));
  assert.doesNotMatch(overview,/elsewhere.example/);
  assert.match(overview,/Local 5 commits behind/);
  assert.match(overview,/work\/stable/);
  assert.doesNotMatch(overview,/!2\b|!4\b|!5\b|!7\b/);
  const health = render(history, true);
  assert.match(health,/3 merged MRs/);
  assert.match(health,/Last 10 days/);
  assert.match(health,/!2\b/);
  const untracked = await targetHistory(dir,'stable',sync,'work/other',remotes,now);
  assert.equal(untracked.ref,'stable');
  assert.equal(untracked.kind,'merges');
  assert.deepEqual(untracked.entries.map(c=>c.sha),[sync]);
  const missing = await targetHistory(dir,'stable',sync,'work/stable',[{...remote,head:undefined}],now);
  assert.match(render(missing),/Target revision unavailable/);
  assert.doesNotMatch(render(missing),/0 MR|No matching|Nothing landed|!3\b/);
  writeFileSync(join(dir,'shallow'),root+'\n');
  assert.match((await read()).issue ?? '', /incomplete/);
});

test('an empty week keeps older merge evidence in Health and unavailable history reports no count', () => {
  const entry = { sha:'a'.repeat(40), at:new Date(2026, 11, 8, 23, 59).getTime(), subject:'Older merge' };
  const render = (localDetails: boolean, issue?: string) => renderToStaticMarkup(createElement(TargetHistory, {
    localDetails,
    health: {
      branch:'main', verdict:'unknown', summary:'', ci:[], sync:[], reverts:[],
      checkedAt:new Date(2026, 11, 15, 12).getTime(),
      history:{ kind:'merges', ref:'main', entries:[entry], issue }, landings:[],
    } satisfies BaseHealth,
  }));
  assert.match(render(false), /No merge commits.*Last 7 days/);
  assert.doesNotMatch(render(false), /Older merge/);
  assert.match(render(true), /1 merge commit.*Last 10 days.*Older merge/);
  for (const details of [false, true]) {
    const unavailable = render(details, 'History incomplete');
    assert.match(unavailable, /History incomplete/);
    assert.doesNotMatch(unavailable, /merge commits?|Older merge|Last \d+ days/);
  }
});

test('a missing Git object never looks like zero merges', async () => {
  const history = await targetHistory(tmpdir(),'master','a'.repeat(40),undefined,[],Date.now());
  assert.ok(history.issue);
});
