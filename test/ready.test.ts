// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BranchCi } from '../src/core/health/branches';
import type { RecordOverlap, RecordPacket, RecordReport } from '../src/core/record/schema';
import { ciCheck, collisionCheck, committedCheck, judgeReady, mergeCheck, readyLabel, summarise, threadCheck, verdictOf } from '../src/core/record/ready';
import { pipelineReview } from '../src/core/record/pipeline';
import { mismatches, packetMarkdown, withPipeline } from '../src/core/record/packet';
import { conflictFileLabel } from '../src/core/record/schema';
import { overlapStatus } from '../ui/src/branchReview';

const ci = (extra: Partial<BranchCi> = {}): BranchCi => ({ branch: 'f/x', sha: 'abc', pushed: true, verdict: 'passing', failing: [], sameAsBase: [], newHere: [], unit: 'jobs', ...extra });
const overlap = (other: string, severity: RecordOverlap['severity'], threads: string[] = ['codex:live-0001'], extra: Partial<RecordOverlap> = {}): RecordOverlap => ({
  a: { branch: 'f/x', threads: [], tools: [] },
  b: { branch: other, threads, tools: ['codex'] },
  files: [{ path: 'src/a.ts', a: 'committed', b: 'committed' }],
  fileCount: 1,
  merge: severity === 'conflict' ? 'conflict' : 'unknown',
  conflictFiles: severity === 'conflict' ? ['src/a.ts', 'src/b.ts'] : [],
  crossTool: false,
  severity,
  firstSeenAt: 0,
  ...extra,
});
const pass = [threadCheck('finished', true), committedCheck(0), ciCheck([ci()]), mergeCheck([]), collisionCheck([], 'f/x')];

test('ready: each check alone', () => {
  // thread: only a thread that handed back with a report passes; a branch nobody's agent is on is not held up by it.
  assert.deepEqual(threadCheck(undefined, false), { id: 'thread', state: 'pass', reason: 'no agent thread on it' });
  assert.deepEqual(threadCheck('finished', true).state, 'pass');
  for (const p of ['working', 'approval', 'asked', 'stopped'] as const) assert.equal(threadCheck(p, true).state, 'fail', p);
  assert.equal(threadCheck('asked', true).reason, 'its thread asked a question that has no answer yet');
  assert.equal(threadCheck('quiet', true).state, 'unknown');
  assert.equal(threadCheck(undefined, true).state, 'unknown');

  assert.deepEqual([committedCheck(0).state, committedCheck(3).state, committedCheck(1).reason], ['pass', 'fail', '1 uncommitted file']);

  // CI: failures base has too are not this branch's doing; anything not known is unknown, with why.
  assert.deepEqual(ciCheck([ci()]), { id: 'ci', state: 'pass', reason: 'CI passes' });
  assert.deepEqual(ciCheck([ci({ verdict: 'failing', failing: ['lint'], sameAsBase: ['lint'] })]), { id: 'ci', state: 'pass', reason: 'CI fails only where base fails too' });
  assert.deepEqual(ciCheck([ci({ verdict: 'failing', failing: ['lint', 't1', 't2'], sameAsBase: ['lint'], newHere: ['t1', 't2'], unit: 'tests' })]), { id: 'ci', state: 'fail', reason: 'CI: 2 new failing tests' });
  assert.equal(ciCheck([ci({ verdict: 'failing' }), ci()]).state, 'unknown');
  assert.match(ciCheck([ci({ verdict: 'unknown', error: 'This token was rejected.' })]).reason, /token was rejected/);
  assert.equal(ciCheck([ci({ verdict: 'running' })]).reason, 'CI unknown (still running)');
  assert.equal(ciCheck([ci({ verdict: 'none', pushed: false })]).reason, 'CI unknown (not pushed)');
  assert.equal(ciCheck([ci({ verdict: 'unknown', error: 'Needs a token to read pipelines.' })]).reason, 'CI unknown (no CI token)');
  assert.equal(ciCheck([ci({ verdict: 'passing', stale: true })]).reason, 'CI unknown (no run for the tip commit)');
  assert.equal(ciCheck([ci({ verdict: 'none' })]).reason, 'CI unknown (no run found)');
  assert.equal(ciCheck(undefined, 'not pushed').reason, 'CI unknown (not pushed)');
  assert.equal(ciCheck([]).state, 'unknown');
  // Two forges: one new failure anywhere fails it; a pass on one does not hide a run still going on the other.
  assert.equal(ciCheck([ci(), ci({ verdict: 'failing', failing: ['build'], newHere: ['build'] })]).state, 'fail');
  assert.equal(ciCheck([ci(), ci({ verdict: 'running' })]).state, 'unknown');

  assert.deepEqual(mergeCheck([]), { id: 'merges', state: 'pass', reason: 'merges into base cleanly' });
  assert.deepEqual(mergeCheck(['a', 'b']), { id: 'merges', state: 'fail', reason: 'conflicts with base in 2 files' });
  assert.deepEqual(mergeCheck(undefined, 'git older than 2.38'), { id: 'merges', state: 'unknown', reason: 'merge not checked (git older than 2.38)' });

  // collisions: only a conflict or a two-sided edit with work somebody is on counts.
  assert.equal(collisionCheck(undefined, 'f/x').state, 'unknown');
  assert.equal(collisionCheck([], 'f/x').state, 'pass');
  assert.equal(collisionCheck([overlap('f/y', 'same-files', undefined, {merge:'clean'}), overlap('f/z', 'intent')], 'f/x').state, 'pass');
  assert.equal(collisionCheck([overlap('f/y', 'conflict', [])], 'f/x').state, 'pass', 'the other side is idle: the merge order handles it');
  assert.deepEqual(collisionCheck([overlap('f/y', 'conflict')], 'f/x'), { id: 'collisions', state: 'fail', reason: 'conflicts with f/y in 2 files' });
  assert.equal(collisionCheck([overlap('f/y', 'both-editing'), overlap('f/z', 'conflict')], 'f/x').reason, 'f/y is editing the same file, and 1 more collision');
  assert.equal(collisionCheck([{ ...overlap('other', 'conflict'), a: { branch: 'elsewhere', threads: ['c:1'], tools: [] } }], 'f/x').state, 'pass', 'a collision between two other branches is not this one’s');
});

