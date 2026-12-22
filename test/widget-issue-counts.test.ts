// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectIssueScopes, collectIssues, matchesIssueRead } from '../src/core/widget-sources/issue-counts';

type Read = Parameters<typeof collectIssues>[4][number];
const reader = (server: string, tool: string, call: Read['call']): Read =>
  ({server, tool, identity: server + '/' + tool, supports: () => true, call});
const teamIssue = (n: number) => ({id: 'uuid-' + n, identifier: 'ENG-' + n, team: {key:'ENG'}});
const resource = (name: string) => ({url: 'https://' + name + '.atlassian.net', products: [{id:'jira', access:'read-only'}]});
const directory = (names: string[]) => reader('codex_apps','atlassian.getAccessibleAtlassianResources',
  async args => { assert.deepEqual(args, {}); return {resources: names.map(resource)}; });

test('Linear counts only unique scoped records, follows a bounded cursor and checks the original binding before reading', async () => {
  const calls: unknown[] = [];
  const search = reader('codex_apps','linear.list_issues', async args => {
    calls.push(args);
    return args.cursor
      ? {issues:[teamIssue(2)], hasNextPage:false}
      : {issues:[teamIssue(1)], hasNextPage:true, nextCursor:'more'};
  });
  const result = await collectIssues('linear','codex','eng',undefined,[search]);
  assert.deepEqual(calls,[{team:'ENG',limit:50},{team:'ENG',limit:50,cursor:'more'}]);
  assert.equal(result.complete,true);
  assert.equal(result.total,2);
  assert.match(result.pin,/^[a-f0-9]{64}$/);
  await assert.rejects(collectIssues('linear','codex','QA',result.pin,[search]));
  await assert.rejects(collectIssues('linear','codex','ENG',result.pin,[{...search,identity:'changed'}]));
  assert.equal(calls.length,2);
});

test('a Linear team pin survives empty periods but refuses another workspace using the same team key', async () => {
  const run = (payload:object, pin?:string) => collectIssues('linear','codex','ENG',pin,
    [reader('linear','list_issues',async () => ({...payload,hasNextPage:false}))]);
  const team = {id:'team-first',key:'ENG'};
  const initial = await run({issues:[{...teamIssue(1),team}]});
  const other = await run({issues:[{...teamIssue(1),teamId:'team-other'}]});
  assert.notEqual(initial.pin,other.pin);
  assert.doesNotMatch(JSON.stringify(initial),/team-first/);
  await assert.rejects(run({issues:[]},initial.pin));
  const empty = await run({issues:[],team},initial.pin);
  assert.deepEqual(empty,{total:0,complete:true,pin:initial.pin});
  const same = await run({issues:[{...teamIssue(2),teamId:team.id}]},empty.pin);
  assert.equal(same.pin,initial.pin);
  await assert.rejects(run({issues:[{...teamIssue(1),teamId:'team-other'}]},empty.pin));
  await assert.rejects(run({issues:[teamIssue(1)]},empty.pin));
  await assert.rejects(run({issues:[],teamId:'team-other'},empty.pin));
  await assert.rejects(run({issues:[],team:{key:'OTHER'}},empty.pin));
});

test('an empty Linear preview can bind a team in the response metadata but cannot silently adopt a new identity', async () => {
  const read = (data:object,pin?:string) => collectIssues('linear','claude','ENG',pin,
    [reader('claude_ai_Linear','list_issues',async () => ({data:{...data,hasNextPage:false}}))]);
  const team = {id:'team-a',key:'ENG'};
  const scoped = await read({issues:[],team});
  const records = {issues:[{...teamIssue(4),team}]};
  assert.equal((await read(records,scoped.pin)).pin,scoped.pin);
  await assert.rejects(read({...records,teamId:'team-b'},scoped.pin));
  const unknown = await read({issues:[]});
  assert.equal((await read({issues:[]},unknown.pin)).pin,unknown.pin);
  await assert.rejects(read(records,unknown.pin));
});

