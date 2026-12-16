// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { editedProjectList, sidebarProjects } from '../ui/src/projectFolders';

test('the sidebar keeps active or selected clones under a quiet repository and counts hidden clones', () => {
  const repo = { id: 'repo', name: 'Harbor', counts: { active: 0 } };
  const mine = { ...repo, id: 'custom', def: 'custom' };
  const active = { ...repo, id: 'active', name: 'Tests', group: 'Harbor', counts: { active: 1 } };
  const quiet = { ...active, id: 'idle', name: 'Docs', counts: { active: 0 } };
  const projects = [mine, active, repo, quiet];
  const normal = sidebarProjects(projects, undefined, false);
  assert.deepEqual(normal.mine, [mine]);
  assert.deepEqual(normal.visibleProjects, [repo]);
  assert.deepEqual(normal.childrenOf(repo), [active]);
  assert.deepEqual(normal.childrenOf(mine), []);
  assert.equal(normal.quiet, 1);
  assert.deepEqual(sidebarProjects(projects, undefined, true).childrenOf(repo), [active, quiet]);
  const selected = sidebarProjects([repo, quiet], quiet.id, false);
  assert.deepEqual(selected.visibleProjects, [repo]);
  assert.deepEqual(selected.childrenOf(repo), [quiet]);
  assert.equal(selected.quiet, 0);
  assert.equal(sidebarProjects([repo, quiet], undefined, false).quiet, 2);
});

test('a missing or ambiguous clone parent never hides or duplicates an active repository', () => {
  const repo = { id: 'repo', name: 'Harbor', counts: { active: 1 } };
  const other = { ...repo, id: 'other' };
  const clone = { ...repo, id: 'tests', name: 'Tests', group: 'Harbor' };
  assert.deepEqual(sidebarProjects([clone], undefined, false).visibleProjects, [clone]);
  const all = sidebarProjects([repo, other, clone], undefined, false);
  assert.deepEqual(all.visibleProjects, [repo, other, clone]);
  assert.deepEqual(all.childrenOf(repo), []);
  assert.deepEqual(all.childrenOf(other), []);
});

test('removal ignores unsaved folder selections, while a save moves the selected folders', () => {
  const harbor = { id: 'harbor', name: 'Harbor', folders: ['/harbor'] };
  const atlas = { id: 'atlas', name: 'Atlas', folders: ['/atlas', '/shared'] };
  const previous = [harbor, atlas];
  const replacement = { ...harbor, folders: ['/harbor', '/shared'] };

  assert.deepEqual(editedProjectList(previous, 'harbor'), [atlas]);
  assert.deepEqual(editedProjectList(previous, 'harbor', replacement), [replacement, { ...atlas, folders: ['/atlas'] }]);
  assert.deepEqual(atlas.folders, ['/atlas', '/shared']);
});
