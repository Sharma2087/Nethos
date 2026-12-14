// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { readBody, RequestBodyError } from '../src/server/body';

test('snapshot project identifiers and labels survive UTF-8 boundaries in HTTP chunks', async () => {
  const snapshot = { rows: [{ id: 12, project: '海🌊', labels: ['Terminé', 'À vérifier'] }] };
  const bytes = Buffer.from(JSON.stringify(snapshot));
  const chunks = Array.from(bytes, (_, i) => bytes.subarray(i, i + 1));
  assert.deepEqual(await readBody(Readable.from(chunks)), snapshot);
  assert.deepEqual(await readBody(Readable.from([])), {});
  assert.deepEqual(await readBody(Readable.from([Buffer.from('[true,null,1]')])), [true, null, 1]);
});

test('oversized multibyte input rejects before the upload ends and honors the exact byte boundary', async () => {
  const boundary = '"' + 'é'.repeat(499_999) + '"';
  assert.equal(Buffer.byteLength(boundary), 1_000_000);
  assert.equal(await readBody(Readable.from([Buffer.from(boundary)])), boundary.slice(1, -1));

  const req = new PassThrough();
  const rejected = assert.rejects(readBody(req), e => e instanceof RequestBodyError && e.status === 413);
  req.write(Buffer.from(boundary));
  req.write(Buffer.from(' '));
  await rejected;
  req.end(Buffer.from('Private upload tail'));
});

test('invalid JSON, malformed UTF-8 and interrupted uploads reject without echoing private input', async () => {
  const malformed = [Buffer.from('{"Private account": }'), Buffer.from([34, 0xff, 34]), Buffer.from([34, 0xf0, 0x9f])];
  for (const bytes of malformed) {
    await assert.rejects(readBody(Readable.from([bytes])), (e: unknown) =>
      e instanceof RequestBodyError && e.status === 400 && e.message === 'The request body must be valid UTF-8 JSON.');
  }
  const req = new PassThrough();
  const rejected = assert.rejects(readBody(req), (e: unknown) =>
    e instanceof RequestBodyError && e.status === 400 && !e.message.includes('Private account'));
  req.write(Buffer.from('{"project":'));
  req.destroy(new Error('Private account'));
  await rejected;
});