test('a shared path with no merge result stays unverified in the drawer and the readiness verdict', () => {
  const shared = overlap('f/y', 'same-files');
  assert.equal(overlapStatus(shared), 'Merge unchecked');
  assert.equal(collisionCheck([shared], 'f/x').state, 'unknown');
  assert.equal(collisionCheck([], 'f/x', 1).state, 'unknown');
  assert.equal(overlapStatus({ ...shared, merge:'clean' }), 'Clean merge');
  assert.equal(overlapStatus({ ...shared, severity:'both-editing' }), 'Both editing');
  assert.equal(overlapStatus({ ...shared, severity:'intent' }), 'Planned overlap');
});

test('conflict totals survive the path display limit and take precedence over unchecked pairs', () => {
  const paths = Array.from({length:60}, (_, i) => 'file-' + i);
  const historical = overlap('f/y', 'conflict', undefined, {conflictFiles:paths});
  const current = { ...historical, conflictFileCount:64 };
  assert.equal(conflictFileLabel(historical), 'at least 60 files');
  assert.equal(conflictFileLabel({...historical, conflictFiles:[]}), undefined);
  assert.equal(conflictFileLabel(current), '64 files');
  assert.equal(overlapStatus(current), 'Merge conflict');
  assert.equal(collisionCheck([current], 'f/x', 1).reason, 'conflicts with f/y in 64 files');
});

test('base-conflict paths are bounded and appear only when a detailed review asks for them', () => {
  const files = Array.from({length:64}, (_, i) => 'src/file-' + i);
  assert.equal(mergeCheck(files).conflictingPaths, undefined);
  assert.equal(mergeCheck(undefined, 'no result', true).conflictingPaths, undefined);
  assert.equal(mergeCheck([], undefined, true).conflictingPaths, undefined);
  assert.deepEqual(mergeCheck(files, undefined, true).conflictingPaths, {total:64, paths:files.slice(0,60)});
});

test('ready: the verdict, and what a branch reads as', () => {
  assert.equal(verdictOf(pass), 'ready');
  const unverified = [...pass.slice(0, 2), ciCheck(undefined, 'not pushed'), ...pass.slice(3)];
  const notReady = [threadCheck('finished', true), committedCheck(3), ciCheck(undefined, 'no CI token'), mergeCheck(['a']), collisionCheck([], 'f/x')];
  assert.equal(verdictOf(unverified), 'unverified');
  assert.equal(verdictOf(notReady), 'not-ready', 'a failure outranks an unknown');
  assert.equal(summarise('ready', pass), 'Ready to merge');
  assert.equal(summarise('unverified', unverified), 'Not verified: CI unknown (not pushed)');
  assert.equal(summarise('not-ready', notReady), 'Not ready: 3 uncommitted files; conflicts with base in 1 file');
  const r = judgeReady('f/x', 'abc', unverified);
  assert.deepEqual([r.branch, r.head, r.verdict, r.checks.length], ['f/x', 'abc', 'unverified', 5]);
  assert.equal(readyLabel(r), 'Idle, not verified: CI unknown (not pushed)');
  assert.equal(readyLabel(judgeReady('f/x', 'abc', notReady)), 'Idle, not ready: 3 uncommitted files; conflicts with base in 1 file');
  assert.equal(readyLabel(judgeReady('f/x', 'abc', pass)), 'Ready to merge');
});

