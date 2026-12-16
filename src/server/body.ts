// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Readable } from 'node:stream';

const MAX_BODY_BYTES = 1_000_000;

export class RequestBodyError extends Error {
  constructor(readonly status: 400 | 413, message: string) {
    super(message);
  }
}

/** HTTP chunks may split a single UTF-8 character, including inside a project key or label. */
export function readBody(req: Readable, maxBytes = MAX_BODY_BYTES): Promise<any> {
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let text = '';
    let failed = false;
    const fail = (status: 400 | 413, message: string) => {
      if (failed) return;
      failed = true;
      text = '';
      reject(new RequestBodyError(status, message));
    };
    req.on('data', (chunk: Buffer) => {
      // Drain the remainder without retaining it so the server can send the error response.
      if (failed) return;
      bytes += chunk.length;
      if (bytes > maxBytes) return fail(413, 'The request body is too large.');
      try {
        text += decoder.decode(chunk, { stream: true });
      } catch {
        fail(400, 'The request body must be valid UTF-8 JSON.');
      }
    });
    req.once('end', () => {
      if (failed) return;
      try {
        text += decoder.decode();
        resolve(bytes ? JSON.parse(text) : {});
      } catch {
        fail(400, 'The request body must be valid UTF-8 JSON.');
      }
    });
    req.once('error', () => fail(400, 'The request body could not be read.'));
    req.once('close', () => {
      if (!req.readableEnded) fail(400, 'The request body was interrupted.');
    });
  });
}
