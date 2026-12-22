// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { activityCopy, activityRows, activityStatus, overviewActivity, projectRequests, readerStatus, singleReviewTarget } from '../ui/src/overviewFocus';
import { threadsForReview } from '../ui/src/coordinateThreads';
import { projectSessions, projectSessionTree, threadPreview } from '../ui/src/projectSessions';
import { buildView, DEFAULT_FILTERS } from '../ui/src/model';
import type { CoordView, Project, Session, Signal, ThreadDetail, ThreadView, InboxItem } from '../ui/src/api';

// The renderer API initializes from the current tab when the review controls load.
let ActivityList: typeof import('../ui/src/views/OverviewActivity').ActivityList;
let readerPrompt: typeof import('../ui/src/views/ThreadDrawer').readerPrompt;
let ProjectActivity: typeof import('../ui/src/views/OverviewActivity').ProjectActivity;
let matchingLines: typeof import('../ui/src/views/ConflictComparison').matchingLines;
let FileTree: typeof import('../ui/src/views/ConflictComparison').FileTree;
let BranchRiskList: typeof import('../ui/src/views/BranchComparison').BranchRiskList;
let comparisonSummary: typeof import('../ui/src/views/BranchComparison').comparisonSummary;
before(async () => {
  Object.defineProperty(globalThis, 'location', {value: new URL('http://localhost/'), configurable: true});
  try {
    ({ FileTree, matchingLines } = await import('../ui/src/views/ConflictComparison'));
    ({ ActivityList, ProjectActivity } = await import('../ui/src/views/OverviewActivity'));
    ({ readerPrompt } = await import('../ui/src/views/ThreadDrawer'));
    ({ BranchRiskList, comparisonSummary } = await import('../ui/src/views/BranchComparison'));
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
});

const now = 2_000_000;

function sample(id: string, age = 500) {
  const session: Session = {
    id, nativeId: id, title: 'Migrate sign-in', tool: 'claude', kind: 'main',
    branch: 'feature/login', cwd: '/demo', updatedAt: now - age,
    status: { status: 'needs-you', since: now - age, sources: [], strength: 'single', seenAt: now, reason: 'question' },
  };
  const item: InboxItem = {
    id: 'ask-' + id, threadId: id, tool: session.tool, title: session.title, kind: 'asked', at: now - age,
    question: 'Keep the **old** route?', options: ['Keep', 'Remove'], status: 'open',
  };
  const thread = {
    id, title: session.title, tool: session.tool, updatedAt: session.updatedAt, branch: session.branch, phase: 'asked',
    item: item.id, since: now - age, question: { text: item.question, options: item.options },
    reply: 'The app still calls the old route. Removing it would break older clients.', waitsOn: [],
  } as unknown as ThreadView;
  return { session, item, thread };
}

function view(...entries: ReturnType<typeof sample>[]) {
  return { generatedAt: now, items: entries.map(e => e.item), threads: entries.map(e => e.thread) } as CoordView;
}

test('Overview opens a single verified exchange directly and keeps ambiguous or multiple requests in the queue', () => {
  const a = sample('one'), b = sample('two');
  const focus = overviewActivity([a.session], view(a), now);
  assert.equal(singleReviewTarget(focus, [a.thread])?.threadId, 'one');
  assert.equal(singleReviewTarget(focus, [a.thread, b.thread]), undefined);
  assert.equal(singleReviewTarget(focus, [b.thread]), undefined);
  assert.equal(singleReviewTarget(focus, [{ ...a.thread, item: 'replacement' }]), undefined);
  const changed = overviewActivity([{...a.session, updatedAt: now}], view(a), now);
  assert.equal(singleReviewTarget(changed, [a.thread]), undefined);
  a.thread.question = undefined;
  assert.equal(singleReviewTarget(overviewActivity([a.session], view(a), now), [a.thread]), undefined);
});

test('Needs you counts each confirmed recipient and opens just those paths, regardless of family size', () => {
  const parent = sample('parent'), a = sample('a'), b = sample('b', 700), inferred = sample('inferred');
  const closed = sample('closed'), changed = sample('changed'), missing = sample('missing');
  for (const child of [a, b, inferred]) {
    child.session.parentId = parent.session.id;
    child.session.meta = { desktopSpawn: true };
  }
  parent.item.status = 'answered';
  a.thread.item = undefined; // Live prompt before inbox persistence.
  a.thread.question!.text = 'Which fixture should I use?';
  inferred.thread.question = undefined;
  closed.session.closed = true;
  changed.session.updatedAt++;
  Object.assign(changed.session, { status: undefined, live: true, waiting: 'earlier approval' });
  const sessions = [parent.session, a.session, b.session, a.session, inferred.session, closed.session, changed.session];
  const coord = view(parent, a, b, inferred, closed, changed, missing);
  const ids = projectRequests(sessions, coord, now).map(t => t.id);
  assert.deepEqual(ids, ['a', 'b']);
  const all = projectSessionTree(sessions, coord, '', now);
  const focused = () => projectSessionTree(sessions, coord, '', now, undefined, 3, true);
  const queue = focused();
  assert.deepEqual(all.waiting.map(row => row.session.id), ids);
  assert.deepEqual(queue.waiting.map(row => row.session.id), ids);
  assert.deepEqual(queue.roots.map(row => row.session.id), ['parent']);
  assert.deepEqual(queue.roots[0].children.map(row => row.session.id), ids);
  assert.equal(queue.parent?.id, 'parent');
  assert.equal(threadPreview(queue.next!).title, a.thread.question!.text);
  a.thread.requestClosed = true;
  b.item.status = 'answered';
  assert.deepEqual(projectRequests(sessions, coord, now), []);
  assert.deepEqual(focused().roots, []);
});

test('Overview uses open questions in the visible sessions only, with the same priority as Coordinate', () => {
  const earlier = sample('a', 2000), later = sample('b'), other = sample('c', 3000);
  const coord = view(earlier, later, other);
  const sessions = [later.session, earlier.session, earlier.session];
  const focus = () => overviewActivity(sessions, coord, now);
  assert.deepEqual(focus().rows.filter(r => r.status.kind === 'waiting').map(r => r.entry.session.id), ['a', 'b']);
  later.thread.feature = { id: 'api', title: 'API', remaining: 1 };
  earlier.thread.waitsOn.push({ id: 'api', title: 'API', done: false, remaining: 1, pendingItem: later.item.id });
  assert.equal(focus().rows[0]?.entry.session.id, 'b');
  assert.match(focus().rows[0].entry.priority!.reason, /needs this decision/);
  earlier.thread.pinnedForReview = true;
  assert.equal(focus().rows[0]?.entry.session.id, 'a');
  assert.equal(overviewActivity([], coord, now).rows[0], undefined);
});

test('Overview never revives resolved, contradicted, mismatched, or stale requests', () => {
  const changes: ((e: ReturnType<typeof sample>) => void)[] = [
    e => { e.session.closed = true; }, e => { e.thread.awaitingReceipt = true; },
    e => { e.thread.question!.text = 'An unrelated question?'; },
    e => { e.item.threadId = 'another'; }, e => { e.item.status = 'answered'; },
    e => { e.thread.phase = 'working'; }, e => { e.thread.item = 'another'; },
    e => { e.session.updatedAt++; }, e => { e.session.branch = 'new'; },
    e => { e.session.status!.strength = 'stale'; }, e => { e.session.status!.status = 'unknown'; },
    e => { e.session.status!.disagreement = { scans: 1, at: now }; },
  ];
  for (const change of changes) {
    const e = sample('a');
    change(e);
    assert.equal(overviewActivity([e.session], view(e), now).rows.filter(r => r.status.kind === 'waiting').length, 0, String(change));
  }
  const e = sample('fresh');
  assert.equal(overviewActivity([e.session], view(e), now + 610_000).rows.filter(r => r.status.kind === 'waiting').length, 0);
  assert.equal(overviewActivity([e.session], undefined, now).rows[0]?.entry.request, undefined);
});

test('Overview, thread list and reader distinguish set aside, copy, turn request and check-in queue', () => {
  const e = sample('recipient');
  const check = (label: string, group: string) => {
    const coord = view(e);
    const focus = overviewActivity([e.session], coord, now);
    const row = projectSessions([e.session], coord, '', now)[0];
    assert.equal(row.group, group);
    assert.equal(row.status, label);
    assert.equal(focus.rows[0].status.label, label);
    const reader = { session: e.session, phase: e.thread.phase, item: e.item, scannedAt: now,
      deliver: { queued: e.thread.queued ? [{ status: 'queued' }] : [] } } as ThreadDetail;
    assert.equal(readerStatus(reader, now).label, label);
    const html = renderToStaticMarkup(createElement(ActivityList, { focus, open: () => {} }));
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /Awaiting pickup/);
  };
  e.item.status = 'dismissed';
  e.thread.requestClosed = true;
  check('Set aside', 'Recent');
  e.item.status = 'handed';
  e.thread.requestClosed = false;
  e.thread.awaitingReceipt = true;
  check('Reply copied', 'Paused');
  e.item.requestedAt = now;
  check('Turn requested', 'Paused');
  e.thread.queued = 1;
  e.item.status = 'dismissed';
  e.thread.awaitingReceipt = false;
  check('Queued for check-in', 'Paused');
  e.item.status = 'open';
  assert.equal(projectSessions([e.session], view(e), '', now)[0].group, 'Needs you');
});

