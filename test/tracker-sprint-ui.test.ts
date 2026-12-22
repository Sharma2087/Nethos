// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TrackerStatus, WorkView } from '../ui/src/api';
import { FocusEditor, scopeSummary } from '../ui/src/views/TrackerFocus';

test('Jira distinguishes project backlog, rolling sprint membership and fixed sprint IDs', () => {
  const summary = (periods: string) =>
    scopeSummary({ id: 'jira', config: { enabled: true, projects: 'APP, OPS', periods } });
  assert.equal(summary(''), 'APP, OPS · All sprints and backlog');
  assert.equal(summary('current'), 'APP, OPS · Following active sprints');
  assert.equal(summary('18, 19'), 'APP, OPS · Pinned to #18, #19');
  const editor = (periods: string) => renderToStaticMarkup(createElement(FocusEditor, {
    id: 'jira', draft: { projects: 'APP', site: 'team.example', periods },
    change: () => assert.fail('Rendering must preserve scope'),
    load: () => assert.fail('Viewing sprint scope must not require board access'),
  }));
  assert.match(editor(''), /All sprints and backlog/);
  assert.doesNotMatch(editor(''), /checked=""/);
  assert.match(editor('current'), /checked="".*Follow active sprints on refresh/);
  assert.match(editor('current'), /Other filters still apply/);
  assert.match(editor('18'), /replaces pinned sprints/);
  assert.match(editor('18'), /Pinned to #18/);
});

test('GitHub Issues shows the selected repository and source once, with no second credential prompt', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { TrackersView } = await import('../ui/src/views/Trackers');
  const repo = 'team/release';
  const render = (via: 'direct' | 'local' | 'claude' | 'codex') => {
    const tracker: TrackerStatus = {
      id:'github', label:'GitHub Issues', description:'', enabled:false, features:0, tickets:0,
      config:{enabled:false}, github:{repo,via,choices:[{repo,via}]},
      fields:[{key:'repo',label:'Repository'},{key:'api',label:'API address',advanced:true}],
      secret:{saved:false,label:'Token',help:''},
    };
    return renderToStaticMarkup(createElement(TrackersView, {
      project: {
        id:'p', name:'Project', slug:'p', root:'/fixture', commonDir:'/fixture/.git', baseBranch:'main',
        remotes:[], worktrees:[], branches:[], signals:[], sessionIds:[], lastActivityAt:0,
      },
      work:{trackers:[tracker]} as WorkView, setupTracker:'github', setWork:()=>assert.fail('No implicit updates'),
    }));
  };
  const html = render('direct');
  assert.equal(html.split(repo).length,2);
  assert.match(html,/Direct/);
  assert.match(html,/Preview scope/);
  assert.doesNotMatch(html,/password|Find repositories/);
  const blocked = render('local');
  assert.match(blocked,/choose a GitHub connection in Connected tools/);
  assert.doesNotMatch(blocked,/password|Preview scope|Apply to project|Find repositories/);
  for (const via of ['claude','codex'] as const) {
    const connected = render(via);
    assert.match(connected,/on request/);
    assert.match(connected,/Preview scope/);
    assert.doesNotMatch(connected,/password|Find repositories/);
  }
});

test('local ticket files and Jira Inbox remain distinct from a Jira planning connection', async (t) => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const { TrackersView } = await import('../ui/src/views/Trackers');
  const { CodexScope } = await import('../ui/src/views/ReadSetup');
  const docs: TrackerStatus = {
    id: 'docs', label: 'Docs in the repo', description: '', enabled: true, features: 1, tickets: 3,
    config: { enabled: true, ledgerFiles: '["docs/JIRA_BREAKDOWN.md"]' }, fields: [],
  };
  const jira: TrackerStatus = {
    id: 'jira', label: 'Jira', description: '', enabled: false, features: 0, tickets: 0,
    config: { enabled: false }, fields: [],
  };
  const render = (tracker: TrackerStatus) => renderToStaticMarkup(createElement(TrackersView, {
    project: {
      id: 'example', name: 'Example', slug: 'example', root: '/example', commonDir: '/example/.git',
      baseBranch: 'stable', remotes: [], worktrees: [], branches: [], signals: [], sessionIds: [], lastActivityAt: 0,
    },
    work: { trackers: [docs, tracker] } as WorkView, setWork: () => assert.fail('No implicit updates'),
  }));
  const html = render(jira);
  assert.match(html, /Add source → Jira/);
  assert.match(html, /Markdown ticket files.*stable/);
  assert.match(html, /1 selected file/);
  assert.doesNotMatch(html, /Following active sprints|Direct API/);
  const mixed = render({
    ...jira, enabled: true, config: { enabled: true, projects: 'APP', periods: 'current', ticketAccess: 'read' },
  });
  assert.match(mixed, /Sprint filters apply to Jira/);
  assert.match(mixed, /APP · Following active sprints/);
  assert.match(mixed, /1 selected file/);
  assert.doesNotMatch(mixed, /Add source → Jira/);
  const inbox = renderToStaticMarkup(createElement(CodexScope, {
    project: 'example', scope: { service: 'jira', key: 'APP', site: 'team.example', allDates: true },
    search: false, workspaces: false, change: () => assert.fail('No implicit updates'),
  }));
  assert.match(inbox, /filters apply to Inbox.*Plan → Trackers → Jira/);
});

