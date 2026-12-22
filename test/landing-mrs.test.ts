// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { discoverRequests, readRequest, recheckLocalMatches, type Get } from '../src/core/landing/requests';
import { observeGitLab } from '../src/core/landing/gitlab';
import { emptyPolicy, type LandingRow, type Observation } from '../src/core/landing/plan';
import {
  completed,
  handoff,
  nextForRequest,
  requestStatus,
  currentObservation,
  sameIntegrationInputs,
} from '../src/core/landing/progress';
import { LandingSteps } from '../ui/src/views/LandingSteps';

const target = { host: 'forge.example.invalid', project: 'team/ledger', provider: 'gitlab', remote: 'gitlab' };
const project = 9,
  base = 'main',
  head = 'a'.repeat(40),
  result = 'c'.repeat(40),
  other = 'd'.repeat(40);
const branch = 'fix/one';
const mr = {
  source_project_id: project,
  target_project_id: project,
  target_branch: base,
  source_branch: branch,
  iid: 12,
  sha: head,
  state: 'opened',
  draft: false,
  detailed_merge_status: 'mergeable',
  head_pipeline: { sha: head, status: 'success' },
};
const merged = { ...mr, state: 'merged', merge_commit_sha: result };
const pipeline = {
  tag: false,
  id: 245,
  ref: base,
  source: 'push',
  project_id: project,
  sha: result,
  status: 'success',
};
const row = {
  branch,
  head,
  landed: true,
  landedRevision: result,
  threads: [],
  migrations: { files: [] },
  concerns: [],
  rehearsal: { state: 'included', paths: [] },
} as LandingRow;
function reader(list: unknown[], detail: unknown, pipelines: unknown[] = []): Get {
  return async <T>(url: string) => {
    if (url === '') return { id: project } as T;
    if (url.startsWith('/merge_requests?')) return list as T;
    if (url === '/merge_requests/12') return detail as T;
    if (url === '/pipelines/245') return pipelines[0] as T;
    if (url.startsWith('/pipelines?')) {
      const params = new URLSearchParams(url.split('?')[1]);
      assert.equal(params.get('sha'), result);
      assert.equal(params.get('ref'), base);
      assert.equal(params.get('source'), 'push');
      return pipelines as T;
    }
    throw Error('Unexpected read');
  };
}
const read = (get: Get) => readRequest(get, target, project, base, { branch, head });

test('discovery is target-scoped and only exact local matches can be added directly', async () => {
  const list = [
    mr,
    { ...mr, iid: 14, source_project_id: 2 },
    { ...mr, iid: 15, target_branch: 'release' },
    { ...mr, iid: 16, source_branch: 'remote-only' },
    { ...mr, iid: 17, source_branch: 'newer' },
    { ...mr, iid: 18, state: 'closed' },
  ];
  const v = await discoverRequests(
    target,
    base,
    new Map([
      [branch, head],
      ['newer', other],
    ]),
    reader(list, null),
  );
  assert.deepEqual(
    v.rows.map((r) => r.match),
    ['exact', 'fork', 'missing', 'different'],
  );
  assert.equal(v.rows[0].url, 'https://forge.example.invalid/team/ledger/-/merge_requests/12');
  assert.equal(v.limited, false);
  assert.ok(!JSON.stringify(v).includes(head));
  const refreshed = recheckLocalMatches(v, new Map([[branch,other],['remote-only',head]]));
  assert.deepEqual(refreshed.rows.map(r=>r.match), ['different','fork','exact','missing']);
  assert.ok(!JSON.stringify(refreshed).includes(head));
});

test('a name match cannot bind another fork, another revision or an ambiguous or changed MR', async () => {
  for (const detail of [
    { ...mr, source_project_id: 3 },
    { ...mr, iid: 99 },
    { ...mr, target_branch: 'other' },
    { ...mr, state: 'closed' },
    { ...mr, sha: other },
  ]) {
    const gate = await read(reader([mr], detail));
    assert.ok(gate.issue);
    assert.equal(gate.request, undefined);
  }
  assert.ok((await read(reader([mr, { ...mr, iid: 13 }], mr))).issue);
  assert.ok((await read(reader(new Array(100).fill(mr), mr))).issue);
  const newer = { ...mr, iid: 12, sha: other };
  const reused = await read(reader([{ ...merged, iid: 11 }, newer], newer));
  assert.match(reused.issue!, /revisions differ/);
  assert.equal(reused.mergedSha, undefined);
  assert.equal(reused.source, undefined);
});