test('Inferred text is labeled, and never outranks an explicit question or approval', () => {
  const a = sample('recent'), b = sample('other', 800);
  a.thread.question = undefined;
  a.item.question = 'Two routes are available. Which one should stay?';
  const recent = overviewActivity([a.session], view(a), now);
  const html = renderToStaticMarkup(createElement(ActivityList, { focus: recent, open: () => {} }));
  assert.match(html, /Possible question/);
  assert.match(html, /Which one should stay/);
  assert.doesNotMatch(html, /Review question|Needs your answer/);
  b.item.kind = b.thread.phase = 'approval';
  b.thread.live = true;
  const approval = overviewActivity([a.session, b.session], view(a,b), now);
  assert.equal(approval.rows[0]?.entry.session.id, 'other');
  assert.match(renderToStaticMarkup(createElement(ActivityList, { focus: approval, open: () => {} })), /Approval requested/);
});

test('Extractive context preserves negation, skips code and the question itself, and labels a user fallback', () => {
  const e = sample('a');
  e.thread.reply = 'Sure!\n```sh\ninternal code\n```\nClients **cannot** use the new endpoint.\n\n' + e.item.question;
  const entry = { ...e, request: e.item };
  assert.equal(activityCopy(entry).headline, 'Keep the old route?');
  assert.equal(activityCopy(entry).line, 'Clients cannot use the new endpoint.');
  e.thread.lastAskAt = now;
  e.thread.replyAt = now - 100;
  e.thread.lastAsk = 'Check mobile compatibility.';
  assert.equal(activityCopy(entry).line, 'Check mobile compatibility.');
  assert.equal(activityCopy(entry).source, 'Your request');
  e.thread.reply = '';
  e.thread.lastAsk = e.session.title;
  assert.equal(activityCopy({session:e.session,thread:e.thread}).line, '');
});

