// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { editedProjectList } from '../ui/src/projectFolders';

test('removal ignores unsaved folder selections, while a save moves the selected folders', () => {
  const harbor = { id: 'harbor', name: 'Harbor', folders: ['/harbor'] };
  const atlas = { id: 'atlas', name: 'Atlas', folders: ['/atlas', '/shared'] };
  const previous = [harbor, atlas];
  const replacement = { ...harbor, folders: ['/harbor', '/shared'] };

  assert.deepEqual(editedProjectList(previous, 'harbor'), [atlas]);
  assert.deepEqual(editedProjectList(previous, 'harbor', replacement), [replacement, { ...atlas, folders: ['/atlas'] }]);
  assert.deepEqual(atlas.folders, ['/atlas', '/shared']);
});