test('only a verified merged revision plus the exact push pipeline advances the optional CI rule', async () => {
  const pass = await read(reader([merged], merged, [pipeline]));
  assert.equal(pass.basePipeline?.id, 245);
  assert.equal(completed(row, { gates: [pass] }, true), true);
  const bad = [
    { tag: true },
    { sha: head },
    { source: 'merge_request_event' },
    { ref: 'release' },
    { project_id: 13 },
    { status: 'failed' },
    { status: 'skipped' },
    { status: 'running' },
    { status: 'canceled' },
    { status: 'manual' },
  ];
  for (const patch of bad) {
    const g = await read(reader([merged], merged, [{ ...pipeline, ...patch }]));
    assert.equal(completed(row, { gates: [g] }, true), false);
  }
  const missing = await read(reader([merged], merged));
  assert.equal(completed(row, { gates: [missing] }, true), false);
  assert.equal(completed(row, { gates: [missing] }, false), true);
  assert.equal(completed({ ...row, landedRevision: undefined }, { gates: [pass] }, false), false);
  assert.equal(completed(row, { gates: [pass], issue: 'target moved' }, false), false);
  assert.match(nextForRequest(row, { gates: [missing] }, missing), /base push pipeline/);
});

test('after branch deletion, recover only a previously verified MR from the same project and exact head', async () => {
  const previous = { branch, projectId: project, head, request: 12 };
  const get = reader([], merged, [pipeline]);
  const gate = await readRequest(get, target, project, base, { branch, previous });
  assert.equal(gate.mergedSha, result);
  for (const prior of [
    undefined,
    { ...previous, projectId: 2 },
    { ...previous, head: other },
    { ...previous, branch: 'changed' },
  ]) {
    const g = await readRequest(get, target, project, base, { branch, previous: prior });
    assert.ok(g.issue);
    assert.equal(g.request, undefined);
  }
});

test('a closed request, draft or approval hold cannot pass as a merge, even if its source CI passed', async () => {
  for (const [patch, expected] of [
    [{ state: 'closed' }, /closed without merging/],
    [{ draft: true }, /draft/],
    [{ detailed_merge_status: 'not_approved' }, /approvals/],
    [{ detailed_merge_status: 'merge_request_blocked' }, /blocking merge requests/],
  ] as const) {
    const candidate = { ...mr, ...patch };
    const gate = await read(reader([candidate], candidate));
    assert.equal(completed(row, { gates: [gate] }, false), false);
    assert.match(nextForRequest(row, { gates: [gate] }, gate), expected);
    assert.notEqual(requestStatus(gate), 'Open');
  }
});

test('unavailable GitLab access exposes a recovery action without passing provider content to the plan', async () => {
  const view = await observeGitLab(target, base, [{ branch, head }], '', '', async () => {
    throw Error('sample response contents');
  });
  assert.match(view.issue!, /Connected tools/);
  assert.doesNotMatch(JSON.stringify(view), /sample response contents/);
  assert.deepEqual(view.gates, []);
});

test('a target that moves during verification discards MR and pipeline evidence', async () => {
  let reads = 0;
  const get: Get = async <T>(url: string) => {
    if (url === '/repository/branches/main') return { commit: { id: reads++ ? other : result } } as T;
    if (url.startsWith('/merge_trains/')) return [] as T;
    return reader([merged], merged, [pipeline])<T>(url);
  };
  const view = await observeGitLab(target, base, [{ branch, head }], '', '', get);
  assert.match(view.issue!, /target moved/);
  assert.deepEqual(view.gates, []);
});

test('the UI and branch handoff distinguish a later lane from the one needing review', () => {
  const second = { ...row, branch: 'app', landed: false, landedRevision: undefined };
  const o = {
    rows: [row, second],
    base,
    baseHead: result,
    focusBranch: branch,
    at: 500,
    forge: {
      targetHead: result,
      projectId: project,
      gates: [
        { branch, request: 12, state: 'merged', basePipeline: { id: 5, sha: result, state: 'running' } },
        { branch: 'app', request: 14, state: 'opened', mergeStatus: 'not_approved' },
      ],
    },
  } as Observation;
  const policy = { ...emptyPolicy, waitForCI: true, forge: 'https://forge.example.invalid/team/ledger' };
  const render = (current: boolean) =>
    renderToStaticMarkup(
      createElement(LandingSteps, { project:"demo", review:()=>null, o, policy, current, openBranch: () => {}, openThread: () => {} }),
    );
  assert.match(render(true), /Waiting for step 1/);
  assert.match(render(true), /Needs approval/);
  assert.doesNotMatch(render(false), /aria-current="step"|Waiting for step/);
  assert.match(handoff(o, 'app')!, /MR !14.*Wait for step 1/);
  assert.equal(handoff(o, 'other'), undefined);
  assert.equal(currentObservation(o, policy, 700000), false);
  assert.equal(currentObservation(o, policy, 501), true);
  assert.equal(currentObservation({ ...o, forge: { ...o.forge!, targetHead: other } }, policy, 501), false);
});

