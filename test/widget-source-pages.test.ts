// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countTaskPages } from '../src/core/widget-sources/pages';
import { mapTaskResult, taskSample, type TaskBinding } from '../src/core/widget-sources/tasks';

const binding: TaskBinding = {
  tool: { provider: 'codex', server: 'bugx', tool: 'list_tasks', fingerprint: 'a'.repeat(64) },
  args: { team: 'Blue', pageSize: 30 }, rowsPath: 'items', idPath: 'id', statusPath: 'state',
  scopePath: 'team', scopeValue: 'Blue', openValues: ['open'], doneValues: ['done'],
};
const schema = { type: 'object', properties: { cursor: { type: ['string', 'null'] }, pageToken: { type: 'string' } } };
const row = (id: number, state: string, team = 'Blue') => ({ id, state, team });
const first = { items: [row(1, 'open')], nextCursor: 'p2' };
const last = { items: [row(2, 'done')], nextCursor: null };

function fixture(pages: unknown[]) {
  const calls: Record<string, unknown>[] = [];
  const read = async (args: Record<string, unknown>) => {
    calls.push(args);
    if (calls.length > pages.length) throw new Error('Unexpected extra read');
    const page = pages[calls.length - 1];
    if (page instanceof Error) throw page;
    return page;
  };
  return { calls, read };
}

test('a complete cursor sequence preserves filters and reconciles project scope, duplicate IDs and conflicts across pages', async () => {
  const pages = [
    { items: [row(1, 'open'), row(2, 'done'), row(4, 'open', 'Other')], nextCursor: 'p2', total: 6, hasMore: true },
    { items: [row(1, 'done'), row(2, 'done')], nextCursor: 'p3', total: 6, hasMore: true },
    { items: [row(3, 'unknown')], nextCursor: null, total: 6, hasMore: false },
  ];
  const { calls, read } = fixture(pages);
  assert.deepEqual(await countTaskPages(binding, schema, read), { open: 0, done: 1, unknown: 1, conflicts: 1, total: 3, coverage: 'complete' });
  assert.deepEqual(calls, [binding.args, { ...binding.args, cursor: 'p2' }, { ...binding.args, cursor: 'p3' }]);
  assert.throws(() => mapTaskResult(binding, pages[0]), /partial|total/);
});

test('snake-case tokens in adjacent pagination metadata follow only a declared string argument', async () => {
  const pages = [
    { data: { tasks: [row(1, 'open')], pagination: { next_page_token: 'page-B' } } },
    { data: { tasks: [row(2, 'done')], pagination: { next_page_token: '', isLast: true } } },
  ];
  const { calls, read } = fixture(pages);
  const counts = await countTaskPages({ ...binding, rowsPath: 'data.tasks' }, { type: 'object', properties: { page_token: { type: 'string' } } }, read);
  assert.equal(counts.total, 2);
  assert.deepEqual(calls[1], { ...binding.args, page_token: 'page-B' });
  for (const properties of [{}, { page_token: { type: 'number' } }, { page_token: { type: 'string' }, pageToken: { type: 'string' } }]) {
    const f = fixture(pages);
    await assert.rejects(countTaskPages({ ...binding, rowsPath: 'data.tasks' }, { type: 'object', properties }, f.read), /unsupported/);
    assert.equal(f.calls.length, 1);
  }
});

test('single pages preserve their original coverage, and final omitted cursors need explicit evidence', async () => {
  assert.equal((await countTaskPages(binding, schema, fixture([{ items: [] }]).read)).coverage, 'returned');
  assert.equal((await countTaskPages(binding, schema, fixture([{ items: [], totalCount: 0 }]).read)).coverage, 'complete');
  assert.equal((await countTaskPages(binding, schema, fixture([first, { items: [], hasMore: false }]).read)).total, 1);
  assert.equal((await countTaskPages(binding, schema, fixture([{ ...first, total: 2 }, { items: [row(2, 'done')], total: 2 }]).read)).total, 2);
  await assert.rejects(countTaskPages(binding, schema, fixture([first, { items: [] }]).read), /incomplete/);
});

