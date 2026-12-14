// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapTaskResult, taskBindingKey, taskCacheFailure, taskCacheSuccess,
  taskData, taskSample, validateTaskArgs, validateTaskBinding, type TaskBinding,
} from '../src/core/widget-sources/tasks';

const binding: TaskBinding = {
  tool: { provider: 'codex', server: 'bugx', tool: 'list_tasks', fingerprint: 'test-fingerprint' },
  args: {}, rowsPath: 'data.tasks', idPath: 'id', statusPath: 'state.name',
  openValues: ['Open', 'In progress'], doneValues: ['Done'], scopePath: 'project.key', scopeValue: 'TIDE',
};

test('a tracker counts unique in-project tasks and surfaces unmapped or conflicting statuses', () => {
  const task = (id: unknown, state: unknown, key = 'TIDE') => ({ id, state: { name: state }, project: { key } });
  const tasks = [
    task('A', 'open'), task('A', 'In Progress'), task(2, 'Done'), task('2', 'done'),
    task('C', 'unreviewed'), task('D', 'open'), task('D', 'done'), task('E', null),
    task('F', ['open', 'done']), task(null, null, 'other'), task('G', 'open', 'tide'),
  ];
  const counts = mapTaskResult(binding, { data: { tasks, totalCount: tasks.length } });
  assert.deepEqual(counts, { open: 1, done: 1, unknown: 2, conflicts: 2, total: 6, coverage: 'complete' });
  const chart = taskData(counts);
  assert.equal(chart.kind, 'series');
  if (chart.kind === 'series') {
    assert.deepEqual(chart.x, ['Open', 'Finished', 'Unmapped', 'Conflicting']);
    assert.deepEqual(chart.series[0].values, [1, 1, 2, 2]);
  }
});

test('Gmail project labels and task status labels can be independent members of one list', () => {
  const labels = { ...binding, rowsPath: 'messages', scopePath: 'labelIds', statusPath: 'labelIds', scopeValue: 'Label_128', openValues: ['Label_7'], doneValues: ['Label_8'] };
  const messages = [
    { id: 'a', labelIds: ['Label_128', 'Label_7', 'INBOX'] },
    { id: 'b', labelIds: ['Label_128', 'Label_8'] },
    { id: 'c', labelIds: ['Label_128', 'Label_7', 'Label_8'] },
    { id: 'd', labelIds: ['Label_128'] },
    { id: 'e', labelIds: ['Label_1280', 'Label_8'] }, { id: 'f', labelIds: [] },
  ];
  assert.deepEqual(mapTaskResult(labels, { messages }), { open: 1, done: 1, unknown: 1, conflicts: 1, total: 4, coverage: 'returned' });
  assert.throws(() => mapTaskResult(labels, { messages: [{ id: 'a', labelIds: [3] }] }), /project field/);
});

test('binding validates exact fixed arguments, disjoint statuses and safe paths', () => {
  const fixed = { ...binding, scopePath: undefined, scopeArgPath: 'filter.projectId', args: { filter: { projectId: 'TIDE' } } };
  assert.deepEqual(validateTaskBinding(fixed).openValues, ['in progress', 'open']);
  assert.equal(mapTaskResult(fixed, { data: { tasks: [{ id: 'a', state: { name: 'open' } }] } }).open, 1);
  assert.throws(() => validateTaskBinding({ ...fixed, scopeValue: 'tide' }), /matches/);
  assert.throws(() => validateTaskBinding({ ...fixed, scopeArgPath: 'limit', args: { limit: 'TIDE' } }), /matches/);
  assert.throws(() => validateTaskBinding({ ...fixed, scopeArgPath: 'not.projectId', args: { not: { projectId: 'TIDE' } } }), /matches/);
  const nested = { ...fixed, scopeArgPath: 'filter.project.id.eq', args: { filter: { project: { id: { eq: 'TIDE' } } } } };
  assert.equal(validateTaskBinding(nested).scopeValue, 'TIDE');
  assert.throws(() => validateTaskBinding({ ...fixed, scopeArgPath: undefined }), /Identify the project/);
  assert.throws(() => validateTaskBinding({ ...fixed, openValues: ['DONE'] }), /only one group/);
  assert.throws(() => validateTaskBinding({ ...fixed, doneValues: [] }), /status values/);
  assert.throws(() => validateTaskBinding({ ...fixed, idPath: '__proto__.id' }), /dotted/);
  assert.throws(() => validateTaskBinding({ ...fixed, rowsPath: 'data.tasks[0]' }), /dotted/);
  assert.throws(() => validateTaskArgs({ filter: { access_token: 'private' } }), /credentials/);
  assert.throws(() => validateTaskArgs(JSON.parse('{"__proto__":{}}')), /credentials/);
  const fixedLabel = { ...fixed, args: { labelIds: ['TIDE'] }, scopeArgPath: 'labelIds' };
  assert.equal(validateTaskBinding(fixedLabel).scopeValue, 'TIDE');
  assert.throws(() => validateTaskBinding({ ...fixedLabel, args: { labelIds: ['TIDE', 'OTHER'] } }), /matches/);
});