test('opening Jira setup starts read-only discovery without displaying a token form or writing a plan', async t => {
  Object.defineProperty(globalThis, 'location', { value: new URL('http://localhost'), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const {TrackersView} = await import('../ui/src/views/Trackers');
  const tracker:TrackerStatus={id:'jira',label:'Jira',description:'',enabled:false,features:0,tickets:0,
    config:{enabled:false},fields:[],secret:{label:'Token',help:'',saved:false}};
  const render=(setupTracker?:string)=>renderToStaticMarkup(createElement(TrackersView,{
    project:{id:'p',name:'Project',slug:'p',root:'/fixture',commonDir:'/fixture/.git',baseBranch:'main',
      remotes:[],worktrees:[],branches:[],signals:[],sessionIds:[],lastActivityAt:0},
    work:{trackers:[tracker]} as WorkView,setupTracker,setWork:()=>assert.fail('No implicit changes'),
  }));
  assert.doesNotMatch(render(), /jsprint-setup/);
  const pending=render('jira');
  assert.match(pending,/jsprint-setup/);
  assert.match(pending,/role="status"/);
  assert.doesNotMatch(pending,/type="password"/);
  tracker.config={enabled:false,site:'https:\/\/saved.atlassian.net',projects:'PREVIOUS',jiraSource:'api'};
  assert.doesNotMatch(render('jira'), /jsprint-setup/);
});

import { JiraSprintView, sprintSource } from '../ui/src/views/JiraSprint';
import type { FeatureView, TicketView } from '../ui/src/api';

const source = {
  enabled:true, id:'jira', label:'Jira', description:'', fields:[], features:2, tickets:3, complete:true, config:{ enabled:true, projects:'APP', periods:'current' },
} as TrackerStatus;
const ticket = (n:number, status:TicketView['status'], sp:number, other:Partial<TicketView> = {}) => ({
  id:'APP-'+n, title:'Issue '+n, canonicalId:'jira:APP-'+n, sp, status, url:'https://example.test/browse/APP-'+n,
  jiraStatusCategory:status === 'done' ? 'done' : status === 'active' ? 'indeterminate' : 'new',
  rawStatus:status === 'active' ? 'In Progress' : status === 'done' ? 'Done' : 'To Do',
  jiraSprints:[{id:'27',state:'active',name:'Delivery',goal:'Keep both workflows'}],
  estimateField:{id:'customfield_1',label:'Story point estimate',unit:'points'},
  ...other,
}) as TicketView;
const group = (key:string, tickets:TicketView[], tracker='jira') => ({
  id:tracker+':'+key,key,title:key,tracker,hasStatus:true,tickets,
}) as FeatureView;
const renderSprint = (features:FeatureView[], config:Partial<TrackerStatus> = {}) => {
  const noop=()=>assert.fail('Reading a sprint should not change anything');
  return renderToStaticMarkup(createElement(JiraSprintView,{
    projectId:'example', readIssue:noop, openBranch:noop,
    source:{ ...source, ...config }, features, syncing:false, failed:false, setup:noop, refresh:noop, openFeature:noop,
  }));
};

test('sprint highlights the open blocker once and excludes repository and parent records', () => {
  const bug=ticket(11,'active',5);
  const markup=renderSprint([
    group('APP-1',[ticket(9,'done',2),ticket(10,'todo',3,{depends:['APP-11']}),ticket(15,'active',8,{container:true})]),
    group('APP-OTHER',[bug]), group('APP-2',[bug]), group('DOCS',[ticket(13,'done',30)],'docs'),
  ]);
  assert.match(markup,/Delivery/);
  assert.match(markup,/Keep both workflows/);
  assert.match(markup,/1 of 3 issues done/);
  assert.match(markup,/2 of 10 points/);
  assert.ok(markup.indexOf('APP-11') < markup.indexOf('APP-10'));
  assert.match(markup,/Blocks APP-10/);
  assert.equal(markup.match(/Issue 11/g)?.length,1);
  assert.doesNotMatch(markup,/Issue 13|Issue 15/);
  assert.equal(sprintSource([{...source, enabled:false}]), undefined);
  assert.equal(sprintSource([{...source, config:{enabled:true,periods:''}}]), undefined);
});

test('incomplete, empty and multiple sprint reads do not borrow a goal or suggest unverified actions', () => {
  const issues=[group('APP-1',[ticket(1,'todo',2,{depends:['APP-2']}),ticket(2,'active',1)])];
  const stale=renderSprint(issues,{complete:false});
  assert.match(stale,/incomplete/);
  assert.doesNotMatch(stale,/issues done|Blocks APP|of 3 points/);
  assert.match(renderSprint([]),/No Jira issues matched this scope/);
  const multiple=renderSprint([...issues,group('APP-3',[ticket(3,'todo',1,{
    jiraSprints:[{id:'30',state:'active',name:'Sprint B'}],estimateUnit:'other-team',
  })])]);
  assert.match(multiple,/View sprint/);
  assert.match(multiple,/0 of 3 issues done/);
  assert.doesNotMatch(multiple,/Keep both workflows|of 4 points/);
  assert.doesNotMatch(renderSprint([group('APP-4',[ticket(9,'done',1),ticket(10,'todo',2,{depends:['APP-9']})])]),/Blocks APP/);
});

import { populationOf } from '../src/core/work/population';
import { estimateLabel, issueFilters, issueKind, matchesIssue, sprintRows } from '../ui/src/views/jira-issues';
import { IssueContent } from '../ui/src/views/JiraIssueInfo';

test('Jira status, dependency, search, owner and type filters keep upstream context and whole sprint totals', () => {
  const input = [group('APP-8', [
    ticket(1,'todo',3,{type:'Story',depends:['APP-2','OPS-9','APP-4']}),
    ticket(2,'review',2,{rawStatus:'Code review',jiraStatusCategory:'indeterminate',depends:['APP-3','APP-3'],assignee:'Jules'}),
    ticket(4,'done',1),
    ticket(5,'dropped',8,{rawStatus:'Cancelled',jiraStatusCategory:'done'}),
  ]),group('APP-OTHER',[ticket(3,'active',2,{type:'Bug',jiraFlagged:true})])];
  const scope=populationOf(input);
  const rows=sprintRows(scope.items);
  const keys=(filters:Partial<typeof issueFilters>)=>rows.filter(r=>matchesIssue(r,{...issueFilters,...filters})).map(r=>r.ticket.id);
  assert.deepEqual(keys({relation:'blocks'}),['APP-3','APP-2']);
  assert.deepEqual(keys({relation:'blocked',kind:'Story'}),['APP-1']);
  assert.deepEqual(keys({relation:'flagged'}),['APP-3']);
  assert.deepEqual(keys({status:'Code review',query:'app-2',owner:'Jules'}),['APP-2']);
  assert.deepEqual(keys({kind:'Bug',owner:'Jules'}),[]);
  const upstream=rows.find(r=>r.stage==='indeterminate' && r.ticket.status==='review')!;
  assert.deepEqual(upstream.blocks.map(i=>i.id),['APP-1']);
  assert.deepEqual(upstream.waits.map(i=>i.id),['APP-3']);
  const todo=rows.find(r=>r.stage==='new')!;
  assert.deepEqual(todo.waits.map(i=>i.id),['APP-2']);
  assert.deepEqual(todo.outside,['OPS-9']);
  assert.deepEqual(rows.filter(r=>r.stage==='done').map(r=>r.ticket.id),['APP-4']);
  assert.equal(scope.counts.total,5);
  assert.equal(scope.estimates.total,8);
  assert.ok(sprintRows(scope.items,true).every(r=>!r.blocks.length && !r.waits.length && !r.flagged));
});

test('the sprint list shows native issue kinds and estimates, with details fetched only after opening', () => {
  assert.equal(estimateLabel(ticket(8,'todo',0)),'0 SP');
  assert.equal(estimateLabel(ticket(9,'todo',1,{estimateField:{id:'x',label:'Hours',unit:'other'}})),'1 Hours');
  assert.equal(estimateLabel(ticket(8,'todo',1,{sp:undefined})),undefined);
  assert.equal(issueKind('User story'),'story');
  assert.equal(issueKind('Defect'),'bug');
  assert.equal(issueKind('Sub-task'),'task');
  const markup = renderSprint([group('APP-8', [ticket(1,'todo',3,{type:'Story'}),ticket(2,'done',0,{type:'Bug'})])]);
  assert.match(markup,/Issue status/);
  assert.match(markup,/Filter issues/);
  assert.match(markup,/3 SP/);
  assert.match(markup,/0 SP/);
  assert.match(markup,/aria-label="Bug"/);
  assert.doesNotMatch(markup,/Open in Jira|Comments unavailable|Reading APP/);
});

test('issue details distinguish empty, unavailable and partial evidence and render bodies as inert text', () => {
  const content=(fields:Partial<Parameters<typeof IssueContent>[0]['data']>)=>
    renderToStaticMarkup(createElement(IssueContent,{data:{key:'APP-1',...fields}}));
  assert.match(content({comments:[]}),/Description unavailable · No comments/);
  assert.match(content({description:''}),/No description · Comments unavailable/);
  const body=content({description:'<img src="external">',totalComments:6,commentsPartial:true,
    comments:[{body:'Ready to check',author:'Lee',truncated:true}]});
  assert.doesNotMatch(body,/<img/);
  assert.match(body,/Recent comments \(1 of 6\)/);
  assert.match(body,/Ready to check/);
  assert.match(body,/Excerpt only/);
});