test('sample distinguishes a possibly pageable live result from a partial import', () => {
  assert.match(taskSample(first, { live: true }).coverageWarning ?? '', /Preview will check/);
  assert.match(taskSample(first).coverageWarning ?? '', /partial/);
  assert.doesNotMatch(taskSample({ ...first, nextCursor: '/next' }, { live: true }).coverageWarning ?? '', /Preview will check/);
  assert.doesNotMatch(taskSample({ items: [], isError: true }, { live: true }).coverageWarning ?? '', /Preview will check/);
});

test('invalid, ambiguous, repeated, changed or inconsistent pagination never publishes a count', async () => {
  for (const payloads of [
    [first, { ...last, nextCursor: 'p2' }], [first, { ...last, nextCursor: undefined, next_page_token: 'p3' }],
    [first, { items: [], pageInfo: { nextCursor: null } }], [first, { ...last, truncated: true }],
    [first, { ...last, errors: [{ message: 'Private tracker error' }] }], [{ ...first, total: 2 }, { ...last, total: 3 }],
    [{ ...first, totalCount: 3 }, { ...last, totalCount: 3 }], [{ ...first, total: 2 }, last],
    [{ ...first, hasMore: false }], [{ ...first, nextPageToken: 'another' }], [{ ...first, offset: 20 }], [{ ...first, previousCursor: 'previous' }],
    [{ ...first, links: { next: '/next' } }], [first, { ...last, hasMore: true }],
    [{ ...first, nextCursor: 'https://example.invalid/page/2' }], [{ ...first, nextCursor: '/page/2' }],
    [{ ...first, nextCursor: ['opaque'] }], [first, new Error('connection lost')],
  ]) {
    await assert.rejects(countTaskPages(binding, schema, fixture(payloads).read), error =>
      error instanceof Error && !error.message.includes('Unexpected extra read') && !error.message.includes('Private tracker error'));
  }
  const f = fixture([{ data: { items: [row(1, 'open')] }, pageInfo: { nextCursor: 'p2' } }]);
  await assert.rejects(countTaskPages({ ...binding, rowsPath: 'data.items' }, schema, f.read), /unsupported/);
});

test('starting midway or calling in snapshot mode cannot issue a read', async () => {
  const f = fixture([]);
  for (const args of [{ cursor: 'from-middle' }, { page_token: 'from-middle' }, { offset: 5 }, { page: 3 }, { inputs: [{ nextCursor: 'existing' }] }]) {
    await assert.rejects(countTaskPages({ ...binding, args }, schema, f.read), /partial/);
  }
  const imported: TaskBinding = { ...binding, mode: 'snapshot', args: {}, tool: { ...binding.tool, fingerprint: 'user-import' } };
  await assert.rejects(countTaskPages(imported, schema, f.read), /Import/);
  assert.equal(f.calls.length, 0);
});

test('page, row and combined response byte limits stop the sequence without opening another page', async () => {
  const ten = Array.from({ length: 10 }, (_, i) => ({ items: [row(i, 'open')], nextCursor: String(i + 1) }));
  const endless = fixture(ten);
  await assert.rejects(countTaskPages(binding, schema, endless.read), /limit/);
  assert.equal(endless.calls.length, 10);
  const exact = fixture([...ten.slice(0, 9), last]);
  assert.equal((await countTaskPages(binding, schema, exact.read)).coverage, 'complete');
  const tooMany = fixture([{ items: Array(9_999).fill(row(1, 'done')), nextCursor: 'more' }, { items: [row(2, 'open'),row(3, 'done')], nextCursor: null }]);
  await assert.rejects(countTaskPages(binding, schema, tooMany.read), /limit/);
  const large = fixture(ten.map(item => ({ ...item, padding: 'a'.repeat(512 * 1024) })));
  await assert.rejects(countTaskPages(binding, schema, large.read), /limit/);
  assert.equal(large.calls.length, 8);
});