test('a changed project or ID mapping cannot silently produce valid counts', () => {
  assert.throws(() => mapTaskResult(binding, { data: { changed: [] } }), /missing/);
  assert.throws(() => mapTaskResult(binding, { data: { tasks: [null] } }), /non-record/);
  assert.throws(() => mapTaskResult(binding, { data: { tasks: [{ id: 'a' }] } }), /project field/);
  assert.throws(() => mapTaskResult(binding, { data: { tasks: [{ project: { key: 'TIDE' } }] } }), /usable ID/);
  const project = { key: 'TIDE' };
  assert.throws(() => mapTaskResult(binding, { data: { tasks: [{ id: 1, project }] } }), /status field/);
  assert.throws(() => mapTaskResult(binding, { data: { tasks: [{ id: 1, project, state: { name: { id: 'new-format' } } }] } }), /changed type/);
  assert.equal(mapTaskResult(binding, { data: { tasks: [{ id: 1, project, state: { name: null } }] } }).unknown, 1);
});

test('known partial lists fail; unreported completeness stays explicit even for an empty list', () => {
  for (const meta of [
    { next_page_token: 'more' }, { nextPage: 2 }, { has_more: true }, { truncated: true },
    { meta: { pageInfo: { hasNextPage: true } } }, { pageInfo: { hasPreviousPage: true } },
    { links: { next: { href: '/next' } } }, { complete: false }, { total: 1 }, { totalPages: 3 },
    { offset: 20 }, { '@odata.nextLink': 'more' },
  ]) {
    assert.throws(() => mapTaskResult(binding, { data: { tasks: [], ...meta } }), /partial|total/);
  }
  for (const args of [{ offset: 1 }, { page: 2 }, { pageToken: 'continued' }, { filter: { first: 20, after: 'continued' } }]) {
    assert.throws(() => mapTaskResult({ ...binding, args }, { data: { tasks: [], hasMore: false } }), /partial/);
  }
  assert.equal(mapTaskResult(binding, { data: { tasks: [], total: 0 } }).coverage, 'complete');
  for (const meta of [{ success: false }, { errors: [{ message:'private provider message' }] }, { status:'failed' }]) {
    assert.throws(() => mapTaskResult(binding, { data: { tasks: [], total: 0 }, ...meta }), /failed read/);
    assert.doesNotMatch(JSON.stringify(taskSample({ data: { tasks: [] }, ...meta })), /private provider message/);
  }
  assert.equal(mapTaskResult(binding, { data: { tasks: [], total: 0 } }).total, 0);
  assert.equal(mapTaskResult(binding, { data: { tasks: [] } }).coverage, 'returned');
  assert.equal(mapTaskResult({ ...binding, rowsPath: '' }, []).coverage, 'returned');
});