const report = (extra: Partial<RecordReport> = {}): RecordReport => ({ id: 'r', at: Date.UTC(2026, 10, 15, 9), verified: true, branch: 'f/x', head: 'abc', summary: 'Added the retry.', checks: [{ command: 'npm test', result: 'pass', detail: '71 passed' }], open: [], ...extra });

test('packet: each rule for where the claim and the evidence disagree', () => {
  assert.deepEqual(mismatches({ dirty: 0 }), []);
  assert.deepEqual(mismatches({ report: report(), phase: 'finished', dirty: 0, head: 'abc', ci: { verdict: 'passing', newFailures: [], hasRun: true } }), []);
  assert.equal(mismatches({ report: report(), dirty: 0, head: 'abc', ci: { verdict: 'failing', newFailures: ['t1', 't2'] } }).length, 1);
  assert.equal(mismatches({ report: report(), dirty: 0, head: 'later', ci: { verdict: 'failing', newFailures: ['t1'] } }).length, 1, 'only the moved branch is a discrepancy');
  // A failure the report itself admits is not a disagreement.
  assert.deepEqual(mismatches({ report: report({ checks: [{ command: 'npm test', result: 'fail' }] }), dirty: 0, head: 'abc', ci: { verdict: 'failing', newFailures: ['t1'], hasRun: true } }), []);
  assert.deepEqual(mismatches({ phase: 'finished', dirty: 2 }), ['The thread finished with 2 uncommitted files.']);
  assert.deepEqual(mismatches({ phase: 'working', dirty: 2 }), []);
  assert.deepEqual(mismatches({ report: report(), dirty: 0, head: 'abc', ci: { verdict: 'unknown', newFailures: [] } }), []);
  assert.deepEqual(mismatches({ report: report(), dirty: 0, head: 'def', movedBy: 3 }), ['The branch has 3 commits made after the report was filed.']);
  assert.deepEqual(mismatches({ report: report(), dirty: 0, head: 'def' }), ['The branch moved after the report was filed.']);
});

