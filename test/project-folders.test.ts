// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { editedProjectList, sidebarProjects } from '../ui/src/projectFolders';
import { detectFolderProjects } from '../src/core/engine';
import type { FolderInfo, Session } from '../src/core/types';
import { HOME } from '../src/core/util';

test('a new workspace discovers plain folders and nested named roots across tools without joining unrelated projects', () => {
  const folder = (path: string, named?: string): FolderInfo => ({ path, named, threads: {}, repo: false, lastActivityAt: 0 });
  const thread = (tool: string, cwd: string): Session => ({ tool, cwd, id: tool + ':' + cwd, nativeId: cwd, title: 'Draft', kind: 'main', updatedAt: 1 });
  const roots = [folder('/work/alpha', 'Alpha'), folder('/work/alpha/api', 'API'), folder('/work/alpha/design'),
    folder('/work/alpha/api/docs'), folder('/work/alpha-2'), folder('/work/quiet', 'Quiet'), folder('/work/beta', 'Mapped')];
  const sessions = [thread('cursor', '/work/alpha/design'), thread('codex', '/work/alpha/api/docs'),
    thread('claude', '/work/alpha-2'), thread('cursor', '/work/alpha-2/')];
  const mapped = { id: 'beta', name: 'Existing', folders: ['/work/beta'] };
  const { byFolder, unassigned } = detectFolderProjects(sessions, roots, [mapped], [], () => true);
  assert.deepEqual(unassigned, []);
  assert.deepEqual([...byFolder.keys()].sort(), ['/work/alpha', '/work/alpha-2', '/work/alpha/api', '/work/quiet']);
  assert.deepEqual(byFolder.get('/work/alpha'), [sessions[0]]);
  assert.deepEqual(byFolder.get('/work/alpha/api'), [sessions[1]]);
  assert.deepEqual(byFolder.get('/work/alpha-2'), sessions.slice(2));
  assert.deepEqual(byFolder.get('/work/quiet'), []);
});

test('missing folders, generic launch folders, private state and subagent-only directories stay unassigned', () => {
  const paths = ['/', HOME, HOME + '/.claude/sessions', HOME + '/Library/Application Support/Tool', '/tmp/job', '/work/gone', '/work/subagent'];
  const sessions = paths.map((cwd, i): Session => ({ tool: 'codex', cwd, id: 'codex:' + i, nativeId: String(i), title: 'Test',
    kind: cwd === '/work/subagent' ? 'subagent' : 'main', updatedAt: 1 }));
  const folders = sessions.filter(s => s.kind === 'main').map(s => ({ path: s.cwd, named: 'Old', repo: false, threads: {}, lastActivityAt: 1 }));
  const { byFolder, unassigned } = detectFolderProjects(sessions, folders, [], [], root => root !== '/work/gone');
  assert.equal(byFolder.size, 0);
  assert.deepEqual(unassigned, sessions.map(s => s.id));
});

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