test('Jira pins the single accessible site, sends only project-scoped JQL and checks nested page evidence', async () => {
  let calls = 0;
  const search = reader('codex_apps','atlassian.searchJiraIssuesUsingJql',async args => {
    calls++;
    assert.deepEqual(args, {cloudId:'harbor.atlassian.net', jql:'project = "APP" ORDER BY key ASC',
      fields:['project'],maxResults:50,...(calls === 2 && {nextPageToken:'opaque'})});
    const issue = {key:'APP-' + calls, fields:{project:{key:'APP'}}};
    return {data:{issues:{nodes:[issue], pageInfo:{hasNextPage:calls === 1, endCursor:'opaque'}}}};
  });
  const run = (names: string[], pin?: string) => collectIssues('jira','codex','APP',pin,[directory(names),search]);
  await assert.rejects(run(['harbor','other']));
  await assert.rejects(run([]));
  const first = await run(['harbor']);
  assert.equal(first.total,2);
  assert.equal(first.complete,true);
  await assert.rejects(run(['other'],first.pin));
  assert.equal(calls,2);
});

test('Claude uses one issue read and reports only verified rows when more are available', async () => {
  let calls = 0;
  const list = reader('claude_ai_Linear','list_issues',async () => {
    calls++;
    return {issues:[teamIssue(1)], total:810, nextCursor:'more', hasNextPage:true};
  });
  const result = await collectIssues('linear','claude','ENG',undefined,[list]);
  assert.equal(result.total,1);
  assert.equal(result.complete,false);
  assert.equal(calls,1);
  const jira = reader('plugin_design_atlassian','searchJiraIssuesUsingJql', async () => ({issues:[], isLast:true}));
  const sites = reader(jira.server,'getAccessibleAtlassianResources',async () => [resource('harbor')]);
  const empty = await collectIssues('jira','claude','ENG',undefined,[sites,jira]);
  assert.equal(empty.total,0);
  assert.equal(empty.complete,true);
});

test('ambiguous, unscoped, mismatched and unverified tools cannot initiate a read', async () => {
  let calls = 0;
  const search = reader('linear','list_issues',async () => { calls++; return {}; });
  for (const key of ['', 'ENG,DEV', 'ENG OR 1', 'ENG-12']) await assert.rejects(collectIssues('linear','codex',key,undefined,[search]));
  for (const list of [[search, {...search,server:'linear_other'}], [{...search,supports:() => false}],
    [{...search,server:'github'}], [{...search,tool:'save_issue'}]]) {
    await assert.rejects(collectIssues('linear','codex','ENG',undefined,list));
  }
  assert.equal(matchesIssueRead('jira','codex_apps','atlassian.executeRead'), false);
  await assert.rejects(collectIssues('jira','codex','APP" OR 1',undefined,[directory(['harbor'])]));
  assert.equal(calls,0);
});

test('wrong team or project, invalid IDs, ambiguous pagination and errors never produce a count', async () => {
  const issue = teamIssue(1);
  for (const payload of [
    {issues:[{...issue, identifier:'OTHER-1'}]}, {issues:[{...issue, team:{key:'OTHER'}}]},
    {issues:[{...issue,id:''}]}, {issues:[{...issue,identifier:'ENG-0'}]},
    {issues:[issue, {...teamIssue(2), id:issue.id}]}, {issues:[issue,{...issue,id:'other'}]},
    {issues:[issue], total:3,isLast:true}, {issues:[issue], hasNextPage:false, nextCursor:'more'},
    {issues:[issue], nextCursor:'https://untrusted.invalid'}, {issues:[issue], errors:['failed']},
    {issues:[issue], isLast:true, startAt:50}, {issues:[issue], hasNextPage:'false'},
    {issues:[{...issue,teamId:'one'}, {...teamIssue(2),teamId:'two'}]},
    {data:{issues:[], ok:false}}, {total:978},
  ]) await assert.rejects(collectIssues('linear','codex','ENG',undefined,[reader('linear','list_issues',async () => payload)]));
  const search = reader('atlassian','searchJiraIssuesUsingJql', async () =>
    ({issues:[{key:'ENG-4',fields:{project:{key:'QA'}}}],isLast:true}));
  await assert.rejects(collectIssues('jira','codex','ENG',undefined,[{...search,supports:key=>key==='jql'}]));
});