test('packet: the Markdown puts what the agent says beside what is true', () => {
  const packet: RecordPacket = {
    branch: 'f/x',
    base: 'main',
    head: 'abcdef0123456',
    says: { report: { ...report(), tool: 'codex' }, thread: { id: 'codex:t1-000001', tool: 'codex', kind: 'main', title: 'Add the retry', phase: 'finished', updatedAt: 0, live: false } },
    evidence: {
      readiness: judgeReady('f/x', 'abcdef0123456', [threadCheck('finished', true), committedCheck(2), ciCheck(undefined, 'not pushed'), mergeCheck([]), collisionCheck([overlap('f/y', 'conflict')], 'f/x')]),
      size: { files: 3, insertions: 40, deletions: 5, top: [] },
      commits: { count: 2, newest: [{ sha: '1234567890ab', subject: 'retry: back off', at: 0 }] },
      overlaps: [overlap('f/y', 'conflict')],
      behind: 4,
    },
    decisions: [{ id: 'd', at: Date.UTC(2026, 10, 14), source: 'you', question: 'How many retries?', text: 'Three.' }],
    open: ['Docs not updated.'],
    mismatches: ['The thread finished with 2 uncommitted files.'],
  };
  const md = packetMarkdown(packet, 'Alpha');
  assert.match(md, /^# Review packet: f\/x\n\nAlpha · into main · abcdef012\n\n\*\*Not ready: 2 uncommitted files; conflicts with f\/y in 2 files\*\*/);
  assert.match(md, /## What the agent says\n\nReport filed 2026-11-15 09:00 by the codex thread "Add the retry":\n\n> Added the retry\.\n\n- `npm test`: pass \(71 passed\)/);
  assert.match(md, /## What is independently true\n\n- thread: yes \(its thread finished\)\n- committed: NO \(2 uncommitted files\)\n- ci: not checked \(CI unknown \(not pushed\)\)\n- merges: yes/);
  assert.match(md, /- size: 3 files, \+40 −5\n- commits: 2, 4 behind main/);
  assert.match(md, /Also being changed by:\n\n- f\/y \(codex\): conflict, 1 shared file, conflicts in src\/a\.ts, src\/b\.ts/);
  assert.match(md, /## Where they disagree\n\n- The thread finished with 2 uncommitted files\./);
  assert.match(md, /## Still open\n\n- Docs not updated\./);
  assert.match(md, /## Decisions on this branch\n\n- 2026-11-14 00:00: How many retries\? → Three\./);
  // With no report and no thread it says so, rather than leaving the section empty.
  assert.match(packetMarkdown({ ...packet, says: {} }, 'Alpha'), /## What the agent says\n\nNo agent thread is on this branch\./);
  // The window's copy carries the end of the last message; nothing else does.
  assert.match(packetMarkdown({ ...packet, says: { ...packet.says, lastMessage: 'All done.\nTests pass.' } }, 'Alpha'), /Its last message:\n\n> All done\.\n> Tests pass\./);
});

test('one healthy repository cannot mask an unreadable, stale or missing result on another',()=>{
  const target = {provider:'gitlab',host:'gitlab.com',remote:'origin',project:'a/repo'};
  const second = {...target,provider:'github',host:'github.com',remote:'mirror'};
  const good = {target,row:ci({address:'gitlab.com/a/repo'})};
  const mirror = (patch:Partial<BranchCi>)=>({target:second,row:ci({address:'github.com/a/repo',...patch})});
  for (const extra of [{stale:true}, {pushed:false}, {error:'Timeout'}, {verdict:'unknown'}, {verdict:'none'},
    {sha:'different'},{address:'github.com/elsewhere'}] as Partial<BranchCi>[]) {
    const other = mirror(extra);
    assert.equal(pipelineReview('abc',[good,other]).check.state,'unknown');
    assert.equal(pipelineReview('abc',[other,good]).ci.verdict,'unknown');
  }
  assert.equal(pipelineReview('abc',[good,{target:second,skip:'access'}]).check.state,'unknown');
  const failing = mirror({verdict:'failing',newHere:['test'],failing:['test']});
  const result = pipelineReview('abc',[good,failing]);
  assert.equal(result.check.state,'fail');
  assert.equal(result.ci.verdict,'failing');
  assert.deepEqual(result.ci.newFailures,['test']);
  const old = pipelineReview('abc',[{target:second,row:{...failing.row,stale:true}}]);
  assert.equal(old.ci.verdict,'unknown');
  assert.deepEqual(old.ci.newFailures,[]);
});

test('rechecking a review updates only its exact revision, copied failures and discrepancies',()=>{
  const target = {provider:'gitlab',host:'gitlab.com',remote:'origin',project:'a/repo'};
  const scope = {branch:'f/x',base:'main',head:'abc',baseHead:'base1'};
  const row = ci({address:'gitlab.com/a/repo',url:'https://gitlab.com/a/repo/-/pipelines/1'});
  const ready = pipelineReview('abc',[{target,row}]);
  const blocked = pipelineReview('abc',[{target,row:{...row,verdict:'failing',failing:['lint'],newHere:['lint']}}]);
  const packet:RecordPacket = {...scope,says:{report:report()},decisions:[],open:[],mismatches:['Other issue'],
    evidence:{ci:ready.ci,commits:{count:0,newest:[]},overlaps:[],readiness:judgeReady(scope.branch,scope.head,[ready.check])}};
  for(const change of [{head:'other'},{branch:'other'},{base:'other'},{baseHead:'other'}])
    assert.equal(withPipeline(packet,{...scope,...blocked,...change}),packet);
  const stale={...packet,says:{report:report({head:'previous'})},mismatches:['Branch moved by two commits']};
  assert.deepEqual(withPipeline(stale,{...scope,...blocked}).mismatches,stale.mismatches);
  const changed=withPipeline(packet,{...scope,...blocked});
  assert.equal(changed.evidence.readiness.verdict,'not-ready');
  assert.equal(changed.mismatches.length,2);
  assert.match(packetMarkdown(changed,'fixture'),/lint/);
  const clear=withPipeline(changed,{...scope,...ready});
  assert.equal(clear.evidence.readiness.verdict,'ready');
  assert.deepEqual(clear.mismatches,packet.mismatches);
  assert.doesNotMatch(packetMarkdown(clear,'fixture'),/lint/);
  assert.equal(clear.evidence.ci?.url,row.url);
  for(const url of ['http://gitlab.com/a/repo/run','https://example.com/run','https://gitlab.com/a/repo-other/run'])
    assert.equal(pipelineReview('abc',[{target,row:{...row,url}}]).ci.url,undefined);
});
