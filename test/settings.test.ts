// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanProjectDefs } from '../src/core/settings';

test('cleanProjectDefs: a folder belongs to one project, paths are absolute, a project needs a name', () => {
  const defs = cleanProjectDefs([
    { id: 'a', name: ' Harbor ', folders: ['/u/Harbor/', '/u/Harbor-ProductPage', 'relative/path'] },
    { id: 'b', name: 'Shop', folders: ['/u/Harbor', '/u/shop'] },
    { id: 'c', name: '  ', folders: ['/u/other'] },
    { name: 'No id', folders: ['/u/new', '/u/other'] },
  ]);
  assert.deepEqual(defs.slice(0, 2), [
    { id: 'a', name: 'Harbor', folders: ['/u/Harbor', '/u/Harbor-ProductPage'] },
    { id: 'b', name: 'Shop', folders: ['/u/shop'] },
  ]);
  assert.equal(defs.length, 3);
  assert.equal(defs[2].name, 'No id');
  // A project dropped for having no name does not take its folders with it.
  assert.deepEqual(defs[2].folders, ['/u/new', '/u/other']);
  assert.match(defs[2].id, /^[a-z0-9]+$/);
  assert.deepEqual(cleanProjectDefs('not a list'), []);
});