test('the Guide routes GitLab questions to the one plan, including the limits', async () => {
  const { handbookAnswer, askGuideReference } = await import('../src/core/guide-handbook');
  const question = 'How do I find open GitLab MRs?';
  assert.equal(askGuideReference(question, 'coord'), 'plan');
  const guide = handbookAnswer(question, 'coord');
  assert.match(guide.answer, /Find open MRs/);
  assert.match(guide.answer, /Edit plan/);
  assert.match(guide.answer, /does not merge/);
});

test('integration results stay current only for the same project, target and both source commits', () => {
  const input = {base, baseHead:result, pair:{project:'sample', left:{branch,head}, right:{branch:'other',head:other}, mergeFirst:branch}};
  const branches = [{name:base,head:result},{name:branch,head},{name:'other',head:other}].map(b=>({...b,exists:true}));
  const snapshot = {id:'sample',baseBranch:base,branches};
  assert.ok(sameIntegrationInputs(snapshot,input));
  assert.equal(sameIntegrationInputs(undefined,input),false);
  assert.equal(sameIntegrationInputs({...snapshot,id:'unrelated'},input),false);
  assert.equal(sameIntegrationInputs({...snapshot,baseBranch:'other'},input),false);
  for (const ref of branches) {
    for (const change of [{head:'f'.repeat(40)},{exists:false}]) {
      assert.equal(sameIntegrationInputs({...snapshot,branches:branches.map(b=>b===ref ? {...b,...change} : b)},input),false);
    }
  }
});

test('the order shows GitLab conflicts even when the local rehearsal was clean and hides stale advice', () => {
  const o: Observation = {
    key:'test', production:'', next:'', facts:{},
    rows:[{...row, landed:false, landedRevision:undefined, rehearsal:{state:'clean',paths:[]}}],
    base, baseHead:result, focusBranch:branch, at:500,
    forge:{targetHead:result, projectId:project, gates:[{branch,request:12,state:'opened',mergeStatus:'conflict'}]},
  };
  const render = (current:boolean) => renderToStaticMarkup(createElement(LandingSteps,{
    project:'sample',review:()=>null, o,policy:emptyPolicy,current,openBranch:()=>{},openThread:()=>{},
  }));
  assert.match(render(true), /Conflict reported by GitLab/);
  assert.match(render(false), /Recheck/);
  assert.doesNotMatch(render(false), /Conflict reported by GitLab|aria-current="step"/);
});

test('a fresh target conflict opens the exact file only when earlier steps left the target unchanged', () => {
  const file = 'src/service/example.ts';
  const conflict = {...row, branch:'next', head:'b'.repeat(40), landed:false, landedRevision:undefined,
    rehearsal:{state:'conflict' as const, paths:[file], conflictCount:1}};
  const render = (state:'included'|'clean',current=true) => {
    const o: Observation = {key:'test',production:'',next:'',facts:{},base,baseHead:result,at:500,focusBranch:'next',
      rows:[{...row, landed:state==='included', rehearsal:{state,paths:[]}},conflict]};
    return renderToStaticMarkup(createElement(LandingSteps,{
      project:'sample',o,policy:emptyPolicy,current,openBranch:()=>{},openThread:()=>{},
      review:(pair,path) => {
        assert.equal(pair.left.head,result);
        assert.equal(pair.left.branch,base);
        assert.equal(pair.right.head,conflict.head);
        assert.equal(path,file);
        return 'Review conflict';
      },
    }));
  };
  assert.match(render('included'),/example\.ts<\/code>Review conflict/);
  assert.match(render('clean'),/after 1 step/);
  assert.doesNotMatch(render('clean'),/Review conflict/);
  assert.doesNotMatch(render('included',false),/Review conflict|Against /);
});
