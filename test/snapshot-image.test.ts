// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotFileName, snapshotScale } from '../ui/src/snapshotImage';

test('ordinary cards get a 3× PNG, while large maps respect both bitmap limits', () => {
  assert.equal(snapshotScale(640, 320), 3);
  for (const [width, height] of [[4200, 240], [120, 8100], [3200, 2400]]) {
    const scale = snapshotScale(width, height);
    assert.ok(scale >= 1 && scale <= 3);
    assert.ok(Math.ceil(width * scale) <= 8192 && Math.ceil(height * scale) <= 8192);
    assert.ok(Math.floor(width * scale) * Math.floor(height * scale) <= 16_000_000);
  }
  for (const [w, h] of [[0, 50], [NaN, 100], [200, Infinity], [8193, 200], [5000, 5000]]) {
    assert.throws(() => snapshotScale(w, h));
  }
});

test('snapshot attachments use readable, portable PNG filenames', () => {
  assert.equal(snapshotFileName('  Bay / API: progress?  '), 'Bay API progress.png');
  assert.equal(snapshotFileName('...'), 'Nethos snapshot.png');
  assert.equal(snapshotFileName('Équipe — état'), 'Équipe — état.png');
});