test('a short page alone does not prove completeness', async () => {
  const search = reader('linear','list_issues', async () => ({issues:[teamIssue(1)]}));
  const result = await collectIssues('linear','codex','ENG',undefined,[search]);
  assert.equal(result.total,1);
  assert.equal(result.complete,false);
});

test('the page limit retains only the verified count and repeated cursors fail', async () => {
  let calls = 0;
  const search = reader('linear','list_issues', async () => {
    calls++;
    return {issues:[teamIssue(calls)], hasNextPage:true, nextCursor:'more-' + calls};
  });
  const result = await collectIssues('linear','codex','ENG',undefined,[search]);
  assert.equal(calls,5);
  assert.equal(result.total,5);
  assert.equal(result.complete,false);
  search.call = async () => ({issues:[teamIssue(++calls)], hasNextPage:true, nextCursor:'same'});
  await assert.rejects(collectIssues('linear','codex','ENG',undefined,[search]));
  assert.equal(calls,7);
});

test('explicit scope discovery shares the Jira site, returns only keys and labels and never searches issues', async () => {
  const search = reader('codex_apps','atlassian.searchJiraIssuesUsingJql', async () => assert.fail());
  const projects = reader('codex_apps','atlassian.getVisibleJiraProjects',async args => {
    assert.deepEqual(args,{cloudId:'harbor.atlassian.net',maxResults:50});
    return {data:{values:[{key:'QA',name:'',id:'12'},{key:'APP',name:'Harbor', lead:'private'}],isLast:true,total:2}};
  });
  assert.deepEqual(await collectIssueScopes('jira',[search,directory(['harbor']),projects]),
    [{key:'APP',name:'Harbor'},{key:'QA',name:'QA'}]);
  await assert.rejects(collectIssueScopes('jira',[search,directory(['harbor','elsewhere']),projects]));
  await assert.rejects(collectIssueScopes('jira',[search,directory(['harbor']),{...projects,server:'other'}]));
});

test('find teams requires complete, unambiguous keys on the chosen connection and is never part of issue refresh', async () => {
  let calls = 0;
  const search = reader('claude_ai_Linear','list_issues',async () => ({issues:[],hasNextPage:false}));
  const list = reader(search.server,'list_teams',async args => {
    calls++;
    assert.deepEqual(args,{limit:50});
    return {teams:{nodes:[{key:'eng',name:'Engineering', description:'private'}],pageInfo:{hasNextPage:false}}};
  });
  await collectIssues('linear','claude','ENG',undefined,[search,list]);
  assert.equal(calls,0);
  assert.deepEqual(await collectIssueScopes('linear',[search,list]),[{key:'ENG',name:'Engineering'}]);
  assert.equal(calls,1);
  await assert.rejects(collectIssueScopes('linear',[search]));
  await assert.rejects(collectIssueScopes('linear',[search,{...list,server:'other_linear'}]));
  const item = {key:'ENG',name:'Engineering'};
  for (const payload of [
    {teams:[item]}, {teams:[item],hasNextPage:true}, {teams:[item],total:9},
    {teams:[item],hasMore:false,partial:true}, {teams:[item],total:1,startAt:1},
    {teams:[item, {name:'No key'}],total:2}, {teams:[item,item],total:2},
    {teams:[{key:'ENG OR QA'}],total:1}, {teams:[],hasNextPage:false,errors:['hidden']},
  ]) await assert.rejects(collectIssueScopes('linear',[search,{...list,call:async () => payload}]));
});