test('a reported blocker stays an attributed excerpt, never a new request', () => {
  const {session, thread} = sample('billing');
  thread.phase = 'finished';
  thread.reply = 'The tests passed. Billing is blocked pending approval. The migration is local.';
  const entry = {session, thread};
  assert.equal(activityCopy(entry).report, 'Billing is blocked pending approval.');
  thread.reply = 'Billing is no longer blocked.\n```\nblocked example\n```';
  assert.equal(activityCopy(entry).report, 'Billing is no longer blocked.');
  thread.lastAskAt = now;
  thread.replyAt = now - 1;
  assert.equal(activityCopy(entry).report, undefined);
});

test('Hundreds of subagent updates cannot bury a main session or a verified child request', () => {
  const main = sample('main', 3000);
  const children = Array.from({length: 721}, (_, i) => ({session: { ...main.session, id: String(i), updatedAt: now, kind: 'subagent' as const }}));
  assert.equal(activityRows([...children, { session: main.session }], now)[0].entry.session.id, 'main');
  const child = sample('child');
  child.session.kind = 'subagent';
  const focus = overviewActivity([main.session, child.session], view(child), now);
  assert.equal(focus.rows[0]?.entry.session.id, 'child');
});

test('Threads on a shared branch stay separate, with genuine requests before running work and recent replies', () => {
  const a = sample('approve', 8000), b = sample('busy', 3000), c = sample('reply', 200);
  b.session.status!.status = 'working';
  c.session.status!.status = 'handed-back';
  const focus = overviewActivity([c.session, b.session, a.session, a.session], view(a), now);
  const rows = focus.rows;
  assert.deepEqual(rows.map(r => r.entry.session.id), ['approve', 'busy', 'reply']);
  assert.deepEqual(rows.map(r => r.status.label), ['Waiting for you', 'Running', 'Finished turn']);
  const html = renderToStaticMarkup(createElement(ActivityList, { focus, open: () => {} }));
  assert.equal(html.match(/class="activity-toggle"/g)?.length, 3);
  assert.equal(html.match(/aria-label="Open thread/g)?.length, 3);
  assert.doesNotMatch(html, /aria-expanded="true"|activity-detail|merged into/);
});

test('A live process, reply text and stale or conflicting readings cannot manufacture a running turn', () => {
  const { session, thread } = sample('a');
  session.live = true;
  thread.reply = 'Running the tests. Done!';
  thread.phase = 'quiet';
  session.status!.status = 'open-idle';
  assert.equal(activityStatus({session, thread}, now).label, 'Idle');
  session.status!.status = 'working';
  assert.equal(activityStatus({session}, now + 180_000).kind, 'unknown');
  session.status!.strength = 'stale';
  assert.equal(activityStatus({session}, now).kind, 'unknown');
  session.status!.strength = 'single';
  thread.status = { ...session.status!, status: 'stopped' };
  assert.equal(activityStatus({session, thread}, now).kind, 'unknown');
  session.status = undefined;
  assert.equal(activityStatus({session}, now).kind, 'unknown');
});

test('Full chat and Overview agree on possible, outstanding and answered questions', () => {
  const a = sample('chat');
  function check(kind: string) {
    const detail = {session: a.session, item: a.item, phase: a.thread.phase, question: a.thread.question, scannedAt: now} as ThreadDetail;
    const focus = overviewActivity([a.session], view(a), now);
    const status = readerStatus(detail, now);
    assert.equal(status.kind, kind);
    const prompt = readerPrompt(detail, status);
    assert.equal(prompt.quiet, kind === 'possible' || kind === 'dismissed');
    if (prompt.quiet) assert.equal(prompt.label, status.label);
    assert.equal(activityStatus(focus.byId.get(a.session.id)!, now).kind, kind);
  }
  check('waiting');
  a.item.status = 'dismissed';
  check('dismissed');
  a.item.status = 'open';
  a.thread.question = undefined;
  check('possible');
  a.item.status = 'answered';
  check('unknown');
  a.session.status!.status = 'working';
  a.thread.phase = 'working';
  check('running');
});

test('Setting a plan aside keeps its type or exact prompt without a live review action', () => {
  const {session, item} = sample('plan');
  item.kind = 'approval';
  item.question = 'a plan to accept';
  const detail = {session, item, phase:'approval', waiting:item.question, scannedAt:now} as ThreadDetail;
  const read = () => readerPrompt(detail, readerStatus(detail, now));
  const active = read();
  assert.ok(active.label && !active.quiet);
  item.status = 'dismissed';
  assert.deepEqual(read(), {quiet:true, label:readerStatus(detail, now).label, preview:active.label});
  detail.waiting = item.question = 'Allow writes to the staging index?';
  assert.equal(read().preview, item.question);
  item.status = 'open';
  assert.equal(read().quiet, false);
  assert.equal(read().preview, item.question);
});

test('Only a Git-confirmed merge conflict uses the conflict label, including when no path is known', () => {
  const signal: Signal = {
    id: 'git', rule: 'overlap', severity: 'risk', title: 'Conflict?', detail: 'Same files',
    overlap: {
      a: {branch: 'left', tools: ['codex'], threads: []}, b: {branch: 'right', tools: ['claude'], threads: []},
      severity: 'both-editing', merge: 'unknown', files: [], fileCount: 4, conflictFiles: [], crossTool: true, firstSeenAt: now,
    },
  };
  assert.equal(comparisonSummary(signal.overlap!).label, 'Overlapping edits');
  assert.match(comparisonSummary(signal.overlap!).evidence, /Merge unverified/);
  signal.overlap!.merge = 'clean';
  assert.match(comparisonSummary(signal.overlap!).evidence, /merge cleanly/);
  signal.overlap!.merge = 'conflict';
  assert.equal(comparisonSummary(signal.overlap!).label, 'Merge conflict');
  assert.equal(comparisonSummary(signal.overlap!).count, undefined);
  signal.overlap!.conflictFileCount = 3;
  assert.equal(comparisonSummary(signal.overlap!).count, '3 conflicting files');
  delete signal.overlap!.conflictFileCount;
  signal.overlap!.conflictFiles = Array.from({ length: 60 }, (_, i) => 'src/file-' + i);
  assert.equal(comparisonSummary(signal.overlap!).count, 'at least 60 conflicting files');
});

test('Branch risks show both names and the exact count, with just the selected file tree mounted', () => {
  const repo = {id: 'sample', root: '/demo'} as Project;
  const pair: NonNullable<Signal['overlap']> = {
    a: {branch:'feature/login', tools:['codex'], threads:[], head:'a'.repeat(40)},
    b: {branch:'fix/redirect', tools:['claude'], threads:[], head:'b'.repeat(40)},
    merge:'conflict', severity:'conflict', files:[], fileCount:21,
    conflictFiles:['src/login.ts'], conflictFileCount:1, crossTool:true, firstSeenAt:now,
  };
  const items: Signal[] = [
    {id:'first', rule:'overlap', severity:'risk', title:'First', detail:'', overlap:pair},
    {id:'second', rule:'overlap', severity:'risk', title:'Second', detail:'', overlap:{
      ...pair, b:{branch:'fix/session', tools:[], threads:[]}, conflictFiles:['src/session.ts'], conflictFileCount:43,
    }},
    {id:'third', rule:'shared-branch', severity:'warn', title:'Two sessions on main', detail:'Shared checkout'},
  ];
  const render = (active?:string) => renderToStaticMarkup(createElement(BranchRiskList, {repo, items, disclosure:{ active, toggle:()=>{} }}));
  const closed = render();
  assert.equal(closed.match(/class="risk-row"/g)?.length, 3);
  assert.match(closed, /feature\/login and fix\/redirect/);
  assert.match(closed, /1 conflicting file</);
  assert.match(closed, /43 conflicting files/);
  assert.equal(closed.match(/Review both branches/g)?.length, 1);
  assert.doesNotMatch(closed, /cf-browser|21 conflicting|Shared checkout/);
  const expanded = render('risk:first');
  assert.equal(expanded.match(/aria-expanded="true"/g)?.length, 1);
  assert.match(expanded, /login\.ts/);
  assert.doesNotMatch(expanded, /session\.ts/);
  assert.match(render('risk:second'), /Rescan to capture both commits/);
  assert.match(render('risk:third'), /Shared checkout/);
});

test('conflict emphasis keeps matching lines aligned after insertions and preserves duplicates', () => {
  const [left,right]=matchingLines(['head','x','x','end'],['head','added','x','end']);
  assert.deepEqual([...left],[0,2,3]);
  assert.deepEqual([...right],[0,2,3]);
  const shifted=matchingLines(['head','end'],['insert','head','end']);
  assert.deepEqual([...shifted[0]],[0,1]);
  assert.deepEqual([...shifted[1]],[1,2]);
  assert.equal(matchingLines([],['insert'])[1].size,0);
});

test('the comparison tree follows file navigation order and selects a full path even with duplicate names', () => {
  const paths = ['src/z/main.ts', '.gitlab-ci.yml', 'src/a/main.ts', 'src/first.ts', 'src/a/main.ts'];
  const html = renderToStaticMarkup(createElement(FileTree, {paths, active:'src/z/main.ts', select:()=>{}}));
  const listed = Array.from(html.matchAll(/aria-label="Review ([^"]+)"/g), m=>m[1]);
  assert.deepEqual(listed, [...new Set(paths)].sort());
  assert.equal(html.match(/aria-current="true"/g)?.length, 1);
  assert.match(html, /aria-label="Review src\/z\/main.ts"[^>]*aria-current="true"/);
});

test('All tools discovers an additional source and preserves explicit subsets', () => {
  const project = {branches: []} as unknown as Project;
  const a = sample('a').session;
  const b = {...a, id:'b', tool:'another-provider'};
  const visible = (filters = DEFAULT_FILTERS) => buildView(project, [a, b], filters).visible.map(s => s.id);
  assert.deepEqual(visible(), ['a', 'b']);
  assert.deepEqual(visible({...DEFAULT_FILTERS, explicitTools:true}), ['a']);
  assert.deepEqual(visible({...DEFAULT_FILTERS, tools:[b.tool]}), ['b']);
});

test('Only the first page of a large branch mounts rows, keeping the oldest request reachable', () => {
  const a = sample('older', 8000);
  const sessions = Array.from({length: 721}, (_, i) => ({...a.session, id: 's-' + i, updatedAt: now, status: undefined}));
  const focus = overviewActivity([...sessions, a.session], view(a), now);
  const html = renderToStaticMarkup(createElement(ActivityList, { focus, open: () => {}, detail: () => assert.fail('collapsed details were mounted') }));
  assert.equal(html.match(/class="activity-toggle"/g)?.length, 12);
  assert.match(html, /Keep the old route/);
  assert.match(html, /Show more \(710\)/);
});

test('Overview defers session rows by default and reveals filtered matches immediately',()=>{
  const item=sample('answer',50);
  const props={focus:overviewActivity([item.session],view(item),now),focusDays:3,open:()=>{}};
  const collapsed=renderToStaticMarkup(createElement(ProjectActivity,props));
  assert.match(collapsed,/aria-expanded="false"/);
  assert.doesNotMatch(collapsed,/activity-open|activity-list/);
  const filtered=renderToStaticMarkup(createElement(ProjectActivity,{...props,resetFilters:()=>{}}));
  assert.match(filtered,/activity-open/);
});

test('project Overview shows the newest session above pending questions and keeps the question reachable', () => {
  const ask = sample('decision',8000);
  const fresh = {...sample('new',50).session, title:'Newest session',status:undefined};
  const project = {id:'demo',branches:[],signals:[]} as unknown as Project;
  const html = renderToStaticMarkup(createElement(ActivityList, {
    focus:overviewActivity([ask.session,fresh],view(ask),now),project,focusDays:3,open:()=>{},
  }));
  assert.match(html,/Newest session/);
  assert.match(html,/Keep the old route/);
  const openers = [...html.matchAll(/<button[^>]*class="activity-open"[^>]*>(.*?)<\/button>/gs)];
  assert.equal(openers.length, 2);
  assert.match(openers[0][1], /Newest session/);
  assert.match(openers[1][1], /Keep the old route/);
  assert.ok(openers.every(button => !button[0].includes('aria-expanded')));
  assert.equal(html.match(/aria-label="Show details for /g)?.length, 2);
  assert.doesNotMatch(html, /Filter by tool/);
  assert.ok(html.indexOf('Newest session') < html.indexOf('Keep the old route'));
});

test('Review next moves the waiting child and family together, until that request is set aside', () => {
  const newer = sample('fresh'), pinned = sample('pinned', 5000);
  const parent = {...newer.session, id:'parent', status:undefined, updatedAt:now-8000, projectId:'p'};
  Object.assign(pinned.session, {parentId:'parent', projectId:'p', meta:{desktopSpawn:true}});
  const tree = () => projectSessionTree([newer.session, pinned.session, parent], view(newer,pinned), '', now);
  assert.equal(tree().next?.session.id,'fresh');
  pinned.thread.pinnedForReview = true;
  assert.equal(tree().roots[0].session.id,'parent');
  assert.equal(tree().next?.session.id,'pinned');
  assert.equal(tree().waiting.length,2);
  pinned.item.status = 'dismissed';
  assert.equal(tree().next?.session.id,'fresh');
  assert.equal(tree().waiting.length,1);
});

test('Threads only counts confirmed requests, even when a previous prompt is still visible', () => {
  const a = sample('chat');
  const row = () => projectSessions([a.session], view(a), '', now)[0];
  assert.equal(row().group, 'Needs you');
  a.thread.question = undefined;
  assert.equal(row().group, 'Recent');
  assert.equal(row().status, 'Possible question');
  a.item.status = 'answered';
  assert.equal(row().group, 'Recent');
});

test('review counts include live requests without a saved item and exclude stale or superseded requests', () => {
  const { thread, session } = sample('request');
  const live = { ...thread, item: undefined, status: session.status };
  const stale = { ...thread, status: { ...session.status!, seenAt: now - 86400000 } };
  const list = (t: ThreadView) => projectSessionTree([session], {generatedAt:now, threads:[t], items:[]} as unknown as CoordView, '', now);
  assert.equal(list(live).next?.status, 'Question');
  assert.equal(list(live).waiting.length, 1);
  assert.equal(list({...live, phase:'approval', live:true}).next?.status, 'Approval');
  assert.equal(list({...live, item:'missing'}).waiting.length, 0);
  assert.equal(list({...live, awaitingReceipt:true}).waiting.length, 0);
  assert.equal(list({...live, requestClosed:true}).waiting.length, 0);
  assert.deepEqual(threadsForReview([live, stale, { ...live, awaitingReceipt: true }], now), [live]);
});

test('recorded parentage nests agents across levels without collapsing independent names or linking across projects', () => {
  const a = sample('alpha').session, b = sample('beta').session;
  const child: Session = {...a, id: 'one', kind: 'subagent', parentId: a.id};
  const next: Session = {...child, id: 'two', parentId: child.id};
  const cycle: Session = {...child, id: 'circle', parentId: 'circle'};
  const unrelated: Session = {...child, id: 'wrong', projectId: 'another'};
  const review: Session = {...a, id: 'review', kind:'review', title:'Guardian review'};
  const sessions = [a,b, child,next, cycle, unrelated, review, {...review,id:'second'}];
  const map = new Map(sessions.map(s => [s.id,s]));
  const focus = overviewActivity([a,b], undefined, now, map);
  assert.deepEqual(focus.children.get(a.id), [child]);
  assert.deepEqual(focus.children.get(child.id), [next]);
  assert.deepEqual([...focus.nested], ['one','two']);
  const html = renderToStaticMarkup(createElement(ActivityList, {focus:overviewActivity(sessions, undefined, now),open:() => {}}));
  assert.equal(html.match(/class="activity-toggle"/g)?.length,2);
  assert.match(html, /Reviews/);
  assert.doesNotMatch(html, /Guardian review/);
});

test('Overview leads to the waiting lane once, even if two other conversations discuss its question', () => {
  const lane = sample('lane-b');
  lane.session.meta = { desktopSpawn:true };
  lane.session.parentId = 'parent';
  const reports = ['parent','sibling'].map(id => ({...sample(id).session, title:'Parent report',status:undefined,lastPrompt:'Lane B is waiting. Keep the old route?'}));
  const second = sample('another');
  const html = (requests: ReturnType<typeof sample>[]) => renderToStaticMarkup(createElement(ActivityList, {
    focus:overviewActivity([...reports,...requests.map(r=>r.session)],view(...requests),now),
    focusDays:3,open:()=>{},
  }));
  const focused = html([lane]);
  assert.equal(focused.match(/aria-label="Open thread/g)?.length,1);
  assert.doesNotMatch(focused,/Parent report/);
  assert.equal(html([lane,second]).match(/aria-label="Open thread/g)?.length,2);
});