test('field samples expose shapes and conventional states without returning IDs, titles, emails or custom values', () => {
  const shape = taskSample({ data: { tasks: [
    { id: 'private-id', project: { key: 'SecretProject' }, state: { name: 'open' }, subject: 'Private subject', email: 'demo@example.invalid', display: 'done', labelIds: ['INBOX', 'SensitiveTag'] },
    { id: 'b', project: { key: 'SecretProject' }, state: { name: 'Customer triage' } },
  ], nextCursor: 'private-cursor' } });
  assert.equal(shape.collections[0].path, 'data.tasks');
  assert.match(shape.coverageWarning ?? '', /partial/);
  const fields = shape.collections[0].fields;
  assert.deepEqual(fields.find(f => f.path === 'state.name'), {path:'state.name',kind:'text',suggested:'status',values:['open']});
  assert.equal(fields.find(f => f.path === 'project.key')?.suggested, 'scope');
  assert.deepEqual(fields.find(f => f.path === 'labelIds')?.values, ['inbox']);
  assert.equal(fields.find(f => f.path === 'id')?.suggested, 'id');
  assert.equal(fields.find(f => f.path === 'display')?.values, undefined);
  assert.doesNotMatch(JSON.stringify(shape), /private-id|private-cursor|SecretProject|Private subject|demo@|SensitiveTag|Customer triage/);
  assert.deepEqual(taskSample([]), {collections:[{path:'',fields:[]}]});
  assert.throws(() => taskSample({ text: 'No records' }), /structured list/);
});

test('cache identity covers project, source, arguments and interpretation; a failed refresh preserves only matching prior counts', () => {
  const a = { ...binding, args: { product: 'x', project: 'TIDE' } };
  const b = { ...binding, args: { project: 'TIDE', product: 'x' }, openValues: ['in PROGRESS', 'open'] };
  const key = taskBindingKey(a, 'project-1');
  assert.equal(key, taskBindingKey(b, 'project-1'));
  assert.notEqual(key, taskBindingKey(a, 'project-2'));
  assert.notEqual(key, taskBindingKey({ ...a, doneValues: ['resolved'] }, 'project-1'));
  assert.notEqual(key, taskBindingKey({ ...a, tool: { ...a.tool, fingerprint: 'changed' } }, 'project-1'));
  const counts = mapTaskResult(a, { data: { tasks: [], total: 0 } });
  const saved = taskCacheSuccess(key, counts, 1);
  assert.deepEqual(taskCacheFailure(key, saved, 'Sign in again', 2), { key, counts, successAt: 1, attemptedAt: 2, error: 'Sign in again' });
  assert.deepEqual(taskCacheFailure('new', saved, 'Unavailable', 3), {key:'new', attemptedAt:3, error:'Unavailable'});
});

test('a manually imported snapshot requires row-level scope and cannot be rebound as a live tool', () => {
  const imported: TaskBinding = {
    ...binding, mode: 'snapshot',
    tool: { provider: 'cursor', server: 'Example task board', tool: 'Task export', fingerprint: 'user-import' },
  };
  const clean = validateTaskBinding(imported);
  assert.equal(clean.mode, 'snapshot');
  assert.deepEqual(clean.args, {});
  const rows = [{ id: 1, state: { name: 'done' }, project: { key: 'TIDE' } },
    { id: 2, state: { name: 'open' }, project: { key: 'OTHER' } }];
  assert.equal(mapTaskResult(clean, { data: { tasks: rows } }).total, 1);
  assert.notEqual(taskBindingKey(clean, 'test'), taskBindingKey(binding, 'test'));
  assert.throws(() => validateTaskBinding({ ...clean, mode: undefined }), /live read/);
  assert.throws(() => validateTaskBinding({ ...clean, mode: 'unsupported' }), /snapshot/);
  assert.throws(() => validateTaskBinding({ ...clean, scopeArgPath: 'projectId' }), /project field/);
  assert.throws(() => validateTaskBinding({ ...clean, scopePath: undefined }), /project field/);
  assert.throws(() => validateTaskBinding({ ...clean, args: { projectId: 'TIDE' } }), /empty set/);
  assert.throws(() => validateTaskBinding({ ...clean, tool: { ...clean.tool, fingerprint: binding.tool.fingerprint } }), /snapshot/);
  assert.throws(() => validateTaskBinding({ ...clean, tool: { ...clean.tool, server: 'x'.repeat(81) } }), /source name/);
  assert.throws(() => validateTaskBinding({ ...clean, idPath: 'authToken' }), /dotted/);
});
